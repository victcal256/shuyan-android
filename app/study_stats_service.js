  /* v2.3.11 stage 6: shared, read-only statistics over formal attempts. */
  function createStudyStats(repo) {
    'use strict';
    function dateKey(ms) {
      var d = new Date(ms), p = function (n) { return (n < 10 ? '0' : '') + n; };
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
    }
    function midnight(value, end) {
      if (value == null || value === '') return null;
      if (typeof value === 'number') return value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('date must be YYYY-MM-DD');
      var d = new Date(value + 'T00:00:00');
      if (!isFinite(d.getTime()) || dateKey(d.getTime()) !== value) throw new Error('invalid date');
      if (end) d.setDate(d.getDate() + 1);
      return d.getTime();
    }
    function finiteTime(value) { var v = Number(value); return value == null || !isFinite(v) || v <= 0 ? null : v; }
    function bounds(opts) {
      opts = opts || {};
      var from = midnight(opts.from, false), to = midnight(opts.to, true);
      if (from != null && to != null && to <= from) throw new Error('to must be >= from');
      return { from: from, to: to };
    }
    function within(t, b) { return t != null && (b.from == null || t >= b.from) && (b.to == null || t < b.to); }
    function attemptMatch(a, o, b) {
      if (!a || a.legacy || !within(finiteTime(a.submitted_at), b)) return false;
      var m = a.meta || {};
      if (o.subject != null && m.subject !== o.subject) return false;
      var chapter = m.chapter != null ? m.chapter : m.section;
      if (o.chapter != null && chapter !== o.chapter) return false;
      if (o.tag != null && (!Array.isArray(m.tags) || m.tags.indexOf(o.tag) < 0)) return false;
      if (o.source != null && a.source !== o.source) return false;
      return true;
    }
    function select(o) {
      o = o || {};
      var b = bounds(o);
      return repo.attemptList().filter(function (a) { return attemptMatch(a, o, b); });
    }
    function summary(o) {
      o = o || {};
      var all = repo.attemptList(), b = bounds(o), chosen = [], legacy = 0, unknownTime = 0;
      all.forEach(function (a) {
        if (a.legacy) { legacy++; return; }
        if (finiteTime(a.submitted_at) == null) { unknownTime++; return; }
        if (attemptMatch(a, o, b)) chosen.push(a);
      });
      var correct = 0, first = 0, firstCorrect = 0, repeat = 0, unknownFirst = 0;
      var dates = [], seen = Object.create(null);
      chosen.forEach(function (a) {
        if (a.is_correct === 1 || a.is_correct === true) correct++;
        if (a.is_first === true) { first++; if (a.is_correct === 1 || a.is_correct === true) firstCorrect++; }
        else if (a.is_first === false) repeat++;
        else unknownFirst++;
        if (!seen[a.qid]) seen[a.qid] = 1;
        dates.push(Number(a.submitted_at));
      });
      dates.sort(function (a, b) { return a - b; });
      return { total: chosen.length, correct: correct, first: first, firstCorrect: firstCorrect,
        repeat: repeat, unknownFirst: unknownFirst, uniqueQuestions: Object.keys(seen).length,
        accuracy: chosen.length ? correct / chosen.length : null,
        firstAccuracy: first ? firstCorrect / first : null,
        sample: chosen.length, coverage: dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null,
        unknown: { legacy: legacy, missingSubmittedAt: unknownTime, firstOrder: unknownFirst },
        denominator: 'formal attempts with known submitted_at in selected range; firstAccuracy uses is_first=true only' };
    }
    function page(rows, opts) {
      opts = opts || {};
      var size = Math.max(1, Math.min(100, Math.floor(Number(opts.limit) || 20)));
      var offset = Math.max(0, Math.floor(Number(opts.offset) || 0));
      return { total: rows.length, offset: offset, limit: size, items: rows.slice(offset, offset + size) };
    }
    function history(qid, opts) {
      opts = opts || {};
      var rows = repo.attemptsFor(qid).filter(function (a) {
        return opts.includeLegacy || !a.legacy;
      }).sort(function (a, b) { return (Number(b.submitted_at) || 0) - (Number(a.submitted_at) || 0); });
      return page(rows, opts);
    }
    function sessions(opts) {
      opts = opts || {};
      var b = bounds(opts);
      var rows = repo.sessionList().filter(function (s) {
        return within(finiteTime(s.started_at), b) && (opts.source == null || s.source === opts.source);
      }).sort(function (a, b) { return (b.started_at || 0) - (a.started_at || 0); });
      return page(rows, opts);
    }
    function spanTimeByDay(by, span, from, to) {
      var a = Math.max(span[0], from), z = Math.min(span[1], to);
      while (a < z) {
        var d = new Date(a); d.setHours(24, 0, 0, 0);
        var e = Math.min(z, d.getTime());
        if (e <= a) break;
        by[dateKey(a)] = (by[dateKey(a)] || 0) + (e - a);
        a = e;
      }
    }
    function sessionSpans(s, at) {
      if (repo.sessionSpans) return repo.sessionSpans(s, at);
      var start = finiteTime(s.started_at); if (!start) return [];
      return [[start, Number(s.ended_at) || (s.status === 'active' ? at : start + Math.max(0, Number(s.duration_ms) || 0))]];
    }
    function dailyTime(opts) {
      opts = opts || {};
      var b = bounds(opts), by = Object.create(null), at = Date.now();
      var from = b.from == null ? 0 : b.from, to = b.to == null ? at : b.to;
      repo.sessionList().forEach(function (s) {
        if (s.status === 'cancelled' || (opts.source != null && opts.source !== s.source)) return;
        sessionSpans(s, at).forEach(function (sp) { spanTimeByDay(by, sp, from, to); });
      });
      return { days: Object.keys(by).sort().map(function (date) { return { date: date, durationMs: by[date] }; }),
        allocation: 'session_overlap', precision: 'active intervals where available; old sessions fall back to wall-clock span and may be approximate',
        unsupportedFilters: ['subject', 'chapter', 'tag'].filter(function (k) { return opts[k] != null; }) };
    }
    function dailyAttempts(opts) {
      var by = Object.create(null);
      select(opts).forEach(function (a) {
        var key = dateKey(Number(a.submitted_at)), row = by[key] || (by[key] = { date: key, total: 0, correct: 0 });
        row.total++;
        if (a.is_correct === 1 || a.is_correct === true) row.correct++;
      });
      return Object.keys(by).sort().map(function (key) { return by[key]; });
    }
    function resolve(opts) {
      opts = opts || {};
      var b = bounds(opts);
      if (b.from == null && opts.period) {
        var days = opts.period === '30' ? 30 : opts.period === 'all' ? 0 : 7;
        var end = new Date(); end.setHours(0, 0, 0, 0); end = end.getTime() + 86400000;
        b.to = end;
        b.from = days ? end - days * 86400000 : null;
      }
      return b;
    }
    function startOfBucket(ms, bucket) {
      var d = new Date(ms);
      if (bucket === 'month') d.setDate(1);
      else if (bucket === 'week') { var wd = (d.getDay() + 6) % 7; d.setDate(d.getDate() - wd); }
      d.setHours(0, 0, 0, 0);
      return d.getTime();
    }
    function shiftBucket(ms, bucket, offset) {
      var d = new Date(ms);
      if (bucket === 'month') d.setMonth(d.getMonth() + offset);
      else d.setDate(d.getDate() + (bucket === 'week' ? 7 : 1) * offset);
      return d.getTime();
    }
    function bucketKey(ms) { return dateKey(ms); }
    function dayStart(ms) { var d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }
    function report(opts) {
      opts = opts || {};
      var b = resolve(opts), bucket = opts.bucket === 'week' || opts.bucket === 'month' ? opts.bucket : 'day';
      var all = repo.attemptList(), rows = [], legacy = 0, unknownTime = 0, unknownSubject = 0, unknownFirst = 0;
      all.forEach(function (a) {
        if (a.legacy) { legacy++; return; }
        if (finiteTime(a.submitted_at) == null) { unknownTime++; return; }
        if (attemptMatch(a, opts, b)) rows.push(a);
      });
      var end = b.to || (rows.length ? dayStart(rows[rows.length - 1].submitted_at) + 86400000 : dayStart(Date.now()) + 86400000);
      var begin = b.from;
      if (!begin) {
        rows.forEach(function (a) { var t = dayStart(a.submitted_at); if (!begin || t < begin) begin = t; });
        if (!begin) begin = end - 7 * 86400000;
      }
      begin = startOfBucket(begin, bucket);
      var limitStart = shiftBucket(startOfBucket(end - 1, bucket), bucket, -399);
      var buckets = [], byKey = Object.create(null), cursor;
      for (cursor = Math.max(begin, limitStart); cursor < end; cursor = shiftBucket(cursor, bucket, 1)) {
        var key = bucketKey(cursor);
        var row = { key: key, from: cursor, to: shiftBucket(cursor, bucket, 1), total: 0, correct: 0, first: 0, firstCorrect: 0, accuracy: null };
        buckets.push(row); byKey[key] = row;
      }
      var correct = 0, first = 0, firstCorrect = 0, seen = Object.create(null), subjects = Object.create(null);
      var activeDays = new Set();
      rows.forEach(function (a) {
        var key = bucketKey(startOfBucket(a.submitted_at, bucket)), row = byKey[key];
        var right = a.is_correct === 1 || a.is_correct === true;
        activeDays.add(dateKey(a.submitted_at));
        if (right) correct++;
        if (a.is_first === true) { first++; if (right) firstCorrect++; }
        else if (a.is_first == null) unknownFirst++;
        if (row) {
          row.total++;
          if (right) row.correct++;
          if (a.is_first === true) { row.first++; if (right) row.firstCorrect++; }
        }
        if (!seen[a.qid]) {
          seen[a.qid] = 1;
          var m = a.meta || {}, s = m.subject || m.exam_track || '未标注';
          subjects[s] = (subjects[s] || 0) + 1;
          if (!m.subject) unknownSubject++;
        }
      });
      buckets.forEach(function (row) { row.accuracy = row.total ? row.correct / row.total : null; });
      var duration = 0, sessions = 0, at = Date.now();
      var from = b.from == null ? 0 : b.from, to = b.to == null ? at : b.to;
      repo.sessionList().forEach(function (s) {
        if (s.status === 'cancelled') return;
        if (opts.source != null && s.source !== opts.source) return;
        var used = 0;
        sessionSpans(s, at).forEach(function (sp) {
          var a = Math.max(sp[0], from), z = Math.min(sp[1], to);
          if (z > a) used += z - a;
        });
        if (used > 0) { duration += used; sessions++; }
      });
      return { period: opts.period || 'custom', bucket: bucket, range: { from: begin, to: end },
        buckets: buckets, kpis: { total: rows.length, correct: correct, accuracy: rows.length ? correct / rows.length : null,
          first: first, firstCorrect: firstCorrect, firstAccuracy: first ? firstCorrect / first : null,
          questions: Object.keys(seen).length, activeDays: activeDays.size, durationMs: duration, sessions: sessions },
        subjects: subjects, unknown: { legacy: legacy, missingSubmittedAt: unknownTime, missingSubject: unknownSubject, missingFirst: unknownFirst },
        denominator: 'formal attempts with known submitted_at in selected range' };
    }
    function csvCell(v) {
      var s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }

    function candidates() {
      var c = { subjects: {}, chapters: {}, tags: {}, sources: {} };
      StudyDB.attemptList().forEach(function (a) {
        var m = a.meta || {};
        if (m.subject) c.subjects[m.subject] = 1;
        if (m.chapter) c.chapters[m.chapter] = 1;
        (m.knowledge_tags || []).forEach(function (t) { if (t) c.tags[t] = 1; });
        if (a.source) c.sources[a.source] = 1;
      });
      function keys(o) { return Object.keys(o).sort(); }
      return { subjects: keys(c.subjects), chapters: keys(c.chapters), tags: keys(c.tags), sources: keys(c.sources) };
    }

    function csv(opts) {
      var b = resolve(opts);
      var rows = repo.attemptList().filter(function (a) { return attemptMatch(a, opts, b); }).slice().sort(function (a, b) { return (a.submitted_at || 0) - (b.submitted_at || 0); });
      var out = ['submitted_at,qid,is_correct,is_first,attempt_number,duration_ms,source,subject,chapter,selected'];
      rows.forEach(function (a) {
        var m = a.meta || {}, ans = a.answer || {};
        out.push([new Date(Number(a.submitted_at)).toISOString(), a.qid, a.is_correct ? 1 : 0,
          a.is_first == null ? '' : (a.is_first ? 1 : 0), a.attempt_number == null ? '' : a.attempt_number,
          a.duration_ms == null ? '' : a.duration_ms, a.source || '', m.subject || '', m.chapter || '', ans.selected == null ? '' : ans.selected].map(csvCell).join(','));
      });
      return out.join('\n');
    }
    return { summary: summary, report: report, csv: csv, dailyTime: dailyTime, dailyAttempts: dailyAttempts,
      sessions: sessions, history: history, select: select, candidates: candidates };
  }
  var StudyStats = createStudyStats(StudyDB);
  try { window.StudyStats = StudyStats; } catch (e) {}
