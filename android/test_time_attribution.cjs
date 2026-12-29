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
  const env = vm.createContext({ Date: Clock, localStorage: {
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

const { StudyDB } = load();
const attempts = [6, 1, 5, 7, 3, 5, 2, 9, 5].map((minute, i) => ({
  id: String(i), qid: 'sample#' + (i % 3), submitted_at: midnight + minute * MIN,
  created_at: i === 2 ? 10 : i, is_first: i < 3, is_correct: i % 2, legacy: i === 7
}));
assert(StudyDB.importBundle({v:2, attempts}).ok);
const overview = StudyDB.overview();
assert.deepEqual(Array.from(overview.recent, a => a.id), ['3','0','2','8','5']);
assert.equal(overview.questions, 3);
assert.equal(overview.todayAttempts, 8);
const counts = {total:8, correct:3, first:3, firstCorrect:1, legacy:1, repeat:5, sessions:0};
assert.deepEqual({...StudyDB.stats()}, counts);
for (const [k,v] of Object.entries(counts)) assert.equal(overview[k], v, k);
console.log('PASS: overview and latest five attempts with legacy, tied and out-of-order records');
