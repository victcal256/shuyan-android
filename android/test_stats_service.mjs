import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const root = process.cwd();
const source = fs.readFileSync(path.join(root, 'app/study_stats_service.js'), 'utf8');

function attempt(id, qid, at, correct, first, meta = {}, extra = {}) {
  return {
    id, token: id, qid, submitted_at: at, is_correct: correct ? 1 : 0,
    is_first: first, attempt_number: first ? 1 : 2, duration_ms: 30000,
    source: 'paper', legacy: 0, meta: { subject: '高等数学', chapter: '极限', ...meta }, ...extra
  };
}
const day = (d) => new Date('2026-11-' + String(d).padStart(2, '0') + 'T10:00:00+08:00').getTime();
const attempts = [
  attempt('a1', 'p1#0', day(1), true, true, { subject: '高等数学' }),
  attempt('a2', 'p1#1', day(1), false, true, { subject: '线性代数', chapter: '行列式' }),
  attempt('a3', 'p1#0', day(2), false, false, { subject: '高等数学' }),
  attempt('a4', 'p1#1', day(2), true, false, { subject: '线性代数', chapter: '行列式' }),
  attempt('a5', 'p2#0', day(3), true, true, { subject: '概率论' }),
  { id: 'legacy', qid: 'p0#0', legacy: 1, submitted_at: day(1), is_correct: 1, is_first: null, meta: {} },
  { id: 'unknown-time', qid: 'p0#1', legacy: 0, submitted_at: null, is_correct: 1, is_first: true, meta: { subject: '高等数学' } }
];
const sessions = [
  { id: 's1', started_at: day(1), duration_ms: 60000, status: 'completed', source: 'paper' },
  { id: 's2', started_at: day(2), duration_ms: 120000, status: 'completed', source: 'paper' },
  { id: 's3', started_at: day(2), duration_ms: 900000, status: 'cancelled', source: 'paper' }
];
const repo = {
  attemptList: () => attempts.slice(),
  sessionList: () => sessions.slice(),
  attemptsFor: (qid) => attempts.filter((a) => a.qid === qid)
};
const window = {};
const load = new Function('StudyDB', 'window', source + '\nreturn StudyStats;');
const Stats = load(repo, window);
const unsorted = load({ ...repo, attemptList: () => [
  attempt('late', 'p1#0', String(day(3)), true, true),
  attempt('early', 'p1#1', day(1), false, true)
] }, {}).report({});
assert.deepEqual(unsorted.buckets.map(b => b.total), [1, 0, 1]);
assert.equal(unsorted.kpis.activeDays, 2);

const report = Stats.report({ from: '2026-11-01', to: '2026-11-03', bucket: 'day' });
assert.equal(report.range.from, new Date('2026-11-01T00:00:00').getTime());
assert.equal(report.buckets.length, 3);
assert.equal(report.kpis.total, 5);
assert.equal(report.kpis.correct, 3);
assert.equal(report.kpis.accuracy, 0.6);
assert.equal(report.kpis.first, 3);
assert.equal(report.kpis.firstCorrect, 2);
assert.equal(report.kpis.questions, 3);
assert.equal(report.kpis.durationMs, 180000);
assert.deepEqual({ ...report.subjects }, { '高等数学': 1, '线性代数': 1, '概率论': 1 });
assert.equal(report.unknown.legacy, 1);
assert.equal(report.unknown.missingSubmittedAt, 1);
assert.deepEqual(report.buckets.map((b) => [b.key, b.total, b.correct]), [
  ['2026-11-01', 2, 1], ['2026-11-02', 2, 1], ['2026-11-03', 1, 1]
]);

const high = Stats.report({ from: '2026-11-01', to: '2026-11-03', subject: '高等数学' });
assert.equal(high.kpis.total, 2);
assert.equal(high.kpis.correct, 1);
const chapter = Stats.report({ from: '2026-11-01', to: '2026-11-03', chapter: '行列式' });
assert.equal(chapter.kpis.total, 2);
assert.equal(chapter.kpis.correct, 1);

const csv = Stats.csv({ from: '2026-11-01', to: '2026-11-03' });
const lines = csv.split('\n');
assert.equal(lines.length, 6);
assert.match(lines[0], /^submitted_at,qid,is_correct/);
assert.match(csv, /2026-11-01T02:00:00.000Z,p1#0,1,1,1,30000,paper,高等数学,极限,/);

const summary = Stats.summary({ from: '2026-11-01', to: '2026-11-03' });
assert.equal(summary.total, 5);
assert.equal(summary.unknown.legacy, 1);
assert.equal(summary.unknown.missingSubmittedAt, 1);
assert.equal(summary.denominator.includes('formal attempts'), true);

const empty = Stats.report({ from: '2026-12-01', to: '2026-12-03' });
assert.equal(empty.kpis.total, 0);
assert.equal(empty.buckets.length, 3);
assert.equal(empty.buckets[0].accuracy, null);

console.log('PASS: stats report totals, buckets, filters, activity duration, CSV and unknown data');
console.log('      total=5 correct=3 first=3 firstCorrect=2 duration=180000 subjects=3');
