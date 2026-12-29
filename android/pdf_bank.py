"""Rebuild the offline bank from the source PDF manifest. Requires PyMuPDF and Pillow."""
import argparse, csv, hashlib, io, json, re, sqlite3, unicodedata
from collections import Counter
from pathlib import Path

def catalog(root):
    import pymupdf
    files = {}
    text_counts = {}
    with (root / '清单.csv').open(encoding='utf-8-sig') as manifest:
        for row in csv.DictReader(manifest):
            path = root / row['相对路径'].replace('\\', '/')
            data = path.read_bytes()
            if path.stem in files or len(data) != int(row['字节']):
                raise ValueError(path.name)
            with pymupdf.open(stream=data, filetype='pdf') as doc:
                item = dict(pages=len(doc), path=row['相对路径'], sha=hashlib.sha256(data).hexdigest())
                files[path.stem] = item
                # Print imposition changes line breaks and page order.
                text_counts[path.stem] = Counter(ch for p in doc for ch in p.get_text() if not ch.isspace())
                if 'print' in path.stem:
                    continue
                item['lines'] = []
                for page in doc:
                    lines = []
                    for block in page.get_text('dict', flags=0)['blocks']:
                        for line in block['lines']:
                            first = line['spans'][0]
                            x, y = first['origin']
                            text = ''.join(s['text'] for s in line['spans']).strip()
                            if text:
                                lines.append([round(x,1), round(y,1), text, first['font'][:4], round(first['size'],1)])
                    item['lines'].append(lines)
    for name,counts in text_counts.items():
        if name.endswith('-print') and counts!=text_counts[name.removesuffix('-print')]:
            raise ValueError('Print edition differs from the single-page edition: '+name)
    return files

def parse(name, item):
    year, answers = int(name[:4]), name.endswith('-answers')
    lines = [(p,x,y,t,f) for p,page in enumerate(item['lines']) if p or answers
             for x,y,t,f,_ in page if y < 668]
    section, result, table, bounds = '解答题', {}, {}, []
    for i,(p,x,y,t,font) in enumerate(lines):
        if answers and p == 0 and x != 53.4 and (m := re.fullmatch(r'(\d+)\.\s*([A-D])\.',t)):
            table[int(m[1])] = m[2]
        if x > 55:
            continue
        if font == 'FZHT' and re.match(r'^[一二三四五六七八九十]+、|^解答题',t):
            section = ('选择题' if '选择' in t else '填空题' if '填' in t else
                       '判断题' if re.search('判断|是非',t) else '解答题')
            bounds.append((i,None,section))
            continue
        if font != 'FZSS':
            continue
        if year >= 2004:
            if x != 53.4 or not (m := re.match(r'^(\d+)\.', t)):
                continue
            key = int(m[1])
        elif m := re.match(r'^\d*（(\d+)）', t):
            key = 's'+m[1]
        elif m := re.match(r'^([一二三四五六七八九十]+)(?:、|（\d+）)', t):
            section = '解答题'
            key = m[1]
            if bounds and bounds[-1][1] == key:
                continue
        else:
            continue
        bounds.append((i,key,section))
    counts = Counter()
    for j,(i,key,section) in enumerate(bounds):
        if key is None:
            continue
        counts[key] += 1
        if year < 2004:
            key = (key,counts[key])
        end = bounds[j+1][0] if j+1 < len(bounds) else len(lines)
        text = ''.join(row[3] for row in lines[i:end])
        result[key] = dict(section=section, text=unicodedata.normalize('NFKC',text), start=i, end=end, lines=lines)
    return result,table,counts

SCALE = 3.2

def divide(ink, lo, hi):
    """Choose the middle of the tallest clear interval between two baselines."""
    a, b = round(lo*SCALE), round(hi*SCALE)
    rows = bytes(ink[a:b])
    run = max(re.finditer(b'\0+',rows), key=lambda m: m.end()-m.start(), default=None)
    if not run:
        raise ValueError(f'no whitespace between {lo} and {hi}')
    return a + (run.start()+run.end())//2

