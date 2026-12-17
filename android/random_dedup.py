"""Build a non-destructive alias table used only by random practice."""
from collections import defaultdict
from hashlib import sha256
import base64
import gzip
import json
import re

# A manually compared pair: the same case function and four options are laid
# out with fx-cases on math I and KaTeX's column layout on math II.
# Pin both fingerprints so a future edition cannot accidentally alias a changed question.
CONFIRMED_EQUIVALENTS = (
    (
        ('math1-2016#1', '0d99fbc5c3605d288049184963d37f825cf927683af08525adab4d2e124e1b5b'),
        ('math2-2016#1', 'bee0444e8aae9b8bdcba76364496324ac0ae3759a994a79e783aebb063d8d197'),
    ),
)


def fingerprint(question):
    # Preserve formula markup and all image data. Only normalize formatting
    # whitespace. Option order and keys alone do not make a different problem.
    def normalize(html):
        return re.sub(r'>\s+<', '><', re.sub(r'\s+', ' ', html or '')).strip()

    stem = normalize(question['h'])
    if not stem or not (question.get('txt', '').strip() or '<img' in stem or '<svg' in stem):
        return None
    options = sorted(normalize(o['h']) for o in question['o'])
    text = json.dumps([stem, options], ensure_ascii=True, separators=(',', ':'))
    return sha256(text.encode('utf-8')).hexdigest()


def build_random_aliases(bank):
    same = defaultdict(list)
    fingerprints = {}
    parent = {}
    for pid, (_, blob) in bank.items():
        if not pid.startswith('pb-'):
            continue
        paper = json.loads(gzip.decompress(base64.b64decode(blob)))
        for i, question in enumerate(paper['q']):
            key = f'{pid[3:]}#{i}'
            digest = fingerprint(question)
            if digest is not None:
                fingerprints[key] = digest
                same[digest].append(key)
    for keys in same.values():
        for key in keys[1:]:
            parent[key] = keys[0]

    def root(key):
        while key in parent:
            key = parent[key]
        return key

    for comparable in CONFIRMED_EQUIVALENTS:
        if all(key not in fingerprints for key, _ in comparable):
            continue
        ids = []
        for key, digest in comparable:
            if fingerprints.get(key) != digest:
                raise ValueError(f'Reviewed random-dedup fixture changed: {key}')
            ids.append(key)
        for key in ids[1:]:
            alias, representative = root(key), root(ids[0])
            if alias != representative:
                parent[alias] = representative
    return {key: root(key) for key in sorted(parent)}
