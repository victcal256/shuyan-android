const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const MIN = 60_000;
const midnight = new Date(2026, 11, 8).getTime();
const day = midnight + 9 * 60 * MIN;
let now = day;
class Clock extends Date {
  constructor(...args) { super(...(args.length ? args : [now])); }
  static now() { return now; }
}
function load(store = new Map(), nativeSessions) {
  const env = vm.createContext({ Date: Clock, meHTML: () => '', localStorage: {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
  }});
  env.window = env;
  if (nativeSessions) env.Native = { study(method) {
    if (method === 'boot') return '{"ok":true}';
    assert.equal(method, 'snapshot');
    return JSON.stringify({ ok: true, data: { attempts: [], sessions: nativeSessions, migration: {legacy:true} } });
  }};
  for (const file of ['study_db.js', 'study_stats_service.js']) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app', file), 'utf8'), env);
  }
  return env;
}
function totals(env, today, total = today) {
  const ov = env.StudyDB.overview();
  assert.equal(ov.todayMs, today * MIN, 'today time');
  assert.equal(ov.totalMs, total * MIN, 'total time');
  assert.equal(env.StudyStats.report({ period:'7' }).kpis.durationMs, total * MIN, 'report time');
  const todayBucket = env.StudyStats.dailyTime({ from: midnight }).days[0];
  assert.equal(todayBucket?.durationMs ?? 0, today * MIN, 'daily time');
}

const mem = new Map();
const env = load(mem);
const session = env.StudyDB.beginSession({source:'paper'}).session;
now = day + 29 * MIN;
totals(env, 29);
assert.equal(env.StudyDB.recordAttempt({qid:'test#0', session_id:session.id, completed:1}).ok, true);
totals(env, 29);
now = day + 31 * MIN;
totals(env, 31);
assert(env.StudyDB.pauseSession(session.id));
now = day + 61 * MIN;
totals(env, 31);
assert(env.StudyDB.resumeSession(session.id));
now = day + 91 * MIN;
assert(env.StudyDB.touchSession(session.id, 1));
totals(env, 61);
now = day + 101 * MIN;
totals(load(mem), 61); // On restart, only preserve the time through the last confirmed activity.

// Legacy native payload without intervals: a submission must not move the interval start.
now = midnight + 31 * MIN;
const old = load(undefined, [{ id:'old', status:'active', started_at:midnight - 30*MIN,
  active_since:midnight - 30*MIN, last_active_at:midnight + 29*MIN, duration_ms:0 }]);
totals(old, 31, 61);

// Native payload with split intervals: do not count a background gap across midnight.
const split = load(undefined, [{ id:'new', status:'active', started_at:midnight - 30*MIN,
  active_since:midnight + 21*MIN, last_active_at:midnight + 29*MIN, duration_ms:15*MIN,
  intervals:[{start:midnight - 30*MIN, end:midnight - 15*MIN}, {start:midnight + 21*MIN, end:null}] }]);
totals(split, 10, 25);
console.log('PASS: 29 → 31 minutes, pause/resume, interrupted session, midnight and native payloads');
