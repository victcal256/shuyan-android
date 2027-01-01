import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const source = pathToFileURL(resolve(process.argv[2])).href;
const output = resolve(process.argv[3]);
const browser = process.env.STUDY_BROWSER || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const profile = await mkdtemp(join(tmpdir(), 'km-study-test-'));
const proc = spawn(browser, ['--headless=new','--disable-gpu','--no-first-run','--disable-background-networking','--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank'], {stdio:'ignore',windowsHide:true});
let ws, seq = 0;
const replies = new Map(), crashes = [], remoteRequests = [];
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(read, label) {
  for (let i=0; i<80; i++) {
    const value = await read();
    if (value) return value;
    await delay(100);
  }
  throw new Error('Timed out: '+label);
}
async function call(method, params = {}) {
  const id = ++seq;
  return new Promise((ok, fail) => {
    const timer = setTimeout(() => { replies.delete(id); fail(new Error('CDP timeout: '+method)); }, 12000);
    replies.set(id, [ok, fail, timer]);
    ws.send(JSON.stringify({id,method,params}));
  });
}
async function page(expression) {
  const r = await call('Runtime.evaluate', {expression,returnByValue:true,awaitPromise:true});
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
const clicked = async (selector) => page(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) throw Error('Missing selector: '+${JSON.stringify(selector)}); e.click(); return true; })()`);
const act = (action, suffix='') => clicked(`[data-act="${action}"]${suffix}`);
const exists = (s) => page(`!!document.querySelector(${JSON.stringify(s)})`);
const go = async (hash, selector) => {
  await page(`location.hash = ${JSON.stringify(hash)}; true`);
  await until(() => exists(selector), hash);
};
const resize = (width, height) => call('Emulation.setDeviceMetricsOverride', {width,height,deviceScaleFactor:1,mobile:true,screenWidth:width,screenHeight:height});
const noPageOverflow = async () => assert(await page('document.documentElement.scrollWidth <= innerWidth + 1'), 'Page overflows horizontally');
const load = async (url, selector) => {
  await call('Page.navigate', {url});
  await until(() => page(`document.readyState === 'complete' && !!document.querySelector(${JSON.stringify(selector)})`), selector);
};
async function shot(name, scrollTop = 0) {
  await page(`window.scrollTo(0,${scrollTop}); document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true)))))`);
  const bevels=await page(`Array.from(document.querySelectorAll('button')).filter(b=>b.offsetWidth &&
    /outset|ridge|groove|inset/.test(getComputedStyle(b).borderStyle)).map(b=>b.dataset.act || b.className)`);
  assert.deepEqual(bevels,[],name+' has raised button edges: '+bevels.join(', '));
  const {data} = await call('Page.captureScreenshot', {format:'png',fromSurface:true});
  await writeFile(join(output,name), Buffer.from(data,'base64'));
}
async function layout(width, height, kind) {
  await resize(width, height);
  const r = await page(`(() => {const q=document.querySelector('.study-question').getBoundingClientRect(), a=document.querySelector('.study-review').getBoundingClientRect(), n=document.querySelector('.nav').getBoundingClientRect(); return {sameRow: Math.abs(q.top-a.top)<2 && a.left>=q.right-1, stacked:a.top>=q.bottom-1, rail:n.height>n.width, map:getComputedStyle(document.querySelector('.study-map')).display};})()`);
  assert.equal(r.sameRow,kind==='wide'); assert.equal(r.stacked,kind!=='wide');
  assert.equal(r.rail,kind!=='phone'); assert.equal(r.map,kind==='wide'?'block':'none');
  if (kind === 'wide') {
    assert(await page('document.querySelector(".study-question").parentElement.contains(document.querySelector("#study-map"))'));
    await act('study-map');
    assert(await page('document.activeElement.matches("#study-map .current")'));
  }
  await noPageOverflow();
  console.log(`Layout ${width}x${height}: ${kind}`);
}
try {
  const port = await until(async () => { try {return (await readFile(join(profile,'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0];} catch {return null;} }, 'Edge debug port');
  const target = await until(async()=>{
    try { return (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find(x=>x.type==='page'); } catch {return null;}
  }, 'Edge page');
  ws = new WebSocket(target.webSocketDebuggerUrl);
  ws.onmessage = ({data}) => {
    const r = JSON.parse(data);
    if (r.id && replies.has(r.id)) {
      const [ok, fail, timer]=replies.get(r.id); clearTimeout(timer); replies.delete(r.id); r.error ? fail(Error(JSON.stringify(r.error))) : ok(r.result);
    }
    if (r.method === 'Runtime.exceptionThrown') crashes.push(r.params.exceptionDetails.exception?.description || r.params.exceptionDetails.text);
    if (r.method === 'Network.requestWillBeSent' && /^https?:/i.test(r.params.request.url)) remoteRequests.push(r.params.request.url);
  };
  await new Promise((ok,fail)=>{ ws.onopen=ok; ws.onerror=fail; });
  await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable');
  await call('Network.setBlockedURLs',{urls:['http://*','https://*']});
  await mkdir(output,{recursive:true});
  await resize(390,844);
  await load(source,'.dash-hero');
  // Optional full-bank pass. Use the same iframe measurements and script-free
  // output as the Android print dialog. Check that page breaks neither lose
  // nor duplicate content, even for multi-page derivations.
  if (process.argv.includes('--check-print')) {
    const ids = await page("Array.from(document.querySelectorAll('script[id^=pb-]'),s=>s.id)");
    const totals = {questions:0, answers:0, inline:0};
    for (const id of ids) {
      const paper = await page("JSON.parse(pako.ungzip(Uint8Array.from(atob(document.getElementById("+JSON.stringify(id)+").textContent),c=>c.charCodeAt(0)),{to:'string'}))");
      const rows = paper.q.map(({n,a,h,x,pdf})=>({label:paper.name+' - 第 '+n+' 题',q:{a,h,x,pdf}}));
      for (const {q} of rows) for (const k of ['h','x']) {
        for (const [src,file] of q[k].matchAll(/src="bank\/([a-z0-9-]+\.svg)"/g)) {
          const svg = await readFile(join(resolve(process.argv[2]),'..','bank',file));
          q[k] = q[k].replace(src,'src="data:image/svg+xml;base64,'+svg.toString('base64')+'"');
        }
      }
      await page('window.printRows='+JSON.stringify(rows)+';true');
      for (const part of Object.keys(totals)) {
        const stats = await page(`(async()=>{
          const flow = kmPdfFlow('练习',printRows,'${part}');
          const html = await new Promise((resolve,reject)=>kmPdfPaginate(flow,resolve,reject));
          const height = doc=>Array.from(doc.images).reduce((sum,img)=>sum+Number(img.getAttribute('height')),0);
          const original = height(new DOMParser().parseFromString(flow,'text/html'));
          const frame = document.createElement('iframe');
          frame.style.cssText='position:fixed;left:-20000px;width:180mm;height:1200px';
          document.body.appendChild(frame);
          const doc=frame.contentDocument;
          doc.open(); doc.write(html); doc.close();
          await Promise.all(Array.from(doc.images,img=>img.decode()));
          const pages=Array.from(doc.querySelectorAll('.pbody'));
          const out=[pages.length,doc.querySelectorAll('.qhead:not(.cont)').length,
            pages.some(b=>b.scrollHeight>b.clientHeight+1 || b.scrollWidth>b.clientWidth+1),
            height(doc)-original,doc.querySelectorAll('.cont').length];
          frame.remove();
          return out;
        })()`);
        assert(stats[0]>0 && stats[1]===rows.length && !stats[2] && stats[3]===0 &&
          (part!=='questions' || !stats[4]),id+' '+part+' '+stats);
        totals[part]+=stats[0];
      }
    }
    await page('delete window.printRows');
    console.log('PASS: A4 print layouts for',ids.length,'papers',totals);
  }

  await noPageOverflow();
  assert.equal(await page('document.querySelectorAll(".nav a").length'),5);
  assert.deepEqual(await page(`['.dash-hero','.hero-primary','.nav a.on'].map(s=>getComputedStyle(document.querySelector(s)).borderTopLeftRadius)`), ['20px','12px','14px']);
  assert.equal(await page('document.querySelector(".dash-hero h2").textContent'),'开始练习');
  assert(await page('document.title === "考研数学练习台" && document.querySelector(".top h1").textContent.trim() === document.title'));
  assert(!await exists('.dashboard .dash-source, .dash-hero .hero-art'));
  assert(await page(`document.querySelector('svg.hero-plot').getBoundingClientRect().width > 100`));
  assert(await page(`(() => {const a=[...document.querySelectorAll('.nav a')].map(x=>x.getBoundingClientRect()); return a.length===5 && a.every(x=>x.top===a[0].top && x.bottom<=innerHeight && x.right<=innerWidth);})()`));
  await shot('study-preview-phone.png');
  await page(`const goal=document.querySelector('[data-act="study-goal"]');goal.value='15';goal.dispatchEvent(new Event('change',{bubbles:true}));true`);
  assert.equal(await page('JSON.parse(localStorage.getItem("km.sets")).goal'),15);
  await clicked('[data-go="#/mix"]');
  await until(()=>exists('.mix-page'),'mix filters');
  await act('studio-mix','[data-v="wrong"]');
  assert(await exists('[data-act="studio-start"]:disabled'));
  await act('studio-mix','[data-v="pending"]');
  await act('studio-mix','[data-v="math2"]');
  await act('studio-mix','[data-v="5"]');
  await shot('mix-phone.png');
  await resize(320,640);
  await noPageOverflow();
  await go('#/tags','.tree');
  await clicked('.tree > details > summary');
  await clicked('.tree details details summary');
  assert(await page("document.querySelector('.gochip').offsetHeight>=44"));
  await shot('knowledge-tree.png');
  await clicked('.tree details details .gochip');
  await until(()=>page("location.hash.startsWith('#/sec/') && !!document.querySelector('.practice-entry')"),'chapter practice');
  await resize(390,844);
  await go('#/paper/math1-2026','[data-act=toggle-all-sol]');
  assert.equal(await page('document.querySelectorAll(".qcard").length'),22);
  await act('toggle-all-sol');
  assert(!await exists('.qcard .sol.hidden'));
  assert(await page("Array.from(document.querySelectorAll('[data-act=toggle-sol]')).every(b=>b.textContent==='收起解析')"));
  await act('toggle-all-sol');
  assert(!await exists('.qcard .sol:not(.hidden)'));
  assert(!await exists('.qcard .src'));
  await until(()=>page('Array.from(document.images).every(img=>img.complete && img.naturalWidth>0)'), 'original images loaded');
  await shot('pdf-paper.png');
  await clicked('#qc-0 .pdf-fragment');
  assert(await exists('.pdf-view img'));
  await clicked('.pdf-view [aria-label=放大]');
  await shot('pdf-zoom.png');
  assert.equal(await page('window.__back()'),'up');
  assert(!await exists('.pdf-view'));
  await act('studio-start');
  await until(()=>exists('.study-question'), 'first practice question');
  assert.equal(await page('document.querySelector(".study-section-head h2").textContent'), '第 1 题');
  assert.equal(await page('document.querySelector(".study-section-head p").textContent'), '2026 年数学一');
  assert(!await exists('.study-source'));
  await layout(320,640,'phone');
  await layout(800,1280,'portrait');
  await layout(1200,800,'wide');
  const inputs = await page(`(() => {
    const b = atob(document.getElementById('pb-math1-2026').textContent.trim());
    const questions = JSON.parse(pako.ungzip(Uint8Array.from(b,c=>c.charCodeAt(0)),{to:'string'})).q;
    return { good: questions[0].a, bad:questions[0].o.find(o=>o.k!==questions[0].a).k, manual:questions.findIndex(q=>!q.o?.length) };
  })()`);
  assert(inputs.manual>0, 'Fixture has manual grading');
  assert(!await exists('#study-review .sol'));
  await act('study-option',`[data-k="${inputs.bad}"]`);
  assert(await exists('.state-label.bad')); assert(await exists('.opt.correct')); assert(await exists('#study-review .sol'));
  assert.equal(await page('JSON.parse(localStorage.getItem("km.progress"))["math1-2026#0"].r'),-1);
  const firstAttempt = await page(`(() => {
    const list = StudyDB.attemptsFor('math1-2026#0'), a = list[0], s = StudyDB.getSession(a.session_id);
    return { n:list.length, number:a.attempt_number, first:a.is_first, source:a.source, paper:a.meta.paper_id,
      duration:a.duration_ms, ordered:a.started_at <= a.submitted_at, session:s && s.status,
      examTrack:a.meta.exam_track, subject:a.meta.subject, chapter:a.meta.chapter,
      section:a.meta.section, qtype:a.meta.question_type, ktags:a.meta.knowledge_tags };
  })()`);
  assert.equal(firstAttempt.n,1); assert.equal(firstAttempt.number,1); assert.equal(firstAttempt.first,true);
  assert.equal(firstAttempt.source,'paper'); assert.equal(firstAttempt.paper,'math1-2026');
  assert(firstAttempt.ordered); assert(firstAttempt.duration >= 0);
  assert(['active','paused'].includes(firstAttempt.session));
  assert(firstAttempt.examTrack && firstAttempt.subject === '高等数学', 'exam_track/subject metadata wrong');
  assert(firstAttempt.chapter && firstAttempt.section === firstAttempt.chapter, 'chapter/section metadata wrong');
  assert(firstAttempt.qtype && Array.isArray(firstAttempt.ktags), 'question_type/knowledge_tags metadata wrong');
  assert.equal(await page('StudyStats.summary({}).total === StudyDB.stats().total'), true, 'StudyStats is not wired to StudyDB');
  const duplicate = await page(`(() => {
    const a = StudyDB.attemptsFor('math1-2026#0')[0];
    const before = StudyDB.stats().total;
    const r = StudyDB.recordAttempt({token:a.token,qid:a.qid,is_correct:1,source:'paper'});
    return { ok:r.ok, duplicate:r.duplicate, before, after:StudyDB.stats().total };
  })()`);
  assert.equal(duplicate.ok,true); assert.equal(duplicate.duplicate,true); assert.equal(duplicate.after,duplicate.before);
  const syncV2 = await page(`(() => {
    const b = StudyDB.exportBundle();
    const before = StudyDB.stats().total;
    const same = StudyDB.importBundle(b);
    const a = b.attempts[0];
    const fake = Object.assign({}, a, {id:'sync-test-attempt', token:'sync-test-token', qid:'sync-test-q', submitted_at:Date.now()});
    const bundle = {v:2, exported_at:Date.now(), attempts:[fake], sessions:[], favorites:[]};
    const first = StudyDB.importBundle(bundle);
    const again = StudyDB.importBundle(bundle);
    return {before, same:same.added||0, first:first.added||0, again:again.added||0, total:StudyDB.stats().total};
  })()`);
  assert.equal(syncV2.same,0); assert.equal(syncV2.first,1); assert.equal(syncV2.again,0);
  assert.equal(syncV2.total,syncV2.before+1);
  const tomb = await page(`(() => { const a=StudyDB.attemptList().find(x=>x.id==='sync-test-attempt'); const before=StudyDB.stats().total; const del=StudyDB.deleteAttempt(a.id); const b=StudyDB.exportBundle(); const again=StudyDB.importBundle({v:2,attempts:[a],sessions:[],favorites:[]}); return {ok:del.ok,tomb:(b.deleted_attempts||[]).some(d=>d.id===a.id),added:again.added||0,total:StudyDB.stats().total,before}; })()`);
  assert.equal(tomb.ok,true); assert.equal(tomb.tomb,true); assert.equal(tomb.added,0); assert.equal(tomb.total,tomb.before-1);
  const clock = await page(`(() => {
    const r = StudyDB.beginSession({source:'custom',title:'clock test',total:0});
    const id = r.session.id;
    StudyDB.pauseSession(id); const paused = StudyDB.getSession(id).status;
    StudyDB.resumeSession(id); const resumed = StudyDB.getSession(id).status;
    StudyDB.endSession(id,'completed'); const done = StudyDB.getSession(id);
    return { paused, resumed, status:done.status, duration:done.duration_ms, ended:!!done.ended_at };
  })()`);
  assert.equal(clock.paused,'paused'); assert.equal(clock.resumed,'active');
  assert.equal(clock.status,'completed'); assert(clock.ended); assert(clock.duration >= 0);
  await act('study-fav'); assert(await exists('.study-fav[aria-pressed=true]'));
  await shot('study-preview-pad.png');
  await layout(800,1280,'portrait');
  await shot('study-preview-pad-portrait.png');
  await layout(390,844,'phone');
  await act('study-next');
  assert.equal(await page('document.querySelector(".study-count b").textContent'), '2 / 22');
  const q2 = await page(`(() => {
    const b=atob(document.getElementById('pb-math1-2026').textContent.trim());
    const qs=JSON.parse(pako.ungzip(Uint8Array.from(b,c=>c.charCodeAt(0)),{to:'string'})).q;
    const q=qs[1]; return q.o && q.a ? q.o.find(o=>o.k!==q.a).k : null;
  })()`);
  if (q2) {
    await page(`window.__origRecord=StudyDB.recordAttempt; StudyDB.recordAttempt=function(){return {ok:false,error:'injected'}}; true`);
    await act('study-option',`[data-k="${q2}"]`);
    const failed = await page(`(() => { const st=JSON.parse(localStorage.getItem('km.study')||'{}'); return {
      result: st.results && st.results['math1-2026#1'], toast: (document.querySelector('.toast')||{}).textContent || '' }; })()`);
    assert(!failed.result, 'failed save must not mark question done');
    assert(failed.toast.includes('保存失败'), 'failed save must surface an error');
    await page('StudyDB.recordAttempt=window.__origRecord; true');
  }
  await act('study-map'); assert(await exists('.study-map.map-open'));
  await act('study-jump',`[data-i="${inputs.manual}"]`);
  assert(!await exists('.study-map.map-open'));
  assert(!await exists('[data-act="study-ok"]'));
  await act('study-reveal'); assert(await exists('[data-act="study-ok"]'));
  await act('study-ok'); assert(await exists('.state-label.ok'));
  await delay(1050);
  await go('#/','.resume-tile');
  const stay = await page('document.querySelector(".resume-tile small").textContent');
  assert(stay.includes(`${inputs.manual+1}`));
  const openSession = await page(`JSON.parse(localStorage.getItem('km.study')||'{}').sessionId`);
  assert(openSession, 'study session was not persisted');
  await call('Page.reload');
  await until(()=>exists('.resume-tile'),'resume after browser reload');
  const interrupted = await page(`(() => { const s = StudyDB.getSession(${JSON.stringify(openSession)}); return { status:s.status, duration:s.duration_ms }; })()`);
  assert.equal(interrupted.status,'interrupted','open session not marked interrupted on reload');
  assert(interrupted.duration >= 0 && interrupted.duration < 10 * 60 * 1000);
  await clicked('.resume-tile'); await until(()=>exists('.state-label.ok'),'recover persisted answer');
  assert.equal(await page('document.querySelector(".study-count b").textContent'),`${inputs.manual+1} / 22`);
  await delay(1050);
  await go('#/wrong','.practice-entry');
  assert.equal(await page('document.querySelector(".qcard .src").textContent'), '2026 年数学一 - 第 1 题');
  // Simulate a single-list install followed by an upgrade/reload.
  const legacy = await call('Page.addScriptToEvaluateOnNewDocument', {source:`(() => { const s=JSON.parse(localStorage.getItem('km.study')); delete s.savedStudies; delete s.sessionIds; localStorage.setItem('km.study',JSON.stringify(s)); })()`});
  await call('Page.reload');
  await until(()=>exists('.practice-entry'), 'legacy list upgrade');
  await call('Page.removeScriptToEvaluateOnNewDocument',{identifier:legacy.identifier});
  await page('window.confirm = () => { throw Error("Opening a new list must not prompt for replacement"); }; true');
  await act('studio-start'); await until(()=>exists('.study-question'),'start correcting mistakes');
  assert.equal(await page('document.querySelector(".study-source").textContent'), '2026 年数学一 - 第 1 题');
  assert(!await exists('.state-label.bad')); assert(!await exists('.opt.correct'));
  await act('study-option',`[data-k="${inputs.good}"]`);
  assert(await exists('.study-finished')); assert(await exists('.state-label.ok'));
  const repeated = await page(`StudyDB.attemptsFor('math1-2026#0').map(a=>({n:a.attempt_number,first:a.is_first,source:a.source}))`);
  assert.equal(repeated.length,2); assert.equal(repeated[0].n,1); assert.equal(repeated[0].first,true);
  assert.equal(repeated[1].n,2); assert.equal(repeated[1].first,false); assert.equal(repeated[1].source,'wrong');
  const sessionsAfterFinish = await page('StudyDB.sessionList().length');
  assert.equal(await page('StudyDB.sessionList().at(-1).status'),'completed');
  await go('#/wrong','.empty'); assert(!await exists('.practice-entry'));
  await go('#/','[data-go="#/study-lists"]');
  await clicked('[data-go="#/study-lists"]');
  await until(()=>exists('.study-shelf-item'),'open saved lists');
  await call('Page.reload');
  await until(()=>exists('.study-shelf-item'),'saved lists after reload');
  assert.equal(await page('document.querySelectorAll(".study-shelf-item").length'),2);
  assert.equal(await page('document.querySelector(".study-shelf-item .study-shelf-status").textContent'),'回看题单');
  await resize(320,640);
  await noPageOverflow();
  const shelfMeters = await page(`[...document.querySelectorAll('.study-shelf-item .meter > i')].map(e=>parseFloat(e.style.width))`);
  assert.equal(shelfMeters.length,2);
  assert.equal(shelfMeters[0],100);
  assert(Math.abs(shelfMeters[1]-2*100/22)<0.01);
  const shelfMetrics = await page(`[...document.querySelectorAll('.study-shelf-metrics')].map(dl=>[...dl.querySelectorAll('dd')].map(el=>el.textContent))`);
  assert.deepEqual(shelfMetrics.map(row=>row.slice(0,2)),[['1 / 1 题','100%'],['2 / 22 题','50%']]);
  assert(shelfMetrics.every(row=>/秒|分/.test(row[2])), 'timing should be available for current and pre-upgrade lists');
  assert(parseInt(shelfMetrics[1][2],10) >= 2, 'archived time must include both practice sessions');
  await shot('study-shelf-phone.png');
  await act('study-filter','[data-v="finished"]');
  assert.equal(await page('document.querySelectorAll(".study-shelf-item").length'),1);
  await act('study-resume','[data-index="-1"]');
  await until(()=>exists('.study-finished'),'review completed');
  assert.equal(await page('StudyDB.sessionList().length'),sessionsAfterFinish);
  await go('#/study-lists','.study-shelf-item');
  await act('study-filter','[data-v="pending"]');
  assert(await exists('[data-act="study-retry"][data-index="0"]'));
  await page("window.prompt=()=>'<复习>';true");
  await act('study-rename','[data-index="0"]');
  assert.equal(await page('document.querySelector(".study-shelf-item header b").textContent'),'<复习>');
  await act('study-filter','[data-v="all"]');
  await resize(390,844);
  await act('study-resume','[data-index="0"]');
  await until(()=>exists('.state-label.ok'),'resume archived paper with its saved answer');
  assert.equal(await page('document.querySelector(".study-count b").textContent'),`${inputs.manual+1} / 22`);
  await act('study-jump','[data-i="0"]');
  assert(await exists('.state-label.bad'), 'other list must not overwrite paper answer');
  assert.equal(await page('window.__back()'),'up');
  await until(()=>exists('.study-shelf-item'),'return to saved lists');
  await act('study-resume','[data-index="0"]');
  await until(()=>exists('.study-finished'),'reopen completed correction list');
  assert.equal(await page('document.querySelector(".study-count b").textContent'),'1 / 1');
  console.log('PASS: legacy list, separate answer progress, switching and reload recovery.');
  await go('#/favs','.practice-entry'); assert.equal(await page('document.querySelectorAll(".qcard").length'),1);
  await go('#/me','.setrow');
  assert(await exists('.study-data'), 'learning data panel missing');
  assert.equal(await page('document.querySelectorAll(".study-kpi").length'),2);
  assert(!await page('document.querySelector(".study-data").textContent.includes("正确率")'));
  assert((await page('document.querySelector(".study-recent-title").textContent')).includes('最近作答'));
  await shot('study-data-me.png');
  assert(!await exists('[data-act^="bank-"], [data-act^="kb-"], [data-act$="-v2"]'), 'retired entry rendered');
  assert(await page('!window.KnowledgeDB && !window.SyncV2 && !window.kmBankStart'));
  assert(await page('document.body.textContent.includes("跨设备同步")'), 'original sync section missing');
  // A pre-upgrade strict-mode preference must not alter new AI prompts.
  await page("localStorage.setItem('km.ai.strict','1')");
  await clicked('[data-go="#/stats/7"]');
  await until(() => exists('.stat-page'), 'study stats page');
  assert.equal(await page('location.hash'), '#/stats/7');
  assert.equal(await page('document.querySelectorAll(".stat-bar-col").length'), 7);
  assert.equal(await page('document.querySelectorAll(".stat-kpi").length'), 3);
  assert.equal(await page('document.querySelector(".stat-grid").textContent.match(/%/g).length'), 1);
  assert(await exists('[data-act="stat-chart"][data-v="accuracy"][aria-pressed="true"]'));
  const chartToday = await page(`(() => {
    const r = StudyStats.report({period:'7'}).buckets.at(-1);
    return {accuracy:Math.round(r.accuracy*100)+'%', count:r.total};
  })()`);
  assert.equal(await page('document.querySelector(".stat-bar-col:last-child b").textContent'),chartToday.accuracy);
  const chartGeometry = await page(`(() => {
    const track = document.querySelector('.stat-bar-col:last-child .stat-bar-track');
    return { height:track.clientHeight, bar:track.firstElementChild.getBoundingClientRect().height,
      axis:document.querySelector('.stat-axis').clientHeight };
  })()`);
  assert(chartGeometry.height > 100 && Math.abs(chartGeometry.height-chartGeometry.axis)<2);
  assert(Math.abs(chartGeometry.bar-chartGeometry.height*parseInt(chartToday.accuracy,10)/100)<1);
  assert(await page('document.querySelector(".stat-bars").textContent.includes("—")'), 'missing days need a separate marker');
  assert(await page(`(() => {
    const zero = document.querySelector('.stat-bar-track span:not(.filled)');
    return Math.abs(zero.getBoundingClientRect().bottom - zero.closest('.stat-bar-track').getBoundingClientRect().bottom) < 2;
  })()`), 'missing values should align with the chart baseline');
  assert.equal(await page('!!document.querySelector(\'[data-act="stat-csv"]\')'), true, 'missing stats CSV export');
  assert.equal(await page('document.querySelectorAll(".stat-period button").length'), 4);
  assert(!await exists('.stat-bucket, .stat-filters, .stat-donut'));
  await resize(320,640);
  await noPageOverflow();
  await resize(390,844);
  await shot('study-stats.png');
  await page('window.originalGrid = document.querySelector(".stat-grid"); true');
  await act('stat-chart','[data-v="count"]');
  assert(await page('window.originalGrid === document.querySelector(".stat-grid")'), 'chart toggle replaced the dashboard');
  assert(await exists('[data-act="stat-chart"][data-v="count"][aria-pressed="true"]'));
  assert.equal(await page('Number(document.querySelector(".stat-bar-col:last-child b").textContent)'),chartToday.count);
  assert.equal(await page(`[...document.querySelectorAll('.stat-bar-track b')].reduce((sum, el)=>sum + Number(el.textContent),0)`),
    await page('StudyStats.report({period:"7"}).kpis.total'));
  await shot('study-stats-count.png');
  await clicked('.stat-bar-col:first-child button');
  assert(await page('document.querySelector(".stat-detail").textContent.includes("暂无作答")'));
  await act('stat-chart','[data-v="accuracy"]');
  assert(await exists('.stat-bar-col:first-child button[aria-pressed="true"]'));
  assert(await page('document.querySelector(".stat-detail").textContent.includes("暂无作答")'));
  await clicked('[data-act="stat-period"][data-v="30"]');
  await until(() => page('location.hash === "#/stats/30" && document.querySelector(".stat-heading p").textContent === "按周统计"'), '30 day stats');
  assert(await page('document.querySelectorAll(".stat-bar-col").length <= 6'));
  await clicked('[data-act="stat-period"][data-v="custom"]');
  await until(() => page('location.hash === "#/stats/custom" && !!document.querySelector(".stat-dates")'), 'custom date row');
  await page(`(() => {
    const today = new Date();
    today.setMinutes(today.getMinutes()-today.getTimezoneOffset());
    for (const act of ['stat-from','stat-to']) {
      const field = document.querySelector('[data-act='+act+']');
      field.value = today.toISOString().slice(0,10);
      field.dispatchEvent(new Event('change',{bubbles:true}));
    }
  })()`);
  assert.equal(await page('document.querySelectorAll(".stat-bar-col").length'), 1);
  assert.equal(await page('document.querySelectorAll(".stat-period button").length'), 4);
  await go('#/me','.setrow');
  await page("localStorage.setItem('km.sets', JSON.stringify({theme:'light',fs:150})); true");
  await call('Page.reload');
  await until(() => page("document.readyState === 'complete' && document.documentElement?.dataset.theme === 'light' && !!document.querySelector('.setrow')"), 'settings after reload');
  assert(!await exists('#studio-fs, .setrow input[type=range]'));
  assert.equal(await page('getComputedStyle(document.documentElement).getPropertyValue("--reading-size").trim()'),'16px');
  await act('sets-reading','[data-v="20"]');
  assert.equal(await page('getComputedStyle(document.documentElement).getPropertyValue("--reading-size").trim()'),'20px');
  await act('sets-reading','[data-v="16"]');
  await act('sets-theme','[data-v="dark"]'); assert.equal(await page('document.documentElement.dataset.theme'),'dark');
  await go('#/study-lists','.study-shelf-item');
  await noPageOverflow();
  assert.equal(await page(`getComputedStyle(document.querySelector('.study-shelf-item')).display`),'grid');
  await shot('study-shelf-dark.png');
  const attemptsBeforeDelete = await page('StudyDB.attemptList().length');
  await page('window.confirm = () => false');
  await act('study-delete','[data-index="-1"]');
  assert.equal(await page('document.querySelectorAll(".study-shelf-item").length'),2);
  await page('window.confirm = () => true');
  await act('study-delete','[data-index="-1"]');
  assert(!await exists('[data-index="-1"]'));
  await call('Page.reload');
  await until(()=>exists('.study-shelf-item'), 'archived lists after deleting current and reloading');
  assert.equal(await page('document.querySelectorAll(".study-shelf-item").length'),1);
  assert(!await exists('[data-index="-1"]'));
  await act('study-resume','[data-index="0"]');
  await until(()=>exists('.study-question'), 'resume with no current list');
  await go('#/','.hero-primary');
  await act('studio-random');
  await until(()=>exists('.study-question'), 'start a new random list');
  await go('#/study-lists','.study-shelf-item');
  await page('window.confirm = () => true');
  await act('study-delete','[data-index="0"]');
  assert.equal(await page('document.querySelectorAll(".study-shelf-item").length'),1);
  assert(await exists('[data-act="study-resume"][data-index="-1"]'));
  assert.equal(await page('StudyDB.attemptList().length'),attemptsBeforeDelete);
  console.log('PASS: list metrics and deletion, including archived-only reload and retained attempts.');
  await go('#/me','.setrow');
  await resize(320,640);
  await act('sync-new');
  await shot('sync-code.png');
  assert(await page("document.querySelector('[data-qr=close]').getBoundingClientRect().bottom<=innerHeight"));
  await clicked('[data-qr=legacy]');
  const packed = await page(`(() => { let code = document.getElementById('syncta').value; return code.startsWith('KM1.') && code.length > 20; })()`);
  assert(packed); await act('sync-close');
  // Use the actual images in reverse order to exercise decoding and merging.
  await act('sync-new');
  await page(`window.testQrImages = [];
    for (;;) {
      testQrImages.push(document.querySelector('#syncov canvas').toDataURL());
      const next = document.querySelector('[data-qr=next]');
      if (next.disabled) break;
      next.click();
    }
    true`);
  assert.equal(await page('window.__back()'), 'up');
  assert(!await exists('#syncov'));
  await act('sync-in');
  await page(`(() => {
    const files = new DataTransfer();
    for (const data of window.testQrImages.reverse()) {
      const bytes = Uint8Array.from(atob(data.split(',')[1]), c=>c.charCodeAt(0));
      files.items.add(new File([bytes], 'code.png', {type:'image/png'}));
    }
    delete window.testQrImages;
    const input = document.querySelector('.km-qr-file');
    input.files = files.files;
    input.dispatchEvent(new Event('change'));
    return true;
  })()`);
  await until(()=>exists('[data-qr=merge]:enabled'),'verify generated QR images');
  await clicked('[data-qr=merge]');
  assert(!await exists('#syncov'));
  assert(await page("document.body.innerText.includes('新增 0 题，更新 0 题，收藏 +0')"));
  await act('sync-in');
  await clicked('[data-qr=legacy]');
  assert.equal(await page('window.__back()'), 'up');
  assert(!await exists('#syncov'));
  await act('sync-in');
  await clicked('[data-qr=legacy]');
  await page(`window.packLegacy = data => {
    const z = pako.deflateRaw(new TextEncoder().encode(JSON.stringify(data)));
    return btoa(String.fromCharCode(...z));
  };
  window.syncBefore = [localStorage.getItem('km.progress'), localStorage.getItem('km.favs')];
  document.getElementById('syncta').value = packLegacy({p:{'math2-2026#0':[-1,'A',42],bad:[1,'',0]}});
  true`);
  await act('sync-do');
  assert(await exists('#syncta'), 'invalid text must not close the dialog');
  const unchanged = () => page("syncBefore[0]===localStorage.getItem('km.progress') && syncBefore[1]===localStorage.getItem('km.favs')");
  assert(await unchanged());
  await page(`window.oldSet = Storage.prototype.setItem;
    Storage.prototype.setItem = function(k,v) {
      if (k === 'km.favs') throw new Error('quota');
      return oldSet.call(this,k,v);
    };
    document.getElementById('syncta').value = '  '+packLegacy({v:1,t:8,p:{'math2-2026#0':[-1,'A',42]},f:['math2-2026#0']})+'  ';
    true`);
  await act('sync-do');
  assert(await exists('#syncta'), 'a failed write must allow retry');
  assert(await unchanged(), 'quota failure changed progress');
  await page('Storage.prototype.setItem=oldSet;true');
  await act('sync-do');
  assert(!await exists('#syncta'));
  console.log('PASS: malformed text, rollback of failed sync and retry with unprefixed legacy text.');
  await resize(390,844);
  assert.equal(await page('JSON.parse(localStorage.getItem("km.progress"))["math2-2026#0"].r'),-1);
  assert(await page('JSON.parse(localStorage.getItem("km.favs")).includes("math2-2026#0")'));
  await go('#/search','#q');
  await page(`(() => {
    const el = document.getElementById('q');
    el.value = '高等数学';
    el.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await until(()=>exists('[data-act="more"]'), 'search pagination');
  assert.equal(await page('document.querySelectorAll(".qres").length'),60);
  await page('window.firstPreview = document.querySelector(".qres img"); true');
  await act('more');
  await act('more');
  assert(await page('window.firstPreview && window.firstPreview === document.querySelector(".qres img")'));
  assert.equal(await page('new Set(Array.from(document.querySelectorAll(".qres"), e => e.dataset.go)).size'),180);
  assert.equal(await page('document.querySelector(".search-summary button").textContent'), '练习这 180 题');
  await clicked('.qres:nth-of-type(181)');
  await until(()=>exists('.qcard'), 'last question from appended search results');
  assert(await page('document.querySelector(".top").textContent.includes("180/180")'));
  await go('#/search','#q');
  assert.equal(await page('document.querySelectorAll(".qres").length'),180);
  await page(`(() => { const el=document.getElementById('q'); el.value='特征值'; el.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`);
  await until(()=>exists('.qres'), 'search');
  await until(()=>exists('.qres .snip img.pdf-fragment'), 'search results show original formulas');
  assert(await page('document.querySelectorAll(".qres").length <= 60'));
  await shot('search-results.png');
  await page(`(() => { const el=document.getElementById('q'); el.value='甲乙两人赛跑'; el.dispatchEvent(new Event('input',{bubbles:true})); return true; })()`);
  const raceResult = '.qres[data-go="#/q/math2-2017/5"]';
  await until(()=>exists(raceResult),'2017 math II search');
  assert.equal(await page(`document.querySelector(${JSON.stringify(raceResult + ' .meta')}).textContent`), '2017 年数学二 - 第 6 题');
  await clicked(raceResult);
  await until(()=>exists('.qcard[data-pid="math2-2017"][data-qi="5"]'),'single question');
  assert.equal(await page('document.querySelector(".top h1").firstChild.textContent'), '2017 年数学二 - 第 6 题');
  await page('Math.random = () => 0.999999; true');
  await go('#/random/math2-2017','.practice-entry');
  assert.equal(await page(`document.querySelector('.qcard[data-qi="5"] .src').textContent`),'2017 年数学二 - 第 6 题');
  await act('studio-start'); await until(()=>exists('.study-source'),'start random practice');
  await act('study-map'); await act('study-jump','[data-i="5"]');
  assert.equal(await page('document.querySelector(".study-source").textContent'),'2017 年数学二 - 第 6 题');
  await noPageOverflow();
  await page(`(() => {
    const mock=window.kmMock={configured:false,model:'deepseek-flash', requests:[], stops:[], setups:0};
    const state=()=>({kind:'state',configured:mock.configured,model:mock.model,provider:mock.provider});
    window.Native={
      versionName(){return '2.5.5';},
      checkUpdates(){mock.checked=true;},
      aiState(){return JSON.stringify(state());},
      aiConfigure(){mock.configured=true; mock.setups++; window.__deepSeekEvent(state());},
      aiStart(id,payload,effort){mock.requests.push({id,effort,messages:JSON.parse(payload)});return 'ok';},
      aiStop(id){mock.stops.push(id);}
    };
    return true;
  })()`);
  const files = await page("Array.from(document.querySelectorAll('script[id^=pb-]')).filter(s=>/math[12]-(2017|2024|2026)$/.test(s.id)).flatMap(s=>JSON.parse(pako.ungzip(Uint8Array.from(atob(s.textContent),c=>c.charCodeAt(0)),{to:'string'})).q.map(q=>q.h+q.x)).flatMap(s=>Array.from(s.matchAll(/bank\\/([a-z0-9-]+\\.(?:svg|png))/g),m=>m[1]))");
  const images = {};
  for (const name of new Set(files.concat(files.map(name=>name.replace(/\.svg$/,'.png'))))) images[name] = (await readFile(join(resolve(process.argv[2]),'..','bank',name))).toString('base64');
  await page('window.testPng='+JSON.stringify(images)+';window.Native.pdfImage=name=>window.testPng[name];true');
  const aiCalls = () => page('window.kmMock.requests.length');
  const aiRequest = () => page('window.kmMock.requests.slice(-1)[0].messages');
  const lastEffort = () => page('window.kmMock.requests.slice(-1)[0].effort');
  const chosenEffort = () => page('document.querySelector(".ai-effort").value');
  const chooseEffort = (value) => page(`(() => {const e=document.querySelector('.ai-effort'); e.value=${JSON.stringify(value)}; e.dispatchEvent(new Event('change',{bubbles:true})); return true;})()`);
  const ask = (text) => page(`(() => {const e=document.querySelector('.ai-input'); if(e.querySelector('.ai-citation')) e.append(${JSON.stringify(text)});else e.textContent=${JSON.stringify(text)}; e.dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('.ai-composer').requestSubmit(); return true;})()`);
  const emit = (kind, text) => page(`window.__deepSeekEvent({kind:${JSON.stringify(kind)}, id:window.kmMock.requests.slice(-1)[0].id, text:${JSON.stringify(text)}}); true`);
  const aiGeometry = async (w,h) => {
    await resize(w,h);
    const got = await page(`(() => {const a=document.querySelector('#ai-workspace').getBoundingClientRect(), f=document.querySelector('.ai-footer').getBoundingClientRect(); return {width:a.width,height:a.height,left:a.left,top:a.top,bottom:f.bottom, hidden:getComputedStyle(document.querySelector('#app')).visibility};})()`);
    assert.deepEqual(got,{width:w,height:h,left:0,top:0,bottom:h,hidden:'hidden'});
    await noPageOverflow();
  };
  await act('ai-open');
  assert(await exists('#ai-workspace .ai-input[aria-disabled="true"]'));
  assert.equal(await aiCalls(),0);
  await aiGeometry(320,640); await delay(380);
  await shot('ai-setup.png');
  await act('ai-question');
  assert(await page("document.querySelector('#ai-question .stem img').src.match(/2017-math2-6-0[.](svg|png)$/)"));
  assert.equal(await page('window.__back()'),'up');
  assert(await exists('#ai-workspace #ai-question[hidden]'));
  await aiGeometry(390,844); await aiGeometry(1200,800); await aiGeometry(390,420);
  assert(!await exists('#ai-workspace [data-act="ai-config"], .ai-model-picker, .ai-connect'));
  assert(await exists('.ai-prompts button:disabled'));
  await page("document.querySelector('.ai-composer').requestSubmit(); true");
  assert.equal(await page('window.kmMock.setups'),0);
  await act('ai-back');
  await go('#/me','.ai-settings-card [data-act="ai-config"]');
  await act('ai-config');
  assert.equal(await page('window.kmMock.setups'),1);
  assert.equal(await aiCalls(),0);
  await go('#/practice','.study-question');
  await act('ai-open');
  assert(!await exists('#ai-workspace [data-act="ai-config"], .ai-model'));
  assert.equal(await aiCalls(),0,'opening configured chat must not start a request');
  assert.equal(await page('document.querySelector(".ai-input").textContent'),'');
  assert(!await exists('[data-act="ai-first"], .ai-message'));
  assert(await exists('.ai-send:disabled'));
  await resize(390,844); await delay(380); await shot('ai-welcome.png');
  await act('ai-prompt');
  assert(await page("document.querySelector('.ai-input').textContent.includes('第一步')"));
  await act('ai-back'); await act('ai-open');
  assert(await page("document.querySelector('.ai-input').textContent.includes('第一步')"));
  assert.equal(await aiCalls(),0);
  await ask('   ');
  assert.equal(await aiCalls(),0,'blank question must not start a request');
  assert.equal(await chosenEffort(),'low');
  await ask('这道题如何由面积判断追上时刻？');
  assert.equal(await aiCalls(),1);
  assert.equal(await lastEffort(),'low');
  const firstParts = (await aiRequest())[1].content;
  assert(firstParts[1].image_url.url.startsWith('data:image/png;base64,'));
  const firstContext = firstParts[0].text;
  assert.equal(typeof firstContext,'string');
  assert(!/本地知识库片段|严格模式/.test(firstContext));
  assert(firstContext.endsWith('【学生提问】\n这道题如何由面积判断追上时刻？'));
  assert(firstContext.includes('2017 年数学二 - 第 6 题') && firstContext.includes('甲、乙两人赛跑'));
  assert(firstContext.includes('C. t0 = 25') && /【参考答案】\nC/.test(firstContext) && firstContext.includes('【题库参考解析】'));
  assert(!firstContext.includes('题库没有这张题干配图') && !firstContext.includes('<span'));
  assert(await exists('#ai-workspace .ai-stop:not([hidden])'));
  assert(await exists('.ai-wait-dots'));
  await emit('reasoning','不应显示的模型思考内容');
  await emit('delta',' ');
  assert(!await page('document.querySelector(".ai-thread").textContent.includes("不应显示")'));
  assert(!await exists('.ai-reasoning'));
  assert.equal(await page('document.querySelector(".ai-status").textContent'),'等待解答');
  assert.equal(await page("document.querySelectorAll('.ai-wait-dots i').length"),3);
  assert(await page("document.querySelector('.ai-wait-dots i').getAnimations().length===1"));
  assert(await page("document.querySelector('.ai-send').hidden"));
  await resize(390,844); await delay(350);
  await shot('study-ai-waiting.png');
  await emit('delta','### 思路\n先用**相对速度**。');
  await until(async()=>!await exists('.ai-wait-dots'),'stream started');
  assert(await page('document.querySelector(".ai-status").textContent.includes("生成")'));
  await until(()=>page('document.querySelector(".ai-assistant").textContent.includes("相对速度")'),'streamed words');
  assert.equal(await page('window.__back()'),'up');
  assert(!await exists('#ai-workspace'));
  assert.equal(await page('document.querySelector(".study-source").textContent'),'2017 年数学二 - 第 6 题');
  await emit('delta','\n计算 $\\int_0^t v(s)\\,ds$。\n<img src=x onerror=alert(1)>');
  await emit('done','');
  await act('ai-open');
  assert.equal(await aiCalls(),1);
  assert(await exists('#ai-workspace .ai-assistant .katex'));
  assert(!await exists('.ai-wait-dots, .ai-reasoning'));
  assert(await exists('#ai-workspace .ai-assistant strong'));
  assert(!await exists('#ai-workspace img'));
  assert(await page('document.querySelector(".ai-assistant").textContent.includes("<img src=x")'));
  await page("window.firstFormula=document.querySelector('.ai-assistant .katex');true");
  await chooseEffort('high');
  assert.equal(await aiCalls(),1,'choosing effort must not start a request');
  await ask('为什么要用相对速度？');
  assert(await page("window.firstFormula===document.querySelector('.ai-assistant .katex')"));
  await emit('delta','根据 $v(t)$ 确定相对速度。\n\n');
  await until(()=>exists('.ai-assistant:last-child .katex'),'stream typesets complete blocks');
  await emit('delta','分段计算路程。\n'.repeat(80));
  await until(()=>page("document.querySelector('.ai-feed').scrollTop>300"),'follow long answer');
  await page("document.querySelector('.ai-feed').scrollTop=0;true");
  await until(()=>exists('.ai-jump:not([hidden])'),'return to latest');
  await emit('delta','末尾');
  await until(()=>page("document.querySelector('.ai-stream').textContent.endsWith('末尾')"),'stream tail');
  assert.equal(await page("document.querySelector('.ai-feed').scrollTop"),0);
  await act('ai-bottom');
  assert(await page("document.querySelector('.ai-feed').scrollTop>300"));
  assert.equal(await lastEffort(),'high');
  const follow = await aiRequest();
  assert.equal(follow[2].role,'assistant'); assert(follow[2].content.includes('相对速度'));
  assert.equal(follow[follow.length-1].content,'为什么要用相对速度？');
  await act('ai-stop'); assert.equal(await page('window.kmMock.stops.length'),1);
  await emit('cancelled','已停止生成');
  await chooseEffort('max');
  await act('ai-retry'); assert.equal(await aiCalls(),3);
  assert.equal(await lastEffort(),'max');
  await emit('error','测试：服务暂时不可用');
  assert(await exists('#ai-workspace .ai-turn-note.ai-error'));
  await act('ai-back');
  await go('#/paper/math1-2026','.practice-entry');
  await clicked('#qc-0 [data-act=ai-open]');
  assert.equal(await aiCalls(),3); assert.equal(await chosenEffort(),'max');
  await chooseEffort('none');
  await ask('请解释偏导这一步。');
  assert.equal(await lastEffort(),'none');
  const mathContext = (await aiRequest())[1].content[0].text;
  assert(typeof mathContext === 'string' && mathContext.includes('2026 年数学一 - 第 1 题'));
  assert((await aiRequest())[1].content[1].image_url.url.endsWith(images['2026-math1-1-0.png']));
  assert(!mathContext.includes('为什么要用相对速度？'));
  await emit('done',''); await act('ai-back');
  await go('#/paper/math1-2024','#qc-4 [data-act=ai-open]');
  await until(()=>page(`location.hash==='#/paper/math1-2024' && !!document.querySelector('#qc-4[data-pid="math1-2024"]')`),'paper with embedded figures');
  await clicked('#qc-4 [data-act=ai-open]');
  assert.equal(await aiCalls(),4);
  await ask('这张图中需要注意什么？');
  assert.equal(await lastEffort(),'none');
  const withImage = (await aiRequest())[1].content;
  assert(Array.isArray(withImage) && withImage[1].image_url.url.startsWith('data:image/'));
  await emit('done',''); await act('ai-back');
  await go('#/paper/math1-2026','#qc-11[data-pid="math1-2026"]');
  await clicked('#qc-11[data-pid="math1-2026"] [data-act=ai-open]');
  await ask('说明极限怎么算。');
  const limitContext = (await aiRequest())[1].content;
  assert(limitContext.some(item=>item.image_url?.url.endsWith(images['2026-math1-answers-2-0.png'])));
  await emit('delta',String.raw`**行内公式 \(\sin x\)**
---
> 由
> \[
> x > 1
> \]
> 得结论`);
  await emit('done','');
  assert(await exists('.ai-assistant strong .katex'));
  assert(await exists('.ai-assistant hr'));
  await delay(360); await shot('ai-answer.png');
  await page("document.documentElement.dataset.theme='dark';true");
  await shot('ai-answer-dark.png');
  await page("document.documentElement.dataset.theme='light';true");
  assert.equal(await page(`document.querySelector('.ai-assistant blockquote annotation').textContent.trim()`),'x > 1');
  assert(!await exists('.ai-author'));
  const tapLast = selector => page(`Array.from(document.querySelectorAll(${JSON.stringify(selector)})).pop().click();true`);
  const quoteAnswer = async () => {
    await tapLast('.ai-assistant .ai-actions [aria-label="选择文本"]');
    await tapLast('.ai-pick-bar button:nth-child(2)');
    await tapLast('.ai-pick-bar button:last-child');
    assert(await exists('.ai-branch[aria-pressed=true]'));
  };
  const touch = (type,x,y)=>call('Input.dispatchTouchEvent',{type,touchPoints:type==='touchEnd'?[]:[{x,y}]});
  await call('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
  await touch('touchStart',64,205); await delay(600); await touch('touchEnd');
  await delay(150);
  assert(await exists('.ai-menu [aria-label="重新生成"]'));
  await tapLast('.ai-menu [aria-label="选择文本"]');
  await tapLast('.ai-pick-bar button:nth-child(2)');
  assert(await exists('.ai-marks i'));
  assert(await page('window.getSelection().isCollapsed'));
  await delay(250); await shot('inline-select.png');
  await tapLast('.ai-pick-bar button:last-child');
  assert(await exists('.ai-input .katex'));
  await ask('解释这一步');
  assert((await aiRequest()).at(-1).content.includes('【引用片段】'));
  await emit('delta','第一步。第二步。'); await emit('done','');
  await quoteAnswer();
  await ask('为什么？'); await emit('delta','内层回答'); await emit('done','');
  await tapLast('.ai-regen'); await emit('error','断开');
  assert(await page("document.querySelector('.ai-assistant:last-child').textContent.includes('内层回答')"));
  await tapLast('.ai-assistant:last-child .ai-actions .ai-fold');
  await tapLast('.ai-assistant:not([hidden]) .ai-actions .ai-fold');
  const summaries = () => page("document.querySelectorAll('.ai-summary:not([hidden])').length");
  assert(await exists('.ai-summary:not([hidden]) .ai-quoted .katex'));
  await delay(250); await shot('folded-quote.png');
  assert.equal(await summaries(),1);
  await tapLast('.ai-summary:not([hidden])');
  assert.equal(await summaries(),1);
  await tapLast('.ai-summary:not([hidden])');
  assert.equal(await summaries(),0);
  await quoteAnswer(); await tapLast('.ai-branch');
  await ask('继续讲');
  const mainRequest=await aiRequest();
  assert(mainRequest.at(-1).content.includes('内层回答'));
  assert(!mainRequest.slice(0,-1).some(m=>m.content.includes('内层回答')), 'branch leaked into main history');
  await emit('delta','新的回答'); await emit('done','');
  assert(!await page("document.querySelector('.ai-assistant:last-child').textContent.includes('折叠分支')"));
  await tapLast('.ai-branch');
  await ask('独立分支'); await emit('delta','第一句。第二句。'); await emit('done','');
  assert(await exists('.ai-assistant:last-child .ai-fold'));
  await tapLast('.ai-assistant:last-child .ai-actions [aria-label="选择文本"]');
  await delay(350);
  await page("(()=>{const e=document.querySelector('.ai-assistant:last-child .ai-message-body'),r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('click',{clientX:r.left+6,clientY:r.top+10}));return true})()");
  const handle = await page("(()=>{const r=document.querySelector('.ai-handle:not(.ai-start)').getBoundingClientRect();return [r.left+20,r.top+20]})()");
  await touch('touchStart',...handle);
  await touch('touchMove',handle[0]+36,handle[1]-5);
  await touch('touchEnd'); await delay(100);
  await tapLast('.ai-pick-bar button:last-child');
  assert(await page("document.querySelector('.ai-input .ai-citation-label').textContent.startsWith('第一句。第')"));
  await tapLast('.ai-input .ai-citation');
  await tapLast('.ai-citation-panel button:first-child');
  await tapLast('.ai-assistant:last-child .ai-actions [aria-label="选择文本"]');
  await page("(()=>{const e=document.querySelector('.ai-assistant:last-child .ai-message-body'),r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('click',{clientX:r.left+6,clientY:r.top+10}));return true})()");
  await call('Emulation.setTouchEmulationEnabled',{enabled:false});
  await tapLast('.ai-pick-bar button:last-child');
  assert.equal(await page("document.querySelector('.ai-input .ai-citation-label').textContent"),'第一句。');
  const insertWords = t=>call('Input.insertText',{text:t});
  await insertWords('这句怎么理解？');
  await quoteAnswer();
  await insertWords('两步有什么关系？');
  await delay(350); await shot('inline-chips.png');
  await act('ai-back'); await clicked('#qc-11[data-pid="math1-2026"] [data-act=ai-open]');
  assert.equal(await page("document.querySelectorAll('.ai-input .ai-citation').length"),2);
  await page("document.querySelector('.ai-composer').requestSubmit();true");
  const combined=(await aiRequest()).at(-1).content;
  assert.match(combined,/第一句。[^]*这句怎么理解？[^]*第一句。第二句。[^]*两步有什么关系？/);
  await emit('delta','两步有关。'); await emit('done','');
  await tapLast('.ai-assistant:last-child .ai-fold');
  assert.equal(await page("document.querySelectorAll('.ai-summary:not([hidden]) .ai-quoted').length"),2);
  await page("document.querySelector('.ai-reply').click();true");
  assert(await exists('.ai-target:not([hidden])'));
  await ask('回到第一条');
  const earlier=await aiRequest();
  assert.equal(earlier.length,4);
  assert(!JSON.stringify(earlier).includes('新的回答'));
  await emit('delta','独立回答'); await emit('done','');
  const branchOrder=await page("Array.from(document.querySelectorAll('.ai-user'),e=>e.textContent)");
  assert(branchOrder.indexOf('回到第一条')>0 && branchOrder.indexOf('回到第一条')<branchOrder.findIndex(t=>t.endsWith('继续讲')));
  await ask('回到主线');
  const mainAgain=await aiRequest();
  assert(!JSON.stringify(mainAgain).includes('独立回答'));
  assert(!JSON.stringify(mainAgain).includes('两步有关'));
  assert(JSON.stringify(mainAgain).includes('新的回答'));
  await emit('delta','主线回答'); await emit('done','');
  await quoteAnswer();
  await tapLast('.ai-target');
  await tapLast('.ai-assistant:last-child [aria-label="选择文本"]');
  await tapLast('.ai-pick-bar button:last-child');
  assert(await exists('.ai-branch[aria-pressed=false]'), 'extra quote must respect manual opt-out');
  assert.equal(await page("document.querySelectorAll('.ai-input .ai-citation').length"),2);
  await ask('合并到主线');
  await emit('delta','补充回答'); await emit('done','');
  await page("document.querySelector('.ai-fold').click();true");
  assert(await page("Array.from(document.querySelectorAll('.ai-assistant:not([hidden])'),e=>e.textContent).some(t=>t.includes('独立回答'))"), 'fold hid a sibling');
  assert(!await page("Array.from(document.querySelectorAll('.ai-assistant:not([hidden])'),e=>e.textContent).some(t=>t.includes('内层回答'))"), 'fold left descendant visible');
  await act('ai-back');
  await go('#/me','.ai-settings-card');
  assert(await page('document.querySelector("[data-ai-setting-state]").textContent.includes("Flash")'));
  assert.equal(await page(`JSON.parse(localStorage.getItem('km.ai.effort'))`),'none');
  for (const [provider,model] of [['自定义','other/model'],['自定义','deepseek-flash']]) {
    await page(`Object.assign(window.kmMock,{provider:${JSON.stringify(provider)},model:${JSON.stringify(model)}}); true`);
    await go('#/paper/math1-2024','#qc-4[data-pid="math1-2024"]');
    await clicked('#qc-4 [data-act=ai-open]');
    assert(await page("getComputedStyle(document.querySelector('.ai-effort-label')).display==='none'"));
    await ask('说明图中条件。');
    const messages = await aiRequest();
    assert.equal(typeof messages[1].content,'string');
    assert(!messages[0].content.includes('DeepSeek'));
    await emit('delta','请补充图中条件。'); await emit('done',''); await act('ai-back');
    await go('#/me','.ai-settings-card');
    assert((await page("document.querySelector('[data-ai-setting-state]').textContent")).includes(provider));
  }
  const previousTheme=await page("document.documentElement.dataset.theme");
  for(const [w,theme] of [[385,'light'],[320,'dark'],[800,'light']]){
    await resize(w,769);
    await act('sets-theme', '[data-v="'+theme+'"]');
    await delay(220);
    const rowStyles=await page(`Array.from(document.querySelectorAll('button.settings-link'),row=>{
      const s=getComputedStyle(row);
      return [s.appearance,s.borderTopWidth,s.borderRightWidth,s.borderLeftWidth,row.scrollWidth<=row.clientWidth];
    })`);
    assert.equal(rowStyles.length,3);
    assert(await page("getComputedStyle(document.querySelector('[data-act=clear-progress]')).color!==getComputedStyle(document.querySelector('[data-act=check-updates]')).color"));
    for(const style of rowStyles) assert.deepEqual(style,['none','0px','0px','0px',true]);
    await noPageOverflow();
    const top=await page("document.querySelector('.settings-group').getBoundingClientRect().top+scrollY-64");
    await shot('settings-'+w+'.png',top);
  }
  await act('check-updates');
  assert(await page("window.kmMock.checked"));
  await act('sets-theme', '[data-v="'+previousTheme+'"]');
  await resize(390,844);
  const aliases = await page(`JSON.parse(document.getElementById('KM_RANDOM_ALIASES').textContent)`);
  const keyOf = id => aliases[id] || id;
  assert.equal(keyOf('math1-2016#1'),keyOf('math2-2016#1'));
  assert.notEqual(keyOf('math1-2016#1'),keyOf('math3-2016#1'));
  const drawTest = await page(`(() => {
    const script = [...document.scripts].find(s => s.textContent.includes('function drawRandomItems'));
    const snippet = script.textContent.split('  var randomAliases;')[1].split('  function randomHTML')[0];
    let draws = 0;
    const rng = Object.create(Math);
    rng.random = () => { draws++; return 0.99999; };
    const draw = new Function('Math', 'function qid(pid, qi){return pid+"#"+qi;} var randomAliases;' + snippet + ';return drawRandomItems;')(rng);
    const many = Array.from({length:3135},(_,qi)=>({pid:'test',qi}));
    const ten = draw(many,10);
    if (draws > 10 || ten.length !== 10 || new Set(ten).size !== 10) throw Error('partial shuffle failed');
    const copies=['math1-2016','math2-2016','math3-2016'].map(pid=>({pid,qi:1}));
    return [draw(copies.concat(copies[0]),10).map(it=>it.pid),draw(copies.slice(1),10).map(it=>it.pid)];
  })()`);
  assert.deepEqual(drawTest,[['math1-2016','math3-2016'],['math2-2016','math3-2016']]);
  function assertUniqueRound(ids) { assert.equal(ids.length,10); assert.equal(new Set(ids.map(keyOf)).size,10); }
  const chapter = ['高等数学','一元函数积分学'].map(encodeURIComponent).join('/');
  const legacyChapter = ['高等数学','一元积分学'].map(encodeURIComponent).join('/');
  const bank = await page(`JSON.parse(document.getElementById('META').textContent)`);
  const chapters = Object.values(bank.tagTree).flatMap(s=>Object.values(s));
  assert.equal(chapters.length,16);
  assert.equal(chapters.flatMap(Object.keys).length,33);
  assert.equal(chapters.flatMap(Object.values).reduce((a,b)=>a+b,0),3135);
  await go('#/sec/'+chapter,'.more-cards');
  assert.equal(await page('document.querySelectorAll(".qcard").length'),24);
  await act('more-cards');
  assert.equal(await page('document.querySelectorAll(".qcard").length'),48);
  await go('#/search','#q');
  await page(`(() => {const q=document.querySelector('#q'); q.value='一元函数积分学'; q.dispatchEvent(new Event('input',{bubbles:true})); })()`);
  await until(()=>exists('.qres'),'search SQLite chapter');
  await act('studio-start');
  await until(()=>exists('.study-question'),'start from search');
  assert.equal(await page('JSON.parse(localStorage.getItem("km.study")).source'),'search');
  await go('#/','.dash-hero');
  await go('#/random-sec/'+legacyChapter,'.practice-entry');
  assert.equal(await page('location.hash'),'#/random-sec/'+chapter);
  console.log('PASS: SQLite classification counts, chapter search and legacy category links.');
  for (const hash of ['#/random-all','#/random-sec/'+chapter,'#/random-tag/'+chapter+'/'+encodeURIComponent('积分计算'),'#/random/math2-2017']) {
    await go('#/','.dash-hero');
    await go(hash,'.practice-entry');
    assertUniqueRound(await page(`[...document.querySelectorAll('.qcard')].map(e=>e.dataset.pid+'#'+e.dataset.qi)`));
  }
  await go('#/','.dash-hero');
  await page('window.confirm=()=>true; true');
  await act('studio-random');
  await until(()=>exists('.study-source'),'home random session');
  assertUniqueRound(await page(`JSON.parse(localStorage.getItem('km.study')).items.map(it=>it.pid+'#'+it.qi)`));
  console.log('PASS: reported cross-paper pair deduplicates, unrelated question remains distinct, and five random entry paths return ten unique items.');
  await go('#/me','.export-settings');
  await page(`(() => {
    window.kmExportSamples=[];
    window.Native.notebookExport=(id,format,name,data)=>{window.kmExportSamples.push({id,format,name,data});return 'ok';};
    return true;
  })()`);
  const chooseExport = (sel,value) => page(`(() => {const x=document.querySelector(${JSON.stringify(sel)});x.value=${JSON.stringify(value)};x.dispatchEvent(new Event('change',{bubbles:true}));return true;})()`);
  const exportSend = async (part,status) => {
    const n=await page('kmExportSamples.length');
    await act('export-save',`[data-part="${part}"]`);
    await until(()=>page(`kmExportSamples.length>${n}`),'notebook '+part);
    const sample=await page('kmExportSamples[kmExportSamples.length-1]');
    await page(`window.__notebookExportEvent(${JSON.stringify(sample.id)},${JSON.stringify(status)});true`);
    return sample;
  };
  await act('export-open','[data-source="fav"]');
  assert(await exists('.export-window'));
  const cat = await page(`Array.from(document.querySelector('#km-export-cat').options).find(x=>x.value).value`);
  await chooseExport('#km-export-cat',cat);
  await act('export-add-filter');
  assert((await page(`document.querySelector('#km-export-count').textContent`))!=='0 题');
  await chooseExport('#km-export-cat','');
  await act('export-add-filter');
  assert.equal(await page(`document.querySelector('#km-export-count').textContent`),'2 题');
  await act('export-position','[data-i="0"]');
  await page("document.querySelector('.export-row-buttons input').value='2';true");
  await act('export-place');
  assert(await page("document.querySelector('.export-ordered b').textContent.includes('2026 年数学二')"));
  await act('export-move','[data-i="1"][data-delta="-1"]');
  await act('export-move','[data-i="1"][data-delta="-1"]');
  const order=await page(`Array.from(document.querySelectorAll('.export-ordered b'),e=>e.textContent)`);
  assert(order[0].includes('2026 年数学二'));
  await act('export-remove','[data-i="1"]');
  assert.equal(await page(`document.querySelector('#km-export-count').textContent`),'1 题');
  await clicked('[data-export-id="math1-2026#0"]');
  await chooseExport('#km-export-format','word');
  const questions=await exportSend('questions','saved');
  const answers=await exportSend('answers','saved');
  assert.equal(questions.format,'word');
  assert(questions.data.includes('2026 年数学二') && !questions.data.includes('答案与解析'));
  assert(answers.data.includes('答案') && answers.data.includes('2026 年数学二'));
  await writeFile(join(output,'sample-word-questions.json'),questions.data);
  await writeFile(join(output,'sample-word-answers.json'),answers.data);
  await chooseExport('#km-export-layout','inline');
  const inlineWord=await exportSend('inline','saved');
  assert(!/[。，、；：？！（）【】“”‘’]/.test(inlineWord.data), 'word full-width punctuation remains');
  await writeFile(join(output,'sample-word-inline.json'),inlineWord.data);
  await chooseExport('#km-export-format','pdf');
  const inline=await exportSend('inline','print');
  if (files.some(name=>name.endsWith('.svg'))) {
    const word = JSON.parse(inlineWord.data);
    assert(word.xml.includes('asvg:svgBlip'));
    assert(word.media.some(m=>m.type==='image/svg+xml') && word.media.some(m=>m.type==='image/png'));
    assert(inline.data.includes('data:image/svg+xml;base64,') && !inline.data.includes('data:image/png;'));
  }
  assert.equal(inline.format,'pdf'); assert(inline.data.includes('class="pblk stem"') && inline.data.includes('class="ans-body"'));
  assert(inline.data.includes('.fx-rows{display:inline-table'), 'cases formula CSS missing');
  assert(!/<script\b/.test(inline.data));
  assert(!/(?:参考答案|正确答案)[:：]|【解析】|【答案】|答案与解析/.test(inline.data), 'answer labels not cleaned');
  assert(!/[。，、；：？！（）【】“”‘’]/.test(inline.data), 'full-width punctuation remains');
  assert.equal(await page("getComputedStyle(document.querySelector('.btn')).userSelect"),'none','button text remains selectable');
  const printable=join(output,'sample-pdf-inline.html');
  await writeFile(printable,inline.data);
  await act('export-history');
  assert(await exists('.export-record'));
  await act('export-forget','[data-i="0"]');
  assert(await exists('.export-record [data-act="export-confirm"]'));
  await act('export-cancel');
  await act('export-restore','[data-i="0"]');
  assert.deepEqual(await page(`Array.from(document.querySelectorAll('.export-ordered b'),e=>e.textContent)`),order);
  await act('export-close');
  await act('export-open','[data-source="wrong"]');
  assert(await exists('[data-export-id="math2-2026#0"]'));
  await act('export-close');
  await load(pathToFileURL(printable).href,'.sheet');
  await page('document.fonts.ready.then(()=>true)');
  assert(await page("document.images.length>=2 && Array.from(document.images).every(i=>i.naturalWidth>0)"));
  assert(JSON.parse(questions.data).media.length>=2);
  const pageMargins = await page(`Array.from(document.styleSheets).flatMap(s=>Array.from(s.cssRules)).find(r=>r.type===CSSRule.PAGE_RULE).style.margin`);
  assert.equal(pageMargins,'10mm 15mm 8mm');
  const sheetCount = await page("document.querySelectorAll('.sheet').length");
  assert(sheetCount >= 1, 'expected at least one A4 sheet');
  const noOverflow = await page("[...document.querySelectorAll('.pbody')].every(b => b.scrollHeight <= b.clientHeight + 1)");
  assert.equal(noOverflow, true, 'a fixed page body overflows');
  const headCount = await page("document.querySelectorAll('.phead').length");
  assert.equal(headCount, 0, 'page header should be removed');
  const pageNumbers = await page("Array.from(document.querySelectorAll('.pfoot .pno'), e => e.textContent.trim())");
  assert.deepEqual(pageNumbers, Array.from({length:sheetCount},(_,i)=>String(i+1)), 'bad page numbers');
  const footSides = await page("[...document.querySelectorAll('.sheet')].map(s=>{const b=s.getBoundingClientRect(),n=s.querySelector('.pfoot .pno').getBoundingClientRect();return n.left+n.width/2 < b.left+b.width/2 ? 'left' : 'right'})");
  assert.deepEqual(footSides, Array.from({length:sheetCount},(_,i)=>i%2===0?'right':'left'), 'page numbers must alternate outer edges');
  const pdf = await call('Page.printToPDF',{preferCSSPageSize:true,paperWidth:210/25.4,paperHeight:297/25.4});
  const pdfBytes=Buffer.from(pdf.data,'base64');
  assert(pdfBytes.subarray(0,5).toString()==='%PDF-' && pdfBytes.length>3000);
  await writeFile(join(output,'sample-pdf-inline.pdf'),pdfBytes);
  await load(source,'.dash-hero');
  await go('#/paper/math3-2026','.practice-entry');
  const directBefore = await page('StudyDB.attemptsFor("math3-2026#0").length');
  await page(`window.testWrites = []; window.realWrite = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      testWrites.push(key);
      return realWrite.call(this, key, value);
    }; true`);
  await act('fav');
  await act('fav');
  assert.deepEqual(await page('testWrites.splice(0)'), ['km.favs','km.favs']);
  await clicked('.qcard .opt');
  await clicked('.qcard .opt');
  assert(!await page("testWrites.includes('km.sets') || testWrites.includes('km.favs')"));
  await page('Storage.prototype.setItem = realWrite; delete window.realWrite; delete window.testWrites; true');
  const cardState = () => page(`[...document.querySelectorAll('#qc-0 .opt, #qc-0 .res, #qc-0 .sol')]
    .map(el => [el.className, el.matches('.res') ? el.textContent : ''])`);
  const marked = await cardState();
  assert(await exists('#qc-0 .opt.correct'));
  await go('#/papers', '.entry');
  await go('#/paper/math3-2026','#qc-0');
  assert.deepEqual(await cardState(), marked);
  assert.equal(await page('StudyDB.attemptsFor("math3-2026#0").length'),directBefore+1);
  await go('#/mix','.mix-page');
  await act('studio-mix','[data-v="math2"]');
  await act('studio-mix','[data-v="5"]');
  await act('studio-mix','[data-v="pending"]');
  await act('studio-start');
  await until(()=>exists('.study-question'),'mixed practice');
  const mixed = await page('JSON.parse(localStorage.getItem("km.study")).items');
  assert.equal(mixed.length,5);
  assert(mixed.every(it=>it.pid.startsWith('math2-')));
  await act('study-map');
  await act('study-unanswered');
  assert.equal(await page('document.querySelector(".study-count b").textContent'), '2 / 5');
  await go('#/','.dash-hero');
  await page(`(() => {
    localStorage.setItem('km.progress', JSON.stringify({
      'legacy#0': {r:1,k:'A',t:1700000000000},
      'legacy#1': {r:-1,k:'B',t:1700000001000},
      'legacy#2': {r:1,k:'C',t:1700000002000}
    }));
    localStorage.removeItem('km.sdb.v1');
    localStorage.removeItem('km.sdb.backup.v1');
    return true;
  })()`);
  await call('Page.reload');
  await until(()=>exists('.dash-hero'),'migration reload');
  const migrated = await page(`(() => {
    const a = StudyDB.attemptsFor('legacy#0')[0];
    return { stats: StudyDB.stats(), backup: !!localStorage.getItem('km.sdb.backup.v1'),
      number: a.attempt_number, first: a.is_first, duration: a.duration_ms,
      submitted: a.submitted_at, legacy: a.legacy };
  })()`);
  assert.equal(migrated.stats.legacy,3); assert.equal(migrated.backup,true);
  assert.equal(migrated.number,null); assert.equal(migrated.first,null); assert.equal(migrated.duration,null);
  assert.equal(migrated.submitted,1700000000000); assert.equal(migrated.legacy,1);
  await call('Page.reload');
  await until(()=>exists('.dash-hero'),'migration idempotent reload');
  assert.equal(await page('StudyDB.stats().legacy'),3,'legacy migration duplicated');
  console.log('PASS: selective notebook order, split Word and inline PDF, history restore, and printable A4 output.');
  await call("Page.addScriptToEvaluateOnNewDocument",{source:"localStorage.setItem('km.study',JSON.stringify({title:'跨版本题单',items:[{pid:'old-1987-1',qi:1},{pid:'math2-2017',qi:5}],pos:0,results:{'old-1987-1#1':{r:1},'math2-2017#5':{r:1,k:'B'}}}));true"});
  await page('window.testPng=true;location.reload();true');
  await until(()=>page("document.readyState==='complete' && !window.testPng && !!document.querySelector('.dash-hero')"),'mixed reload');
  await go('#/study-lists','.study-shelf-status');
  assert(await page("document.body.innerText.includes('无法匹配新卷')"));
  await act('study-resume');
  await until(()=>exists('.study-question'),'mixed legacy paper');
  assert(await page("document.querySelector('.study-question img').src.match(/2017-math2-6-0[.](svg|png)$/)"));
  assert(await page("document.querySelector('.study-review').textContent.includes('旧版答对')"));
  assert(!await exists('.study-question .wrong'));
  await go('#/paper/mathmba-1995','.qcard[data-pid="mathmba-1995"]');
  await go('#/paper/math1-1987','.qcard[data-pid="math1-1987"]');
  await until(()=>page('Array.from(document.images).every(img=>img.complete && img.naturalWidth>0)'), 'early PDF images');
  await noPageOverflow();
  assert.equal(crashes.length,0,crashes.join('\n'));
  assert.deepEqual(remoteRequests,[]);
  console.log('PASS: original study flows; mocked DeepSeek setup, manual-only send, all four thinking levels, full-screen toggle, context and images, streaming, follow-ups, stop/retry, and safe formula rendering.');
} finally {
  if (ws?.readyState === WebSocket.OPEN) { ws.close(); }
  proc.kill();
  await rm(profile,{recursive:true,force:true,maxRetries:5,retryDelay:200}).catch(()=>{});
}