def render(job):
    import pymupdf
    from PIL import Image, ImageOps
    from zipfile import ZipFile
    root, name, item, cache = job
    target = cache / (name+'.zip')
    data = (root / item['path'].replace('\\','/')).read_bytes()
    if hashlib.sha256(data).hexdigest()!=item['sha']:
        raise ValueError(name)
    parsed,_,_ = parse(name,item)
    regions = {}
    for number,v in enumerate(parsed.values()):
        lines,i,j = v['lines'],v['start'],v['end']
        for p in range(lines[i][0],lines[j-1][0]+1):
            regions.setdefault(p,[]).append((number,i,j))
    with pymupdf.open(stream=data,filetype='pdf') as doc, ZipFile(target,'w') as archive:
        fragments = [[] for _ in parsed]
        for p, blocks in regions.items():
            pix = doc[p].get_pixmap(matrix=pymupdf.Matrix(SCALE,SCALE),colorspace=pymupdf.csGRAY)
            image = Image.frombytes('L',(pix.width,pix.height),pix.samples)
            black = image.point(lambda x: 255 if x<175 else 0,'1')
            ink = black.getprojection()[1]
            def cut(i):
                y = lines[i][2]
                if not i or lines[i-1][0]!=p:
                    return round(24*SCALE)
                prev = max(row[2] for row in lines[:i] if row[0]==p)
                return divide(ink,prev+1,y-7)
            for n,i,j in blocks:
                top = cut(i) if p==lines[i][0] else round(24*SCALE)
                end = cut(j) if j<len(lines) and p==lines[j][0] else round(672*SCALE)
                while top<end:
                    bottom = end
                    if end-top>330*SCALE:
                        try:
                            bottom = divide(ink,top/SCALE+205,top/SCALE+305)
                        except ValueError:
                            pass
                    region = black.crop((0,top,black.width,bottom))
                    box = region.getbbox()
                    if box:
                        x,y,r,b = box
                        tile = ImageOps.invert(region.crop((x-4,y-4,r+4,b+4)))
                        output = io.BytesIO()
                        tile.save(output,format='PNG')
                        ident = f'{name}-{n+1}-{len(fragments[n])}.png'
                        archive.writestr(ident,output.getvalue())
                        fragments[n].append([ident,tile.width,tile.height,p+1,top,bottom])
                    top = bottom
        if not all(fragments):
            raise ValueError('Blank question in '+name)
        archive.writestr('cuts.json',json.dumps(fragments))
    return name

def render_all(root,files,cache):
    from concurrent.futures import ProcessPoolExecutor
    cache.mkdir(parents=True,exist_ok=True)
    jobs = [(root,k,v,cache) for k,v in files.items() if 'lines' in v]
    with ProcessPoolExecutor(max_workers=4) as pool:
        for i,name in enumerate(pool.map(render,jobs)):
            if i%50==0:
                print(i,name,flush=True)

def choice(text):
    marker = re.match(r'^(?:\d+\.|\d*\(\d+\))\s*(?:应?选\s*)?([A-D])\.',text)
    if marker:
        return marker[1]
    matches = re.findall(r'(?<![不误错])选(?:择|项为)?\s*([A-D])(?=[.,。; ]|$)',text)
    if len(set(matches))==1:
        return matches[0]
    return ''

# Reviewed against the printed options and worked solutions. Keys refer to
# the one-based order in the PDF, including early papers with repeated numbers.
REVIEWED = {
    '1987-math2':{8:'B'}, '1987-math3':{6:'A',8:'C'}, '1987-math4':{6:'A',8:'C'},
    '1988-math2':{10:'A'}, '1990-math1':{10:'B'}, '1990-math2':{8:'A'},
    '1990-math3':{8:'C'}, '1990-math4':{8:'C'}, '1992-math1':{10:'A'},
    '1992-math2':{7:'D'}, '1992-math4':{9:'B'}, '1993-math4':{9:'D'},
    '2000-math2':{7:'C'}, '2003-math1':{7:'C'}, '2003-math3':{11:'B'},
    '2005-math1':{11:'B',14:'D'}, '2005-math2':{13:'B'}, '2005-math3':{13:'D',14:'C'}
}

