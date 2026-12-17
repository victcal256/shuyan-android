"""Compile the SQLite question bank into the offline WebView payloads."""
import base64
from collections import Counter, defaultdict
import gzip
import json
from pathlib import Path
import sqlite3
import zlib


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def blob(value):
    return base64.b64encode(gzip.compress(compact(value).encode('utf-8'), mtime=0)).decode('ascii')


def unblob(value):
    return json.loads(gzip.decompress(base64.b64decode(value)))


def compile_bank(path, legacy):
    """Keep positional question IDs stable. Reject unreviewed changes to rendered HTML."""
    with sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True) as db:
        db.row_factory = sqlite3.Row
        if [tuple(row) for row in db.execute('PRAGMA quick_check')] != [('ok',)]:
            raise ValueError('SQLite integrity check failed')
        papers = {r['id']: r for r in db.execute('SELECT id, year, track, name, question_count, source_url FROM papers')}
        rows = {}
        for r in db.execute('''SELECT paper_id, number, year, track, subject, chapter, knowledge_point,
            tagged, section, qtype, stem_full, stem_text, answer, raw_z FROM questions'''):
            key = (r['paper_id'], r['number'])
            if key in rows:
                raise ValueError(f'Duplicate paper/question number: {key}')
            rows[key] = r
        tags = {tuple(r[:3]): r[3] for r in db.execute('SELECT subject, chapter, knowledge_point, question_count FROM tags')}
        categories = {tuple(r[:2]): r[2] for r in db.execute('SELECT subject, chapter, question_count FROM categories')}
        generated = db.execute("SELECT value FROM meta WHERE key='generated'").fetchone()[0]

    old = json.loads(legacy['META'][1])
    meta = dict(generated=generated, papers=[], tagList={}, tagTree={})
    payloads, index = {}, []
    leaves, chapters = Counter(), Counter()
    redirects = defaultdict(set)
    legacy_tags = {}
    for s, sections in old['tagList'].items():
        for c, topics in sections.items():
            for k, pairs in topics.items():
                for pi, qi in pairs:
                    legacy_tags.setdefault((pi, qi), []).append((s, c, k))

    for pi, p in enumerate(old['papers']):
        pid = p['id']
        pp = papers.pop(pid)
        if (pp['year'], pp['track'], pp['question_count'], pp['source_url']) != (p['y'], p['tr'], p['n'], p['url']):
            raise ValueError(f'SQLite paper identity differs from the installed bank: {pid}')
        name = pp['name'] or p['name']
        meta['papers'].append(dict(p, name=name))
        paper = unblob(legacy['pb-' + pid][1])
        for qi, previous in enumerate(paper['q']):
            row = rows.pop((pid, str(previous['n'])))
            source = json.loads(zlib.decompress(row['raw_z']))
            if source != previous or (row['year'], row['track']) != (p['y'], p['tr']):
                raise ValueError(f'Unreviewed change to existing question data: {pid}#{qi}')
            if any((source.get(field) or '') != (row[col] or '') for field, col in (
                ('a', 'answer'), ('s', 'section'), ('t', 'qtype')
            )):
                raise ValueError(f'Inconsistent SQLite question fields: {pid}#{qi}')
            labels = (row['subject'], row['chapter'], row['knowledge_point'])
            if not row['tagged'] or not all(labels):
                raise ValueError(f'Missing SQLite classification: {pid}#{qi}')
            subject, chapter, topic = labels
            source['g'] = list(labels)
            paper['q'][qi] = source
            meta['tagList'].setdefault(subject, {}).setdefault(chapter, {}).setdefault(topic, []).append([pi, qi])
            leaves[labels] += 1
            chapters[labels[:2]] += 1
            for old_labels in legacy_tags.get((pi, qi), ()):
                for depth in (1, 2, 3):
                    redirects[old_labels[:depth]].add(labels[:depth])
            snippet = row['stem_text'] or ''
            searchable = (row['stem_full'] or snippet) + ' ' + ' '.join(labels)
            index.append([pi, qi, ''.join(searchable.split()), snippet])
        paper['name'] = name
        payloads['pb-' + pid] = blob(paper)

    if papers or rows or leaves != tags or chapters != categories:
        raise ValueError('SQLite question, paper, or classification counts differ from the compiled bank')
    for (s, c, k), count in leaves.items():
        meta['tagTree'].setdefault(s, {}).setdefault(c, {})[k] = count
    current_paths = {path[:depth] for path in leaves for depth in (1, 2, 3)}
    meta['legacyTags'] = {compact(old_path): next(iter(targets)) for old_path, targets in redirects.items()
                          if old_path not in current_paths and len(targets) == 1}
    payloads = {'META': compact(meta).replace('<', '\\u003c'), 'IDX': blob(index), **payloads}
    return {key: (f'<script type="application/json" id="{key}">{value}</script>', value)
            for key, value in payloads.items()}
