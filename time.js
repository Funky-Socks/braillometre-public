const MONTHS = ['janv', 'févr', 'mars', 'avr', 'mai', 'juin', 'juil', 'août', 'sept', 'oct', 'nov', 'déc'];
const MONTHS_LONG = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

const fmtCache = new Map();
function fmt(tz) {
  let f = fmtCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', weekday: 'short',
    });
    fmtCache.set(tz, f);
  }
  return f;
}
const WD = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

export function localParts(isoUtc, tz) {
  const d = typeof isoUtc === 'string' ? new Date(isoUtc) : isoUtc;
  const p = {};
  for (const x of fmt(tz).formatToParts(d)) p[x.type] = x.value;
  return { year: +p.year, month: +p.month, day: +p.day, hour: +p.hour % 24, minute: +p.minute, weekday: WD[p.weekday] };
}

export function zonedToUtc(year, month, day, hour, minute, tz) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let t = guess;
  for (let i = 0; i < 2; i++) {
    const p = localParts(new Date(t), tz);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    t = t - (asUtc - guess);
  }
  return new Date(t).toISOString();
}

export function deviceZone() { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Toronto'; }
const pad = (n) => String(n).padStart(2, '0');
export function fmtTime(h, m) { return `${h} h ${pad(m)}`; }
export function fmtDay(day, month) { return `${day} ${MONTHS[month - 1]}`; }
export function monthShort(month) { return MONTHS[month - 1]; }
export function monthLong(month) { return MONTHS_LONG[month - 1]; }
export function fmtEpisodeWhen(isoUtc, tz) { const p = localParts(isoUtc, tz); return `${fmtDay(p.day, p.month)} · ${fmtTime(p.hour, p.minute)}`; }
export function fmtDecimal(n, digits = 1) { return n.toFixed(digits).replace('.', ','); }
export function fmtDuration(min, cumulative = false) {
  const m = Math.round(min);
  if (cumulative && m >= 60) return `${Math.round(m / 60)} h`;
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r === 0 ? `${h} h` : `${h} h ${pad(r)}`;
}
export function dayIndex(isoUtc, tz) { const p = localParts(isoUtc, tz); return Math.round(Date.UTC(p.year, p.month - 1, p.day) / 86400000); }
export function computeGap(occurredAt, now, deviceTz) {
  const today = dayIndex(now, deviceTz);
  const days = [...new Set(occurredAt.map((o) => dayIndex(o, deviceTz)).filter((d) => d <= today))].sort((a, b) => a - b);
  if (days.length === 0) return { quietDays: null, record: null };
  const quietDays = today - days[days.length - 1];
  let record = quietDays;
  for (let i = 1; i < days.length; i++) record = Math.max(record, days[i] - days[i - 1]);
  return { quietDays, record };
}
