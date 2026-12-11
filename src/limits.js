import { isValidZone, nextOccurrence, nextWallTime } from './time.js';

function epochToDate(digits) {
  const n = Number(digits);
  if (!Number.isFinite(n)) return null;
  return new Date(digits.length >= 13 ? n : n * 1000);
}

function kindOf(text) {
  if (/week/i.test(text)) return 'weekly';
  if (/session|5-hour|five-hour/i.test(text)) return 'session';
  return 'unknown';
}

// Returns null when the text is not a usage limit message.
export function detectLimit(text, now = new Date(), extraPatterns = []) {
  if (!text) return null;
  const kind = kindOf(text);

  for (const src of extraPatterns || []) {
    let m = null;
    try {
      m = new RegExp(src, 'i').exec(text);
    } catch {
      continue;
    }
    if (m) return { kind, resetAt: m[1] && /^\d{10,13}$/.test(m[1]) ? epochToDate(m[1]) : null, raw: m[0] };
  }

  let m = /usage limit reached\|(\d{10,13})/i.exec(text);
  if (m) return { kind, resetAt: epochToDate(m[1]), raw: m[0] };

  m = /(?:resets?|reset at)\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap]m)\b(?:\s*\(([^)]+)\))?/i.exec(text);
  if (m) {
    let hour = Number(m[1]) % 12;
    if (m[3].toLowerCase() === 'pm') hour += 12;
    const clock = { hour, minute: m[2] ? Number(m[2]) : 0 };
    const zone = m[4] && isValidZone(m[4].trim()) ? m[4].trim() : null;
    const resetAt = zone ? nextWallTime(clock, zone, now) : nextOccurrence(clock, now);
    return { kind, resetAt, raw: m[0] };
  }

  m = /usage limit|hit your limit|rate limit reached|limit reached/i.exec(text);
  if (m) return { kind, resetAt: null, raw: m[0] };

  return null;
}
