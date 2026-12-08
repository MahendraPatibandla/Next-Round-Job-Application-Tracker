import { isDay } from '../shared/dates'
import {
  ENTRY_KINDS,
  LIMITS,
  STATUSES,
  WORK_MODES,
  type EntryKind,
  type Status,
  type WorkMode,
} from '../shared/types'

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string }
const fail = (error: string): Parsed<never> => ({ ok: false, error })

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function normalizeUrl(value: string): string | null {
  if (!value) return ''
  const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(value)
    ? value
    : `https://${value}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    if (!url.hostname.includes('.')) return null
    return url.toString()
  } catch {
    return null
  }
}

export type ApplicationFields = {
  company?: string
  role?: string
  status?: Status
  location?: string
  workMode?: WorkMode
  source?: string
  url?: string
  salary?: string
  notes?: string
  appliedAt?: number | null
}

const APPLICATION_KEYS = new Set([
  'company',
  'role',
  'status',
  'location',
  'workMode',
  'source',
  'url',
  'salary',
  'notes',
  'appliedAt',
])

const TEXT_FIELDS: Record<string, { max: number; required?: boolean }> = {
  company: { max: LIMITS.company, required: true },
  role: { max: LIMITS.role, required: true },
  location: { max: LIMITS.location },
  source: { max: LIMITS.source },
  salary: { max: LIMITS.salary },
  notes: { max: LIMITS.notes },
}

export function parseApplication(
  body: unknown,
  partial: boolean,
): Parsed<ApplicationFields> {
  if (!isRecord(body)) return fail('Send a valid application.')
  const keys = Object.keys(body)
  if (!keys.length)
    return fail(partial ? 'Nothing to save.' : 'Add a company and a role.')
  if (keys.some((key) => !APPLICATION_KEYS.has(key)))
    return fail('Unexpected field in the request.')
  const fields: ApplicationFields = {}
  for (const key of keys) {
    const raw = body[key]
    const text = TEXT_FIELDS[key]
    if (text) {
      if (typeof raw !== 'string') return fail('Some of those details look invalid.')
      const value = raw.trim()
      if (text.required && !value)
        return fail(`Add a ${key === 'role' ? 'role' : 'company'}.`)
      if (value.length > text.max)
        return fail(`Keep the ${key} under ${text.max} characters.`)
      ;(fields as Record<string, unknown>)[key] = value
      continue
    }
    if (key === 'url') {
      if (typeof raw !== 'string') return fail('Add a valid job link.')
      const value = raw.trim()
      if (value.length > LIMITS.url) return fail('That job link is too long.')
      const url = normalizeUrl(value)
      if (url === null)
        return fail('Add a job link that starts with http:// or https://.')
      fields.url = url
      continue
    }
    if (key === 'status') {
      if (typeof raw !== 'string' || !(STATUSES as readonly string[]).includes(raw))
        return fail('Choose a valid status.')
      fields.status = raw as Status
      continue
    }
    if (key === 'workMode') {
      if (
        typeof raw !== 'string' ||
        !(WORK_MODES as readonly string[]).includes(raw)
      )
        return fail('Choose a valid work mode.')
      fields.workMode = raw as WorkMode
      continue
    }
    if (key === 'appliedAt') {
      if (raw === null) {
        fields.appliedAt = null
        continue
      }
      if (!isDay(raw)) return fail('Pick a valid application date.')
      fields.appliedAt = raw
      continue
    }
  }
  if (!partial) {
    if (!fields.company) return fail('Add a company.')
    if (!fields.role) return fail('Add a role.')
  }
  return { ok: true, value: fields }
}

export type EntryFields = {
  kind?: EntryKind
  title?: string
  scheduledAt?: number | null
  notes?: string
  done?: boolean
}

const ENTRY_KEYS = new Set(['kind', 'title', 'scheduledAt', 'notes', 'done'])

export function parseEntry(body: unknown, partial: boolean): Parsed<EntryFields> {
  if (!isRecord(body)) return fail('Send a valid stage.')
  const keys = Object.keys(body)
  if (!keys.length) return fail('Nothing to save.')
  if (keys.some((key) => !ENTRY_KEYS.has(key)))
    return fail('Unexpected field in the request.')
  const fields: EntryFields = {}
  for (const key of keys) {
    const raw = body[key]
    if (key === 'kind') {
      if (
        typeof raw !== 'string' ||
        !(ENTRY_KINDS as readonly string[]).includes(raw)
      )
        return fail('Choose a valid stage type.')
      fields.kind = raw as EntryKind
      continue
    }
    if (key === 'title') {
      if (typeof raw !== 'string') return fail('Give this stage a title.')
      const title = raw.trim()
      if (!title) return fail('Give this stage a title.')
      if (title.length > LIMITS.entryTitle)
        return fail(`Keep the title under ${LIMITS.entryTitle} characters.`)
      fields.title = title
      continue
    }
    if (key === 'scheduledAt') {
      if (raw === null) {
        fields.scheduledAt = null
        continue
      }
      if (!isDay(raw)) return fail('Pick a valid date.')
      fields.scheduledAt = raw
      continue
    }
    if (key === 'notes') {
      if (typeof raw !== 'string') return fail('Some of those details look invalid.')
      const notes = raw.trim()
      if (notes.length > LIMITS.entryNotes)
        return fail(`Keep notes under ${LIMITS.entryNotes} characters.`)
      fields.notes = notes
      continue
    }
    if (key === 'done') {
      if (typeof raw !== 'boolean') return fail('Send done as true or false.')
      fields.done = raw
      continue
    }
  }
  if (!partial) {
    if (!fields.kind) return fail('Choose a stage type.')
    if (!fields.title) return fail('Give this stage a title.')
  }
  return { ok: true, value: fields }
}
