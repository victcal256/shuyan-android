"""Build a non-destructive alias table used only by random practice."""
from collections import defaultdict
from hashlib import sha256
import base64
import gzip
import json
import re

def fingerprint(question):
    if question.get('pdf'):
        text = re.sub(r'^(?:\d+\.|\(\d+\)|[一二三四五六七八九十]+、)', '', question['txt'])
        if len(text) < 20 or '图' in text:
            return None
        text = ''.join(text.split()).replace('()', '')
        text = re.sub(r'\.(?=[ABCD]\.|$)', '', text)
        return sha256((question['s']+text).encode()).hexdigest()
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
    parent = {}
    for pid, (_, blob) in bank.items():
        if not pid.startswith('pb-'):
            continue
        paper = json.loads(gzip.decompress(base64.b64decode(blob)))
        for i, question in enumerate(paper['q']):
            key = f'{pid[3:]}#{i}'
            digest = fingerprint(question)
            if digest is not None:
                same[digest].append(key)
    for keys in same.values():
        for key in keys[1:]:
            parent[key] = keys[0]

    def root(key):
        while key in parent:
            key = parent[key]
        return key

    return {key: root(key) for key in sorted(parent)}
