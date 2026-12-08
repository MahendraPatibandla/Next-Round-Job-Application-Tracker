export const STATUSES = [
  'saved',
  'applied',
  'screening',
  'interview',
  'offer',
  'rejected',
  'withdrawn',
] as const
export type Status = (typeof STATUSES)[number]

export const STATUS_LABEL: Record<Status, string> = {
  saved: 'Saved',
  applied: 'Applied',
  screening: 'Screening',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected',
  withdrawn: 'Withdrawn',
}

export const ACTIVE_STATUSES: Status[] = [
  'saved',
  'applied',
  'screening',
  'interview',
]
export const CLOSED_STATUSES: Status[] = ['rejected', 'withdrawn']

export const WORK_MODES = ['', 'remote', 'hybrid', 'onsite'] as const
export type WorkMode = (typeof WORK_MODES)[number]
export const WORK_MODE_LABEL: Record<WorkMode, string> = {
  '': 'Not set',
  remote: 'Remote',
  hybrid: 'Hybrid',
  onsite: 'On-site',
}

export const ENTRY_KINDS = [
  'applied',
  'screen',
  'interview',
  'task',
  'follow_up',
  'offer',
  'note',
] as const
export type EntryKind = (typeof ENTRY_KINDS)[number]
export const ENTRY_LABEL: Record<EntryKind, string> = {
  applied: 'Application',
  screen: 'Recruiter screen',
  interview: 'Interview',
  task: 'Take-home task',
  follow_up: 'Follow-up',
  offer: 'Offer',
  note: 'Note',
}

export const LIMITS = {
  company: 120,
  role: 140,
  location: 120,
  source: 80,
  url: 500,
  salary: 80,
  notes: 2000,
  entryTitle: 160,
  entryNotes: 1000,
} as const

/** A single job application, with counts derived on the server. */
export type Application = {
  id: string
  company: string
  role: string
  status: Status
  location: string
  workMode: WorkMode
  source: string
  url: string
  salary: string
  /** UTC midnight of the day the application was sent, or null. */
  appliedAt: number | null
  notes: string
  createdAt: number
  updatedAt: number
  /** Earliest open dated stage, used for the "next" badge. */
  nextAt: number | null
  openEntries: number
}

export type ApplicationInput = {
  company: string
  role: string
  status: Status
  location: string
  workMode: WorkMode
  source: string
  url: string
  salary: string
  appliedAt: number | null
  notes: string
}

/** An interview round, task, offer, note or follow-up reminder. */
export type Entry = {
  id: string
  applicationId: string
  kind: EntryKind
  title: string
  /** UTC midnight of a scheduled date, or null for undated notes. */
  scheduledAt: number | null
  done: boolean
  notes: string
  createdAt: number
}

export type EntryInput = {
  kind: EntryKind
  title: string
  scheduledAt: number | null
  notes: string
}

export type Reminder = {
  entryId: string
  applicationId: string
  kind: EntryKind
  title: string
  scheduledAt: number
  company: string
  role: string
  status: Status
}

export type Session = {
  user: { sub: string; name?: string; email?: string } | null
  mode: 'local' | 'freebuff' | 'setup'
  database: boolean
}
