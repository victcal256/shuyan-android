"""Build and verify offline WebView assets with the selected question bank."""
import argparse
import base64
import gzip
import json
import re
from pathlib import Path
from zipfile import ZipFile

from random_dedup import build_random_aliases
from sqlite_bank import blob, compile_bank, compact

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = re.compile(r'<script([^>]*)>(.*?)</script>', re.S)
STYLE = re.compile(r'<style[^>]*>(.*?)</style>', re.S)
ID = re.compile(r'\bid="([^"]+)"')
RANDOM_ALIASES = re.compile(r'<script type="application/json" id="KM_RANDOM_ALIASES">([^<]*)</script>')

def apk_html(path):
    with ZipFile(path) as archive:
        return archive.read('assets/index.html').decode('utf-8')

def data_scripts(html):
    result = {}
    for script in SCRIPT.finditer(html):
        ident = ID.search(script[1])
        if ident and (ident[1] in ('META', 'IDX') or ident[1].startswith('pb-')):
            if ident[1] in result:
                raise ValueError(f'duplicate payload {ident[1]}')
            result[ident[1]] = script[0], script[2]
    return result

def check_data(expected, fresh):
    new = data_scripts(fresh)
    if {key: entry[1] for key, entry in expected.items()} != {key: entry[1] for key, entry in new.items()}:
        raise ValueError('The rebuilt page differs from the expected bank payloads')
    aliases = RANDOM_ALIASES.findall(fresh)
    if len(aliases) != 1 or json.loads(aliases[0]) != build_random_aliases(expected):
        raise ValueError('Missing or invalid random-dedup index')
    print(f'Verified {len(json.loads(aliases[0]))} duplicate aliases for random practice')
    meta = json.loads(new['META'][1])
    total = 0
    for p in meta['papers']:
        data = gzip.decompress(base64.b64decode(new['pb-' + p['id']][1]))
        actual = len(json.loads(data)['q'])
        if actual != p['n']:
            raise ValueError(f'question count mismatch: {p["id"]}')
        total += actual
    index = json.loads(gzip.decompress(base64.b64decode(new['IDX'][1])))
    if len(new) != len(meta['papers']) + 2 or len(index) != total:
        raise ValueError('unexpected bank or search index size')
    print(f'Verified expected bank payloads: {len(meta["papers"])} papers, {total} questions, {len(index)} index entries')

def read_text(name):
    return (ROOT / 'app' / name).read_text(encoding='utf-8')

def change(text, marker, replacement):
    if text.count(marker) != 1:
        raise ValueError(f'expected one build marker {marker[:100]!r}')
    return text.replace(marker, replacement, 1)

def demo_bank():
    path = ['高等数学', '函数', '函数求值']
    questions = []
    for number, (stem, answer, solution) in enumerate([
        ('设 f(x)=3x−2，求 f(4)。', '10', '代入 x=4，得到 3×4−2=10。'),
        ('设 g(x)=x²+1，求 g(3)。', '10', '代入 x=3，得到 3²+1=10。'),
        ('设 h(x)=2−x，求 h(−2)。', '4', '代入 x=−2，得到 2−(−2)=4。'),
    ], 1):
        questions.append(dict(n=str(number), s='填空题', t='填空', h=stem, txt=stem, a=answer, x=solution, g=path, o=[]))
    paper = dict(id='demo-functions', name='函数求值 · 示例练习', tr='math1', y='示例', n=len(questions))
    data = {
        'META': compact(dict(papers=[paper],
                             tagTree={path[0]: {path[1]: {path[2]: len(questions)}}},
                             tagList={path[0]: {path[1]: {path[2]: [[0, i] for i in range(len(questions))]}}})),
        'IDX': blob([[0, i, q['h'] + ''.join(path), q['h']] for i, q in enumerate(questions)]),
        'pb-demo-functions': blob(dict(name=paper['name'], q=questions)),
    }
    return {key: (f'<script type="application/json" id="{key}">{value}</script>', value)
            for key, value in data.items()}


def local_katex_css():
    def embed(match):
        font = match.group(1)
        data = base64.b64encode((ROOT / 'app' / 'katex' / font).read_bytes()).decode('ascii')
        return f'url(data:font/woff2;base64,{data}) format("woff2")'
    return re.sub(r'url\((fonts/[^)]+\.woff2)\) format\("woff2"\)[^;}]*', embed,
                  read_text('katex/katex.min.css'))


