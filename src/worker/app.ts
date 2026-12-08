import { isSameOriginRequest } from '@freebuff/auth'
import type { FreebuffUser } from '@freebuff/auth'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { todayUtc } from '../shared/dates'
import type {
  Application,
  EntryKind,
  Reminder,
  Status,
} from '../shared/types'
import { appOrigin, currentUser, isLocalPreview, type Env } from './auth'
import {
  applicationSelect,
  ensureSchema,
  entryColumns,
  mapApplication,
  mapEntry,
  type ApplicationRow,
  type EntryRow,
} from './db'
import {
  parseApplication,
  parseEntry,
  type ApplicationFields,
  type EntryFields,
} from './validate'

type AppContext = {
  Bindings: Env
  Variables: { user: FreebuffUser; db: D1Database }
}
type Authenticate = (request: Request, env: Env) => Promise<FreebuffUser | null>

/** Logging one of these moves an application forward automatically. */
const ADVANCE: Partial<Record<EntryKind, Status>> = {
  screen: 'screening',
  interview: 'interview',
  offer: 'offer',
}

const PIPELINE: Record<string, number> = {
  saved: 0,
  applied: 1,
  screening: 2,
  interview: 3,
  offer: 4,
}

const APPLICATION_COLUMNS: Record<keyof ApplicationFields, string> = {
  company: 'company',
  role: 'role',
  status: 'status',
  location: 'location',
  workMode: 'work_mode',
  source: 'source',
  url: 'url',
  salary: 'salary',
  notes: 'notes',
  appliedAt: 'applied_at',
}

const ENTRY_COLUMNS: Record<keyof EntryFields, string> = {
  kind: 'kind',
  title: 'title',
  scheduledAt: 'scheduled_at',
  notes: 'notes',
  done: 'done',
}

type ReminderRow = {
  entry_id: string
  application_id: string
  kind: string
  title: string
  scheduled_at: number
  company: string
  role: string
  status: string
}

/** Open, dated stages on applications that are still in play. */
async function loadReminders(db: D1Database, sub: string): Promise<Reminder[]> {
  const result = await db
    .prepare(
      `SELECT e.id AS entry_id, e.application_id, e.kind, e.title, e.scheduled_at,
              a.company, a.role, a.status
         FROM entries e
         JOIN applications a ON a.id = e.application_id
        WHERE a.owner_sub = ? AND e.done = 0 AND e.scheduled_at IS NOT NULL
          AND a.status NOT IN ('rejected', 'withdrawn')
        ORDER BY e.scheduled_at ASC, e.created_at ASC
        LIMIT 60`,
    )
    .bind(sub)
    .all<ReminderRow>()
  return result.results.map((row) => ({
    entryId: row.entry_id,
    applicationId: row.application_id,
    kind: row.kind as EntryKind,
    title: row.title,
    scheduledAt: row.scheduled_at,
    company: row.company,
    role: row.role,
    status: row.status as Status,
  }))
}

async function findApplication(
  db: D1Database,
  sub: string,
  id: string,
): Promise<Application | null> {
  const row = await db
    .prepare(`${applicationSelect} WHERE a.id = ? AND a.owner_sub = ?`)
    .bind(id, sub)
    .first<ApplicationRow>()
  return row ? mapApplication(row) : null
}

