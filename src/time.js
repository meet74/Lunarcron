const pad = (n) => String(n).padStart(2, '0');

// Accepts "3:10", "03:10", "15:30", "3am", "3:10am", "3 pm".
export function parseClock(input) {
  const m = /^\s*(\d{1,2})(?::(\d{2}))?\s*([ap]m)?\s*$/i.exec(String(input ?? ''));
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const ampm = m[3] ? m[3].toLowerCase() : null;
  if (minute > 59) return null;
  if (ampm) {
    if (hour < 1 || hour > 12) return null;
    if (ampm === 'pm' && hour !== 12) hour += 12;
    if (ampm === 'am' && hour === 12) hour = 0;
  } else {
    // a bare number such as "3" is ambiguous
    if (!m[2] || hour > 23) return null;
  }
  return { hour, minute };
}

// Next local occurrence of a wall clock time, strictly after `now`.
export function nextOccurrence(clock, now = new Date()) {
  const d = new Date(now.getTime());
  d.setHours(clock.hour, clock.minute, 0, 0);
  if (d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
  return d;
}

const formatters = new Map();

function zonedParts(zone, ms) {
  let f = formatters.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(zone, f);
  }
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return {
    year: Number(o.year),
    month: Number(o.month),
    day: Number(o.day),
    hour: Number(o.hour) % 24,
    minute: Number(o.minute),
    second: Number(o.second),
  };
}

export function isValidZone(zone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function offsetAt(zone, ms) {
  const p = zonedParts(zone, ms);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

// Wall time in an IANA zone -> UTC Date. Settles the offset in two passes so
// times near a DST change land on the right side.
export function zonedTimeToUtc({ year, month, day, hour, minute }, zone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let t = guess - offsetAt(zone, guess);
  const second = offsetAt(zone, t);
  if (second !== guess - t) t = guess - second;
  return new Date(t);
}

// Next occurrence of a wall time in `zone` strictly after `now`.
export function nextWallTime({ hour, minute }, zone, now = new Date()) {
  const z = zonedParts(zone, now.getTime());
  let at = zonedTimeToUtc({ year: z.year, month: z.month, day: z.day, hour, minute }, zone);
  if (at.getTime() <= now.getTime()) {
    const next = new Date(Date.UTC(z.year, z.month - 1, z.day + 1));
    at = zonedTimeToUtc(
      { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate(), hour, minute },
      zone,
    );
  }
  return at;
}

export function formatDuration(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

export function localDate(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function localHM(d) {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatLocal(d) {
  return `${localDate(d)} ${localHM(d)}`;
}
