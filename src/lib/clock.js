'use strict';
// Injectable clock so tests can control time; production uses real time.
class Clock {
  constructor() { this.fixed = null; this.offset = 0; }
  now() { return this.fixed != null ? this.fixed : Date.now() + this.offset; }
  set(ms) { this.fixed = ms; }
  advance(ms) { if (this.fixed != null) this.fixed += ms; else this.offset += ms; }
  release() { this.fixed = null; }
}

const DAY = 86400000;

// Server time parts (fixed UTC offset, e.g. UTC+2).
function serverParts(ms, offsetHours) {
  const d = new Date(ms + offsetHours * 3600000);
  return {
    dow: d.getUTCDay(), // 0=Sun
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
    date: d.toISOString().slice(0, 10),
    hour: d.getUTCHours(), minute: d.getUTCMinutes()
  };
}
// ms timestamp of server-time date (YYYY-MM-DD) + minutes
function serverToMs(dateStr, minutes, offsetHours) {
  return Date.parse(dateStr + 'T00:00:00Z') + minutes * 60000 - offsetHours * 3600000;
}

const nyFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short'
});
function nyParts(ms) {
  const p = {};
  for (const x of nyFmt.formatToParts(new Date(ms))) p[x.type] = x.value;
  const dows = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { date: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, minute: +p.minute, dow: dows[p.weekday] };
}

// Add business days (Mon-Fri) to a timestamp.
function addBusinessDays(ms, days) {
  let t = ms, added = 0;
  while (added < days) {
    t += DAY;
    const dow = new Date(t).getUTCDay();
    if (dow !== 0 && dow !== 6) added++;
  }
  return t;
}
function addBusinessHours(ms, hours) {
  let t = ms, left = hours * 60;
  while (left > 0) {
    t += 60000;
    const d = new Date(t); const dow = d.getUTCDay(); const h = d.getUTCHours();
    if (dow !== 0 && dow !== 6 && h >= 5 && h < 14) left--; // 09:00-18:00 Mauritius (UTC+4)
  }
  return t;
}

module.exports = { Clock, DAY, serverParts, serverToMs, nyParts, addBusinessDays, addBusinessHours };
