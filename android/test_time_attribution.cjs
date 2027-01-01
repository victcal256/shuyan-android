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
  if (typeof nativeSessions === 'function') env.Native = { study: nativeSessions };
  else if (nativeSessions) env.Native = { study(method) {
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
  const home = env.StudyDB.today();
  assert.equal(home.durationMs, ov.todayMs);
  assert.equal(home.total, ov.todayAttempts);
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

const disk = new Map(), local = load(disk).StudyDB;
const records = [0,1,2,3].map((n)=>({
  id: 'id'+n, qid:'p#1', submitted_at:[midnight-1,midnight,midnight+MIN,midnight+1440*MIN][n],
  is_correct:n%2, is_first:n===0?1:0, legacy:0
}));
assert(local.importBundle({v:2,attempts:records.slice().reverse()}).ok);
assert.equal(local.today().total,2);
assert.equal(local.overview().todayAttempts,2);
assert.equal(local.stats().first,1);
assert(local.deleteAttempt('id0').ok);
const qstats = () => JSON.parse(disk.get('km.sdb.v1')).qstats['p#1'];
assert.equal(qstats().first_at,midnight);
assert.equal(qstats().first_correct,1);
assert.equal(qstats().nSince,3);
assert(local.importBundle({v:2, attempts:records, deleted_attempts:['id1',{id:'id2'}]}).ok);
assert(local.deleteAttempt('id3').ok);
assert.equal(qstats(),undefined);
assert.equal(load(disk).StudyDB.importBundle({v:2,attempts:records}).added,0);
assert.equal(load(disk).StudyDB.stats().total,0);
console.log('PASS: date boundaries, single-question deletion and stale backup after reload');

// A failed write must leave both the in-memory session and the persisted store retryable.
const storage = new Map(), fault = load(storage).StudyDB;
const open = fault.beginSession({total:1}).session;
const attempt = {token:'once', qid:'q#1', session_id:open.id, completed:1, is_correct:true};
const original = storage.get(fault.keys.main);
now += MIN;
storage.set = () => { throw new Error('quota'); };
assert.equal(fault.pauseSession(open.id),false);
assert.equal(fault.getSession(open.id).status,'active');
assert.equal(fault.getSession(open.id).intervals[0].end,null);
assert.equal(fault.recordAttempt(attempt).ok,false);
assert.equal(fault.attemptList().length,0);
assert.equal(fault.getSession(open.id).completed_question_count,0);
assert.equal(storage.get(fault.keys.main),original);
delete storage.set;
assert.equal(fault.recordAttempt(attempt).attempt.attempt_number,1);
assert.equal(fault.recordAttempt(attempt).duplicate,true);
assert.equal(fault.attemptList()[0].duration_ms,null);
assert(fault.pauseSession(open.id));
now += MIN;
assert(fault.endSession(open.id));
assert.equal(fault.getSession(open.id).duration_ms,MIN);
assert.equal(fault.endSession(open.id,'cancelled'),false);
assert.equal(fault.getSession(open.id).status,'completed');
console.log('PASS: storage failure rollback, retry, pause and terminal session state');

const upgrade = new Map([['km.progress', JSON.stringify({'q#1':{r:1,t:day}})]]);
const empty = { attempts:[],sessions:[],migration:{legacy:false} };
const fallback = load(upgrade, method => JSON.stringify(method==='snapshot' ? {ok:true,data:empty} :
  {ok:method==='boot'})).StudyDB;
assert.equal(fallback.init().ok,false);
assert.equal(fallback.stats().legacy,1);
assert.equal(fallback.recordAttempt({qid:'q#1'}).attempt.is_first,null);
assert(fallback.importBundle({v:2,attempts:[]}).ok);
const after = load(upgrade).StudyDB;
assert.equal(after.stats().legacy,1);
assert.equal(after.recordAttempt({qid:'q#1'}).attempt.attempt_number,null);
assert.equal(after.stats().total,2);
assert.equal(after.stats().first,0);
let snapshots=0;
const committed = load(upgrade, method => {
  if (method==='snapshot') return JSON.stringify(++snapshots===1 ? {ok:true,data:empty} : {ok:false});
  return JSON.stringify({ok:method==='boot'||method==='importLegacy'});
}).StudyDB;
assert.equal(committed.init().ok,true);
assert.equal(committed.stats().total,2);
assert.equal(committed.stats().legacy,1);
assert.equal(committed.recordAttempt({qid:'q#2'}).ok,false,'must keep using native after commit');
console.log('PASS: legacy import failure, unknown first attempt and post-commit snapshot failure');

const bulk = new Map(), beforeReload = load(bulk).StudyDB;
const rows = Array.from({length:550}, (_,i)=>({id:'id'+i,token:'tk'+i,qid:'p#2',submitted_at:day+i}));
assert.equal(beforeReload.importBundle({v:2,attempts:rows}).added,550);
assert.equal(beforeReload.importBundle({v:2,attempts:[{...rows[0],id:'different'}]}).added,0);
const reopened = load(bulk).StudyDB;
assert.equal(reopened.recordAttempt({token:'tk0',qid:'p#2'}).duplicate,true);
assert.equal(reopened.attemptList().length,550);
assert(reopened.deleteAttempt('id0').ok);
assert.equal(reopened.recordAttempt({token:'tk0',qid:'p#2'}).duplicate,false);
assert.equal(after.stats().repeat,0,'unknown first order must not be counted as a repeat');
console.log('PASS: retry after import, 550 attempts, reload and token removal');
