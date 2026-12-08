import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ACTIVE_STATUSES,
  CLOSED_STATUSES,
  ENTRY_KINDS,
  ENTRY_LABEL,
  LIMITS,
  STATUSES,
  STATUS_LABEL,
  WORK_MODES,
  WORK_MODE_LABEL,
  type Application,
  type ApplicationInput,
  type Entry,
  type EntryKind,
  type Reminder,
  type Session,
  type Status,
  type WorkMode,
} from '../shared/types'
import {
  daysUntil,
  formatDay,
  parseDayValue,
  shortWhen,
  toDayValue,
  todayUtc,
} from '../shared/dates'
import './style.css'

const JSON_HEADERS = { 'Content-Type': 'application/json' }

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  const body = (await response.json().catch(() => {
    throw new Error('Could not reach your tracker. Please try again.')
  })) as T & { error?: string }
  if (!response.ok)
    throw new Error(body.error || 'The request failed. Please try again.')
  return body
}

const message = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

const sortEntries = (list: Entry[]) =>
  [...list].sort((a, b) => {
    const left = a.scheduledAt ?? Number.POSITIVE_INFINITY
    const right = b.scheduledAt ?? Number.POSITIVE_INFINITY
    if (left !== right) return left < right ? -1 : 1
    return b.createdAt - a.createdAt
  })

const sortApps = (list: Application[]) =>
  [...list].sort((a, b) => b.updatedAt - a.updatedAt)

const toneFor = (ms: number) => {
  const days = daysUntil(ms)
  return days < 0 ? 'late' : days === 0 ? 'today' : 'soon'
}

type Filter = 'all' | 'active' | 'interview' | 'offer' | 'closed'

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'active', label: 'Active' },
  { id: 'interview', label: 'Interviewing' },
  { id: 'offer', label: 'Offers' },
  { id: 'closed', label: 'Closed' },
]

