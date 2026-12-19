  /* v2.3.11 local study data store. One localStorage key keeps each commit atomic. */
  var StudyDB = (function () {
    'use strict';
    var KEY = 'km.sdb.v1', BACKUP = 'km.sdb.backup.v1', SCHEMA = 1;
    var BOOT = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    var db = null, lastError = '', ready = false, nativeMode = false;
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
        v: SCHEMA, created_at: now(), seq: 0,
        migration: { legacy: !!(s.migration && s.migration.legacy), count: Number(s.migration && s.migration.count) || 0, at: s.migration && s.migration.at },
        qstats: s.qstats || {}, attempts: s.attempts || [], sessions: s.sessions || [], tokens: {},
        deletedAttempts: s.deletedAttempts || s.deleted_attempts || [], deletedSessions: s.deletedSessions || s.deleted_sessions || []
      };
    }
    function nativeAdopt(candidate) {
      db = candidate;
      if (!db.tokens) db.tokens = {};
      if (!db.migration) db.migration = { legacy: false, count: 0, at: null };
      if (!migrateLegacy()) return false;
      var imported = nativeCall('importLegacy', { store: db });
      if (!imported.ok) return false;
      var again = nativeCall('snapshot');
      if (!again.ok || !again.data) return false;
      db = nativeStore(again.data);
      nativeMode = true; ready = true;
      return true;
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
        qstats: {}, attempts: [], sessions: [], tokens: {}, deletedAttempts: [], deletedSessions: [] };
    }
    function persist() {
      if (nativeMode) {
        try { localStorage.setItem(KEY, JSON.stringify(db)); } catch (e) {}
        lastError = '';
        return true;
      }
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
        Object.keys(progress).forEach(function (qid) {
          var v = progress[qid];
          if (!v || typeof v !== 'object' || (v.r !== 1 && v.r !== -1)) return;
          var id = 'legacy:' + qid;
          if (db.attempts.some(function (a) { return a.id === id; })) return;
          var ts = Number(v.t);
          db.attempts.push({
            id: id, token: null, qid: qid, session_id: null,
            answer: { selected: v.k || null, correct: null, type: 'legacy' },
            is_correct: v.r > 0 ? 1 : 0,
            started_at: null, submitted_at: ts > 0 ? ts : null, duration_ms: null,
            attempt_number: null, is_first: null, source: 'legacy', legacy: 1,
            created_at: now(), meta: {}
          });
          db.qstats[qid] = { n: 0, nSince: 0, legacy: 1, first_at: null, first_correct: null };
          count++;
        });
      }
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
    function init() {
      if (ready) return { ok: true, error: '', migrated: db.migration.count };
      if (nativeApi) {
        nativeCall('boot', { id: BOOT });
        var snap = nativeCall('snapshot');
        if (snap.ok && snap.data) {
          if (snap.data.attempts && (snap.data.attempts.length || snap.data.sessions.length ||
              (snap.data.migration && snap.data.migration.legacy))) {
            db = nativeStore(snap.data);
            nativeMode = true; ready = true;
            return { ok: true, error: '', migrated: db.migration.count };
          }
          var localRaw = readRaw(KEY), local = null;
          if (localRaw) { try { local = JSON.parse(localRaw); } catch (e) {} }
          if (local && local.v === SCHEMA && local.attempts && local.sessions && local.qstats) {
            if (nativeAdopt(local)) return { ok: true, error: '', migrated: db.migration.count };
            db = local;
            if (!db.tokens) db.tokens = {};
            if (!db.migration) db.migration = { legacy: false, count: 0, at: null };
            nativeMode = false; ready = true;
            lastError = 'native import failed; using local storage';
            return { ok: false, error: lastError, migrated: db.migration.count };
          }
          if (readJson('km.progress', null)) {
            if (nativeAdopt(blank())) return { ok: true, error: '', migrated: db.migration.count };
          }
          db = blank(); nativeMode = true; ready = true;
          return { ok: true, error: '', migrated: 0 };
        }
      }
      var raw = readRaw(KEY), loaded = null;
      if (raw) {
        try { loaded = JSON.parse(raw); } catch (e) { lastError = 'corrupt study store'; }
      }
      if (loaded && loaded.v === SCHEMA && loaded.attempts && loaded.sessions && loaded.qstats) {
        db = loaded;
        if (!db.tokens) db.tokens = {};
        if (!db.migration) db.migration = { legacy: false, count: 0, at: null };
        var dirty = markBootInterrupted();
        if (!migrateLegacy()) return { ok: false, error: lastError, migrated: 0 };
        if (dirty || !raw || !db.migration.legacy) persist();
        ready = true;
        return { ok: true, error: '', migrated: db.migration.count };
      }
      if (raw) {
        try { localStorage.setItem('km.sdb.corrupt', raw.slice(0, 1024 * 1024)); } catch (e) {}
      }
      db = blank();
      if (!migrateLegacy()) return { ok: false, error: lastError, migrated: 0 };
      if (!persist()) return { ok: false, error: lastError, migrated: 0 };
      ready = true;
      return { ok: true, error: '', migrated: db.migration.count };
    }
    function saveOrRollback(before) {
      if (persist()) return { ok: true, error: '' };
      try { db = JSON.parse(before); } catch (e) { db = blank(); }
      return { ok: false, error: lastError || 'study store write failed' };
    }
    function sessionById(id) {
      for (var i = 0; i < db.sessions.length; i++) if (db.sessions[i].id === id) return db.sessions[i];
      return null;
    }
    function beginSession(opts) {
      init();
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
      var s = {
        id: uid('s'), boot_id: BOOT, source: opts.source || 'custom', title: opts.title || '',
        back: opts.back || '', started_at: now(), ended_at: null, duration_ms: 0,
        status: 'active', completed_question_count: Number(opts.completed) || 0,
        last_active_at: now(), total_questions: Number(opts.total) || 0,
        active_since: now(), legacy_results: Number(opts.legacyResults) || 0,
        intervals: [{ start: now(), end: null }]
      };
      db.sessions.push(s);
      if (!persist()) { db.sessions.pop(); return { ok: false, session: null, error: lastError }; }
      return { ok: true, session: s, error: '' };
    }
    function replaceSession(s) {
      for (var i = 0; i < db.sessions.length; i++) if (db.sessions[i].id === s.id) { db.sessions[i] = s; return; }
      db.sessions.push(s);
    }
    function pauseSession(id) {
      init();
      if (nativeMode) {
        var nr = nativeCall('pauseSession', { id: id });
        var ns = nativeData(nr);
        if (!ns) return false;
        replaceSession(ns); persist(); return true;
      }
      var s = sessionById(id);
      if (!s || s.status !== 'active' || !s.active_since) return false;
      var add = Math.max(0, now() - s.active_since);
      if (!isFinite(add)) add = 0;
      s.duration_ms = Number(s.duration_ms || 0) + add;
      if (Array.isArray(s.intervals)) {
        for (var ii = s.intervals.length - 1; ii >= 0; ii--) {
          if (s.intervals[ii].end == null) { s.intervals[ii].end = now(); break; }
        }
      }
      s.active_since = null; s.status = 'paused'; s.last_active_at = now();
      persist();
      return true;
    }
    function resumeSession(id) {
      init();
      if (nativeMode) {
        var nr = nativeCall('resumeSession', { id: id });
        var ns = nativeData(nr);
        if (!ns) return false;
        replaceSession(ns); persist(); return true;
      }
      var s = sessionById(id);
      if (!s || s.status !== 'paused') return false;
      s.status = 'active'; s.active_since = now(); s.last_active_at = now();
      if (!Array.isArray(s.intervals)) s.intervals = [];
      s.intervals.push({ start: now(), end: null });
      persist();
      return true;
    }
    function touchSession(id, completed) {
      init();
      if (nativeMode) {
        var nr = nativeCall('touchSession', { id: id, completed: typeof completed === 'number' ? completed : null });
        var ns = nativeData(nr);
        if (!ns) return false;
        replaceSession(ns); persist(); return true;
      }
      var s = sessionById(id);
      if (!s) return false;
      if (typeof completed === 'number') s.completed_question_count = completed;
      s.last_active_at = now();
      if (s.status === 'completed' || s.status === 'interrupted' || s.status === 'cancelled') return true;
      persist();
      return true;
    }
    function endSession(id, status) {
      init();
      if (nativeMode) {
        var nr = nativeCall('endSession', { id: id, status: status || 'completed' });
        var ns = nativeData(nr);
        if (!ns) return false;
        replaceSession(ns); persist(); return true;
      }
      var s = sessionById(id);
      if (!s) return false;
      if (s.status === 'active' && s.active_since) {
        s.duration_ms = Number(s.duration_ms || 0) + Math.max(0, now() - s.active_since);
      }
      if (Array.isArray(s.intervals)) {
        for (var ii = s.intervals.length - 1; ii >= 0; ii--) {
          if (s.intervals[ii].end == null) { s.intervals[ii].end = now(); break; }
        }
      }
      s.active_since = null;
      s.ended_at = now();
      s.last_active_at = now();
      s.status = status || 'completed';
      persist();
      return true;
    }
    function recordAttempt(payload) {
      init();
      payload = payload || {};
      var token = payload.token || ('t' + now().toString(36) + Math.random().toString(36).slice(2, 8));
      if (nativeMode) {
        var nr = nativeCall('recordAttempt', {
          token: token, qid: payload.qid, session_id: payload.session_id || null,
          answer: payload.answer || {}, is_correct: payload.is_correct ? 1 : 0,
          started_at: payload.started_at == null ? null : payload.started_at,
          submitted_at: payload.submitted_at || now(),
          duration_ms: payload.duration_ms == null ? null : payload.duration_ms,
          source: payload.source || 'custom', meta: payload.meta || {}, legacy: 0
        });
        if (!nr.ok) return { ok: false, duplicate: false, attempt: null, error: nr.error || 'native record failed' };
        var na = nativeData(nr);
        if (!na) return { ok: false, duplicate: false, attempt: null, error: 'native record returned no attempt' };
        if (!db.attempts.some(function (x) { return x.id === na.id; })) db.attempts.push(na);
        db.tokens[token] = na.id;
        db.qstats[na.qid] = nr.qstats || db.qstats[na.qid];
        var tokKeys = Object.keys(db.tokens);
        for (var ti = 0; ti < tokKeys.length - 500; ti++) delete db.tokens[tokKeys[ti]];
        if (payload.session_id) {
          var ns = sessionById(payload.session_id);
          if (ns) {
            if (typeof payload.completed === 'number') ns.completed_question_count = payload.completed;
            ns.last_active_at = now();
          }
        }
        persist();
        return { ok: true, duplicate: !!nr.duplicate, attempt: na, error: '' };
      }
      if (db.tokens[token]) {
        var old = db.attempts.filter(function (a) { return a.id === db.tokens[token]; })[0] || null;
        return { ok: true, duplicate: true, attempt: old, error: '' };
      }
      var qid = payload.qid;
      if (!qid) return { ok: false, duplicate: false, attempt: null, error: 'missing qid' };
      var before = JSON.stringify(db);
      var ts = Number(payload.submitted_at) || now();
      var qs = db.qstats[qid] || { n: 0, nSince: 0, legacy: 0, first_at: null, first_correct: null };
      var number = null, first = null;
      if (qs.legacy) { qs.nSince = Number(qs.nSince || 0) + 1; }
      else {
        qs.n = Number(qs.n || 0) + 1;
        number = qs.n;
        first = number === 1;
        if (first) { qs.first_at = ts; qs.first_correct = payload.is_correct ? 1 : 0; }
      }
      var duration = Number(payload.duration_ms);
      if (!isFinite(duration) || duration < 0) duration = null;
      if (duration !== null && duration > 6 * 3600 * 1000) duration = 6 * 3600 * 1000;
      var submitted = ts;
      var started = Number(payload.started_at);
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
      db.attempts.push(attempt);
      db.qstats[qid] = qs;
      db.tokens[token] = attempt.id;
      var tokKeys = Object.keys(db.tokens);
      for (var i = 0; i < tokKeys.length - 500; i++) delete db.tokens[tokKeys[i]];
      if (payload.session_id) {
        var s = sessionById(payload.session_id);
        if (s) {
          if (typeof payload.completed === 'number') s.completed_question_count = payload.completed;
          s.last_active_at = now();
        }
      }
      var saved = saveOrRollback(before);
      if (!saved.ok) return { ok: false, duplicate: false, attempt: null, error: saved.error };
      return { ok: true, duplicate: false, attempt: attempt, error: '' };
    }
    function attemptsFor(qid) {
      init();
      return db.attempts.filter(function (a) { return a.qid === qid; }).sort(function (a, b) {
        return (a.submitted_at || 0) - (b.submitted_at || 0) || a.created_at - b.created_at;
      });
    }
    function stats() {
      init();
      var all = db.attempts.filter(function (a) { return !a.legacy; });
      var correct = all.filter(function (a) { return a.is_correct; }).length;
      var first = all.filter(function (a) { return a.is_first === true; });
      var firstCorrect = first.filter(function (a) { return a.is_correct; }).length;
      return { total: all.length, correct: correct, first: first.length,
        firstCorrect: firstCorrect, repeat: all.length - first.length,
        legacy: db.attempts.length - all.length, sessions: db.sessions.length };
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
    function overview(at) {
      init();
      at = Number(at) || now();
      var all = db.attempts.filter(function (a) { return !a.legacy; });
      var first = all.filter(function (a) { return a.is_first === true; });
      var correct = all.filter(function (a) { return a.is_correct; }).length;
      var firstCorrect = first.filter(function (a) { return a.is_correct; }).length;
      var seen = {}, questions = 0;
      all.forEach(function (a) { if (!seen[a.qid]) { seen[a.qid] = 1; questions++; } });
      var day = new Date(at); day.setHours(0, 0, 0, 0);
      var todayStart = day.getTime(), totalMs = 0, todayMs = 0, todayAttempts = 0, todaySessions = 0;
      all.forEach(function (a) {
        if ((Number(a.submitted_at) || 0) >= todayStart) todayAttempts++;
      });
      db.sessions.forEach(function (s) {
        if (s.status === 'cancelled') return;
        var todayPart = 0;
        sessionSpans(s, at).forEach(function (sp) {
          totalMs += sp[1] - sp[0];
          todayPart += Math.max(0, sp[1] - Math.max(sp[0], todayStart));
        });
        if (todayPart > 0) { todayMs += todayPart; todaySessions++; }
      });
      var recent = all.slice().sort(function (a, b) {
        return (Number(a.submitted_at) || 0) - (Number(b.submitted_at) || 0) || (a.created_at || 0) - (b.created_at || 0);
      }).slice(-5).reverse().map(function (a) {
        return { id: a.id, qid: a.qid, ok: !!a.is_correct, at: a.submitted_at, source: a.source, duration: a.duration_ms, number: a.attempt_number };
      });
      return { total: all.length, correct: correct, first: first.length, firstCorrect: firstCorrect,
        repeat: all.length - first.length, legacy: db.attempts.length - all.length,
        questions: questions, sessions: db.sessions.length, totalMs: totalMs, todayMs: todayMs,
        todayAttempts: todayAttempts, todaySessions: todaySessions, recent: recent };
    }
    function restoreBackup() {
      var b = readJson(BACKUP, null);
      if (!b || !b.data) return { ok: false, error: 'no backup' };
      Object.keys(b.data).forEach(function (k) {
        if (b.data[k] == null) localStorage.removeItem(k);
        else localStorage.setItem(k, b.data[k]);
      });
      try { localStorage.removeItem(KEY); } catch (e) {}
      db = null; ready = false;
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
      var out = {};
      attempts.slice().sort(function (a, b) {
        return (Number(a.submitted_at) || 0) - (Number(b.submitted_at) || 0) || String(a.id).localeCompare(String(b.id));
      }).forEach(function (a) {
        var q = out[a.qid] || (out[a.qid] = { n: 0, n_since: 0, legacy: 1, first_at: null, first_correct: null });
        q.n++;
        if (!a.legacy) {
          q.n_since++;
          if (q.first_at == null) { q.first_at = a.submitted_at || null; q.first_correct = !!a.is_correct; }
          q.legacy = 0;
        }
      });
      return out;
    }
    function deleteAttempt(id) {
      init();
      if (nativeMode) {
        var nr = nativeCall('deleteAttempt', { id: id });
        if (!nr.ok) return nr;
        var ns = nativeCall('snapshot');
        if (!ns.ok || !ns.data) return { ok: false, error: '删除后读取失败' };
        db = nativeStore(ns.data);
        return { ok: true };
      }
      var a = null, i;
      for (i = 0; i < db.attempts.length; i++) if (db.attempts[i].id === id) { a = db.attempts[i]; break; }
      if (!a) return { ok: false, error: 'attempt not found' };
      var before = JSON.stringify(db);
      db.deletedAttempts = db.deletedAttempts || [];
      db.deletedAttempts.push({ id: id, at: now() });
      db.attempts = db.attempts.filter(function (x) { return x.id !== id; });
      db.qstats = rebuildQstats(db.attempts);
      var saved = saveOrRollback(before);
      return saved.ok ? { ok: true } : { ok: false, error: saved.error };
    }
    function importBundle(bundle) {
      init();
      if (!bundle || Number(bundle.v) !== 2 || !Array.isArray(bundle.attempts)) {
        return { ok: false, error: '同步文件不是 v2 格式' };
      }
      if (nativeMode) {
        var r = nativeCall('importBundle', { store: bundle });
        if (!r.ok) return r;
        var snap = nativeCall('snapshot');
        if (!snap.ok || !snap.data) return { ok: false, error: '导入后读取失败' };
        db = nativeStore(snap.data);
        return { ok: true, added: Number(r.attempts) || 0 };
      }
      var before = JSON.stringify(db);
      var dels = {}, dsess = {};
      (db.deletedAttempts || []).concat(bundle.deleted_attempts || []).forEach(function (d) { if (d && d.id) dels[d.id] = d; });
      (db.deletedSessions || []).concat(bundle.deleted_sessions || []).forEach(function (d) { if (d && d.id) dsess[d.id] = d; });
      db.deletedAttempts = Object.keys(dels).map(function (k) { return dels[k]; });
      db.deletedSessions = Object.keys(dsess).map(function (k) { return dsess[k]; });
      var seenA = {}, seenS = {};
      db.attempts = db.attempts.filter(function (a) { return !dels[a.id]; });
      db.sessions = db.sessions.filter(function (x) { return !dsess[x.id]; });
      db.attempts.forEach(function (a) { seenA[a.id] = 1; });
      db.sessions.forEach(function (s) { seenS[s.id] = 1; });
      var added = 0;
      bundle.attempts.forEach(function (a) {
        if (!a || !a.id || seenA[a.id] || dels[a.id] || !a.qid) return;
        seenA[a.id] = 1; db.attempts.push(a); added++;
      });
      (bundle.sessions || []).forEach(function (s) {
        if (!s || !s.id || seenS[s.id] || dsess[s.id]) return;
        seenS[s.id] = 1; db.sessions.push(s);
      });
      db.qstats = rebuildQstats(db.attempts);
      if (Array.isArray(bundle.favorites)) {
        var fav = readJson('km.favs', []);
        var fs = {};
        fav.forEach(function (x) { fs[x] = 1; });
        bundle.favorites.forEach(function (x) { if (x && !fs[x]) { fs[x] = 1; fav.push(x); } });
        localStorage.setItem('km.favs', JSON.stringify(fav));
      }
      var saved = saveOrRollback(before);
      if (!saved.ok) return { ok: false, error: saved.error || '写入失败' };
      return { ok: true, added: added };
    }
    return {
      init: init, beginSession: beginSession, pauseSession: pauseSession, resumeSession: resumeSession,
      touchSession: touchSession, endSession: endSession, recordAttempt: recordAttempt,
      attemptsFor: attemptsFor, attemptList: attemptList, sessionList: sessionList, sessionSpans: sessionSpans, sessionOverlapMs: sessionOverlapMs,
      exportBundle: exportBundle, importBundle: importBundle, deleteAttempt: deleteAttempt,
      stats: stats, overview: overview, restoreBackup: restoreBackup, getSession: getSession,
      keys: { main: KEY, backup: BACKUP },
      get boot() { return BOOT; }, get error() { return lastError; }
    };
  })();

  /* v2.3.11: small, honest learning-data panel. No fake history, no full dashboard. */
  function studyDataPct(part, total) { return total ? Math.round(part * 100 / total) + '%' : '—'; }
  function studyDataTime(ms) {
    var seconds = Math.floor(Math.max(0, Number(ms) || 0) / 1000);
    if (seconds < 60) return seconds + ' 秒';
    var m = Math.floor(seconds / 60);
    if (m < 60) return m + ' 分 ' + (seconds % 60) + ' 秒';
    return Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分';
  }
  function studyDataWhen(at) {
    if (!at) return '时间未知';
    var d = new Date(Number(at)), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function studyDataQuestion(qid) {
    try {
      var it = parseQid(qid), p = paperById(it.pid), q = paperData(it.pid).q[it.qi];
      return { text: questionSource(p.name, q.n), hash: '#/q/' + it.pid + '/' + it.qi };
    } catch (e) { return { text: qid, hash: '' }; }
  }
  var studyDataSources = { paper: '整卷', chapter: '章节', topic: '知识点', random: '随机', wrong: '错题本', favs: '收藏', search: '搜索', custom: '自定义' };
  var kmStudyDataPreviousMe = meHTML;
  meHTML = function () {
    var html = kmStudyDataPreviousMe(), ov;
    try { ov = StudyDB.overview(); } catch (e) { return html; }
    var h = '<div class="sec-title study-title" data-go="#/stats/7"><span>学习数据</span><span class="study-more">查看统计 ›</span></div><div class="card study-data">';
    if (!ov.total && !ov.totalMs) {
      h += '<p class="study-data-empty">提交作答后，可在学习统计中查看练习表现。</p>';
    } else {
      h += '<div class="study-kpis">' +
        '<div class="study-kpi"><b>' + ov.total + '</b><span>正式作答</span><small>今日 +' + ov.todayAttempts + '</small></div>' +
        '<div class="study-kpi"><b>' + studyDataTime(ov.totalMs) + '</b><span>有效学习</span><small>今日 ' + studyDataTime(ov.todayMs) + '</small></div>' +
        '</div>';
      h += '<p class="study-data-note">覆盖 ' + ov.questions + ' 道题 · ' + ov.sessions + ' 次练习' +
        (ov.todaySessions ? ' · 今日 ' + ov.todaySessions + ' 次' : '') + '</p>';
      if (ov.recent.length) {
        h += '<div class="study-recent-title">最近作答</div>';
        ov.recent.forEach(function (a) {
          var q = studyDataQuestion(a.qid), src = studyDataSources[a.source] || a.source || '';
          h += '<div class="study-recent' + (q.hash ? ' tap' : '') + '"' + (q.hash ? ' data-go="' + q.hash + '"' : '') + '>' +
            '<span class="study-recent-mark ' + (a.ok ? 'ok' : 'bad') + '">' + (a.ok ? '✓' : '✗') + '</span>' +
            '<div class="study-recent-main"><b>' + esc(q.text) + '</b><small>' + studyDataWhen(a.at) + (src ? ' · ' + esc(src) : '') +
            (a.number > 1 ? ' · 第 ' + a.number + ' 次' : '') + (a.duration != null ? ' · ' + studyDataTime(a.duration) : '') + '</small></div>' +
            (a.legacy ? '' : '<button class="study-del" data-act="study-del" data-id="' + esc(a.id) + '" aria-label="删除这条作答">×</button>') +
            '<span class="study-recent-arrow">›</span></div>';
        });
      }
    }
    h += '</div>';
    var marker = '<div class="entry tap" data-go="#/favs">';
    return html.indexOf(marker) >= 0 ? html.replace(marker, h + marker) : html;
  };
  var statView = { period: '7', from: '', to: '', chart: 'accuracy' };
  window.__statView = statView;

  function statOptions() {
    var period = statView.period;
    if (period === 'custom') {
      if (!statView.from || !statView.to || statView.from > statView.to) return { period: '7', bucket: 'day' };
      var days = Math.round((Date.parse(statView.to) - Date.parse(statView.from)) / 86400000) + 1;
      return { bucket: days <= 7 ? 'day' : days <= 60 ? 'week' : 'month', from: statView.from, to: statView.to };
    }
    return { period: period, bucket: period === 'all' ? 'month' : period === '30' ? 'week' : 'day' };
  }

  function studyStatsHTML(period) {
    var labels = [['7', '近 7 天'], ['30', '近 30 天'], ['all', '全部'], ['custom', '自定义']];
    if (labels.some(function (p) { return p[0] === period; })) statView.period = period;
    period = statView.period;
    var opts = statOptions(), report = StudyStats.report(opts), k = report.kpis;
    var h = topbar('学习统计', '', statsParent) + '<main class="main stat-page">';
    h += '<div class="stat-range"><div class="stat-seg stat-period" role="group" aria-label="统计范围">' + labels.map(function (p) {
      var selected = p[0] === period;
      return '<button type="button" data-act="stat-period" data-v="' + p[0] + '" aria-pressed="' + selected +
        '"' + (selected ? ' class="on"' : '') + '>' + p[1] + '</button>';
    }).join('') + '</div><button type="button" class="btn stat-export" data-act="stat-csv">导出 CSV</button></div>';
    if (period === 'custom') {
      h += '<div class="stat-dates"><label>开始日期<input type="date" data-act="stat-from" value="' + esc(statView.from) + '"></label>' +
        '<label>结束日期<input type="date" data-act="stat-to" value="' + esc(statView.to) + '"></label></div>';
      if (!opts.from) h += '<p class="stat-note">' + (statView.from && statView.to ?
        '开始日期晚于结束日期。当前显示近 7 天。' : '请选择起止日期。当前显示近 7 天。') + '</p>';
    }

    var metrics = [
      ['target', '正确率', studyDataPct(k.correct, k.total), k.total ? '答对 ' + k.correct + ' / ' + k.total + ' 次' : '暂无作答'],
      ['papers', '已练题目', k.questions + ' 题', '按题目去重'],
      ['time', '有效学习', studyDataTime(k.durationMs), '累计练习时长']
    ];
    h += '<div class="stat-grid">' + metrics.map(function (m) {
      return '<div class="stat-kpi"><span class="i">' + studioIcon(m[0]) + '</span><div><span>' + m[1] +
        '</span><b>' + m[2] + '</b><small>' + m[3] + '</small></div></div>';
    }).join('') + '</div>';

    var accuracy = statView.chart !== 'count', step = { day: '按日', week: '按周', month: '按月' }[report.bucket];
    h += '<section class="stat-block"><header class="stat-heading"><span class="i">' + studioIcon('chart') +
      '</span><div><h2>练习趋势</h2><p>' + step + '统计</p></div></header>' +
      '<div class="stat-chart-switch" role="group" aria-label="趋势指标">' + [['accuracy', '正确率'], ['count', '作答次数']].map(function (m) {
        var selected = statView.chart === m[0];
        return '<button type="button" data-act="stat-chart" data-v="' + m[0] + '" aria-pressed="' + selected +
          '">' + m[1] + '</button>';
      }).join('') + '</div>';
    if (k.total) {
      var bars = report.buckets.slice(-12), peak = 100, suffix = accuracy ? '%' : '';
      if (!accuracy) {
        var max = Math.max.apply(null, bars.map(function (b) { return b.total; }));
        peak = Math.max(2, Math.ceil(max / 2) * 2);
      }
      h += '<div class="stat-chart"><div class="stat-axis" aria-hidden="true"><span>' + peak + suffix +
        '</span><span>' + peak / 2 + suffix + '</span><span>0' + suffix + '</span></div>' +
        '<div class="stat-bars" role="list" aria-label="' + (accuracy ? '正确率' : '作答次数') +
        '" style="--bar-count:' + bars.length + '">';
      var selected = bars.length - 1, detail = '';
      while (selected > 0 && !bars[selected].total) selected--;
      bars.forEach(function (b, i) {
        var d = new Date(b.from);
        var label = report.bucket === 'month' ? String(d.getFullYear()).slice(2) + '/' + (d.getMonth() + 1) :
          (d.getMonth() + 1) + '/' + d.getDate();
        var value = accuracy ? (b.total ? Math.round(b.accuracy * 100) : null) : b.total;
        var display = value === null ? '—' : value + suffix;
        var description = b.key + (report.bucket === 'day' ? '' : ' 起') + ' · ' +
          (b.total ? '作答 ' + b.total + ' 次，答对 ' + b.correct + ' 次' : '暂无作答');
        if (i === selected) detail = description;
        h += '<div class="stat-bar-col" role="listitem"><button type="button" data-act="stat-bar" aria-pressed="' +
          (i === selected) + '" aria-label="' + description + '">' +
          '<span class="stat-bar-track"><span' + (value ? ' class="filled"' : '') + ' style="--bar-height:' + (value || 0) * 100 / peak + '%"><b>' +
          display + '</b></span></span><small>' + label + '</small></button></div>';
      });
      h += '</div></div><p class="stat-detail" aria-live="polite">' + detail + '</p>';
      if (bars.length < report.buckets.length) h += '<p class="stat-note">图中显示最近 12 个时段。</p>';
    } else h += '<p class="stat-empty">这段时间还没有作答。</p>';
    h += '</section>';
    var subjects = Object.keys(report.subjects).sort(function (a, b) { return report.subjects[b] - report.subjects[a]; });
    if (subjects.length) {
      h += '<section class="stat-block subject-review"><h2>练习分布</h2>';
      subjects.forEach(function (subject) {
        var count = report.subjects[subject];
        var link = META.tagTree[subject] ? '#/sec/' + encodeURIComponent(subject) : '';
        var row = '<b>' + esc(TRACK_NAME[subject] || subject) + '</b><span class="meter"><i style="width:' +
          count * 100 / k.questions + '%"></i></span><span>' + count + ' 题</span>';
        h += link ? '<a href="' + link + '" data-go="' + link + '">' + row + studioIcon('arrow') + '</a>' : '<div>' + row + '</div>';
      });
      h += '</section>';
    }
    if (report.unknown.legacy || report.unknown.missingSubmittedAt) {
      h += '<p class="stat-note">统计范围按正式作答的提交日期计算。早期记录和无提交时间的记录未纳入。</p>';
    }
    return h + '</main>' + navbar('me');
  }
  try { window.studyStatsHTML = studyStatsHTML; } catch (e) {}
  try { window.StudyDB = StudyDB; } catch (e) {}
