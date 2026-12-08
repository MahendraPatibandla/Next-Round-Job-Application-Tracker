export const DAY = 86_400_000

const EARLIEST = Date.UTC(2000, 0, 1)
const LATEST = Date.UTC(2100, 0, 1)

/** Today at UTC midnight. All dates in the app are whole UTC days. */
export function todayUtc(): number {
  const now = new Date()
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
}

/** True for an integer number of milliseconds that lands on UTC midnight. */
export function isDay(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value % DAY === 0 &&
    value >= EARLIEST &&
    value < LATEST
  )
}

/** Reads a `YYYY-MM-DD` input value, returning null when it is not a real day. */
export function parseDayValue(value: string): number | null {
  const trimmed = value.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null
  const ms = Date.parse(`${trimmed}T00:00:00Z`)
  if (!Number.isFinite(ms)) return null
  // Rejects rolled-over dates such as 2026-02-31.
  return new Date(ms).toISOString().slice(0, 10) === trimmed ? ms : null
}

/** Formats a day for a `<input type="date">`, or an empty string. */
export function toDayValue(ms: number | null): string {
  return ms === null ? '' : new Date(ms).toISOString().slice(0, 10)
}

const short = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})
const long = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
})

export function formatDay(ms: number, withYear = false): string {
  return (withYear ? long : short).format(new Date(ms))
}

/** Whole days from today, negative when the date has passed. */
export function daysUntil(ms: number): number {
  return Math.round((ms - todayUtc()) / DAY)
}

/** Compact label for reminder chips and list badges. */
export function shortWhen(ms: number): string {
  const days = daysUntil(ms)
  if (days < 0) return `${-days}d overdue`
  if (days === 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  if (days <= 10) return `in ${days}d`
  return formatDay(ms)
}
