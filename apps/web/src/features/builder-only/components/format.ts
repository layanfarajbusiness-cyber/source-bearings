/**
 * A timestamp as a person reads it: `19 Sep 2026, 09:00 UTC`.
 *
 * Always UTC, and always the same wording on the server and in the browser —
 * a time rendered in the server's zone and re-rendered in the reader's would
 * change under them, and the commit it describes did not move. Anything that
 * does not parse is returned as it came, because an unreadable timestamp is
 * still the timestamp the API sent.
 */
export function readableTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;

  const day = new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
  const time = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }).format(date);

  return `${day}, ${time} UTC`;
}
