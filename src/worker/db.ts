import type {
  Application,
  Entry,
  EntryKind,
  Status,
  WorkMode,
} from '../shared/types'

const schema = [
  `CREATE TABLE IF NOT EXISTS applications (
    id TEXT PRIMARY KEY,
    owner_sub TEXT NOT NULL,
    company TEXT NOT NULL,
    role TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'saved',
    location TEXT NOT NULL DEFAULT '',
    work_mode TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    salary TEXT NOT NULL DEFAULT '',
    applied_at INTEGER,
    notes TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS applications_owner_updated ON applications(owner_sub, updated_at DESC, id DESC)`,
  `CREATE TABLE IF NOT EXISTS entries (
    id TEXT PRIMARY KEY,
    application_id TEXT NOT NULL,
    owner_sub TEXT NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    scheduled_at INTEGER,
    done INTEGER NOT NULL DEFAULT 0,
    notes TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS entries_owner_scheduled ON entries(owner_sub, scheduled_at)`,
  `CREATE INDEX IF NOT EXISTS entries_application ON entries(application_id, created_at)`,
]

const ready = new WeakMap<D1Database, Promise<void>>()
export function ensureSchema(db: D1Database): Promise<void> {
  let pending = ready.get(db)
  if (!pending) {
    pending = db
      .batch(schema.map((sql) => db.prepare(sql)))
      .then(() => undefined)
      .catch((error) => {
        ready.delete(db)
        throw error
      })
    ready.set(db, pending)
  }
  return pending
}

/** Shared projection so every application response carries the same counts. */
export const applicationSelect = `SELECT a.id, a.company, a.role, a.status, a.location,
    a.work_mode, a.source, a.url, a.salary, a.applied_at, a.notes, a.created_at,
    a.updated_at,
    (SELECT MIN(e.scheduled_at) FROM entries e
      WHERE e.application_id = a.id AND e.done = 0 AND e.scheduled_at IS NOT NULL) AS next_at,
    (SELECT COUNT(*) FROM entries e
      WHERE e.application_id = a.id AND e.done = 0) AS open_entries
  FROM applications a`

export type ApplicationRow = {
  id: string
  company: string
  role: string
  status: string
  location: string
  work_mode: string
  source: string
  url: string
  salary: string
  applied_at: number | null
  notes: string
  created_at: number
  updated_at: number
  next_at: number | null
  open_entries: number
}

export const mapApplication = (row: ApplicationRow): Application => ({
  id: row.id,
  company: row.company,
  role: row.role,
  status: row.status as Status,
  location: row.location,
  workMode: row.work_mode as WorkMode,
  source: row.source,
  url: row.url,
  salary: row.salary,
  appliedAt: row.applied_at,
  notes: row.notes,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  nextAt: row.next_at ?? null,
  openEntries: row.open_entries ?? 0,
})

export const entryColumns =
  'id, application_id, kind, title, scheduled_at, done, notes, created_at'

export type EntryRow = {
  id: string
  application_id: string
  kind: string
  title: string
  scheduled_at: number | null
  done: number
  notes: string
  created_at: number
}

export const mapEntry = (row: EntryRow): Entry => ({
  id: row.id,
  applicationId: row.application_id,
  kind: row.kind as EntryKind,
  title: row.title,
  scheduledAt: row.scheduled_at,
  done: Boolean(row.done),
  notes: row.notes,
  createdAt: row.created_at,
})
