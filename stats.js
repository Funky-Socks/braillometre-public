import { localParts } from './time.js';

export function computeStats(all, now, deviceTz) {
  const eps = all.filter((e) => e.deleted_at === null);
  const withDur = eps.filter((e) => e.duration_minutes != null);
  const total = withDur.reduce((s, e) => s + (e.duration_minutes ?? 0), 0);
  const heat = Array.from({ length: 6 }, () => Array(7).fill(0));
  const monthCount = new Map(), trig = new Map(), type = new Map();
  for (const e of eps) {
    const p = localParts(e.occurred_at, e.occurred_tz);
    heat[Math.floor(p.hour / 4)][p.weekday]++;
    const k = `${p.year}-${p.month}`;
    monthCount.set(k, (monthCount.get(k) ?? 0) + 1);
    if (e.trigger_id) trig.set(e.trigger_id, (trig.get(e.trigger_id) ?? 0) + 1);
    type.set(e.type_id, (type.get(e.type_id) ?? 0) + 1);
  }
  const n = localParts(now, deviceTz), months = [];
  for (let i = 5; i >= 0; i--) {
    let m = n.month - i, y = n.year;
    while (m < 1) { m += 12; y--; }
    months.push({ year: y, month: m, count: monthCount.get(`${y}-${m}`) ?? 0 });
  }
  const rank = (m) => [...m].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count);
  return {
    count: eps.length,
    avgIntensity: eps.length ? eps.reduce((s, e) => s + e.intensity, 0) / eps.length : null,
    avgDuration: withDur.length ? total / withDur.length : null,
    totalDuration: total, months, heat, byTrigger: rank(trig), byType: rank(type),
  };
}
