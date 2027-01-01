import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Focused contract test for the JS native adapter. The real Android bridge is
// replaced by an in-page in-memory implementation; this does NOT test SQLite.
const source = pathToFileURL(resolve(process.argv[2])).href;
const browser = process.env.STUDY_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = await mkdtemp(join(tmpdir(), 'km-native-mock-'));
const proc = spawn(browser, ['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'], {stdio:'ignore',windowsHide:true});
let ws, seq = 0;
const replies = new Map();
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(read, label) {
  for (let i = 0; i < 100; i++) {
    const value = await read();
    if (value) return value;
    await delay(100);
  }
  throw new Error('Timed out: ' + label);
}
async function call(method, params = {}) {
  const id = ++seq;
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => { replies.delete(id); fail(new Error('CDP timeout: ' + method)); }, 12000);
    replies.set(id, [ok, fail, timer]);
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function page(expression) {
  const r = await call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

const mock = String.raw`(() => {
  const st = { attempts: [], sessions: [], qstats: {}, tokens: {}, migration: { legacy: false, count: 0, at: null } };
  const ok = (data) => JSON.stringify({ ok: true, data });
  window.__nativeCalls = [];
  function attempt(o) {
    const q = st.qstats[o.qid] || { n: 0, nSince: 0, legacy: 0, first_at: null, first_correct: null };
    q.n += 1; q.nSince += 1;
    if (q.n === 1) { q.first_at = o.submitted_at; q.first_correct = o.is_correct ? 1 : 0; }
    const a = {
      id: 'mock-a-' + (st.attempts.length + 1), token: o.token, qid: o.qid,
      session_id: o.session_id || null, answer: o.answer || {},
      is_correct: o.is_correct ? 1 : 0, started_at: o.started_at ?? null,
      submitted_at: o.submitted_at, duration_ms: o.duration_ms ?? null,
      attempt_number: q.n, is_first: q.n === 1 ? 1 : 0, source: o.source || 'custom',
      legacy: 0, meta: o.meta || {}, created_at: Date.now()
    };
    st.attempts.push(a); st.qstats[o.qid] = q; st.tokens[o.token] = a;
    return a;
  }
  window.Native = { study(method, arg) {
    window.__nativeCalls.push(method);
    let o = {}; try { o = JSON.parse(arg || '{}'); } catch (e) {}
    if (method === 'boot') return ok({});
    if (method === 'snapshot') return ok({ v: 1, migration: st.migration, qstats: st.qstats, attempts: st.attempts, sessions: st.sessions });
    if (method === 'beginSession') {
      const s = { id: 'mock-s-' + (st.sessions.length + 1), boot_id: o.boot_id || '', source: o.source || 'custom',
        title: o.title || '', back: o.back || '', started_at: o.started_at || Date.now(), ended_at: null,
        duration_ms: 0, status: 'active', completed_question_count: o.completed || 0,
        total_questions: o.total || 0, active_since: Date.now(), last_active_at: Date.now(), legacy_results: 0 };
      st.sessions.push(s); return ok(s);
    }
    if (method === 'pauseSession') { const s = st.sessions.find(x => x.id === o.id); s.status = 'paused'; return ok(s); }
    if (method === 'resumeSession') { const s = st.sessions.find(x => x.id === o.id); s.status = 'active'; s.active_since = Date.now(); return ok(s); }
    if (method === 'endSession') { const s = st.sessions.find(x => x.id === o.id); s.status = o.status || 'completed'; s.ended_at = Date.now(); return ok(s); }
    if (method === 'touchSession') return ok(st.sessions.find(s => s.id === o.id));
    if (method === 'recordAttempt') {
      if (st.tokens[o.token]) return JSON.stringify({ ok: true, duplicate: true, data: st.tokens[o.token] });
      const session = st.sessions.find(s => s.id === o.session_id);
      if (session) session.completed_question_count = o.completed;
      return ok(attempt(o));
    }
    if (method === 'attemptsFor') return ok(st.attempts.filter(a => a.qid === o.id));
    if (method === 'stats') return ok({ total: st.attempts.length, correct: st.attempts.filter(a => a.is_correct).length, questions: 1, legacy: 0 });
    if (method === 'importLegacy') {
      const src = o.store || {};
      (src.attempts || []).forEach(a => st.attempts.push(a));
      (src.sessions || []).forEach(s => st.sessions.push(s));
      Object.keys(src.qstats || {}).forEach(q => { st.qstats[q] = src.qstats[q]; });
      st.migration = { legacy: true, count: st.attempts.length, at: Date.now() };
      return ok({ skipped: false, attempts: st.attempts.length });
    }
    if (method === 'reset') { st.attempts = []; st.sessions = []; st.qstats = {}; st.tokens = {}; return ok({}); }
    return JSON.stringify({ ok: false, error: 'mock: ' + method });
  } };
})();`;

try {
  const port = await until(async () => { try { return (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(/\r?\n/)[0]; } catch { return null; } }, 'Edge debug port');
  const target = await until(async () => {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return list.find(t => t.type === 'page');
  }, 'page target');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, fail) => { ws.addEventListener('open', ok); ws.addEventListener('error', fail); });
  ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (!m.id || !replies.has(m.id)) return;
    const [ok, fail, timer] = replies.get(m.id);
    clearTimeout(timer); replies.delete(m.id);
    if (m.error) fail(new Error(m.error.message)); else ok(m.result);
  });
  await call('Page.enable');
  await call('Runtime.enable');
  await call('Page.addScriptToEvaluateOnNewDocument', { source: mock });
  await call('Page.navigate', { url: source });
  await until(() => page('document.readyState === "complete" && typeof StudyDB !== "undefined"'), 'app load');
  const first = await page(`(() => {
    StudyDB.init();
    const s = StudyDB.beginSession({ source: 'paper', title: 'mock', total: 1 }).session;
    const now = Date.now();
    const r1 = StudyDB.recordAttempt({ token: 'mock-token-1', qid: 'mock-q-1', session_id: s.id, is_correct: true,
      answer: { selected: 0, correct: 0, type: 'choice' }, started_at: now - 1200, submitted_at: now,
      duration_ms: 1200, completed: 1, source: 'paper', meta: { paper_id: 'mock' } });
    const r2 = StudyDB.recordAttempt({ token: 'mock-token-1', qid: 'mock-q-1', session_id: s.id, is_correct: true,
      answer: { selected: 0, correct: 0, type: 'choice' }, submitted_at: now, duration_ms: 1200, source: 'paper', meta: {} });
    return { ok1: r1.ok, ok2: r2.ok, dup: r2.duplicate, attempts: StudyDB.attemptsFor('mock-q-1').length,
      stats: StudyDB.stats().total, first: StudyDB.stats().first, report: StudyStats.report().kpis.first,
      completed: JSON.parse(Native.study('snapshot','{}')).data.sessions[0].completed_question_count,
      calls: window.__nativeCalls.slice() };
  })()`);
  assert.equal(first.ok1, true, 'native record failed');
  assert.equal(first.ok2, true, 'duplicate record failed');
  assert.equal(first.dup, true, 'duplicate token not detected');
  assert.equal(first.attempts, 1, 'duplicate created a second attempt');
  assert.equal(first.stats, 1, 'stats did not use native cache');
  assert.equal(first.first, 1);
  assert.equal(first.report, 1);
  assert.equal(first.completed, 1);
  assert(first.calls.includes('snapshot') && first.calls.includes('beginSession') && first.calls.includes('recordAttempt'), 'native methods were not called');
  await until(() => page('JSON.parse(localStorage.getItem("km.sdb.v1"))?.attempts.length === 1'), 'native fallback copy');
  const mirrored = await page(`(() => {
    const session = StudyDB.beginSession({ total: 1 }).session;
    StudyDB.endSession(session.id,'completed');
    window.dispatchEvent(new Event('pagehide'));
    return JSON.parse(localStorage.getItem("km.sdb.v1")).sessions.at(-1).status;
  })()`);
  assert.equal(mirrored,'completed');

  const failed = await page(`(() => {
    window.Native.study = () => JSON.stringify({ ok: false, error: 'disk full' });
    const r = StudyDB.recordAttempt({ token: 'mock-token-2', qid: 'mock-q-2', is_correct: false,
      answer: { selected: 1, correct: 0, type: 'choice' }, submitted_at: Date.now(), duration_ms: 10, source: 'paper', meta: {} });
    return { ok: r.ok, error: r.error, attempts: StudyDB.attemptsFor('mock-q-2').length };
  })()`);
  assert.equal(failed.ok, false, 'native failure was reported as success');
  assert.equal(failed.attempts, 0, 'failed native write mutated the cache');
  await page(`localStorage.clear(); localStorage.setItem('km.progress', JSON.stringify({ qlegacy: { r: 1, k: 2, t: Date.now() - 86400000 } })); window.beforeReload = true; true`);
  await call('Page.reload');
  await until(() => page('!window.beforeReload && document.readyState === "complete" && typeof StudyDB !== "undefined"'), 'reload');
  const legacy = await page(`(() => {
    StudyDB.init();
    const a = StudyDB.attemptsFor('qlegacy');
    return { count: a.length, legacy: a[0] && a[0].legacy, number: a[0] && a[0].attempt_number, submitted: a[0] && a[0].submitted_at,
      calls: window.__nativeCalls.slice() };
  })()`);
  assert.equal(legacy.count, 1, 'legacy-only upgrade did not migrate');
  assert.equal(legacy.legacy, 1, 'legacy flag missing');
  assert.equal(legacy.number, null, 'legacy attempt number was fabricated');
  assert(legacy.calls.includes('importLegacy'), 'legacy import was not called');
  await writeFile('dist/native-mock-result.json', JSON.stringify({ first, failed, legacy }, null, 2));
  console.log('PASS: native JS adapter (snapshot/begin/record/idempotency/failure)');
  console.log(JSON.stringify({ calls: first.calls, duplicate: first.dup, failedError: failed.error, legacy: legacy.count, legacyCalls: legacy.calls }));
} finally {
  try { ws && ws.close(); } catch (e) {}
  try { proc.kill(); } catch (e) {}
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
}