export function createApp(authenticate: Authenticate = currentUser) {
  const app = new Hono<AppContext>()

  app.get('/api/health', (c) => c.json({ ok: true }))
  app.use(
    '/api/*',
    bodyLimit({
      maxSize: 32 * 1024,
      onError: (c) => c.json({ error: 'Request is too large.' }, 413),
    }),
  )
  // Every API route below this line requires a signed-in owner, except the
  // two public probes. Private responses are never cached.
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store')
    if (c.req.path === '/api/health' || c.req.path === '/api/session')
      return next()
    const user = await authenticate(c.req.raw, c.env)
    if (!user) return c.json({ error: 'Sign in required.' }, 401)
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const origin = appOrigin(c.req.raw, c.env)
      if (!origin || !isSameOriginRequest(c.req.raw, origin))
        return c.json({ error: 'Cross-origin request refused.' }, 403)
    }
    if (!c.env.DB)
      return c.json(
        { error: 'This app is still being set up. Please try again later.' },
        503,
      )
    await ensureSchema(c.env.DB)
    c.set('user', user)
    c.set('db', c.env.DB)
    await next()
  })

  app.get('/api/session', async (c) =>
    c.json({
      user: await authenticate(c.req.raw, c.env),
      mode: isLocalPreview(c.req.raw, c.env)
        ? 'local'
        : c.env.FREEBUFF_CLIENT_ID && c.env.APP_ORIGIN
          ? 'freebuff'
          : 'setup',
      database: Boolean(c.env.DB),
    }),
  )

  app.get('/api/applications', async (c) => {
    const result = await c
      .get('db')
      .prepare(
        `${applicationSelect} WHERE a.owner_sub = ? ORDER BY a.updated_at DESC, a.id DESC LIMIT 500`,
      )
      .bind(c.get('user').sub)
      .all<ApplicationRow>()
    return c.json({ applications: result.results.map(mapApplication) })
  })

  app.post('/api/applications', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    const parsed = parseApplication(body, false)
    if (!parsed.ok) return c.json({ error: parsed.error }, 400)
    const fields = parsed.value
    const db = c.get('db')
    const owner = c.get('user').sub
    const now = Date.now()
    const id = crypto.randomUUID()
    const status = fields.status ?? 'saved'
    const appliedAt =
      fields.appliedAt ?? (status === 'saved' ? null : todayUtc())
    await db
      .prepare(
        `INSERT INTO applications (id, owner_sub, company, role, status, location,
           work_mode, source, url, salary, applied_at, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        owner,
        fields.company ?? '',
        fields.role ?? '',
        status,
        fields.location ?? '',
        fields.workMode ?? '',
        fields.source ?? '',
        fields.url ?? '',
        fields.salary ?? '',
        appliedAt,
        fields.notes ?? '',
        now,
        now,
      )
      .run()
    return c.json(
      {
        application: await findApplication(db, owner, id),
        reminders: await loadReminders(db, owner),
      },
      201,
    )
  })

  app.patch('/api/applications/:id', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    const parsed = parseApplication(body, true)
    if (!parsed.ok) return c.json({ error: parsed.error }, 400)
    const fields = parsed.value
    const id = c.req.param('id')
    const db = c.get('db')
    const owner = c.get('user').sub
    const current = await db
      .prepare(
        'SELECT applied_at FROM applications WHERE id = ? AND owner_sub = ?',
      )
      .bind(id, owner)
      .first<{ applied_at: number | null }>()
    if (!current) return c.json({ error: 'Application not found.' }, 404)
    // Marking an application as sent always carries a date.
    if (
      fields.status &&
      fields.status !== 'saved' &&
      !('appliedAt' in fields) &&
      current.applied_at === null
    )
      fields.appliedAt = todayUtc()
    const sets: string[] = []
    const values: (string | number | null)[] = []
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) continue
      sets.push(`${APPLICATION_COLUMNS[key as keyof ApplicationFields]} = ?`)
      values.push(value as string | number | null)
    }
    if (!sets.length) return c.json({ error: 'Nothing to save.' }, 400)
    const now = Date.now()
    await db
      .prepare(
        `UPDATE applications SET ${sets.join(', ')}, updated_at = ?
          WHERE id = ? AND owner_sub = ?`,
      )
      .bind(...values, now, id, owner)
      .run()
    return c.json({
      application: await findApplication(db, owner, id),
      reminders: await loadReminders(db, owner),
    })
  })

  app.delete('/api/applications/:id', async (c) => {
    const id = c.req.param('id')
    const db = c.get('db')
    const owner = c.get('user').sub
    const removed = await db
      .prepare(
        'DELETE FROM applications WHERE id = ? AND owner_sub = ? RETURNING id',
      )
      .bind(id, owner)
      .first()
    if (!removed) return c.json({ error: 'Application not found.' }, 404)
    await db
      .prepare('DELETE FROM entries WHERE application_id = ? AND owner_sub = ?')
      .bind(id, owner)
      .run()
    return c.json({ ok: true, reminders: await loadReminders(db, owner) })
  })

  app.get('/api/applications/:id/entries', async (c) => {
    const id = c.req.param('id')
    const db = c.get('db')
    const owner = c.get('user').sub
    if (!(await findApplication(db, owner, id)))
      return c.json({ error: 'Application not found.' }, 404)
    const result = await db
      .prepare(
        `SELECT ${entryColumns} FROM entries
          WHERE application_id = ? AND owner_sub = ?
          ORDER BY CASE WHEN scheduled_at IS NULL THEN 1 ELSE 0 END,
                   scheduled_at ASC, created_at DESC
          LIMIT 200`,
      )
      .bind(id, owner)
      .all<EntryRow>()
    return c.json({ entries: result.results.map(mapEntry) })
  })

  app.post('/api/applications/:id/entries', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    const parsed = parseEntry(body, false)
    if (!parsed.ok) return c.json({ error: parsed.error }, 400)
    const fields = parsed.value
    const id = c.req.param('id')
    const db = c.get('db')
    const owner = c.get('user').sub
    const application = await findApplication(db, owner, id)
    if (!application) return c.json({ error: 'Application not found.' }, 404)
    const now = Date.now()
    const entryId = crypto.randomUUID()
    const kind = fields.kind as EntryKind
    await db
      .prepare(
        `INSERT INTO entries (id, application_id, owner_sub, kind, title,
           scheduled_at, done, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        entryId,
        id,
        owner,
        kind,
        fields.title ?? '',
        fields.scheduledAt ?? null,
        0,
        fields.notes ?? '',
        now,
      )
      .run()
    const target = ADVANCE[kind]
    if (
      target &&
      PIPELINE[application.status] !== undefined &&
      PIPELINE[target] > PIPELINE[application.status]
    )
      await db
        .prepare(
          'UPDATE applications SET status = ?, updated_at = ? WHERE id = ? AND owner_sub = ?',
        )
        .bind(target, now, id, owner)
        .run()
    const row = await db
      .prepare(`SELECT ${entryColumns} FROM entries WHERE id = ? AND owner_sub = ?`)
      .bind(entryId, owner)
      .first<EntryRow>()
    return c.json(
      {
        entry: row ? mapEntry(row) : null,
        application: await findApplication(db, owner, id),
        reminders: await loadReminders(db, owner),
      },
      201,
    )
  })

  app.patch('/api/entries/:id', async (c) => {
    const body: unknown = await c.req.json().catch(() => null)
    const parsed = parseEntry(body, true)
    if (!parsed.ok) return c.json({ error: parsed.error }, 400)
    const fields = parsed.value
    const id = c.req.param('id')
    const db = c.get('db')
    const owner = c.get('user').sub
    const sets: string[] = []
    const values: (string | number | null)[] = []
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) continue
      sets.push(`${ENTRY_COLUMNS[key as keyof EntryFields]} = ?`)
      values.push(typeof value === 'boolean' ? Number(value) : value)
    }
    if (!sets.length) return c.json({ error: 'Nothing to save.' }, 400)
    const row = await db
      .prepare(
        `UPDATE entries SET ${sets.join(', ')}
          WHERE id = ? AND owner_sub = ?
          RETURNING ${entryColumns}`,
      )
      .bind(...values, id, owner)
      .first<EntryRow>()
    if (!row) return c.json({ error: 'Stage not found.' }, 404)
    const entry = mapEntry(row)
    return c.json({
      entry,
      application: await findApplication(db, owner, entry.applicationId),
      reminders: await loadReminders(db, owner),
    })
  })

  app.delete('/api/entries/:id', async (c) => {
    const id = c.req.param('id')
    const db = c.get('db')
    const owner = c.get('user').sub
    const row = await db
      .prepare(
        'DELETE FROM entries WHERE id = ? AND owner_sub = ? RETURNING application_id',
      )
      .bind(id, owner)
      .first<{ application_id: string }>()
    if (!row) return c.json({ error: 'Stage not found.' }, 404)
    return c.json({
      ok: true,
      application: await findApplication(db, owner, row.application_id),
      reminders: await loadReminders(db, owner),
    })
  })

  app.get('/api/reminders', async (c) =>
    c.json({ reminders: await loadReminders(c.get('db'), c.get('user').sub) }),
  )

  app.notFound((c) =>
    c.req.path === '/api' || c.req.path.startsWith('/api/')
      ? c.json({ error: 'Endpoint not found.' }, 404)
      : c.env.ASSETS.fetch(c.req.raw),
  )
  app.onError((_error, c) =>
    c.json({ error: 'Something went wrong. Please try again.' }, 500),
  )
  return app
}