def build(original, bank):
    template = read_text('index.template.html').replace(',maximum-scale=1','').replace('考研数学真题 · 刷题','数研工坊 · 考研数学').replace('#f4f5f7','#f3f0ea')
    template = change(template, '<script>/*__APP_JS__*/</script>', '<script>/*__KATEX_JS__*/</script>\n<script>/*__APP_JS__*/</script>')
    template = change(template, '<script>/*__APP_JS__*/</script>', '<script>/*__QR_JS__*/</script>\n<script>/*__APP_JS__*/</script>')
    aliases = json.dumps(build_random_aliases(bank), ensure_ascii=True, separators=(',', ':')).replace('<', '\\u003c')
    template = change(template, '<!--__BLOBS__-->', '<script type="application/json" id="KM_RANDOM_ALIASES">' + aliases + '</script>\n<!--__BLOBS__-->')
    if original:
        katex, app = STYLE.findall(original)
        fonts = app[:app.index('*{box-sizing')]
        inline = [contents for attrs, contents in SCRIPT.findall(original) if not ID.search(attrs)]
        if len(inline) != 2 or 'pako' not in inline[0]:
            raise ValueError('unexpected compression runtime')
        pako = inline[0]
    else:
        katex, fonts, pako = local_katex_css(), '', read_text('pako_inflate.min.js')
    base_css = read_text('app.css').split('html:not([data-theme="dark"])', 1)[0]
    js = read_text('app.js')
    changes = [
        ("  /* ---------------- boot ---------------- */", '\n'.join(read_text(f) for f in ('study_db.js', 'study_stats_service.js', 'studio.js', 'ai_math.js', 'ai.js', 'export_docx.js', 'export_notebook.js', 'export_pdf.js', 'qr_sync.js')) + '\n  /* ---------------- boot ---------------- */'),
        ("    if (parts.length === 0) { h = homeHTML(); active = 'home'; }", "    if (parts[0] !== 'practice' && qClock.active) studyVisibility(true);\n    if (parts[0] === 'practice') { h = practiceHTML(); active = 'practice'; }\n    else if (parts[0] === 'study-lists') { h = studyShelfHTML(); active = 'home'; }\n    else if (parts.length === 0) { h = homeHTML(); active = 'home'; }"),
        ("确定清空所有做题记录与错题本？收藏会保留。", "确定清空做题进度、错题本和所有已保存题单？收藏会保留。"),
        ("progress = {}; persist(); route();", "if (clearStudy()) { progress = {}; persist(); route(); }"),
        ("t === 'dark' ? '#0f1115' : '#f4f5f7'", "t === 'dark' ? '#181a1b' : '#f3f0ea'"),
        ("  function applyTheme() {", "  window.__systemTheme = applyTheme;\n  function applyTheme() {"),
        ("if (t === 'auto') t = (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';", "if (t === 'auto') {\n      var dark = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;\n      try { if (window.Native && window.Native.isSystemDark) dark = window.Native.isSystemDark(); } catch (e) {}\n      t = dark ? 'dark' : 'light';\n    }"),
        ('<button class="iconbtn back"', '<button class="iconbtn back" aria-label="返回"'),
        ("    if (q.o && q.o.length) {\n      h += '<button class=", "    if (optionKey(q)) {\n      h += '<button class="),
        ("      var right = (String(q.a || '').toUpperCase().indexOf(k.toUpperCase()) >= 0);", "      var answer = optionKey(q);\n      if (!answer) { toast('本题请对照解析后自评'); return; }\n      var right = answer === k.toUpperCase();"),
        ("window.__back = function () { return goUp() ? 'up' : 'exit'; };", "window.__back = function () { var ov = $('#syncov'); if (ov) { ov.parentNode.removeChild(ov); return 'up'; } return goUp() ? 'up' : 'exit'; };"),
    ]
    for marker, replacement in changes:
        if marker.startswith('<button class="iconbtn back"'):
            if js.count(marker) != 2:
                raise ValueError('unexpected back buttons')
            js = js.replace(marker, replacement)
        else:
            js = change(js, marker, replacement)
    for marker, replacement in [
        ('/*__KATEX_CSS__*/', katex), ('/*__APP_CSS__*/', fonts + base_css + read_text('studio.css') + read_text('ai.css') + read_text('export_notebook.css') + read_text('qr_sync.css') + read_text('polish.css')),
        ('/*__META__*/', bank['META'][1]), ('/*__IDX__*/', bank['IDX'][1]),
        ('<!--__BLOBS__-->', '\n'.join(x[0] for k, x in bank.items() if k.startswith('pb-'))),
        ('/*__PAKO__*/', pako), ('/*__KATEX_JS__*/', read_text('ai-vendor/katex.min.js')), ('/*__QR_JS__*/', '\n;\n'.join(read_text('qr-vendor/' + f) for f in ('qrcode.js', 'jsQR.js', 'sha256.min.js'))), ('/*__APP_JS__*/', js),
    ]:
        template = change(template, marker, replacement)
    return template

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('original', type=Path, nargs='?')
    parser.add_argument('output', type=Path)
    parser.add_argument('--database', type=Path)
    parser.add_argument('--verify-apk', action='store_true')
    parser.add_argument('--demo', action='store_true')
    args = parser.parse_args()
    if args.demo:
        if args.original or args.database:
            parser.error('--demo does not take legacy inputs')
        original, bank = None, demo_bank()
    else:
        if not args.original:
            parser.error('provide a legacy APK or use --demo')
        original = apk_html(args.original)
        legacy = data_scripts(original)
        bank = compile_bank(args.database, legacy) if args.database else legacy
    if args.verify_apk:
        fresh = apk_html(args.output)
        check_data(bank, fresh)
    else:
        fresh = build(original, bank)
        check_data(bank, fresh)
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_bytes(fresh.encode('utf-8'))