function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [apps, setApps] = useState<Application[]>([])
  const [reminders, setReminders] = useState<Reminder[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [entries, setEntries] = useState<Entry[]>([])
  const [loadingEntries, setLoadingEntries] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [dialog, setDialog] = useState<{
    open: boolean
    editing: Application | null
  }>({ open: false, editing: null })
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const current = await request<Session>('/api/session')
        if (!live) return
        setSession(current)
        if (current.user && current.database) {
          const [list, due] = await Promise.all([
            request<{ applications: Application[] }>('/api/applications'),
            request<{ reminders: Reminder[] }>('/api/reminders'),
          ])
          if (!live) return
          setApps(list.applications)
          setReminders(due.reminders)
          setSelectedId(list.applications[0]?.id ?? null)
        }
      } catch (e) {
        if (live)
          setError(message(e, 'Could not load your applications.'))
      } finally {
        if (live) setLoaded(true)
      }
    })()
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (!selectedId) {
      setEntries([])
      return
    }
    let live = true
    setLoadingEntries(true)
    void (async () => {
      try {
        const result = await request<{ entries: Entry[] }>(
          `/api/applications/${selectedId}/entries`,
        )
        if (live) setEntries(result.entries)
      } catch (e) {
        if (live) setError(message(e, 'Could not load this timeline.'))
      } finally {
        if (live) setLoadingEntries(false)
      }
    })()
    return () => {
      live = false
    }
  }, [selectedId])

  const enabled = Boolean(loaded && session?.user && session.database)
  const selected = apps.find((app) => app.id === selectedId) ?? null

  function applyApp(next: Application) {
    setApps((previous) =>
      sortApps(
        previous.some((app) => app.id === next.id)
          ? previous.map((app) => (app.id === next.id ? next : app))
          : [next, ...previous],
      ),
    )
  }

  async function saveApplication(input: ApplicationInput) {
    const editing = dialog.editing
    const result = await request<{
      application: Application
      reminders: Reminder[]
    }>(
      editing ? `/api/applications/${editing.id}` : '/api/applications',
      {
        method: editing ? 'PATCH' : 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(input),
      },
    )
    applyApp(result.application)
    setReminders(result.reminders)
    setSelectedId(result.application.id)
    setConfirmDelete(false)
    setDialog({ open: false, editing: null })
  }

  async function changeStatus(app: Application, status: Status) {
    if (app.status === status) return
    setError('')
    try {
      const result = await request<{
        application: Application
        reminders: Reminder[]
      }>(`/api/applications/${app.id}`, {
        method: 'PATCH',
        headers: JSON_HEADERS,
        body: JSON.stringify({ status }),
      })
      applyApp(result.application)
      setReminders(result.reminders)
    } catch (e) {
      setError(message(e, 'Could not update that status.'))
    }
  }

  async function removeApplication(app: Application) {
    setError('')
    try {
      const result = await request<{ reminders: Reminder[] }>(
        `/api/applications/${app.id}`,
        { method: 'DELETE' },
      )
      const remaining = apps.filter((item) => item.id !== app.id)
      setApps(remaining)
      setReminders(result.reminders)
      setConfirmDelete(false)
      if (selectedId === app.id) setSelectedId(remaining[0]?.id ?? null)
    } catch (e) {
      setError(message(e, 'Could not delete that application.'))
    }
  }

  async function addEntry(input: {
    kind: EntryKind
    title: string
    scheduledAt: number | null
  }) {
    if (!selected) return
    const result = await request<{
      entry: Entry
      application: Application
      reminders: Reminder[]
    }>(`/api/applications/${selected.id}/entries`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(input),
    })
    setEntries((previous) => sortEntries([...previous, result.entry]))
    applyApp(result.application)
    setReminders(result.reminders)
  }

  async function toggleEntry(entry: Entry) {
    setError('')
    try {
      const result = await request<{
        entry: Entry
        application: Application
        reminders: Reminder[]
      }>(`/api/entries/${entry.id}`, {
        method: 'PATCH',
        headers: JSON_HEADERS,
        body: JSON.stringify({ done: !entry.done }),
      })
      setEntries((previous) =>
        previous.map((item) => (item.id === result.entry.id ? result.entry : item)),
      )
      applyApp(result.application)
      setReminders(result.reminders)
    } catch (e) {
      setError(message(e, 'Could not update that stage.'))
    }
  }

  async function deleteEntry(entry: Entry) {
    setError('')
    try {
      const result = await request<{
        application: Application
        reminders: Reminder[]
      }>(`/api/entries/${entry.id}`, { method: 'DELETE' })
      setEntries((previous) => previous.filter((item) => item.id !== entry.id))
      applyApp(result.application)
      setReminders(result.reminders)
    } catch (e) {
      setError(message(e, 'Could not delete that stage.'))
    }
  }

  async function completeReminder(reminder: Reminder) {
    setError('')
    try {
      const result = await request<{
        entry: Entry
        application: Application
        reminders: Reminder[]
      }>(`/api/entries/${reminder.entryId}`, {
        method: 'PATCH',
        headers: JSON_HEADERS,
        body: JSON.stringify({ done: true }),
      })
      setReminders(result.reminders)
      applyApp(result.application)
      setEntries((previous) =>
        previous.map((item) => (item.id === result.entry.id ? result.entry : item)),
      )
    } catch (e) {
      setError(message(e, 'Could not complete that reminder.'))
    }
  }

  async function remindInAWeek(app: Application) {
    if (!selected || selected.id !== app.id) return
    setError('')
    try {
      await addEntry({
        kind: 'follow_up',
        title: 'Follow up',
        scheduledAt: todayUtc() + 7 * 86_400_000,
      })
    } catch (e) {
      setError(message(e, 'Could not add that reminder.'))
    }
  }

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return apps.filter((app) => {
      if (filter === 'active' && !ACTIVE_STATUSES.includes(app.status))
        return false
      if (filter === 'interview' && app.status !== 'interview') return false
      if (filter === 'offer' && app.status !== 'offer') return false
      if (filter === 'closed' && !CLOSED_STATUSES.includes(app.status))
        return false
      if (!needle) return true
      return `${app.company} ${app.role} ${app.location} ${app.source} ${app.notes}`
        .toLowerCase()
        .includes(needle)
    })
  }, [apps, filter, query])

  const active = apps.filter((app) => ACTIVE_STATUSES.includes(app.status)).length
  const interviewing = apps.filter((app) => app.status === 'interview').length
  const offers = apps.filter((app) => app.status === 'offer').length
  const overdue = reminders.filter(
    (reminder) => daysUntil(reminder.scheduledAt) < 0,
  ).length

  return (
    <div className="shell">
      <TopBar session={session} />
      {error && (
        <p className="error banner" role="alert">
          <span>{error}</span>
          <button
            className="icon"
            onClick={() => setError('')}
            aria-label="Dismiss"
          >
            ×
          </button>
        </p>
      )}
      {!enabled ? (
        <Landing session={session} loaded={loaded} />
      ) : (
        <>
          <section className="hero">
            <div className="hero-copy">
              <span className="eyebrow">Job application tracker</span>
              <h1>
                Every application,
                <br />
                <em>nothing forgotten.</em>
              </h1>
              <p>
                Where each application stands, every interview round, and the
                follow-ups you owe someone next.
                {apps.length
                  ? ` ${apps.length} ${apps.length === 1 ? 'application' : 'applications'} on file.`
                  : ''}
              </p>
              <div className="hero-actions">
                <button onClick={() => setDialog({ open: true, editing: null })}>
                  + New application
                </button>
              </div>
            </div>
            <dl className="stats">
              <div className="stat">
                <dt>Active</dt>
                <dd>{active}</dd>
              </div>
              <div className="stat">
                <dt>Interviewing</dt>
                <dd>{interviewing}</dd>
              </div>
              <div className="stat">
                <dt>Offers</dt>
                <dd>{offers}</dd>
              </div>
              <div className={`stat ${overdue ? 'warn' : ''}`}>
                <dt>Overdue</dt>
                <dd>{overdue}</dd>
              </div>
            </dl>
          </section>

          {apps.length > 0 && (
            <section className="reminders" aria-labelledby="up-next">
              <div className="section-head">
                <h2 id="up-next">Up next</h2>
                <span className="section-note">
                  {reminders.length
                    ? `${reminders.length} open`
                    : 'All clear'}
                </span>
              </div>
              {reminders.length ? (
                <ul className="reminder-row">
                  {reminders.map((reminder) => (
                    <ReminderCard
                      key={reminder.entryId}
                      reminder={reminder}
                      onOpen={() => setSelectedId(reminder.applicationId)}
                      onDone={completeReminder}
                    />
                  ))}
                </ul>
              ) : (
                <p className="section-empty">
                  Nothing scheduled. Open an application and add an interview
                  or follow-up date and it will appear here.
                </p>
              )}
            </section>
          )}

          <div className="panes" data-detail={selected ? 'true' : 'false'}>
            <section className="pane list-pane" aria-label="Applications">
              <div className="toolbar">
                <label className="search">
                  <span className="sr-only">Search applications</span>
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search company, role, notes…"
                  />
                </label>
                <div className="filters">
                  {FILTERS.map((option) => (
                    <button
                      key={option.id}
                      className="filter"
                      aria-pressed={filter === option.id}
                      onClick={() => setFilter(option.id)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="list-scroll">
                {!filtered.length ? (
                  <div className="empty-list">
                    <p>{apps.length ? 'Nothing matches that.' : 'No applications yet.'}</p>
                    {!apps.length && (
                      <button
                        className="ghost"
                        onClick={() => setDialog({ open: true, editing: null })}
                      >
                        Add your first application
                      </button>
                    )}
                  </div>
                ) : (
                  <ul className="app-list">
                    {filtered.map((app) => (
                      <li key={app.id}>
                        <button
                          className={`app-card ${app.id === selectedId ? 'active' : ''}`}
                          onClick={() => {
                            setSelectedId(app.id)
                            setConfirmDelete(false)
                          }}
                        >
                          <span className="app-top">
                            <span className="app-company">{app.company}</span>
                            <span className={`pill s-${app.status}`}>
                              {STATUS_LABEL[app.status]}
                            </span>
                          </span>
                          <span className="app-role">{app.role}</span>
                          <span className="app-meta">
                            {app.location && <span>{app.location}</span>}
                            {app.appliedAt !== null && (
                              <span>Applied {formatDay(app.appliedAt)}</span>
                            )}
                            {app.openEntries > 0 && (
                              <span>
                                {app.openEntries} open{' '}
                                {app.openEntries === 1 ? 'stage' : 'stages'}
                              </span>
                            )}
                          </span>
                          {app.nextAt !== null && (
                            <span className={`app-next ${toneFor(app.nextAt)}`}>
                              Next: {shortWhen(app.nextAt)}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </section>

            <section className="pane detail-pane" aria-label="Application detail">
              {!selected ? (
                <div className="empty-detail">
                  <span aria-hidden="true">◷</span>
                  <h2>Pick an application</h2>
                  <p>
                    Select one on the left to see its stages, notes and what is
                    due next.
                  </p>
                </div>
              ) : (
                <article className="detail">
                  <button
                    className="quiet back"
                    onClick={() => setSelectedId(null)}
                  >
                    ← All applications
                  </button>
                  <header className="detail-head">
                    <div>
                      <p className="detail-kicker">
                        {STATUS_LABEL[selected.status]}
                        {selected.appliedAt !== null
                          ? ` · applied ${formatDay(selected.appliedAt)}`
                          : ''}
                      </p>
                      <h2>{selected.role}</h2>
                      <p className="detail-company">
                        {selected.company}
                        {selected.location ? ` · ${selected.location}` : ''}
                      </p>
                    </div>
                    <div className="detail-actions">
                      <button
                        className="ghost"
                        onClick={() =>
                          setDialog({ open: true, editing: selected })
                        }
                      >
                        Edit
                      </button>
                      <button
                        className="ghost danger"
                        onClick={() => setConfirmDelete(true)}
                      >
                        Delete
                      </button>
                    </div>
                  </header>

                  {confirmDelete && (
                    <div className="confirm" role="alertdialog" aria-label="Confirm delete">
                      <p>
                        Delete <strong>{selected.role}</strong> at{' '}
                        {selected.company} and all of its stages?
                      </p>
                      <div className="confirm-actions">
                        <button
                          className="quiet"
                          onClick={() => setConfirmDelete(false)}
                        >
                          Cancel
                        </button>
                        <button
                          className="danger"
                          onClick={() => void removeApplication(selected)}
                        >
                          Delete application
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="pipeline" role="group" aria-label="Status">
                    {STATUSES.map((status) => (
                      <button
                        key={status}
                        className={`pipe s-${status}`}
                        aria-pressed={selected.status === status}
                        onClick={() => void changeStatus(selected, status)}
                      >
                        {STATUS_LABEL[status]}
                      </button>
                    ))}
                  </div>

                  <dl className="facts">
                    <div className="fact">
                      <dt>Applied</dt>
                      <dd>
                        {selected.appliedAt !== null
                          ? formatDay(selected.appliedAt, true)
                          : '—'}
                      </dd>
                    </div>
                    <div className="fact">
                      <dt>Next follow-up</dt>
                      <dd>
                        {selected.nextAt !== null ? (
                          <span className={toneFor(selected.nextAt)}>
                            {shortWhen(selected.nextAt)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </dd>
                    </div>
                    <div className="fact">
                      <dt>Work mode</dt>
                      <dd>{WORK_MODE_LABEL[selected.workMode] || '—'}</dd>
                    </div>
                    <div className="fact">
                      <dt>Salary</dt>
                      <dd>{selected.salary || '—'}</dd>
                    </div>
                    <div className="fact">
                      <dt>Source</dt>
                      <dd>{selected.source || '—'}</dd>
                    </div>
                    <div className="fact">
                      <dt>Posting</dt>
                      <dd>
                        {selected.url.startsWith('http') ? (
                          <a
                            href={selected.url}
                            target="_blank"
                            rel="noreferrer noopener"
                          >
                            Open link ↗
                          </a>
                        ) : (
                          '—'
                        )}
                      </dd>
                    </div>
                  </dl>

                  {selected.notes && (
                    <div className="notes">
                      <h3>Notes</h3>
                      <p>{selected.notes}</p>
                    </div>
                  )}

                  <div className="timeline">
                    <div className="section-head">
                      <h3>Stages &amp; follow-ups</h3>
                      <span className="section-note">{entries.length}</span>
                    </div>
                    <AddEntry onAdd={addEntry} onRemind={() => void remindInAWeek(selected)} />
                    {loadingEntries ? (
                      <p className="section-empty">Loading timeline…</p>
                    ) : entries.length ? (
                      <ul className="entry-list">
                        {entries.map((entry) => (
                          <li
                            key={entry.id}
                            className={`entry ${entry.done ? 'done' : ''}`}
                          >
                            <input
                              type="checkbox"
                              className="entry-check"
                              checked={entry.done}
                              onChange={() => void toggleEntry(entry)}
                              aria-label={`Mark ${entry.title} ${
                                entry.done ? 'not done' : 'done'
                              }`}
                            />
                            <div className="entry-body">
                              <p className="entry-title">{entry.title}</p>
                              <p className="entry-meta">
                                <span className={`kind k-${entry.kind}`}>
                                  {ENTRY_LABEL[entry.kind]}
                                </span>
                                {entry.scheduledAt !== null && (
                                  <time dateTime={toDayValue(entry.scheduledAt)}>
                                    {formatDay(entry.scheduledAt, true)}
                                  </time>
                                )}
                                {entry.done && <span>Completed</span>}
                              </p>
                              {entry.notes && (
                                <p className="entry-notes">{entry.notes}</p>
                              )}
                            </div>
                            <button
                              className="icon"
                              onClick={() => void deleteEntry(entry)}
                              aria-label={`Delete ${entry.title}`}
                            >
                              ×
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="section-empty">
                        No stages logged yet. Add the interview rounds and
                        follow-up dates so they do not slip.
                      </p>
                    )}
                  </div>
                </article>
              )}
            </section>
          </div>
        </>
      )}

      {dialog.open && (
        <ApplicationDialog
          initial={dialog.editing}
          onClose={() => setDialog({ open: false, editing: null })}
          onSubmit={saveApplication}
        />
      )}
    </div>
  )
}

function TopBar({ session }: { session: Session | null }) {
  return (
    <header className="topbar">
      <span className="wordmark">
        <span className="dot" aria-hidden="true" />
        Next Round
      </span>
      <div className="account">
        {session?.mode === 'local' ? (
          <span className="badge">Local preview</span>
        ) : session?.user ? (
          <>
            <span className="who">
              {session.user.name || session.user.email || 'Signed in'}
            </span>
            <form method="post" action="/auth/freebuff/signout">
              <button className="quiet">Sign out</button>
            </form>
          </>
        ) : null}
      </div>
    </header>
  )
}

function Landing({
  session,
  loaded,
}: {
  session: Session | null
  loaded: boolean
}) {
  return (
    <section className="landing">
      <div className="landing-copy">
        <span className="eyebrow">Job application tracker</span>
        <h1>
          Every application,
          <br />
          <em>nothing forgotten.</em>
        </h1>
        <p>
          Keep your search in one place: where you applied, how far each round
          went, who went quiet, and what you owe someone next.
        </p>
        {!loaded ? (
          <p className="muted">Loading…</p>
        ) : session?.mode === 'freebuff' ? (
          <>
            <a className="button" href="/auth/freebuff/signin?returnTo=%2F">
              Sign in with Freebuff
            </a>
            <p className="muted small">
              Your applications are private to your account.
            </p>
          </>
        ) : (
          <p className="notice">
            This app is still being set up. Please check back shortly.
          </p>
        )}
      </div>
      <ul className="landing-points">
        <li>
          <strong>One pipeline</strong>
          <span>Saved, applied, screening, interview, offer — and closed.</span>
        </li>
        <li>
          <strong>Every round logged</strong>
          <span>Recruiter screens, interviews, take-homes and offers per role.</span>
        </li>
        <li>
          <strong>Nothing slips</strong>
          <span>Follow-up dates surface at the top, with overdue first.</span>
        </li>
      </ul>
    </section>
  )
}

function ReminderCard({
  reminder,
  onOpen,
  onDone,
}: {
  reminder: Reminder
  onOpen: () => void
  onDone: (reminder: Reminder) => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  return (
    <li className={`reminder ${toneFor(reminder.scheduledAt)}`}>
      <button className="reminder-main" onClick={onOpen}>
        <span className="reminder-when">
          {shortWhen(reminder.scheduledAt)}
        </span>
        <span className="reminder-company">{reminder.company}</span>
        <span className="reminder-title">{reminder.title}</span>
      </button>
      <button
        className="reminder-done"
        disabled={busy}
        aria-label={`Mark ${reminder.title} at ${reminder.company} done`}
        onClick={() => {
          setBusy(true)
          void onDone(reminder).then(() => setBusy(false))
        }}
      >
        {busy ? '…' : 'Done'}
      </button>
    </li>
  )
}

function AddEntry({
  onAdd,
  onRemind,
}: {
  onAdd: (input: {
    kind: EntryKind
    title: string
    scheduledAt: number | null
  }) => Promise<void>
  onRemind: () => void
}) {
  const [kind, setKind] = useState<EntryKind>('interview')
  const [title, setTitle] = useState('')
  const [date, setDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await onAdd({
        kind,
        title: title.trim() || ENTRY_LABEL[kind],
        scheduledAt: parseDayValue(date),
      })
      setTitle('')
      setDate('')
    } catch (e) {
      setError(message(e, 'Could not add that stage.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="add-entry" onSubmit={submit}>
      <div className="add-row">
        <label className="sr-only" htmlFor="entry-kind">
          Stage type
        </label>
        <select
          id="entry-kind"
          value={kind}
          onChange={(event) => setKind(event.target.value as EntryKind)}
        >
          {ENTRY_KINDS.map((option) => (
            <option key={option} value={option}>
              {ENTRY_LABEL[option]}
            </option>
          ))}
        </select>
        <label className="sr-only" htmlFor="entry-title">
          Stage title
        </label>
        <input
          id="entry-title"
          value={title}
          maxLength={LIMITS.entryTitle}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={`${ENTRY_LABEL[kind]} title`}
        />
        <label className="sr-only" htmlFor="entry-date">
          Date
        </label>
        <input
          id="entry-date"
          type="date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
        />
        <button disabled={busy}>{busy ? 'Adding…' : 'Add'}</button>
      </div>
      <div className="add-foot">
        <span>Future dates become reminders. Interviews, screens and offers move the status forward.</span>
        <button type="button" className="quiet sm" onClick={onRemind}>
          Remind me in 7 days
        </button>
      </div>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
    </form>
  )
}

type FormState = {
  company: string
  role: string
  status: Status
  location: string
  workMode: WorkMode
  source: string
  url: string
  salary: string
  appliedAt: string
  notes: string
}

function ApplicationDialog({
  initial,
  onClose,
  onSubmit,
}: {
  initial: Application | null
  onClose: () => void
  onSubmit: (input: ApplicationInput) => Promise<void>
}) {
  const [form, setForm] = useState<FormState>(() =>
    initial
      ? {
          company: initial.company,
          role: initial.role,
          status: initial.status,
          location: initial.location,
          workMode: initial.workMode,
          source: initial.source,
          url: initial.url,
          salary: initial.salary,
          appliedAt: toDayValue(initial.appliedAt),
          notes: initial.notes,
        }
      : {
          company: '',
          role: '',
          status: 'applied',
          location: '',
          workMode: '',
          source: '',
          url: '',
          salary: '',
          appliedAt: toDayValue(todayUtc()),
          notes: '',
        },
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((previous) => ({ ...previous, [key]: value }))

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    if (!form.company.trim()) {
      setError('Add a company.')
      return
    }
    if (!form.role.trim()) {
      setError('Add a role.')
      return
    }
    const appliedAt = form.appliedAt ? parseDayValue(form.appliedAt) : null
    if (form.appliedAt && appliedAt === null) {
      setError('Pick a valid application date.')
      return
    }
    setBusy(true)
    try {
      await onSubmit({
        company: form.company,
        role: form.role,
        status: form.status,
        location: form.location,
        workMode: form.workMode,
        source: form.source,
        url: form.url,
        salary: form.salary,
        notes: form.notes,
        appliedAt,
      })
    } catch (e) {
      setError(message(e, 'Could not save that application.'))
      setBusy(false)
    }
  }

  return (
    <div
      className="scrim"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
      >
        <form onSubmit={submit}>
          <header className="dialog-head">
            <h2 id="dialog-title">
              {initial ? 'Edit application' : 'New application'}
            </h2>
            <button
              type="button"
              className="icon"
              onClick={onClose}
              aria-label="Close"
            >
              ×
            </button>
          </header>
          <div className="fields">
            <label className="field">
              Company
              <input
                autoFocus
                required
                maxLength={LIMITS.company}
                value={form.company}
                onChange={(event) => update('company', event.target.value)}
                placeholder="Northwind"
              />
            </label>
            <label className="field">
              Role
              <input
                required
                maxLength={LIMITS.role}
                value={form.role}
                onChange={(event) => update('role', event.target.value)}
                placeholder="Product designer"
              />
            </label>
            <label className="field">
              Status
              <select
                value={form.status}
                onChange={(event) =>
                  update('status', event.target.value as Status)
                }
              >
                {STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {STATUS_LABEL[status]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Applied on
              <input
                type="date"
                value={form.appliedAt}
                onChange={(event) => update('appliedAt', event.target.value)}
              />
            </label>
            <label className="field">
              Location
              <input
                maxLength={LIMITS.location}
                value={form.location}
                onChange={(event) => update('location', event.target.value)}
                placeholder="Berlin or Remote"
              />
            </label>
            <label className="field">
              Work mode
              <select
                value={form.workMode}
                onChange={(event) =>
                  update('workMode', event.target.value as WorkMode)
                }
              >
                {WORK_MODES.map((mode) => (
                  <option key={mode || 'unset'} value={mode}>
                    {WORK_MODE_LABEL[mode]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Source
              <input
                maxLength={LIMITS.source}
                value={form.source}
                onChange={(event) => update('source', event.target.value)}
                placeholder="Referral, LinkedIn…"
              />
            </label>
            <label className="field">
              Salary
              <input
                maxLength={LIMITS.salary}
                value={form.salary}
                onChange={(event) => update('salary', event.target.value)}
                placeholder="€70–80k"
              />
            </label>
            <label className="field wide">
              Job link
              <input
                maxLength={LIMITS.url}
                value={form.url}
                onChange={(event) => update('url', event.target.value)}
                placeholder="careers.example.com/jobs/123"
              />
            </label>
            <label className="field wide">
              Notes
              <textarea
                maxLength={LIMITS.notes}
                value={form.notes}
                onChange={(event) => update('notes', event.target.value)}
                placeholder="Who you spoke to, what they asked, anything to remember."
              />
            </label>
          </div>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <footer className="dialog-foot">
            <button type="button" className="quiet" onClick={onClose}>
              Cancel
            </button>
            <button disabled={busy}>
              {busy
                ? 'Saving…'
                : initial
                  ? 'Save changes'
                  : 'Add application'}
            </button>
          </footer>
        </form>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
