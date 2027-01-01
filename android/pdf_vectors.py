"""Add resolution-independent print fragments from the exact PDFs used to make a bank."""
import argparse
import gzip
import hashlib
import html
import io
import json
import re
import sqlite3
from collections import defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory

import pymupdf
from PIL import Image, ImageOps

SCALE = 3.2
USE = re.compile(r'<use data-text="([^"]*)" xlink:href="#([^"]+)" transform="matrix\(([^)]*)\)"/>')
DEF = re.compile(r'<path id="([^"]+)" d="([^"]*)"/>')
DECIMAL = re.compile(r'\.\d{5,}')
SPACE = re.compile(b'\0{12,}')


def shorten(m):
    return m[0][:5]


def page_art(page):
    """Preserve PDF outlines for math, including custom glyphs with no usable Unicode."""
    svg = page.get_svg_image()
    defs, body = svg.split('</defs>')
    glyphs = dict(DEF.findall(defs))
    clips = ''.join(re.findall(r'<clipPath .*?</clipPath>', defs, re.S))
    objects = []
    # SVG separates fills from strokes. Retain all geometry if their counts disagree.
    drawings = [item for item in page.get_drawings() for _ in item['type']]
    if len(drawings) != body.count('<path '):
        drawings = [{'rect': page.rect}] * body.count('<path ')
    drawings = iter(drawings)
    for line in body.splitlines():
        if not line or line == '</svg>':
            continue
        if line.startswith('<path '):
            rect = next(drawings)['rect']
            if 'fill="#ffffff"' in line and '397.519' in line:
                continue
            objects.append((rect.y0, rect.y1, line, None))
        elif match := USE.fullmatch(line):
            char, ident, transform = match.groups()
            char = html.unescape(char)
            if char.isspace() and len(glyphs[ident]) <= 10:
                continue
            a,b,c,d,x,y = map(float,transform.split(','))
            # Horizontal Chinese is real, searchable text. Preserve special glyphs,
            # formula positions, and rotated labels as paths.
            if b == c == 0 and a == -d and a > 0 and re.fullmatch('[一-鿿]', char):
                line = f'<text x="{x:.3f}" y="{y:.3f}" font-size="{a:g}">{char}</text>'
                ident = None
            else:
                line = f'<use xlink:href="#{ident}" transform="matrix({transform})"/>'
            objects.append((y-abs(d)-abs(b), y+abs(d)*.4+abs(b), line, ident))
        elif line.startswith('<g ') or line == '</g>':
            objects.append((-1, 10000, line, None))
        else:
            raise ValueError(line[:150])
    if next(drawings, None) is not None:
        raise ValueError('Unmatched drawing')
    return glyphs, clips, objects


def svg_fragment(art, box):
    glyphs, clips, objects = art
    x,y,w,h = [v / SCALE for v in box]
    paths, body = {}, []
    for lo,hi,line,ident in objects:
        if hi < y-1 or lo > y+h+1:
            continue
        if ident:
            if ident not in paths:
                paths[ident] = f'<path id="{ident}" d="{DECIMAL.sub(shorten, glyphs[ident])}"/>'
        body.append(line)
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
           f'width="{box[2]}" height="{box[3]}" viewBox="{x:g} {y:g} {w:g} {h:g}" '
           'font-family="Noto Serif CJK SC,SimSun,serif" overflow="hidden">'
           '<defs>'+clips+''.join(paths.values())+'</defs>'+''.join(body)+'</svg>')
    return svg.encode('utf8')


