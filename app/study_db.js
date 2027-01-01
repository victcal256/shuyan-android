  /* Android commits to SQLite. Browser-only builds commit a single localStorage key. */
  var StudyDB = (function () {
    'use strict';
    var KEY = 'km.sdb.v1', BACKUP = 'km.sdb.backup.v1', SCHEMA = 1;
    var BOOT = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    var db = null, lastError = '', ready = false, nativeMode = false;
    // Android indexes attempts.token in SQLite. The browser builds this index on demand.
    var byToken = null;
    function tokenIndex() {
      if (!byToken) {
        byToken = new Map();
        db.attempts.forEach(function (a) { if (a.token) byToken.set(a.token, a); });
      }
      return byToken;
    }
    var nativeApi = (typeof Native !== 'undefined' && Native && typeof Native.study === 'function') ? Native : null;
    function nativeCall(method, arg) {
      if (!nativeApi) return { ok: false, error: 'native study unavailable' };
      try {
        var r = nativeApi.study(method, JSON.stringify(arg || {}));
        return JSON.parse(r);
      } catch (e) { return { ok: false, error: e && e.message ? e.message : 'native study call failed' }; }
    }
    function nativeData(r) { return r && r.ok && r.data ? r.data : null; }
    function nativeStore(s) {
      return {
        v: SCHEMA, created_at: now(), seq: 0, statsRevision: 1,
        migration: { legacy: !!(s.migration && s.migration.legacy), count: Number(s.migration && s.migration.count) || 0, at: s.migration && s.migration.at },
        qstats: s.qstats || {}, attempts: s.attempts || [], sessions: s.sessions || [],
        deletedAttempts: s.deletedAttempts || s.deleted_attempts || [], deletedSessions: s.deletedSessions || s.deleted_sessions || []
      };
    }
    function hasHistory(store) {
      return store.attempts.length || store.sessions.length || store.deletedAttempts.length ||
        store.deletedSessions.length || store.migration.legacy;
    }
    function now() { return Date.now(); }
    function uid(prefix) {
      db.seq = (db.seq || 0) + 1;
      return prefix + now().toString(36) + '-' + db.seq.toString(36);
    }
    function readRaw(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
    function readJson(k, d) { try { var v = readRaw(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
    function blank() {
      return { v: SCHEMA, created_at: now(), seq: 0, migration: { legacy: false, count: 0, at: null },
        qstats: {}, attempts: [], sessions: [], deletedAttempts: [], deletedSessions: [] };
    }
    // Android has already committed the change. Coalesce only the fallback copy,
    // especially when one answer also opens or finishes a session.
    var mirrorTimer = null;
    function flushMirror() {
      if (mirrorTimer == null) return;
      clearTimeout(mirrorTimer);
      mirrorTimer = null;
      if (nativeMode && db) {
        try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {}
      }
    }
    function scheduleMirror() {
      if (typeof setTimeout !== 'function') return;
      if (mirrorTimer == null) mirrorTimer = setTimeout(flushMirror, 400);
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') flushMirror();
    }
    if (nativeApi && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', flushMirror);
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'hidden') flushMirror();
      });
    }
    function persist() {
      if (nativeMode) { scheduleMirror(); return true; }
      try { localStorage.setItem(KEY, JSON.stringify(db)); lastError = ''; return true; }
      catch (e) { lastError = e && e.message ? e.message : 'localStorage write failed'; return false; }
    }
    function backupOldData() {
      if (readRaw(BACKUP)) return true;
      var keys = ['km.progress', 'km.study', 'km.favs', 'km.sets', 'km.export.history', 'km.ai.effort'];
      var data = {};
      keys.forEach(function (k) { data[k] = readRaw(k); });
      try { localStorage.setItem(BACKUP, JSON.stringify({ at: now(), schema: SCHEMA, data: data })); return true; }
      catch (e) { lastError = e && e.message ? e.message : 'backup failed'; return false; }
    }
    function migrateLegacy() {
      if (!db || (db.migration && db.migration.legacy)) return true;
      if (!backupOldData()) return false;
      var progress = readJson('km.progress', {});
      var count = 0;
      if (progress && typeof progress === 'object') {
        var existing = new Set(db.attempts.map(function (a) { return a.id; }));
        Object.keys(progress).forEach(function (qid) {
          var v = progress[qid];
          if (!v || typeof v !== 'object' || (v.r !== 1 && v.r !== -1)) return;
          var id = 'legacy:' + qid;
          if (existing.has(id)) return;
          var ts = Number(v.t);
          db.attempts.push({
            id: id, token: null, qid: qid, session_id: null,
            answer: { selected: v.k || null, correct: null, type: 'legacy' },
            is_correct: v.r > 0 ? 1 : 0,
            started_at: null, submitted_at: ts > 0 ? ts : null, duration_ms: null,
            attempt_number: null, is_first: null, source: 'legacy', legacy: 1,
            created_at: now(), meta: {}
          });
          count++;
        });
      }
      if (count) db.qstats = rebuildQstats(db.attempts);
      db.migration = { legacy: true, count: count, at: now() };
      return true;
    }
    function markBootInterrupted() {
      var changed = false;
      db.sessions.forEach(function (s) {
        if ((s.status === 'active' || s.status === 'paused') && s.boot_id !== BOOT) {
          s.status = 'interrupted';
          s.ended_at = Math.min(now(), Number(s.last_active_at) || Number(s.started_at)) || null;
          if (s.active_since && s.ended_at > s.active_since) {
            s.duration_ms = (Number(s.duration_ms) || 0) + s.ended_at - s.active_since;
          }
          if (Array.isArray(s.intervals)) s.intervals.forEach(function (iv) {
            if (iv.end == null) iv.end = Math.max(iv.start, s.ended_at);
          });
          s.active_since = null;
          changed = true;
        }
      });
      return changed;
    }
    function readLocalStore() {
      var raw = readRaw(KEY);
      if (!raw) return null;
      var local;
      try { local = JSON.parse(raw); } catch (e) { local = null; }
      if (!local || local.v !== SCHEMA || !Array.isArray(local.attempts) || !Array.isArray(local.sessions) ||
          !local.qstats || typeof local.qstats !== 'object') {
        try { localStorage.setItem('km.sdb.corrupt', raw.slice(0, 1024 * 1024)); } catch (e) {}
        return null;
      }
      delete local.tokens; // Earlier builds persisted only the most recent 500 tokens.
      if (!local.migration) local.migration = { legacy: false, count: 0 };
      return Object.assign(blank(), local);
    }
    function initResult(ok) {
      return { ok: ok, error: ok ? '' : lastError, migrated: db.migration.count };
    }
    function init() {
      if (ready) return initResult(true);
      byToken = null;
      var snapshot = null;
      if (nativeApi) {
        nativeCall('boot', { id: BOOT });
        snapshot = nativeData(nativeCall('snapshot'));
      }
      if (snapshot) {
        db = nativeStore(snapshot);
        if (hasHistory(db) || (!readRaw(KEY) && !readRaw('km.progress'))) {
          nativeMode = ready = true;
          return initResult(true);
        }
      }
      // Prepare the browser store once, including any interrupted session, before adoption.
      db = readLocalStore() || blank();
      var dirty = markBootInterrupted() || !db.migration.legacy;
      if (!db.statsRevision && db.migration.legacy) {
        db.qstats = rebuildQstats(db.attempts);
        dirty = true;
      }
      db.statsRevision = 1;
      if (!migrateLegacy()) return initResult(false);
      if (snapshot) {
        var imported = nativeCall('importLegacy', { store: db });
        if (imported.ok) {
          // The import is committed even if the following snapshot cannot be read.
          var fresh = nativeData(nativeCall('snapshot'));
          if (fresh) db = nativeStore(fresh);
          nativeMode = ready = true;
          scheduleMirror();
          return initResult(true);
        }
      }
      if (dirty && !persist()) return initResult(false);
      ready = true;
      if (snapshot) {
        lastError = 'native import failed; using local storage';
        return initResult(false);
      }
      return initResult(true);
    }
    function saveOrRollback(before) {
      if (persist()) return { ok: true, error: '' };
      db = JSON.parse(before);
      byToken = null;
      return { ok: false, error: lastError || 'study store write failed' };
    }
    function sessionById(id) {
      for (var i = 0; i < db.sessions.length; i++) if (db.sessions[i].id === id) return db.sessions[i];
      return null;
    }
    function beginSession(opts) {
      init();
      if (!ready) return { ok: false, error: lastError };
      opts = opts || {};
      if (nativeMode) {
        var nr = nativeCall('beginSession', {
          boot_id: BOOT, source: opts.source || 'custom', title: opts.title || '', back: opts.back || '',
          started_at: now(), completed: Number(opts.completed) || 0,
          total: Number(opts.total) || 0, legacyResults: Number(opts.legacyResults) || 0
        });
        var ns = nativeData(nr);
        if (!ns) return { ok: false, session: null, error: nr.error || 'native begin failed' };
        db.sessions.push(ns); persist();
        return { ok: true, session: ns, error: '' };
      }
      var at = now();
      var s = {
        id: uid('s'), boot_id: BOOT, source: opts.source || 'custom', title: opts.title || '',
        back: opts.back || '', started_at: at, ended_at: null, duration_ms: 0,
        status: 'active', completed_question_count: Number(opts.completed) || 0,
        last_active_at: at, total_questions: Number(opts.total) || 0,
        active_since: at, legacy_results: Number(opts.legacyResults) || 0,
        intervals: [{ start: at, end: null }]
      };
      db.sessions.push(s);
      if (!persist()) { db.sessions.pop(); return { ok: false, session: null, error: lastError }; }
      return { ok: true, session: s, error: '' };
    }
    function changeSession(method, id, fields) {
      init();
      var index = db.sessions.findIndex(function (s) { return s.id === id; });
      var old = db.sessions[index];
      if (!ready || !old || (old.status !== 'active' && old.status !== 'paused')) return false;
      if (method === 'pauseSession' && old.status !== 'active') return false;
      if (method === 'resumeSession' && old.status !== 'paused') return false;
      if (nativeMode) {
        var updated = nativeData(nativeCall(method, Object.assign({ id: id }, fields)));
        if (!updated || updated.id !== id) return false;
        db.sessions[index] = updated;
        return persist();
      }
      var at = now(), s = Object.assign({}, old, { last_active_at: at });
      if (method === 'touchSession') {
        if (typeof fields.completed === 'number') s.completed_question_count = fields.completed;
      } else if (method === 'resumeSession') {
        s.status = 'active';
        s.active_since = at;
        s.intervals = (old.intervals || []).concat({ start: at, end: null });
      } else {
        if (old.status === 'active' && old.active_since) {
          s.duration_ms = (Number(old.duration_ms) || 0) + Math.max(0, at - old.active_since);
        }
        s.intervals = (old.intervals || []).map(function (iv) {
          return iv.end == null ? { start: iv.start, end: Math.max(iv.start, at) } : iv;
        });
        s.active_since = null;
        s.status = fields.status || 'paused';
        if (method === 'endSession') s.ended_at = at;
      }
      db.sessions[index] = s;
      if (persist()) return true;
      db.sessions[index] = old;
      return false;
    }
    function pauseSession(id) { return changeSession('pauseSession', id, {}); }
    function resumeSession(id) { return changeSession('resumeSession', id, {}); }
    function touchSession(id, completed) { return changeSession('touchSession', id, { completed: completed }); }
    function endSession(id, status) { return changeSession('endSession', id, { status: status || 'completed' }); }

    function appendAttempt(attempt, qs, completed) {
      db.attempts.push(attempt);
      if (qs) db.qstats[attempt.qid] = qs;
      var session = attempt.session_id && sessionById(attempt.session_id);
      if (session && session.status === 'active') {
        if (typeof completed === 'number') session.completed_question_count = completed;
        session.last_active_at = now();
      }
    }
    function recordAttempt(payload) {
      init();
      if (!ready) return { ok: false, error: lastError };
      payload = payload || {};
      var token = payload.token || ('t' + now().toString(36) + Math.random().toString(36).slice(2, 8));
      if (nativeMode) {
        var nr = nativeCall('recordAttempt', {
          token: token, qid: payload.qid, session_id: payload.session_id || null,
          answer: payload.answer || {}, is_correct: payload.is_correct ? 1 : 0,
          started_at: payload.started_at == null ? null : payload.started_at,
          submitted_at: payload.submitted_at || now(),
          duration_ms: payload.duration_ms == null ? null : payload.duration_ms,
          completed: payload.completed, source: payload.source || 'custom', meta: payload.meta || {}, legacy: 0
        });
        if (!nr.ok) return { ok: false, duplicate: false, attempt: null, error: nr.error || 'native record failed' };
        var na = nativeData(nr);
        if (!na || !na.id) return { ok: false, duplicate: false, attempt: null, error: 'native record returned no attempt' };
        if (nr.duplicate && db.attempts.some(function (x) { return x.id === na.id; }))
          return { ok: true, duplicate: true, attempt: na, error: '' };
        appendAttempt(na, nr.qstats, payload.completed);
        persist();
        return { ok: true, duplicate: !!nr.duplicate, attempt: na, error: '' };
      }
      var old = tokenIndex().get(token);
      if (old) {
        return { ok: true, duplicate: true, attempt: old, error: '' };
      }
      var qid = payload.qid;
      if (!qid) return { ok: false, duplicate: false, attempt: null, error: 'missing qid' };
      var ts = Number(payload.submitted_at) || now();
      var previous = db.qstats[qid];
      var qs = Object.assign({ n: 0, nSince: 0, legacy: 0, first_at: null, first_correct: null }, previous);
      // Legacy progress is a snapshot. It cannot tell us the original attempt number.
      qs.n++;
      qs.nSince++;
      var number = qs.legacy ? null : qs.n, first = qs.legacy ? null : number === 1;
      if (!qs.first_at || ts < qs.first_at) { qs.first_at = ts; qs.first_correct = payload.is_correct ? 1 : 0; }
      var duration = payload.duration_ms == null ? null : Number(payload.duration_ms);
      if (!isFinite(duration) || duration < 0) duration = null;
      if (duration !== null && duration > 6 * 3600 * 1000) duration = 6 * 3600 * 1000;
      var submitted = ts;
      var started = payload.started_at == null ? NaN : Number(payload.started_at);
      if (!isFinite(started) || started < 0 || started > submitted) started = duration !== null ? submitted - duration : null;
      var answer = payload.answer && typeof payload.answer === 'object' ? payload.answer : {};
      var attempt = {
        id: uid('a'), token: token, qid: qid, session_id: payload.session_id || null,
        answer: { selected: answer.selected == null ? null : answer.selected,
          correct: answer.correct == null ? null : answer.correct,
          type: answer.type || 'choice' },
        is_correct: payload.is_correct ? 1 : 0,
        started_at: started, submitted_at: submitted, duration_ms: duration,
        attempt_number: number, is_first: first,
        source: payload.source || 'custom', legacy: 0, created_at: now(),
        meta: payload.meta && typeof payload.meta === 'object' ? payload.meta : {}
      };
      // Undo just this append on quota failure. Avoid serializing the entire history twice.
      var session = attempt.session_id && sessionById(attempt.session_id);
      var oldCompleted = session && session.completed_question_count, lastActive = session && session.last_active_at;
      appendAttempt(attempt, qs, payload.completed);
      if (!persist()) {
        db.attempts.pop();
        if (previous) db.qstats[qid] = previous; else delete db.qstats[qid];
        if (session) { session.completed_question_count = oldCompleted; session.last_active_at = lastActive; }
        return { ok: false, duplicate: false, attempt: null, error: lastError };
      }
      byToken.set(token, attempt);
      return { ok: true, duplicate: false, attempt: attempt, error: '' };
    }
    function compareAttempts(a, b) {
      return (Number(a.submitted_at) || 0) - (Number(b.submitted_at) || 0) ||
        (Number(a.created_at) || 0) - (Number(b.created_at) || 0);
    }
    function attemptsFor(qid) {
      init();
      return db.attempts.filter(function (a) { return a.qid === qid; }).sort(compareAttempts);
    }
    function attemptTotals(visit) {
      var totals = { total: 0, correct: 0, first: 0, firstCorrect: 0, repeat: 0, legacy: 0, sessions: db.sessions.length };
      db.attempts.forEach(function (a) {
        if (a.legacy) { totals.legacy++; return; }
        totals.total++;
        if (a.is_correct) totals.correct++;
        if (a.is_first === true || a.is_first === 1) {
          totals.first++;
          if (a.is_correct) totals.firstCorrect++;
        } else if (a.is_first === false || a.is_first === 0) totals.repeat++;
        if (visit) visit(a);
      });
      return totals;
    }
    function stats() {
      init();
      return attemptTotals();
    }
    function sessionSpans(s, at) {
      at = Number(at) || now();
      var start = Number(s.started_at) || 0;
      var active = s.status === 'active' ? Number(s.active_since) || 0 : 0;
      var duration = Math.max(0, Number(s.duration_ms) || 0);
      var last = Math.max(active, Number(s.last_active_at) || 0);
      // Activity confirms the session is fresh; it must not move the interval start.
      var liveEnd = at - last > 4 * 3600000 ? last : at;
      var firstKnown = active || Infinity;
      var spans = (Array.isArray(s.intervals) ? s.intervals : []).reduce(function (out, iv) {
        var a = Number(iv.start), b = Number(iv.end);
        if (iv.end == null || !(a > 0 && b > a)) return out;
        firstKnown = Math.min(firstKnown, a);
        duration -= b - a;
        if (at > a) out.push([a, Math.min(b, at)]);
        return out;
      }, []);
      // Older rows may lack the first interval (or all intervals).
      var oldEnd = Math.min(start + duration, firstKnown, at);
      if (start > 0 && oldEnd > start) spans.unshift([start, oldEnd]);
      if (active > 0 && liveEnd > active) spans.push([active, liveEnd]);
      return spans;
    }
    function sessionOverlapMs(s, from, to, at) {
      var sum = 0;
      sessionSpans(s, at).forEach(function (sp) {
        var a = Math.max(sp[0], from), b = Math.min(sp[1], to);
        if (b > a) sum += b - a;
      });
      return sum;
    }
    function dayBounds(at) {
      var date = new Date(at);
      var start = date.setHours(0, 0, 0, 0);
      return { start: start, end: date.setDate(date.getDate() + 1) };
    }
    function submittedToday(a, day) {
      return a.submitted_at >= day.start && a.submitted_at < day.end;
    }
    function today(at) {
      init();
      at = Number(at) || now();
      var day = dayBounds(at);
      var total = 0, durationMs = 0;
      db.attempts.forEach(function (a) {
        if (!a.legacy && submittedToday(a, day)) total++;
      });
      db.sessions.forEach(function (s) {
        if (s.status !== 'cancelled') durationMs += sessionOverlapMs(s, day.start, day.end, at);
      });
      return { total: total, durationMs: durationMs };
    }
    function overview(at) {
      init();
      at = Number(at) || now();
      var seen = new Set(), recent = [];
      var day = dayBounds(at);
      var totalMs = 0, todayMs = 0, todayAttempts = 0, todaySessions = 0;
      var totals = attemptTotals(function (a) {
        seen.add(a.qid);
        if (submittedToday(a, day)) todayAttempts++;
        // Imported attempts may be out of order. Keep only the five newest.
        var i = recent.length;
        while (i && compareAttempts(a, recent[i - 1]) >= 0) i--;
        if (i < 5) {
          recent.splice(i, 0, a);
          if (recent.length > 5) recent.pop();
        }
      });
      db.sessions.forEach(function (s) {
        if (s.status === 'cancelled') return;
        var todayPart = 0;
        sessionSpans(s, at).forEach(function (sp) {
          totalMs += sp[1] - sp[0];
          todayPart += Math.max(0, sp[1] - Math.max(sp[0], day.start));
        });
        if (todayPart > 0) { todayMs += todayPart; todaySessions++; }
      });
      totals.questions = seen.size;
      totals.totalMs = totalMs;
      totals.todayMs = todayMs;
      totals.todayAttempts = todayAttempts;
      totals.todaySessions = todaySessions;
      totals.recent = recent.map(function (a) {
        return { id: a.id, qid: a.qid, ok: !!a.is_correct, at: a.submitted_at, source: a.source, duration: a.duration_ms, number: a.attempt_number };
      });
      return totals;
    }
    function restoreBackup() {
      var b = readJson(BACKUP, null);
      if (!b || !b.data) return { ok: false, error: 'no backup' };
      flushMirror();
      Object.keys(b.data).forEach(function (k) {
        if (b.data[k] == null) localStorage.removeItem(k);
        else localStorage.setItem(k, b.data[k]);
      });
      try { localStorage.removeItem(KEY); } catch (e) {}
      db = null; ready = false; nativeMode = false;
      return { ok: true, error: '' };
    }
    function getSession(id) { init(); return sessionById(id); }
    function attemptList() { init(); return db.attempts.slice(); }
    function sessionList() { init(); return db.sessions.slice(); }
    function exportBundle() {
      init();
      return { v: 2, exported_at: now(), device_id: db.meta && db.meta.device_id || '',
        attempts: db.attempts.slice(), sessions: db.sessions.slice(),
        deleted_attempts: db.deletedAttempts || [], deleted_sessions: db.deletedSessions || [],
        favorites: readJson('km.favs', []), favEvents: readJson('km.fav.events', []) };
    }
    function rebuildQstats(attempts) {
      var out = Object.create(null), earliestId = Object.create(null);
      attempts.forEach(function (a) {
        var q = out[a.qid] || (out[a.qid] = { n: 0, nSince: 0, legacy: 0, first_at: null, first_correct: null });
        q.n++;
        if (!a.legacy) {
          q.nSince++;
          var time = Number(a.submitted_at);
          if (time > 0 && (q.first_at == null || time < q.first_at ||
              (time === q.first_at && String(a.id) < earliestId[a.qid]))) {
            q.first_at = time;
            q.first_correct = a.is_correct ? 1 : 0;
            earliestId[a.qid] = String(a.id);
          }
        } else q.legacy = 1;
      });
      return out;
    }
    function deleteAttempt(id) {
      init();
      if (!ready) return { ok: false, error: lastError };
      if (nativeMode) {
        var nr = nativeCall('deleteAttempt', { id: id });
        if (!nr.ok) return nr;
        var ns = nativeCall('snapshot');
        if (!ns.ok || !ns.data) return { ok: false, error: '删除后读取失败' };
        db = nativeStore(ns.data);
        scheduleMirror();
        return { ok: true };
      }
      var i = db.attempts.findIndex(function (a) { return a.id === id; });
      if (i < 0) return { ok: false, error: 'attempt not found' };
      var before = JSON.stringify(db);
      var removed = db.attempts.splice(i, 1)[0];
      if (removed.token && byToken) byToken.delete(removed.token);
      db.deletedAttempts = db.deletedAttempts || [];
      db.deletedAttempts.push({ id: id, at: now() });
      var remaining = db.attempts.filter(function (a) { return a.qid === removed.qid; });
      if (remaining.length) db.qstats[removed.qid] = rebuildQstats(remaining)[removed.qid];
      else delete db.qstats[removed.qid];
      var saved = saveOrRollback(before);
      return saved.ok ? { ok: true } : { ok: false, error: saved.error };
    }
    function importBundle(bundle) {
      init();
      if (!ready) return { ok: false, error: lastError };
      if (!bundle || Number(bundle.v) !== 2 || !Array.isArray(bundle.attempts) ||
          ['sessions','deleted_attempts','deleted_sessions','favorites'].some(function (key) {
            return bundle[key] != null && !Array.isArray(bundle[key]);
          })) {
        return { ok: false, error: '同步文件不是 v2 格式' };
      }
      if (nativeMode) {
        var r = nativeCall('importBundle', { store: bundle });
        if (!r.ok) return r;
        var snap = nativeCall('snapshot');
        if (!snap.ok || !snap.data) return { ok: false, error: '导入后读取失败' };
        db = nativeStore(snap.data);
        scheduleMirror();
        return finishImport(bundle, Number((r.data || r).attempts) || 0);
      }
      var before = JSON.stringify(db);
      function deletionIndex(existing, incoming) {
        var index = Object.create(null);
        (existing || []).concat(incoming || []).forEach(function (d) {
          if (typeof d === 'string') d = { id: d, at: now() };
          if (d && d.id && !index[d.id]) index[d.id] = d;
        });
        return index;
      }
      var dels = deletionIndex(db.deletedAttempts, bundle.deleted_attempts);
      var dsess = deletionIndex(db.deletedSessions, bundle.deleted_sessions);
      db.deletedAttempts = Object.keys(dels).map(function (k) { return dels[k]; });
      db.deletedSessions = Object.keys(dsess).map(function (k) { return dsess[k]; });
      var seenA = Object.create(null), seenS = Object.create(null);
      byToken = null;
      db.attempts = db.attempts.filter(function (a) { return !dels[a.id]; });
      db.sessions = db.sessions.filter(function (x) { return !dsess[x.id]; });
      db.attempts.forEach(function (a) { seenA[a.id] = 1; });
      db.sessions.forEach(function (s) { seenS[s.id] = 1; });
      var added = 0, tokens = tokenIndex();
      bundle.attempts.forEach(function (a) {
        if (!a || !a.id || seenA[a.id] || dels[a.id] || !a.qid) return;
        if (a.token && tokens.has(a.token)) return;
        if (a.token) tokens.set(a.token, a);
        seenA[a.id] = 1; db.attempts.push(a); added++;
      });
      (bundle.sessions || []).forEach(function (s) {
        if (!s || !s.id || seenS[s.id] || dsess[s.id]) return;
        seenS[s.id] = 1; db.sessions.push(s);
      });
      db.qstats = rebuildQstats(db.attempts);
      var saved = saveOrRollback(before);
      if (!saved.ok) return saved;
      return finishImport(bundle, added);
    }
    function finishImport(bundle, added) {
      // Both backends store favourites separately. Never overwrite the attempt result on failure.
      if (bundle.favorites && bundle.favorites.length) {
        var merged = new Set(readJson('km.favs', [])), size = merged.size;
        bundle.favorites.forEach(function (id) { if (typeof id === 'string' && id) merged.add(id); });
        if (merged.size > size) {
          try { localStorage.setItem('km.favs', JSON.stringify(Array.from(merged))); }
          catch (e) { return { ok: false, added: added, error: '记录已合并，收藏保存失败，请重试。' }; }
          if (typeof favorites !== 'undefined') favorites = merged;
        }
      }
      return { ok: true, added: added };
    }
    return {
      init: init, beginSession: beginSession, pauseSession: pauseSession, resumeSession: resumeSession,
      touchSession: touchSession, endSession: endSession, recordAttempt: recordAttempt,
      attemptsFor: attemptsFor, attemptList: attemptList, sessionList: sessionList, sessionSpans: sessionSpans, sessionOverlapMs: sessionOverlapMs,
      exportBundle: exportBundle, importBundle: importBundle, deleteAttempt: deleteAttempt,
      stats: stats, today: today, overview: overview, restoreBackup: restoreBackup, getSession: getSession,
      keys: { main: KEY, backup: BACKUP },
      get boot() { return BOOT; }, get error() { return lastError; }
    };
  })();

  try { window.StudyDB = StudyDB; } catch (e) {}