RULES = {
    '概率论与数理统计': {
        '数理统计': ['假设检验|拒绝域|显著性', '置信区间|置信度', '参数估计|估计量|似然|矩估计', '样本|总体|统计量'],
        '随机变量': ['数字特征|数学期望|协方差|相关系数|方差|期望值', '多维随机变量|联合分布|联合概率|联合密度|边缘密度|边缘分布|二维随机',
                  '随机变量及其分布|随机|分布|概率密度|服从|P\\([ABXY]|E\\(X|大数定律'],
        '概率基础': ['条件概率|贝叶斯|全概率', '随机事件与概率|概率|事件|独立试验|相互独立|抽取|射击|命中|次试验']
    },
    '线性代数': {
        '二次型': ['二次型|正定|惯性指数|规范形'],
        '特征值与特征向量': ['特征值|特征向量|相似矩阵|相似对角|对角化'],
        '向量与线性方程组': ['线性方程组|方程组|基础解系|齐次线性方程', '向量组|线性相关|线性无关|线性表示|向量空间|过渡矩阵|维向量|列向量'],
        '矩阵与行列式': ['行列式|余子式|det\\s*\\(', '矩阵运算|矩阵|方阵|转置|A−1|a11a21|α1 =|可逆|伴随阵|正交阵|秩|初等行变换|逆阵']
    },
    '高等数学': {
        '微分方程': ['常微分方程|微分方程|特解|通解|y′′\\s*[+−]'],
        '无穷级数': ['幂级数|收敛域|收敛半径|收敛区间', '傅里叶级数|傅里叶|周期延拓', '级数敛散性|级数|∑|求和函数'],
        '多元函数积分学': ['曲线与曲面积分|曲线积分|曲面积分|格林公式|高斯公式|∮|∫L|∫Σ', '重积分|∬|∭|二重积分|三重积分|交换积分'],
        '空间解析几何': ['直线与平面|平面方程|坐标系|到平面|⃗|切平面|法向量|直线方程|空间曲线|平行于|垂直于|方向向量|投影|夹角'],
        '多元函数微分学': ['偏导与全微分|偏导|全微分|div |div\\(|dz\\||∂|梯度|方向导数|二元函数|多元函数|隐函数|f\\(x,\\s*y\\)'],
        '一元函数积分学': ['反常积分|广义积分|无穷积分', '定积分应用|面积|体积|水中|平均速|速度曲线|弧长|旋转体|质心|曲线长度', '积分计算|∫|积分|原函数'],
        '函数、极限与连续': ['极限与无穷小|lim|极限|无穷小|无穷大|数列', '连续与间断|间断|连续性|连续函数'],
        '一元函数微分学': ['导数应用|极值|拐点|渐近线|曲率|实根|变化率|单调|切线|最值|最大值|最小值|极大|极小|凹凸', '中值定理|罗尔|拉格朗日|泰勒|柯西中值',
                      '导数与微分|可导|导数|微分|′|可微|求导|d2ydx|dydx'],
        '函数与应用': ['函数性质|函数|f\\(|定义域|周期|奇偶', '经济应用|利润|工资|成本|收益|边际|弹性']
    }
}
TOPICS = [(re.compile(rule),(s,c,rule.split('|')[0]))
          for s,chapters in RULES.items() for c,rules in chapters.items() for rule in rules]

def classify(stem,solution):
    for text in [stem,solution]:
        for pattern,labels in TOPICS:
            if pattern.search(text):
                return labels
    return '综合','综合题','其他'

SCHEMA = """
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE pdf_files (id TEXT PRIMARY KEY, path TEXT, sha256 TEXT, pages INTEGER, variant TEXT);
CREATE TABLE papers (id TEXT PRIMARY KEY, year INTEGER, track TEXT, name TEXT, question_count INTEGER,
    original TEXT REFERENCES pdf_files, solutions TEXT REFERENCES pdf_files);
CREATE TABLE questions (paper_id TEXT REFERENCES papers, number INTEGER, section TEXT, stem_text TEXT,
    answer TEXT, solution_text TEXT, subject TEXT, chapter TEXT, knowledge_point TEXT, answer_method TEXT,
    stem_pages TEXT, solution_pages TEXT, PRIMARY KEY(paper_id,number));
CREATE TABLE images (filename TEXT PRIMARY KEY, file_id TEXT REFERENCES pdf_files, page INTEGER,
    top_px INTEGER, bottom_px INTEGER, width INTEGER, height INTEGER, png BLOB);
CREATE TABLE unpaired_answers (file_id TEXT REFERENCES pdf_files, position INTEGER, solution_text TEXT, pages TEXT,
    PRIMARY KEY(file_id,position));
"""
TRACKS = dict(math1='数学一',math2='数学二',math3='数学三',math4='数学四',math5='数学五',mathmba='数学（MBA）')