def breaks(tile):
    """Offer a few real line gaps for long derivations, never inside a formula."""
    if tile.height < 360:
        return []
    gaps = [((m.start()+m.end())//2, m.end()-m.start())
            for m in SPACE.finditer(bytes(tile.getprojection()[1]))
            if m.start() >= 100 and tile.height-m.end() >= 100]
    cuts, prev = [], 0
    while tile.height-prev > 350:
        options = [(pos, length) for pos,length in gaps if pos >= prev+145]
        if not options:
            break
        pos, _ = min(options, key=lambda pair: abs(pair[0]-prev-245)-min(pair[1],55))
        cuts.append(pos)
        prev = pos
    return cuts


def page_ink(page):
    pix = page.get_pixmap(matrix=pymupdf.Matrix(SCALE,SCALE), colorspace=pymupdf.csGRAY)
    return Image.frombytes('L',(pix.width,pix.height),pix.samples).point(lambda v: 255 if v<175 else 0,'1')


def convert(job):
    filename, source, sha, rows = job
    raw = source.read_bytes()
    if hashlib.sha256(raw).hexdigest() != sha:
        raise ValueError('Different source: '+filename)
    output = []
    with pymupdf.open(stream=raw, filetype='pdf') as doc:
        for number, entries in rows.items():
            page = doc[number-1]
            art = page_art(page)
            ink = page_ink(page)
            expanded = None
            for name,top,end,w,h in entries:
                region = ink.crop((0,top,ink.width,end))
                x,y,r,b = region.getbbox()
                if (r-x+8,b-y+8) != (w,h):
                    raise ValueError('Crop mismatch: '+name)
                replacement = None
                fragment_art = art
                # Some original PDFs have formulas extending past the MediaBox.
                # Re-render those rows with extra horizontal room, including the PNG fallback.
                if x == 0 or r == ink.width:
                    if expanded is None:
                        box = page.mediabox
                        page.set_mediabox(pymupdf.Rect(box.x0-80,box.y0,box.x1+80,box.y1))
                        expanded = page_ink(page), page_art(page)
                    wide, fragment_art = expanded
                    region = wide.crop((0,top,wide.width,end))
                    x,y,r,b = region.getbbox()
                    if not x or r == wide.width:
                        raise ValueError('Formula extends beyond margins: '+name)
                    w,h = r-x+8,b-y+8
                    buf = io.BytesIO()
                    ImageOps.invert(region.crop((x-4,y-4,r+4,b+4))).save(buf,format='PNG')
                    replacement = (w,h,buf.getvalue())
                tile = region.crop((x-4,y-4,r+4,b+4))
                cuts = breaks(tile) if '-answers-' in name else []
                data = svg_fragment(fragment_art, (x-4,top+y-4,w,h))
                output.append((name, gzip.compress(data, compresslevel=5, mtime=0), json.dumps(cuts), replacement))
    return output


def add_vectors(db, root):
    from concurrent.futures import ProcessPoolExecutor
    db.execute('CREATE TABLE vectors(filename TEXT PRIMARY KEY REFERENCES images(filename), svg_gz BLOB NOT NULL, cuts TEXT NOT NULL)')
    files = defaultdict(lambda: defaultdict(list))
    for name,key,page,top,end,w,h in db.execute('SELECT filename,file_id,page,top_px,bottom_px,width,height FROM images'):
        files[key][page].append((name,top,end,w,h))
    jobs = [(k,root/path.replace('\\','/'),sha,dict(files[k]))
            for k,path,sha in db.execute('SELECT id,path,sha256 FROM pdf_files ORDER BY id DESC') if k in files]
    resized = {}
    with ProcessPoolExecutor(max_workers=4) as pool:
        for i,rows in enumerate(pool.map(convert,jobs)):
            for name,svg,cuts,replacement in rows:
                db.execute('INSERT INTO vectors VALUES (?,?,?)',(name,svg,cuts))
                if replacement:
                    resized[name] = replacement[:2]
                    db.execute('UPDATE images SET width=?, height=?, png=? WHERE filename=?',(*replacement,name))
            if i%30 == 0:
                print(i,jobs[i][0],flush=True)
    if resized:
        for field in ('solution_pages','stem_pages'):
            for rowid,raw in db.execute(f'SELECT rowid,{field} FROM questions').fetchall():
                entries = json.loads(raw)
                if any(e[0] in resized for e in entries):
                    for e in entries:
                        if e[0] in resized:
                            e[1:3] = resized[e[0]]
                    db.execute(f'UPDATE questions SET {field}=? WHERE rowid=?',(json.dumps(entries),rowid))
    n,size = db.execute('SELECT count(*), sum(length(svg_gz)) FROM vectors').fetchone()
    if n != db.execute('SELECT count(*) FROM images').fetchone()[0]:
        raise ValueError('Missing vector fragments')
    print(n, 'vector fragments, compressed bytes:',size)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root',type=Path)
    parser.add_argument('database',type=Path)
    parser.add_argument('output',type=Path)
    args = parser.parse_args()
    if args.output.exists():
        parser.error('Select a new output file')
    args.output.parent.mkdir(exist_ok=True,parents=True)
    with TemporaryDirectory(dir=args.output.parent) as tmp:
        target = Path(tmp)/'bank.sqlite'
        source = sqlite3.connect(args.database.resolve().as_uri()+'?mode=ro',uri=True)
        db = sqlite3.connect(target)
        try:
            source.backup(db)
            with db:
                add_vectors(db,args.root)
        finally:
            db.close()
            source.close()
        target.rename(args.output)
