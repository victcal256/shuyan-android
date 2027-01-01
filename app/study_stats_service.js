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
    // SQLite returns 0/1. Older browser saves use booleans, and null means unknown.
    function yes(v) { return v === true || v === 1; }
    function matchesFilters(a, o) {
      var m = a.meta || {};
      if (o.subject != null && m.subject !== o.subject) return false;
      var chapter = m.chapter != null ? m.chapter : m.section;
      if (o.chapter != null && chapter !== o.chapter) return false;
      if (o.tag != null && (!Array.isArray(m.tags) || m.tags.indexOf(o.tag) < 0)) return false;
      return o.source == null || a.source === o.source;
    }
    function select(o, b) {
      o = o || {};
      b = b || bounds(o);
      return repo.attemptList().filter(function (a) {
        return a && !a.legacy && within(finiteTime(a.submitted_at), b) && matchesFilters(a, o);
      });
    }

    // Shared single pass for summaries and charts. Imported rows may be out of order.
    function aggregate(opts, b, visit) {
      var total = 0, correct = 0, first = 0, firstCorrect = 0, repeat = 0;
      var legacy = 0, unknownTime = 0, earliest = Infinity, latest = -Infinity;
      var seen = new Set();
      repo.attemptList().forEach(function (a) {
        if (a.legacy) { legacy++; return; }
        var time = finiteTime(a.submitted_at);
        if (time == null) { unknownTime++; return; }
        if (!within(time, b) || !matchesFilters(a, opts)) return;
        total++;
        earliest = Math.min(earliest, time);
        latest = Math.max(latest, time);
        var right = yes(a.is_correct), initial = yes(a.is_first);
        if (right) correct++;
        if (initial) { first++; if (right) firstCorrect++; }
        else if (a.is_first === false || a.is_first === 0) repeat++;
        if (visit) visit(a, time, right, initial, !seen.has(a.qid));
        seen.add(a.qid);
      });
      var unknownFirst = total - first - repeat;
      return { total: total, correct: correct, first: first, firstCorrect: firstCorrect,
        repeat: repeat, unknownFirst: unknownFirst, uniqueQuestions: seen.size,
        accuracy: total ? correct / total : null,
        firstAccuracy: first ? firstCorrect / first : null,
        sample: total, coverage: total ? { from: earliest, to: latest } : null,
        unknown: { legacy: legacy, missingSubmittedAt: unknownTime, firstOrder: unknownFirst },
        denominator: 'formal attempts with known submitted_at in selected range; firstAccuracy uses is_first=true only' };
    }
    function summary(opts) { return aggregate(opts || {}, bounds(opts)); }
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
        var end = shiftBucket(dayStart(Date.now()), 'day', 1);
        b.to = end;
        b.from = days ? shiftBucket(end, 'day', -days) : null;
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
    function dayStart(ms) { return startOfBucket(ms, 'day'); }
    function report(opts) {
      opts = opts || {};
      var b = resolve(opts), bucket = opts.bucket === 'week' || opts.bucket === 'month' ? opts.bucket : 'day';
      var subjects = Object.create(null), unknownSubject = 0;
      var activeDays = new Set(), byStart = new Map(), current;
      var day = 0, tomorrow = 0;
      var counts = aggregate(opts, b, function (a, time, right, initial, unique) {
        // Reuse calendar boundaries for consecutive attempts, including DST changes.
        if (time < day || time >= tomorrow) {
          day = dayStart(time);
          tomorrow = shiftBucket(day, 'day', 1);
          activeDays.add(day);
          var start = bucket === 'day' ? day : startOfBucket(day, bucket);
          current = byStart.get(start);
          if (!current) {
            current = { total: 0, correct: 0, first: 0, firstCorrect: 0 };
            byStart.set(start, current);
          }
        }
        current.total++;
        if (right) current.correct++;
        if (initial) { current.first++; if (right) current.firstCorrect++; }
        if (unique) {
          var m = a.meta || {}, s = m.subject || m.exam_track || '未标注';
          subjects[s] = (subjects[s] || 0) + 1;
          if (!m.subject) unknownSubject++;
        }
      });
      var range = counts.coverage;
      var end = b.to || shiftBucket(dayStart(range ? range.to : Date.now()), 'day', 1);
      var begin = b.from == null ? (range ? range.from : shiftBucket(end, 'day', -7)) : b.from;
      begin = startOfBucket(begin, bucket);
      var limitStart = shiftBucket(startOfBucket(end - 1, bucket), bucket, -399);
      var buckets = [], cursor = Math.max(begin, limitStart);
      while (cursor < end) {
        var row = byStart.get(cursor) || { total: 0, correct: 0, first: 0, firstCorrect: 0 };
        row.key = dateKey(cursor);
        row.from = cursor;
        row.to = shiftBucket(cursor, bucket, 1);
        row.accuracy = row.total ? row.correct / row.total : null;
        buckets.push(row);
        cursor = row.to;
      }
      var duration = 0, sessions = 0, at = Date.now();
      var from = b.from == null ? 0 : b.from, to = b.to == null ? at : b.to;
      repo.sessionList().forEach(function (s) {
        if (s.status === 'cancelled' || (opts.source != null && s.source !== opts.source)) return;
        var used = 0;
        sessionSpans(s, at).forEach(function (sp) {
          used += Math.max(0, Math.min(sp[1], to) - Math.max(sp[0], from));
        });
        if (used > 0) { duration += used; sessions++; }
      });
      return { period: opts.period || 'custom', bucket: bucket, range: { from: begin, to: end },
        buckets: buckets, kpis: { total: counts.total, correct: counts.correct, accuracy: counts.accuracy,
          first: counts.first, firstCorrect: counts.firstCorrect, firstAccuracy: counts.firstAccuracy,
          questions: counts.uniqueQuestions, activeDays: activeDays.size, durationMs: duration, sessions: sessions },
        subjects: subjects, unknown: { legacy: counts.unknown.legacy, missingSubmittedAt: counts.unknown.missingSubmittedAt,
          missingSubject: unknownSubject, missingFirst: counts.unknownFirst },
        denominator: 'formal attempts with known submitted_at in selected range' };
    }
    function csvCell(v) {
      var s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }

    function candidates() {
      var c = { subjects: {}, chapters: {}, tags: {}, sources: {} };
      repo.attemptList().forEach(function (a) {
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
      opts = opts || {};
      var rows = select(opts, resolve(opts)).sort(function (a, b) { return (a.submitted_at || 0) - (b.submitted_at || 0); });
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