def collect(db,cache,name,item):
    from zipfile import ZipFile
    data,table,counts = parse(name,item)
    if not data or (int(name[:4])>=2004 and max(counts.values())!=1):
        raise ValueError('Check numbering in '+name)
    with ZipFile(cache/(name+'.zip')) as archive:
        for v,cuts in zip(data.values(),json.loads(archive.read('cuts.json')),strict=True):
            pages = []
            for ident,w,h,p,top,end in cuts:
                png = archive.read(ident)
                db.execute('INSERT INTO images VALUES (?,?,?,?,?,?,?,?)',(ident,name,p,top,end,w,h,png))
                pages.append([ident,w,h,p])
            v['pages'] = json.dumps(pages)
    return data,table

def assemble(db,files,cache):
    db.execute('PRAGMA foreign_keys=ON')
    db.executescript(SCHEMA)
    db.executemany('INSERT INTO meta VALUES (?,?)',[('format','pdf-v1'),('render_scale',str(SCALE))])
    for name,v in files.items():
        db.execute('INSERT INTO pdf_files VALUES (?,?,?,?,?)',
                   (name,v['path'],v['sha'],v['pages'],'-'.join(name.split('-')[2:]) or 'original'))
    originals = {k for k in files if '-' not in k[5:]}
    answers = {k.removesuffix('-answers') for k in files if k.endswith('-answers')}
    if (answers-originals!={'2000-math4'} or originals-answers or len(files)!=586 or
        any(k+'-print' not in files for k in files if 'print' not in k)):
        raise ValueError('Unexpected PDF manifest')
    for name in sorted(answers):
        aid = name+'-answers'
        solutions,table = collect(db,cache,aid,files[aid])
        if name not in originals:
            for n,v in enumerate(solutions.values(),1):
                db.execute('INSERT INTO unpaired_answers VALUES (?,?,?,?)',(aid,n,v['text'],v['pages']))
            continue
        questions,_ = collect(db,cache,name,files[name])
        year,track = name.split('-')
        pid = track+'-'+year
        if questions.keys() != (solutions.keys()|table.keys()) or (int(year)>=2004 and
            list(questions)!=list(range(1,len(questions)+1))):
            raise ValueError('Question/answer mismatch in '+name)
        db.execute('INSERT INTO papers VALUES (?,?,?,?,?,?,?)',
                   (pid,int(year),track,year+' 年'+TRACKS[track],len(questions),name,aid))
        for n,(key,q) in enumerate(questions.items(),1):
            sol = solutions.get(key,{})
            text = sol.get('text','')
            answer,method = '', 'self'
            if q['section']=='选择题':
                if key in table:
                    answer,method = table[key],'table'
                    if text and choice(text)!=answer:
                        raise ValueError('Conflicting keys '+name+str(n))
                elif n in REVIEWED.get(name,{}):
                    answer,method = REVIEWED[name][n],'reviewed'
                else:
                    answer,method = choice(text),'solution'
                if not answer or not all(x+'.' in q['text'] for x in 'ABCD'):
                    raise ValueError('Check options '+name+str(n))
            elif not text:
                raise ValueError('Missing solution '+name+str(n))
            db.execute('INSERT INTO questions VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
                       (pid,n,q['section'],q['text'],answer,text,*classify(q['text'],text),
                        method,q['pages'],sol.get('pages','[]')))
    counts = [db.execute('SELECT COUNT(*) FROM '+t).fetchone()[0] for t in ('papers','questions','images','unpaired_answers')]
    if counts[:2]!=[146,3135] or db.execute('PRAGMA foreign_key_check').fetchone():
        raise ValueError(counts)
    print('Papers, questions, images, unpaired answers:',counts)

if __name__=='__main__':
    from tempfile import TemporaryDirectory
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('root',type=Path)
    parser.add_argument('database',type=Path)
    args = parser.parse_args()
    if args.database.exists():
        parser.error('Use a new filename to preserve existing data')
    args.database.parent.mkdir(parents=True,exist_ok=True)
    with TemporaryDirectory(dir=args.database.parent) as folder:
        cache = Path(folder)
        files = catalog(args.root)
        render_all(args.root,files,cache)
        db = sqlite3.connect(cache/'bank.db')
        try:
            with db:
                assemble(db,files,cache)
        finally:
            db.close()
        (cache/'bank.db').rename(args.database)

