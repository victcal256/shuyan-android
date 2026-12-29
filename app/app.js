(function () {
  'use strict';

  var META = JSON.parse(document.getElementById('META').textContent);
  var P = META.papers;
  var papersById = new Map();
  P.forEach(function (paper) { papersById.set(paper.id, paper); });
  var TRACKS = [
    { k: 'math1', t: '数学一' },
    { k: 'math2', t: '数学二' },
    { k: 'math3', t: '数学三' },
    { k: 'math4', t: '数学四' },
    { k: 'math5', t: '数学五' },
    { k: 'mathmba', t: '数学（MBA）' }
  ];
  var TRACK_NAME = Object.create(null);
  TRACKS.forEach(function (track) { TRACK_NAME[track.k] = track.t; });
  var totalQuestions = P.reduce(function (n, paper) { return n + paper.n; }, 0);

  /* ---------------- storage ---------------- */
  function load(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
  var progress = load('km.progress', {});   // qid -> {r:1|-1,k:'B',t:ts}
  var favorites = new Set(load('km.favs', []));
  var readingSizes = [16, 18, 20], dailyGoals = [5, 10, 15, 20, 30];
  var preferences = load('km.sets', {}) || {};
  var sets = {
    theme: preferences.theme || 'auto',
    reading: readingSizes.indexOf(preferences.reading) >= 0 ? preferences.reading : 16,
    goal: dailyGoals.indexOf(preferences.goal) >= 0 ? preferences.goal : 10
  };
  function saveFavorites() { save('km.favs', Array.from(favorites)); }
  function toggleFavorite(id, button) {
    var selected = !favorites.has(id);
    if (selected) favorites.add(id); else favorites.delete(id);
    saveFavorites();
    button.classList.toggle('on', selected);
    button.setAttribute('aria-pressed', String(selected));
  }

  /* ---------------- data ---------------- */
  var cache = Object.create(null);
  function base64Bytes(b64) {
    var bin = atob(b64), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function ungz(b64) {
    return pako.ungzip(base64Bytes(b64), { to: 'string' });
  }
  function paperData(pid) {
    if (cache[pid]) return cache[pid];
    var el = document.getElementById('pb-' + pid);
    if (!el) return null;
    var d = JSON.parse(ungz(el.textContent.trim()));
    cache[pid] = d;
    return d;
  }
  var idxCache = null;
  function searchIndex() {
    if (idxCache) return idxCache;
    idxCache = JSON.parse(ungz(document.getElementById('IDX').textContent.trim()));
    idxCache.forEach(function (row) {
      if (!row[3]) row[3] = row[2];
      row[2] = row[2].toLowerCase();
    });
    return idxCache;
  }
  function paperById(id) { return papersById.get(id) || null; }

  /* ---------------- helpers ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function questionLabel(n) { return '第 ' + n + ' 题'; }
  function questionSource(name, n) { return name + ' - ' + questionLabel(n); }
  function isPaperPage(hash) { return /^#\/paper\/[^/]+(?:\/|$)/.test(hash); }
  function qid(pid, qi) { return pid + '#' + qi; }
  function parseQid(id) { var p = id.split('#'); return { pid: p[0], qi: +p[1] }; }
  function indexItem(row) { return { pid: P[row[0]].id, qi: row[1] }; }
  function availableQuestion(id) { return validItem(parseQid(id)); }
  function availableFavorites() { return Array.from(favorites).filter(availableQuestion); }
  function $(s, r) { return (r || document).querySelector(s); }
  function stats() {
    var done = 0, ok = 0, wrong = 0;
    for (var k in progress) {
      if (!availableQuestion(k)) continue;
      done++;
      if (progress[k].r > 0) ok++;
      else if (progress[k].r < 0) wrong++;
    }
    return { done: done, ok: ok, wrong: wrong };
  }

  /* ---------------- app state ---------------- */
  var ctx = { list: null, title: '', position: -1 };
  var searchState = { q: '', limit: 60 };

  /* ---------------- 导航状态：tab 记忆 + 层级返回 ---------------- */
  var TAB_ROOT = { papers: '#/papers', tags: '#/tags', search: '#/search', me: '#/me' };
  var TAB_LAST = Object.create(null);
  var SCROLL = {};              // hash -> scrollY，切 tab 回来时还原位置
  var lastHash = '';
  var statsParent = '#/me';
  var qParent = '#/papers';     // 单题页的上一级

  function routeParts(hash) {
    return String(hash || '').replace(/^#/, '').split('/').filter(Boolean);
  }
  function sectionOf(hash) {
    var p = routeParts(hash)[0];
    if (p === 'paper' || p === 'track' || p === 'random') return 'papers';
    if (p === 'tag' || p === 'random-tag') return 'tags';
    if (p === 'sec' || p === 'random-sec') return 'tags';
    if (p === 'search') return 'search';
    if (p === 'me' || p === 'favs' || p === 'wrong' || p === 'random-all') return 'me';
    return '';
  }

  function upHash() {
    var parts = routeParts(location.hash);
    var p = parts[0];
    if (!p || p === 'home') return null;
    if (p === 'study-lists' || p === 'mix') return '#/';
    if (p === 'practice') return studyFromShelf ? '#/study-lists' : (activeStudy() && study.back || '#/');
    if (p === 'q') return qParent || '#/papers';
    if (p === 'paper' || p === 'random') { var pp = paperById(parts[1]); return pp ? '#/track/' + pp.tr : '#/papers'; }
    if (p === 'track') return '#/papers';
    if (p === 'tag' || p === 'random-tag') return '#/tags';
    if (p === 'sec') return '#/tags';
    if (p === 'random-sec') return '#/sec/' + parts[1] + (parts[2] ? '/' + parts[2] : '');
    if (p === 'stats') return statsParent;
    if (p === 'favs' || p === 'wrong') return '#/me';
    return '#/home';
  }
  function goUp() {
    var u = upHash();
    if (u) { location.hash = u; return true; }
    return false;
  }
  window.__back = function () {
    if (closePdfView() || kmExportClose() || aiBack() || closeSync()) return 'up';
    return goUp() ? 'up' : 'exit';
  };

  /* ---------------- render: shells ---------------- */
  function topbar(title, sub, backHash, hist) {
    var back = '';
    if (hist) back = '<button class="iconbtn back" aria-label="返回" data-act="up">'+studioIcon('back')+'</button>';
    else if (backHash) back = '<button class="iconbtn back" aria-label="返回" data-go="' + backHash + '">'+studioIcon('back')+'</button>';
    return '<div class="top">' + back +
      '<h1>' + esc(title) + (sub ? '<span class="sub">' + esc(sub) + '</span>' : '') + '</h1>' +
      '</div>';
  }

  function papersHTML() {
    var h = topbar('试卷', '');
    h += '<div class="main">';
    TRACKS.forEach(function (tr) {
      var list = P.filter(function (p) { return p.tr === tr.k; });
      if (!list.length) return;
      var n = 0; list.forEach(function (p) { n += p.n; });
      h += '<div class="entry tap" data-go="#/track/' + tr.k + '"><div class="ico">' + (tr.k === 'mathmba' ? 'M' : tr.t.slice(-1)) + '</div>' +
        '<div class="txt"><b>' + tr.t + '</b><small>' + list.length + ' 套 · ' + n + ' 题</small></div><div class="arrow">›</div></div>';
    });
    h += '</div>' + navbar('papers');
    return h;
  }

  function trackHTML(tr) {
    var list = P.filter(function (p) { return p.tr === tr; });
    var h = topbar(TRACK_NAME[tr] || tr, '', '#/papers');
    h += '<div class="main">';
    list.sort(function (a, b) { return b.y - a.y; });
    list.forEach(function (p) {
      var d = doneOf(p.id);
      h += '<div class="row tap" data-go="#/paper/' + p.id + '"><div class="t">' + esc(p.name) +
        '<small>' + p.n + ' 题' + (d ? ' · 已做 ' + d + '/' + p.n : '') + '</small></div>' +
        '<span class="arrow" aria-hidden="true">›</span></div>';
    });
    h += '</div>' + navbar('papers');
    return h;
  }

  function doneOf(pid) {
    var n = 0, paper = paperById(pid);
    if (!paper) return 0;
    for (var i = 0; i < paper.n; i++) if (progress[qid(pid, i)]) n++;
    return n;
  }

  function paperHTML(pid) {
    var paper = paperData(pid);
    if (!paper) return topbar('加载失败') + '<div class="main"><p class="empty">数据缺失</p></div>';
    var items = paper.q.map(function (_, i) { return { pid: pid, qi: i }; });
    ctx.list = { key: 'paper:' + pid, items: items };
    ctx.title = (paperById(pid) || {}).name || pid;
    var d = doneOf(pid);
    var h = topbar(ctx.title, d ? '已做 ' + d + '/' + paper.q.length : paper.q.length + ' 题', '#/papers');
    h += '<div class="main">' + practiceEntry('套卷练习', '顺序练习', true);
    h += '<div class="qfoot" style="margin:0 0 6px"><button class="btn small" data-go="#/random/' + pid + '">随机练 10 题</button>' +
      '<button class="btn small" data-act="toggle-all-sol">展开全部解析</button></div>';
    var lastSec = null, secIdx = 0;

    var CN = ['一', '二', '三', '四', '五', '六', '七', '八'];
    paper.q.forEach(function (q, i) {
      if (q.s !== lastSec) {
        var stop = i+1;
        while (stop < paper.q.length && paper.q[stop].s === q.s) stop++;
        h += '<div class="sec-title">' + (CN[secIdx] || (secIdx + 1)) + '、' + esc(q.s) +
          '<span class="secn">（共 ' + (stop-i) + " 小题）</span></div>";
        secIdx++;
        lastSec = q.s;
      }
      h += qCard(pid, i, false);
    });
    h += '</div>' + navbar('papers');
    return h;
  }

  function tagsHTML() {
    var tree = META.tagTree;
    var h = topbar('知识点', '', '');
    h += '<div class="main">';
    h += '<div class="tree">';
    Object.keys(tree).forEach(function (l1) {
      var c1 = 0;
      Object.keys(tree[l1]).forEach(function (l2) { Object.keys(tree[l1][l2]).forEach(function (l3) { c1 += tree[l1][l2][l3]; }); });
      h += '<details><summary><span>' + esc(l1) + '</span><span class="cnt">' + c1 + ' 题</span>' +
        '<button type="button" class="gochip" data-go="#/sec/' + encodeURIComponent(l1) + '">练整科</button></summary>';
      Object.keys(tree[l1]).forEach(function (l2) {
        var c2 = 0;
        Object.keys(tree[l1][l2]).forEach(function (l3) { c2 += tree[l1][l2][l3]; });
        h += '<details><summary><span>' + esc(l2) + '</span><span class="cnt">' + c2 + ' 题</span>' +
          '<button type="button" class="gochip" data-go="#/sec/' + encodeURIComponent(l1) + '/' + encodeURIComponent(l2) + '">练本节</button></summary>';
        Object.keys(tree[l1][l2]).forEach(function (l3) {
          h += '<div class="leaf" data-go="#/tag/' + encodeURIComponent(l1) + '/' + encodeURIComponent(l2) + '/' + encodeURIComponent(l3) + '">' +
            '<span>' + esc(l3) + '</span><span class="cnt">' + tree[l1][l2][l3] + '</span></div>';
        });
        h += '</details>';
      });
      h += '</details>';
    });
    h += '</div></div>' + navbar('tags');
    return h;
  }

  // Keep the complete selection for practice, but mount formula-heavy cards in batches.
  var cardBatch = 24;
  var visibleCards = Object.create(null);
  function browseCards(start) {
    var items = ctx.list.items;
    var end = Math.min(items.length, start ? start + cardBatch : (visibleCards[ctx.list.key] || cardBatch));
    visibleCards[ctx.list.key] = end;
    var html = items.slice(start, end).map(function (item) {
      return qCard(item.pid, item.qi, true);
    }).join('');
    if (end < items.length) {
      html += '<button class="btn more-cards" data-act="more-cards">继续加载 · 已显示 ' + end + ' / ' + items.length + ' 题</button>';
    }
    return html;
  }
  function tagHTML(l1, l2, l3) {
    var list = (META.tagList[l1] && META.tagList[l1][l2] && META.tagList[l1][l2][l3]) || [];
    ctx.list = { key: 'tag:' + l1 + l2 + l3, items: list.map(indexItem) };
    ctx.title = l3;
    var h = topbar(l3, list.length + ' 题', '#/tags');
    h += '<div class="main">' + practiceEntry('知识点练习');
    h += '<div class="qfoot" style="margin:0 0 12px">' +
      '<button class="btn small primary" data-go="#/random-tag/' + encodeURIComponent(l1) + '/' + encodeURIComponent(l2) + '/' + encodeURIComponent(l3) + '">随机练 ' + Math.min(10,list.length) + ' 题</button>' +
      '</div>';
    if (!list.length) h += '<p class="empty">这个知识点暂时没有题目</p>';
    h += browseCards(0);
    h += '</div>' + navbar('tags');
    return h;
  }

  function secList(l1, l2) {
    var out = [], tl = (META.tagList && META.tagList[l1]) || {};
    function push(arr) { for (var i = 0; i < arr.length; i++) out.push(arr[i]); }
    if (l2) {
      var m = tl[l2] || {};
      Object.keys(m).forEach(function (l3) { push(m[l3]); });
    } else {
      Object.keys(tl).forEach(function (k) {
        Object.keys(tl[k]).forEach(function (l3) { push(tl[k][l3]); });
      });
    }
    var seen = {}, uniq = [];
    out.forEach(function (x) { var id = x[0] + '#' + x[1]; if (!seen[id]) { seen[id] = 1; uniq.push(x); } });
    return uniq;
  }

  function secHTML(l1, l2) {
    var list = secList(l1, l2);
    var title = l2 ? (l1 + ' · ' + l2) : l1;
    ctx.list = { key: 'sec:' + l1 + '/' + (l2 || ''), items: list.map(indexItem) };
    ctx.title = title;
    var h = topbar(title, list.length + ' 题', '#/tags');
    h += '<div class="main">' + practiceEntry('专项练习');
    h += '<div class="qfoot" style="margin:0 0 12px">' +
      '<button class="btn small primary" data-go="#/random-sec/' + encodeURIComponent(l1) + (l2 ? '/' + encodeURIComponent(l2) : '') + '">随机练 ' + Math.min(10,list.length) + ' 题</button>' +
      (l2 ? '<span class="muted" style="font-size:12px">本节共 ' + list.length + ' 题，按年份排列</span>' : '<span class="muted" style="font-size:12px">包含下面所有章节</span>') +
      '</div>';
    if (!list.length) h += '<p class="empty">这一节暂时没有题目</p>';
    h += browseCards(0);
    h += '</div>' + navbar('tags');
    return h;
  }

  function searchHTML() {
    var h = topbar('搜索', '', '');
    h += '<div class="main">';
    h += '<div class="searchbox"><input id="q" type="search" aria-label="搜索真题" placeholder="搜索题干或知识点" value="' + esc(searchState.q) + '"></div>';
    h += '<div id="results">' + resultsHTML() + '</div>';
    h += '</div>' + navbar('search');
    return h;
  }

  var lastQuery = '', lastHits = [];
  function searchHits(query) {
    if (query === lastQuery) return lastHits;
    // Extending a substring can only narrow the previous results.
    var pool = lastQuery && query.indexOf(lastQuery) === 0 ? lastHits : searchIndex();
    lastHits = pool.filter(function (row) { return row[2].indexOf(query) >= 0; });
    lastQuery = query;
    return lastHits;
  }

  function resultsHTML() {
    var q = searchState.q.trim().toLowerCase();
    var qn = q.replace(/[\s、]+/g, "");
    if (qn.length < 1) return '<p class="empty">试试“洛必达”或“特征值”</p>';
    var hits = searchHits(qn);
    if (!hits.length) return '<p class="empty">没有找到「' + esc(searchState.q) + '」</p>';
    var lim = Math.min(hits.length, searchState.limit);
    var h = '<div class="search-summary"><span>找到 ' + hits.length + ' 题' +
      (hits.length > lim ? '，已显示 ' + lim + ' 题' : '') + '</span>' +
      buildArm('练习这 ' + lim + ' 题', 'studio-start', 'primary') + '</div>';
    for (var j = 0; j < lim; j++) {
      var pi = hits[j][0], qi = hits[j][1], p = P[pi];
      var stemText = (hits[j][3] || hits[j][2]).slice(0, 190);
      h += '<div class="qres tap" data-go="#/q/' + p.id + '/' + qi + '"><div class="body">' +
        '<div class="snip' + (META.source ? ' pdf-snip' : '') + '" data-preview="' + j + '">' + hi(stemText, q) + '</div>' +
        '<div class="meta">' + esc(questionSource(p.name, qi + 1)) + '</div></div></div>';
    }
    if (hits.length > lim) h += '<button class="btn" style="width:100%" data-act="more">加载更多</button>';
    ctx.list = { key: 'search:' + q, items: hits.slice(0, lim).map(indexItem) };
    ctx.title = '搜索：' + searchState.q;
    return h;
  }
  // Use the same pre-rendered math as the question page. Only unpack papers near the viewport.
  var previewObserver;
  function watchPreviews(){
    if(previewObserver) previewObserver.disconnect();
    var results=$('#results');
    if(!results) return;
    var query=searchState.q.trim().toLowerCase(), items=ctx.list && ctx.list.items;
    function show(el){
      if(!el.isConnected || !items) return;
      var it=items[Number(el.dataset.preview)];
      if(!it) return;
      var question=paperData(it.pid).q[it.qi];
      if (question.pdf) {
        var template = document.createElement('template');
        template.innerHTML = question.h;
        var image = template.content.querySelector('img');
        image.removeAttribute('role');
        image.removeAttribute('tabindex');
        image.alt = question.txt.slice(0,120);
        el.textContent = '';
        el.appendChild(image);
      } else el.innerHTML=stemPreview(question,query);
    }
    if(!window.IntersectionObserver){results.querySelectorAll('[data-preview]').forEach(show);return;}
    previewObserver=new IntersectionObserver(function(entries,observer){
      entries.forEach(function(entry){
        if(!entry.isIntersecting) return;
        observer.unobserve(entry.target);
        show(entry.target);
      });
    },{rootMargin:'260px'});
    results.querySelectorAll('[data-preview]').forEach((el,i)=>{
      if(i<6) show(el);
      else previewObserver.observe(el);
    });
  }
  function stemPreview(question,query){
    if (question.pdf) return hi(question.txt.slice(0,120),query);
    var fragment=document.createElement('template');
    fragment.innerHTML=question.h || '';
    var parts=[], length=0;
    function walk(node){
      if(length>=120) return;
      if(node.nodeType===3){
        var text=node.data.trim().slice(0,120-length);
        parts.push(query ? hi(text,query) : esc(text));
        length+=text.length;
      } else if(node.nodeName==='IMG'){
        parts.push('〔图〕');length+=3;
      } else if(node.classList && node.classList.contains('katex')){
        parts.push(node.outerHTML);length+=8;
      } else {
        if(node.nodeName==='BR' || node.nodeName==='P')parts.push(' ');
        node.childNodes.forEach(walk);
      }
    }
    walk(fragment.content);
    return parts.join('').trim() || esc(question.snip);
  }
  function hi(text, q) {
    var t = esc(text), k = esc(q);
    try { return t.replace(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), function (m) { return '<mark>' + m + '</mark>'; }); }
    catch (e) { return t; }
  }

  function meHTML() {
    var st = stats(), favoriteCount = availableFavorites().length;
    var h = topbar('我的', '', '');
    h += '<div class="main">';
    h += '<div class="stats"><div class="stat"><b>' + st.done + '</b><span>已做题</span></div>' +
      '<div class="stat"><b>' + st.ok + '</b><span>已答对</span></div>' +
      '<div class="stat"><b>' + favoriteCount + '</b><span>收藏</span></div></div>';
    h += studyOverviewHTML();
    h += '<div class="entry tap" data-go="#/favs"><div class="ico">' + studioIcon('star') + '</div><div class="txt"><b>我的收藏</b><small>' + favoriteCount + ' 题</small></div><div class="arrow">›</div></div>';
    h += '<div class="entry tap" data-go="#/wrong"><div class="ico">' + studioIcon('wrong') + '</div><div class="txt"><b>错题本</b><small>' + st.wrong + ' 题</small></div><div class="arrow">›</div></div>';
    h += '<div class="sec-title">设置</div>';
    var updateRow = '';
    if (window.Native && window.Native.checkUpdates) {
      var appVersion = window.Native.versionName();
      updateRow = '<button class="setrow settings-link" data-act="check-updates"><span>检查更新</span><span class="settings-value">' + (appVersion ? 'v' + esc(appVersion) : '') +
        '</span><span aria-hidden="true">›</span></button>';
    }
    h += '<div class="card settings-group">' +
      '<div class="setrow"><span>主题</span><span class="segmented"><button data-act="sets-theme" data-v="auto" class="' + (sets.theme === 'auto' ? 'on' : '') + '">跟随</button>' +
      '<button data-act="sets-theme" data-v="light" class="' + (sets.theme === 'light' ? 'on' : '') + '">浅色</button>' +
      '<button data-act="sets-theme" data-v="dark" class="' + (sets.theme === 'dark' ? 'on' : '') + '">深色</button></span></div>' +
      '<div class="setrow"><span>阅读字号</span><span class="segmented">' +
      readingSizes.map(function (size, i) {
        var selected = sets.reading === size;
        return '<button data-act="sets-reading" data-v="' + size + '" aria-pressed="' + selected + '" class="' +
          (selected ? 'on' : '') + '">' + ['标准', '大', '特大'][i] + '</button>';
      }).join('') + '</span></div>' +
      updateRow +
      '<button class="setrow settings-link" data-act="clear-progress">清空做题记录</button>' +
      '</div>';
    h += aiSettingsHTML() + exportSettingsHTML();
    h += '<div class="sec-title">跨设备同步</div>';
    h += '<div class="card sync-settings">' +
      '<p>扫码同步作答和收藏，数据不上传。</p>' +
      '<div class="qfoot" style="margin-top:8px">' +
      '<button class="btn small" data-act="sync-new">生成二维码</button>' +
      '<button class="btn small" data-act="sync-in">扫码导入</button>' +
      '</div></div>';
    h += '</div>' + navbar('me');
    return h;
  }

  function wrongList() {
    var out = [];
    for (var k in progress) if (progress[k].r < 0 && availableQuestion(k)) out.push(k);
    return out;
  }

  function listHTML(source) {
    var wrong = source === 'wrong', title = wrong ? '错题本' : '我的收藏';
    var ids = wrong ? wrongList() : availableFavorites();
    ctx.title = title;
    ctx.list = { key: 'list:' + source, items: ids.map(parseQid) };
    var h = topbar(title, ids.length + ' 题', '#/me') + '<div class="main">';
    if (ids.length) {
      h += exportShortcuts(source);
      h += wrong ? practiceEntry('错题重做', '重新作答') : practiceEntry('收藏练习');
    } else {
      h += '<p class="empty">还没有内容</p>';
    }
    h += browseCards(0);
    h += '</div>' + navbar('me');
    return h;
  }

  /* ---------------- question card ---------------- */
  function qCard(pid, qi, showSrc) {
    var paper = paperData(pid);
    if (!paper) return '';
    var q = paper.q[qi];
    if (!q) return '';
    var id = qid(pid, qi), rec = progress[id];
    var isFav = favorites.has(id), answer = optionKey(q);
    var anchor = showSrc === true ? '' : ' id="qc-' + qi + '"';
    var h = '<section class="qcard"' + anchor + ' data-pid="' + pid + '" data-qi="' + qi + '">';
    h += '<div class="qtop"><span class="qno">' + esc(q.n) + '</span><span class="qsec">' + esc(q.s) + '</span>' +
      '<span class="spacer"></span><button class="iconbtn fav' + (isFav ? ' on' : '') + '" data-act="fav" aria-label="收藏本题" aria-pressed="' + !!isFav + '">' + studioIcon('star') + '</button></div>';
    h += '<div class="stem">' + q.h + '</div>';
    if (q.o && q.o.length) {
      h += '<div class="opts' + (q.pdf ? ' pdf-options' : '') + '">' + q.o.map(function (o) {
        var state = rec ? ' ' + cardOptionState(o.k, answer, rec) : '';
        return '<button class="opt' + state + '" data-act="opt" data-k="' + esc(o.k) + '"><b>' + esc(o.k) + '</b><span class="ohtml">' + o.h + '</span></button>';
      }).join('') + '</div>';
    }
    h += '<div class="qfoot">' + aiButton(pid, qi);
    h += '<button class="btn small" data-act="toggle-sol">' +
      (rec ? '收起解析' : answer ? '看答案解析' : '查看答案与解析') + '</button>';
    if (!answer) {
      h += '<button class="btn small" data-act="mark-ok">答对了</button>';
      h += '<button class="btn small" data-act="mark-bad">答错了</button>';
    }
    h += '<span class="res' + (rec ? (rec.r > 0 ? ' ok' : ' bad') : '') + '">' +
      (rec ? cardResult(answer, rec) : '') + '</span></div>';
    h += '<div class="sol' + (rec ? '' : ' hidden') + '">' + (q.x || '<p class="muted">暂无解析</p>') + '</div>';
    if (q.g && q.g.length) {
      h += '<div class="tags">' + q.g.map(function (g, i) {
        return '<span class="tag' + (i === 0 ? ' root' : '') + '">' + esc(g) + '</span>';
      }).join('') + '</div>';
    }
    if (showSrc) {
      var name = (paperById(pid) || {}).name || pid;
      var source = showSrc === 'paper' ? '来源：' + name + ' · ' + questionLabel(q.n) : questionSource(name, q.n);
      h += '<div class="src">' + esc(source) + '</div>';
    }
    h += '</section>';
    return h;
  }

  function cardResult(answer, rec) {
    if (answer && rec.k && (answer === rec.k) !== (rec.r > 0)) return rec.r > 0 ? '旧版答对' : '旧版答错';
    if (answer) return rec.r > 0 ? '答对' : '答错';
    return rec.r > 0 ? '已标记正确' : '已标记错误';
  }
  function cardOptionState(key, answer, rec) {
    if (answer && key.toUpperCase() === answer) return 'correct';
    return rec.r < 0 && rec.k === key ? 'wrong' : 'dim';
  }
  function markCard(card, q, rec) {
    var answer = optionKey(q);
    card.querySelectorAll('.opt').forEach(function (button) {
      button.classList.remove('correct', 'wrong', 'dim');
      button.classList.add(cardOptionState(button.dataset.k, answer, rec));
    });
    showSolution(card, true);
    syncSolutionButton();
    var result = $('.res', card);
    result.textContent = cardResult(answer, rec);
    result.className = 'res ' + (rec.r > 0 ? 'ok' : 'bad');
  }

  /* ---------------- 跨设备同步 ---------------- */
  function bytesToStr(bytes) {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  }
  function b64u(u) {
    var s = '';
    for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(str) {
    var s = String(str).replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
    while (s.length % 4) s += '=';
    return base64Bytes(s);
  }
  function syncPack() {
    var p = {};
    for (var k in progress) { var r = progress[k]; p[k] = [r.r > 0 ? 1 : -1, r.k || '', r.t || 0]; }
    var obj = { v: 1, t: Date.now(), p: p, f: Array.from(favorites), s: { theme: sets.theme } };
    return 'KM1.' + b64u(pako.deflateRaw(new TextEncoder().encode(JSON.stringify(obj))));
  }
  function decodeLegacySync(code) {
    var c = String(code || '').replace(/\s+/g, '');
    if (c.indexOf('KM1.') === 0) c = c.slice(4);
    if (!c) throw new Error('empty');
    var obj = JSON.parse(bytesToStr(pako.inflateRaw(unb64u(c))));
    if (!obj || !obj.p) throw new Error('bad');
    return obj;
  }
  function mergeSync(obj) {
    var add = 0, upd = 0, before = favorites.size;
    Object.keys(obj.p).forEach(function (id) {
      var a = obj.p[id], mine = progress[id];
      if (mine && (a[2] || 0) <= (mine.t || 0)) return;
      progress[id] = { r: a[0], k: a[1] || null, t: a[2] || 0 };
      if (mine) upd++; else add++;
    });
    (obj.f || []).forEach(function (id) { favorites.add(id); });
    if (add || upd) save('km.progress', progress);
    if (favorites.size !== before) saveFavorites();
    return { add: add, upd: upd, fav: favorites.size - before, total: Object.keys(progress).length };
  }
  function closeSync() {
    if (kmQrSync.close()) return true;
    var legacy = $('#syncov');
    if (!legacy) return false;
    legacy.remove();
    return true;
  }
  function openSync(isImport) {
    kmQrSync.open(isImport, {
      pack: syncPack, apply: mergeSync, legacy: openLegacySync,
      codec: { pako: window.pako, unb64u: unb64u, bytesToStr: bytesToStr },
      refresh: syncComplete
    });
  }
  function openLegacySync(isImport) {
    closeSync();
    var code = isImport ? '' : syncPack();
    var ov = document.createElement('div');
    ov.className = 'ov'; ov.id = 'syncov';
    ov.innerHTML = '<div class="ovbox"><h3>' + (isImport ? '导入同步码' : '同步码已生成') + '</h3>' +
      '<p class="muted">' + (isImport
        ? '把另一台设备上生成的同步码整段粘贴到这里，然后点「合并」。'
        : '在另一台设备上打开「我的 → 扫码导入 → 旧文本码」，把下面这段粘进去。长度 ' + code.length + ' 字符。') + '</p>' +
      '<textarea id="syncta" spellcheck="false" autocomplete="off">' + esc(code) + '</textarea>' +
      '<div class="qfoot" style="margin-top:10px;justify-content:flex-end">' +
      (isImport
        ? '<button class="btn" data-act="sync-do">合并</button>'
        : '<button class="btn small" data-act="sync-copy">复制</button><button class="btn small" data-act="sync-share">发送到…</button>') +
      '<button class="btn small" data-act="sync-close">关闭</button></div></div>';
    document.body.appendChild(ov);
    if (isImport) { var ta = document.getElementById('syncta'); if (ta) ta.focus(); }
  }
  function syncText() { var ta = document.getElementById('syncta'); return ta ? ta.value : ''; }
  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 1800);
  }
  function doCopy() {
    var code = syncText();
    try { if (window.Native && window.Native.copy) { window.Native.copy(code); toast('已复制'); return; } } catch (e) { }
    var ta = document.getElementById('syncta');
    if (ta) { ta.select(); ta.setSelectionRange(0, code.length); }
    try { document.execCommand('copy'); toast('已复制'); } catch (e2) { toast('请长按文本框全选复制'); }
  }
  function doShare() {
    var code = syncText();
    try { if (window.Native && window.Native.share) { window.Native.share(code); return; } } catch (e) { }
    if (navigator.share) { navigator.share({ text: code }).catch(function () { }); return; }
    doCopy();
  }
  function syncComplete(r) {
    route();
    toast('合并完成：新增 ' + r.add + ' 题，更新 ' + r.upd + ' 题，收藏 +' + r.fav + '（共 ' + r.total + ' 题已做）');
  }
  function applySync() {
    try {
      var r = mergeSync(decodeLegacySync(syncText()));
      closeSync();
      syncComplete(r);
    } catch (e) {
      var ta = document.getElementById('syncta');
      if (ta) ta.style.borderColor = '#dc2626';
      toast('同步码无法识别，请确认复制完整');
    }
  }

  /* ---------------- routing ---------------- */
  var app = document.getElementById('app');

  function route() {
    var hash = location.hash.replace(/^#/, '') || '/';
    var parts = routeParts(hash);
    if (META.legacyTags && /^(sec|tag|random-sec|random-tag)$/.test(parts[0])) {
      var updated = META.legacyTags[JSON.stringify(parts.slice(1).map(decodeURIComponent))];
      if (updated) { location.replace('#/' + parts[0] + '/' + updated.map(encodeURIComponent).join('/')); return; }
    }
    var h;
    if (lastHash && lastHash !== hash) SCROLL[lastHash] = window.scrollY || 0;
    var restoreY = SCROLL[hash] || 0;
    window.scrollTo(0, 0);
    // 记住本页作为「单题页的上一级」
    if (parts[0] === 'paper' || parts[0] === 'tag' || parts[0] === 'sec' || parts[0] === 'search' ||
      parts[0] === 'favs' || parts[0] === 'wrong' || parts[0] === 'random' || parts[0] === 'random-tag' || parts[0] === 'random-sec') {
      qParent = '#' + hash;
    }
    if (parts[0] !== 'q') { ctx.list = null; ctx.position = -1; }
    if (parts[0] === 'stats' && lastHash.indexOf('/stats/') !== 0) {
      statView.chart = 'accuracy';
      statsParent = lastHash === '/' || lastHash === '/home' ? '#/' : '#/me';
    }
    if (parts[0] === 'practice' && lastHash !== hash) restoreY = 0;
    if (parts[0] !== 'practice' && qClock.active) studyVisibility(true);
    if (parts[0] === 'practice') { h = practiceHTML(); }
    else if (parts[0] === 'study-lists') { h = studyShelfHTML(); }
    else if (parts[0] === 'mix') { h = mixHTML(); }
    else if (parts[0] === 'papers') { h = papersHTML(); }
    else if (parts[0] === 'track') { h = trackHTML(parts[1]); }
    else if (parts[0] === 'paper') { h = paperHTML(parts[1]); }
    else if (parts[0] === 'tags') { h = tagsHTML(); }
    else if (parts[0] === 'tag') { h = tagHTML(decodeURIComponent(parts[1]), decodeURIComponent(parts[2]), decodeURIComponent(parts[3])); }
    else if (parts[0] === 'sec') { h = secHTML(decodeURIComponent(parts[1]), parts[2] ? decodeURIComponent(parts[2]) : null); }
    else if (parts[0] === 'search') { h = searchHTML(); }
    else if (parts[0] === 'me') { qParent = '#/me'; h = meHTML(); }
    else if (parts[0] === 'stats') { h = studyStatsHTML(parts[1] || '7'); }
    else if (parts[0] === 'favs') { h = listHTML('fav'); }
    else if (parts[0] === 'wrong') { h = listHTML('wrong'); }
    else if (parts[0] === 'q') { h = qHTML(parts[1], +parts[2]); }
    else if (parts[0] === 'random') { h = randomHTML('paper', parts[1]); }
    else if (parts[0] === 'random-tag') { h = randomHTML('tag', parts.slice(1).map(decodeURIComponent)); }
    else if (parts[0] === 'random-sec') { h = randomHTML('sec', parts.slice(1).map(decodeURIComponent)); }
    else if (parts[0] === 'random-all') { h = randomHTML('all'); }
    else { h = homeHTML(); }
    document.documentElement.setAttribute('data-route', parts[0] || 'home');
    document.body.setAttribute('data-route', parts[0] || 'home');
    var oldPosition = $('.study-count b'), oldReview = $('#study-review .sol');
    var oldTab = $('.nav .on'), oldChart = $('.stat-chart-switch [aria-pressed=true]');
    app.innerHTML = h;
    watchPreviews();
    animateScreen(hash, oldPosition, oldReview, oldTab, oldChart);
    if (parts[0] === 'stats') {
      var bars = $('.stat-bars');
      if (bars) bars.scrollLeft = bars.scrollWidth;
    }
    if (parts[0] === 'paper') {
      if (parts[2] === 'allsol') setAllSolutions(true);
      else syncSolutionButton();
    }
    // 记录每个 tab 的最后页面，切回来时不会掉回分类首页
    var sec = sectionOf(hash);
    if (sec && hash !== TAB_ROOT[sec].replace(/^#/, '')) TAB_LAST[sec] = '#' + hash;
    lastHash = hash;
    if (restoreY) setTimeout(function () { window.scrollTo(0, restoreY); }, 0);
  }

  function syncSolutionButton(){
    var button=$('[data-act="toggle-all-sol"]',app);
    if(button) button.textContent=$('.qcard .sol.hidden',app) ? '展开全部解析' : '收起全部解析';
  }
  function showSolution(card, open) {
    $('.sol', card).classList.toggle('hidden', !open);
    $('[data-act="toggle-sol"]', card).textContent = open ? '收起解析' : '看答案解析';
  }
  function setAllSolutions(open) {
    app.querySelectorAll('.qcard').forEach(function (card) { showSolution(card, open); });
    syncSolutionButton();
  }
  function qHTML(pid, qi) {
    var paper = paperData(pid);
    if (!paper || !paper.q[qi]) return topbar('题目不存在', '', '#/');
    var p = paperById(pid) || {};
    if (!ctx.list) ctx.list = { key: 'single', items: [{ pid: pid, qi: qi }] };
    var pos = ctx.list.items.findIndex(function (it) { return it.pid === pid && it.qi === qi; });
    ctx.position = pos;
    var number = paper.q[qi].n, fromPaper = isPaperPage(qParent);
    var progressLabel = pos >= 0 ? (pos + 1) + '/' + ctx.list.items.length : '';
    var sub = fromPaper ? questionLabel(number) + (progressLabel ? ' · ' + progressLabel : '') : progressLabel;
    var h = topbar(fromPaper ? p.name || pid : questionSource(p.name || pid, number), sub, null, true);
    h += '<div class="main">';
    h += qCard(pid, qi, fromPaper ? 'paper' : false);
    h += '<div class="qfoot" style="justify-content:center;margin-top:6px">' +
      '<button class="btn" data-act="prev"' + (pos <= 0 ? ' disabled' : '') + '>‹ 上一题</button>' +
      '<button class="btn" data-act="next"' + (pos < 0 || pos >= ctx.list.items.length - 1 ? ' disabled' : '') + '>下一题 ›</button>' +
      '</div>';
    h += '</div>' + navbar('');
    return h;
  }

  var randomAliases;
  function drawRandomItems(items, count) {
    if (!randomAliases) {
      var aliasBlock = document.getElementById('KM_RANDOM_ALIASES');
      randomAliases = aliasBlock ? JSON.parse(aliasBlock.textContent) : {};
    }
    var seen = Object.create(null), unique = [];
    items.forEach(function (it) {
      var id = qid(it.pid, it.qi), key = randomAliases[id] || id;
      if (!seen[key]) { seen[key] = true; unique.push(it); }
    });
    // Sample content groups uniformly and use a copy from the requested scope.
    for (var i = unique.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1)), t = unique[i]; unique[i] = unique[j]; unique[j] = t;
    }
    return unique.slice(0, count);
  }

  function randomHTML(kind, arg) {
    var items = [];
    if (kind === 'paper') {
      var paper = paperData(arg);
      paper.q.forEach(function (_, i) { items.push({ pid: arg, qi: i }); });
    } else if (kind === 'tag') {
      items = (META.tagList[arg[0]][arg[1]][arg[2]] || []).map(indexItem);
    } else if (kind === 'sec') {
      items = secList(arg[0], arg[1] || null).map(indexItem);
    } else {
      items = allItems();
    }
    items = drawRandomItems(items, 10);
    ctx.list = { key: 'random', items: items };
    ctx.title = '随机练习';
    var h = topbar('随机练习 · ' + items.length + ' 题', '', '#/papers');
    h += '<div class="main">' + practiceEntry('本组随机题');
    items.forEach(function (it) { h += qCard(it.pid, it.qi, true); });
    return h + '</div>' + navbar(kind === 'paper' ? 'papers' : (kind === 'all' ? 'home' : 'tags'));
  }

  /* ---------------- events ---------------- */
  document.addEventListener('click', function (e) {
    var tabEl = e.target.closest('[data-tab]');
    if (tabEl) {
      e.preventDefault();
      var sec0 = tabEl.getAttribute('data-tab');
      var cur0 = sectionOf(location.hash);
      var dest = (cur0 === sec0 || location.hash.indexOf('#/stats/') === 0 && sec0 === 'me') ? TAB_ROOT[sec0] : (TAB_LAST[sec0] || TAB_ROOT[sec0]);
      if (location.hash === dest) { window.scrollTo(0, 0); return; }
      location.hash = dest;
      return;
    }
    var del = e.target.closest('[data-act="study-del"]');
    if (del) {
      e.preventDefault(); e.stopPropagation();
      var aid = del.getAttribute('data-id') || '';
      if (!aid || !confirm('删除这条作答记录？删除会同步到其他设备，且不能恢复。')) return;
      var dr = StudyDB.deleteAttempt(aid);
      if (!dr.ok) { toast('删除失败：' + (dr.error || '未知错误')); return; }
      toast('已删除这条作答。');
      route();
      return;
    }
    var go = e.target.closest('[data-go]');
    if (go) {
      e.preventDefault();
      var t = go.getAttribute('data-go');
      if (t.charAt(0) === '#') location.hash = t; else location.href = t;
      return;
    }
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var act = btn.getAttribute('data-act');
    var card = btn.closest('.qcard');

    if (act === 'sets-theme') { sets.theme = btn.getAttribute('data-v'); applyTheme(); save('km.sets', sets); route(); return; }
    if (act === 'sets-reading') {
      sets.reading = Number(btn.getAttribute('data-v'));
      applyTheme();
      save('km.sets', sets);
      refreshStudy(false);
      return;
    }
    if (act === 'clear-progress') {
      if (confirm('确定清空做题进度、错题本和所有已保存题单？收藏会保留。') && clearStudy()) {
        progress = {};
        save('km.progress', progress);
        route();
      }
      return;
    }
    if (act === 'more-cards') {
      btn.insertAdjacentHTML('beforebegin', browseCards(visibleCards[ctx.list.key]));
      btn.remove();
      return;
    }
    if (act === 'more') { searchState.limit += 60; var r = $('#results'); if (r) { r.innerHTML = resultsHTML(); watchPreviews(); } return; }
    if (act === 'prev') { navQ(-1); return; }
    if (act === 'next') { navQ(1); return; }
    if (act === 'up') { goUp(); return; }
    if (act === 'toggle-all-sol') { setAllSolutions(!!$('.qcard .sol.hidden',app)); return; }
    if (act === 'check-updates') { window.Native.checkUpdates(); return; }
    if (act === 'sync-new') { openSync(false); return; }
    if (act === 'sync-in') { openSync(true); return; }
    if (act === 'sync-close') { closeSync(); return; }
    if (act === 'sync-do') { applySync(); return; }
    if (act === 'sync-copy') { doCopy(); return; }
    if (act === 'sync-share') { doShare(); return; }
    if (act === 'stat-period') {
      var np = btn.getAttribute('data-v') || '7';
      statView.period = np;
      if (np !== 'custom') { statView.from = ''; statView.to = ''; }
      var target = '#/stats/' + np;
      if (location.hash !== target) location.hash = target; else route();
      return;
    }
    if (act === 'stat-chart') {
      var chart = btn.getAttribute('data-v') === 'count' ? 'count' : 'accuracy';
      if (statView.chart !== chart) {
        var scroll = window.scrollY;
        statView.chart = chart;
        route();
        window.scrollTo(0, scroll);
        var selectedChart = $('.stat-chart-switch [aria-pressed="true"]');
        if (selectedChart) selectedChart.focus({ preventScroll: true });
      }
      return;
    }
    if (act === 'stat-bar') {
      var previous = $('.stat-bar-col [aria-pressed=true]');
      if (previous) previous.setAttribute('aria-pressed', 'false');
      btn.setAttribute('aria-pressed', 'true');
      $('.stat-detail').textContent = btn.getAttribute('aria-label');
      return;
    }
    if (act === 'stat-csv') {
      try {
        var opt = statOptions();
        var csv = StudyStats.csv(opt);
        var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = '学习统计-' + (opt.period || opt.from + '_' + opt.to) + '.csv';
        document.body.appendChild(a); a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      } catch (err) { toast('导出失败：' + (err && err.message ? err.message : '未知错误')); }
      return;
    }

    if (!card) return;
    var pid = card.getAttribute('data-pid'), qi = +card.getAttribute('data-qi');
    var id = qid(pid, qi);
    var paper = paperData(pid), q = paper.q[qi];

    if (act === 'fav') { toggleFavorite(id, btn); return; }
    if (act === 'toggle-sol') {
      showSolution(card, $('.sol', card).classList.contains('hidden'));
      syncSolutionButton();
      return;
    }
    if (act === 'mark-ok' || act === 'mark-bad') {
      var r = act === 'mark-ok' ? 1 : -1;
      if (progress[id] && progress[id].r === r) return;
      recordCardAnswer(card, pid, qi, null, r);
      return;
    }
    if (act === 'opt') {
      var k = btn.getAttribute('data-k');
      var prevRec = progress[id];
      if (prevRec) return;
      var answer = optionKey(q);
      if (!answer) { toast('本题请对照解析后自评'); return; }
      var right = answer === k.toUpperCase();
      recordCardAnswer(card, pid, qi, k, right ? 1 : -1);
      return;
    }
  });

  function navQ(delta) {
    if (!ctx.list || ctx.position < 0) return;
    var tgt = ctx.list.items[ctx.position + delta];
    if (tgt) location.hash = '#/q/' + tgt.pid + '/' + tgt.qi;
  }

  document.addEventListener('change', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el) return;
    var act = el.getAttribute('data-act');
    if (act === 'study-goal') {
      sets.goal = Number(el.value);
      save('km.sets', sets);
      refreshStudy(false);
      return;
    }
    if (act === 'stat-from') { statView.period = 'custom'; statView.from = el.value || ''; route(); return; }
    if (act === 'stat-to') { statView.period = 'custom'; statView.to = el.value || ''; route(); return; }
  });

  document.addEventListener('input', function (e) {
    if (e.target.id === 'q') {
      searchState.q = e.target.value;
      searchState.limit = 60;
      ctx.list = null;
      var results = $('#results');
      results.textContent = '';
      clearTimeout(searchState.timer);
      searchState.timer = setTimeout(function () {
        if (results === $('#results')) { results.innerHTML = resultsHTML(); watchPreviews(); }
      }, 90);
      return;
    }
  });

  /* ---------------- theme ---------------- */
  window.__systemTheme = applyTheme;
  function applyTheme() {
    document.documentElement.style.setProperty('--reading-size', sets.reading + 'px');
    var t = sets.theme;
    if (t === 'auto') {
      var dark = window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches;
      try { if (window.Native && window.Native.isSystemDark) dark = window.Native.isSystemDark(); } catch (e) {}
      t = dark ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-theme', t);
    var m = document.querySelector('meta[name=theme-color]');
    if (m) m.setAttribute('content', t === 'dark' ? '#101522' : '#f5f5f8');
    try { if (window.Native && window.Native.setTheme) window.Native.setTheme(t); } catch (e) { }
  }

  function inlinePdfImages(html) {
    return html.replace(/src="bank\/([a-z0-9-]+\.png)"/g,function(_,filename){
      var bytes = window.Native && window.Native.pdfImage && window.Native.pdfImage(filename);
      if (!bytes) throw new Error('读取试卷图片失败');
      return 'src="data:image/png;base64,' + bytes + '"';
    });
  }

  var pdfView;
  function closePdfView() {
    if (!pdfView) return false;
    pdfView.remove();
    pdfView = null;
    document.documentElement.classList.remove('viewing-pdf');
    return true;
  }
  function openPdfView(img) {
    closePdfView();
    var box = pdfView = document.createElement('div');
    box.className = 'pdf-view';
    box.setAttribute('role','dialog');
    box.setAttribute('aria-modal','true');
    box.innerHTML = '<header><button class="btn" aria-label="缩小">−</button><button class="btn" aria-label="放大">＋</button><button class="btn">关闭</button></header><div></div>';
    var body = box.lastChild, controls = box.querySelectorAll('button');
    var size = sets.reading + 3;
    function zoom(delta) {
      size = Math.max(10,Math.min(38,size+delta));
      body.style.fontSize = size+'px';
      controls[0].disabled = size===10;
      controls[1].disabled = size===38;
    }
    img.closest('.stem,.sol').querySelectorAll('img.pdf-fragment').forEach(function(part){
      var copy = part.cloneNode(false);
      copy.removeAttribute('role');
      copy.removeAttribute('tabindex');
      body.appendChild(copy);
      if (part===img) copy.classList.add('focus-part');
    });
    controls[0].onclick = function(){ zoom(-3); };
    controls[1].onclick = function(){ zoom(3); };
    controls[2].onclick = closePdfView;
    document.documentElement.classList.add('viewing-pdf');
    document.body.appendChild(box);
    zoom(0);
    controls[2].focus();
    body.querySelector('.focus-part').scrollIntoView({block:'nearest'});
  }
  document.addEventListener('click',function(e){
    if (e.target.matches('.pdf-fragment[role="button"]')) {
      e.stopPropagation();
      openPdfView(e.target);
    }
  },true);
  document.addEventListener('keydown',function(e){
    if (e.key==='Escape') closePdfView();
    if ((e.key==='Enter' || e.key===' ') && e.target.matches('.pdf-fragment[role="button"]')) {
      e.preventDefault();
      openPdfView(e.target);
    }
  });
  window.addEventListener('hashchange',closePdfView);

  /*__MODULES__*/

  /* ---------------- boot ---------------- */
  applyTheme();
  window.addEventListener('hashchange', route);
  if (sets.theme === 'auto' && window.matchMedia) {
    try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme); } catch (e) { }
  }
  route();
})();
