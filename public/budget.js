// Monday first. Minutes use Beijing time and half-open intervals.
export function validWeek(days) {
  const minute = n => Number.isInteger(n) && n >= 0 && n <= 1440;
  return Array.isArray(days) && days.length === 7 && days.every(d =>
    d && minute(d.start) && minute(d.end) && d.start < d.end &&
    minute(d.reserve) && d.reserve <= d.end - d.start &&
    Array.isArray(d.busy) && d.busy.length <= 40 && d.busy.every(b =>
      b && minute(b.start) && minute(b.end) && b.start < b.end &&
      typeof b.label === 'string' && b.label.length <= 60));
}

export function available(days, now) {
  const local = new Date(now.getTime() + 8 * 3600000);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const d = days?.[(local.getUTCDay()+6)%7];
  if (!d) return 1440-minute;
  let cursor = Math.max(minute, d.start), free = 0;
  for (const b of [...d.busy].sort((a,b) => a.start-b.start)) {
    if (b.start >= d.end) break;
    free += Math.max(0, b.start-cursor);
    cursor = Math.max(cursor, b.end);
  }
  return Math.max(0, free + Math.max(0,d.end-cursor) - d.reserve);
}

// An exhausted estimate is unknown until the user re-estimates or completes.
export function workLeft(t) {
  const minutes = t.remaining ?? ((t.expected || 0) - (t.actual || 0));
  return minutes > 0 ? minutes : null;
}

export function pressure(needed, free) {
  const ratio = free ? needed/free : needed ? Infinity : 0;
  const level = ratio < .5 ? 0 : ratio < .8 ? 1 : ratio <= 1 ? 2 : 3;
  return {ratio, label:['宽松','正常','紧张','超负荷'][level],
    color:[[61,189,142],[91,155,240],[247,149,62],[222,72,89]][level]};
}
