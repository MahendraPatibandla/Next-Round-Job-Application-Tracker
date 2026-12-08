import { afterAll, beforeAll, expect, test } from 'bun:test'
import { Miniflare } from 'miniflare'
import { DAY, todayUtc } from '../src/shared/dates'
import type { Application, Entry, Reminder } from '../src/shared/types'
import { createApp } from '../src/worker/app'
import { currentUser, type Env } from '../src/worker/auth'

const runtime = new Miniflare({
  workers: [
    {
      config: {
        name: 'test-db',
        compatibilityDate: '2026-11-11',
        manifest: {
          mainModule: 'index.js',
          modules: {
            'index.js': {
              type: 'esm',
              contents:
                'export default { fetch() { return new Response("test") } }',
            },
          },
        },
        env: { DB: { type: 'd1', name: 'tracker-test' } },
      },
    },
  ],
  port: 0,
})
let env: Env
beforeAll(async () => {
  const db = await runtime.getD1Database('DB')
  env = {
    DB: db as unknown as D1Database,
    APP_ORIGIN: 'https://app.example.test',
    ASSETS: {
      fetch: async () => new Response('public page'),
    } as unknown as Fetcher,
  }
}, 20_000)
afterAll(() => runtime.dispose())

// This identity seam exists only in the app factory. The Worker entrypoint
// never reads these test headers and always calls the real auth SDK.
const app = createApp(async (request) => {
  const sub = request.headers.get('test-user')
  return sub ? { sub } : null
})
const call = (
  path: string,
  user?: string,
  method = 'GET',
  body?: unknown,
  origin = env.APP_ORIGIN!,
) =>
  app.request(
    `https://app.example.test${path}`,
    {
      method,
      headers: {
        ...(user ? { 'test-user': user } : {}),
        Origin: origin,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  )

const create = async (user: string, body: Record<string, unknown> = {}) => {
  const response = await call('/api/applications', user, 'POST', {
    company: 'Northwind',
    role: 'Designer',
    ...body,
  })
  expect(response.status).toBe(201)
  return (await response.json()) as {
    application: Application
    reminders: Reminder[]
  }
}

test('unauthenticated data routes refuse access and public assets remain public', async () => {
  for (const [path, method] of [
    ['/api/applications', 'GET'],
    ['/api/applications', 'POST'],
    ['/api/applications/absent', 'PATCH'],
    ['/api/applications/absent', 'DELETE'],
    ['/api/applications/absent/entries', 'GET'],
    ['/api/applications/absent/entries', 'POST'],
    ['/api/entries/absent', 'PATCH'],
    ['/api/entries/absent', 'DELETE'],
    ['/api/reminders', 'GET'],
  ]) {
    const response = await call(path!, undefined, method)
    expect(response.status).toBe(401)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
  }
  expect(await (await call('/')).text()).toBe('public page')
  expect((await call('/api/health')).status).toBe(200)
  const session = await call('/api/session')
  expect(await session.json()).toMatchObject({ user: null })
})

test('applications are created, edited, filtered by owner and deleted', async () => {
  const { application } = await create('alice', {
    role: '  Product designer  ',
    status: 'applied',
    location: 'Berlin',
    workMode: 'hybrid',
    url: 'boards.greenhouse.io/acme/1',
    notes: 'Referred by Sam',
  })
  expect(application.role).toBe('Product designer')
  expect(application.status).toBe('applied')
  expect(application.appliedAt).toBe(todayUtc())
  expect(application.url).toBe('https://boards.greenhouse.io/acme/1')
  expect(application.openEntries).toBe(0)

  const mine = (await (await call('/api/applications', 'alice')).json()) as {
    applications: Application[]
  }
  expect(mine.applications).toHaveLength(1)

  const theirs = (await (await call('/api/applications', 'bob')).json()) as {
    applications: Application[]
  }
  expect(theirs.applications).toHaveLength(0)

  const patched = await call(
    `/api/applications/${application.id}`,
    'bob',
    'PATCH',
    { status: 'offer' },
  )
  expect(patched.status).toBe(404)

  const updated = await call(
    `/api/applications/${application.id}`,
    'alice',
    'PATCH',
    { status: 'interview', salary: '€80k' },
  )
  expect(updated.status).toBe(200)
  expect(((await updated.json()) as { application: Application }).application)
    .toMatchObject({ status: 'interview', salary: '€80k' })

  expect(
    (await call(`/api/applications/${application.id}`, 'bob', 'DELETE')).status,
  ).toBe(404)
  expect(
    (await call(`/api/applications/${application.id}`, 'alice', 'DELETE'))
      .status,
  ).toBe(200)
  expect(
    (
      (await (await call('/api/applications', 'alice')).json()) as {
        applications: Application[]
      }
    ).applications,
  ).toHaveLength(0)
})

test('stages move the status forward and surface as reminders', async () => {
  const { application } = await create('carol', {
    company: 'Contoso',
    role: 'Engineer',
  })
  expect(application.status).toBe('saved')
  expect(application.appliedAt).toBeNull()

  const soon = todayUtc() + 3 * DAY
  const created = await call(
    `/api/applications/${application.id}/entries`,
    'carol',
    'POST',
    { kind: 'interview', title: 'Round 1', scheduledAt: soon },
  )
  expect(created.status).toBe(201)
  const body = (await created.json()) as {
    entry: Entry
    application: Application
    reminders: Reminder[]
  }
  expect(body.entry.title).toBe('Round 1')
  expect(body.application.status).toBe('interview')
  expect(body.application.nextAt).toBe(soon)
  expect(body.application.openEntries).toBe(1)
  expect(body.reminders).toHaveLength(1)
  expect(body.reminders[0]).toMatchObject({
    entryId: body.entry.id,
    applicationId: application.id,
    company: 'Contoso',
    scheduledAt: soon,
  })

  const list = (await (
    await call(`/api/applications/${application.id}/entries`, 'carol')
  ).json()) as { entries: Entry[] }
  expect(list.entries).toHaveLength(1)

  expect(
    (
      await call(
        `/api/applications/${application.id}/entries`,
        'bob',
        'POST',
        { kind: 'note', title: 'Hijack' },
      )
    ).status,
  ).toBe(404)
  expect(
    (
      await call(`/api/applications/${application.id}/entries`, 'bob')
    ).status,
  ).toBe(404)

  const doneEntry = await call(`/api/entries/${body.entry.id}`, 'carol', 'PATCH', {
    done: true,
  })
  const doneBody = (await doneEntry.json()) as {
    entry: Entry
    application: Application
    reminders: Reminder[]
  }
  expect(doneBody.entry.done).toBe(true)
  expect(doneBody.reminders).toHaveLength(0)
  expect(doneBody.application.openEntries).toBe(0)
  expect(doneBody.application.nextAt).toBeNull()

  // Closed applications stop raising reminders.
  const closed = (await (
    await call(
      `/api/applications/${application.id}`,
      'carol',
      'PATCH',
      { status: 'rejected' },
    )
  ).json()) as { application: Application; reminders: Reminder[] }
  expect(closed.reminders).toHaveLength(0)
})

test('deleting an application removes its stages', async () => {
  const { application } = await create('dave', { company: 'Initech' })
  const created = await call(
    `/api/applications/${application.id}/entries`,
    'dave',
    'POST',
    { kind: 'follow_up', title: 'Nudge recruiter', scheduledAt: todayUtc() },
  )
  const entry = ((await created.json()) as { entry: Entry }).entry
  expect(
    (await call(`/api/applications/${application.id}`, 'dave', 'DELETE')).status,
  ).toBe(200)
  expect((await call(`/api/entries/${entry.id}`, 'dave', 'PATCH', { done: true }))
    .status).toBe(404)
})

test('rejects foreign origins, spoofed owners, unknown fields and invalid input', async () => {
  expect(
    (
      await call(
        '/api/applications',
        'alice',
        'POST',
        { company: 'Bad', role: 'Actor' },
        'https://foreign.example',
      )
    ).status,
  ).toBe(403)
  expect(
    (
      await app.request(
        'https://app.example.test/api/applications',
        {
          method: 'POST',
          headers: {
            'test-user': 'alice',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ company: 'No', role: 'Origin' }),
        },
        env,
      )
    ).status,
  ).toBe(403)

  for (const body of [
    { company: ' ', role: 'Missing company' },
    { company: 'Missing role', role: '   ' },
    { company: 'X', role: 'Y', status: 'hired' },
    { company: 'X', role: 'Y', workMode: 'space' },
    { company: 'X', role: 'Y', url: 'javascript:alert(1)' },
    { company: 'X', role: 'Y', owner_sub: 'bob' },
    { company: 'X'.repeat(121), role: 'Y' },
    { company: 'X', role: 'Y', notes: 'x'.repeat(2001) },
    { company: 'X', role: 'Y', appliedAt: 12 },
    [],
    null,
  ]) {
    expect((await call('/api/applications', 'alice', 'POST', body)).status).toBe(
      400,
    )
  }
  expect(
    (
      await call('/api/applications', 'alice', 'POST', {
        company: 'X',
        role: 'Y',
        notes: 'x'.repeat(40_000),
      })
    ).status,
  ).toBe(413)

  const { application } = await create('erin', { company: 'Umbrella' })
  for (const body of [
    { kind: 'party', title: 'Unknown kind' },
    { kind: 'note', title: '   ' },
    { kind: 'note', title: 'x'.repeat(161) },
    { kind: 'note', title: 'Bad date', scheduledAt: 42 },
    { kind: 'note', title: 'Extra', owner_sub: 'bob' },
  ]) {
    expect(
      (
        await call(
          `/api/applications/${application.id}/entries`,
          'erin',
          'POST',
          body,
        )
      ).status,
    ).toBe(400)
  }
  expect(
    (await call(`/api/applications/${application.id}`, 'erin', 'PATCH', {}))
      .status,
  ).toBe(400)
})

test('missing database reports setup and local preview identity never activates on hosted origins', async () => {
  const noDb = await app.request(
    'https://app.example.test/api/applications',
    { headers: { 'test-user': 'alice' } },
    { ...env, DB: undefined },
  )
  expect(noDb.status).toBe(503)
  expect(
    await currentUser(new Request('https://app.example.test/'), {} as Env),
  ).toBeNull()
  expect(
    await currentUser(new Request('http://localhost:5000/'), {
      APP_ORIGIN: 'https://app.example.test',
    } as Env),
  ).toBeNull()
  expect(
    await currentUser(new Request('http://localhost:5000/'), {} as Env),
  ).toMatchObject({ sub: 'local-preview' })
})
