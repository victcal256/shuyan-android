(function () {
  'use strict';

  var META = JSON.parse(document.getElementById('META').textContent);
  var P = META.papers;
  var TRACKS = [
    { k: 'math1', t: '数学一' },
    { k: 'math2', t: '数学二' },
    { k: 'math3', t: '数学三' },
    { k: 'old', t: '早年真题' }
  ];
  var TRACK_NAME = { math1: '数学一', math2: '数学二', math3: '数学三', old: '早年真题' };

  /* ---------------- storage ---------------- */
  function load(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { } }
  var progress = load('km.progress', {});   // qid -> {r:1|-1,k:'B',t:ts}
  var favs = load('km.favs', []);           // array of qid
  var preferences = load('km.sets', {}) || {};
  var sets = {
    theme: preferences.theme || 'auto',
    reading: [16, 18, 20].indexOf(preferences.reading) >= 0 ? preferences.reading : 16,
    goal: [5, 10, 15, 20, 30].indexOf(preferences.goal) >= 0 ? preferences.goal : 10
  };
  var favSet = {};
  favs.forEach(function (x) { favSet[x] = 1; });

  function persist() { save('km.progress', progress); save('km.favs', favs); save('km.sets', sets); }

  /* ---------------- data ---------------- */
  var cache = {};
  function ungz(b64) {
    var bin = atob(b64), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return pako.ungzip(u, { to: 'string' });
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
    return idxCache;
  }
  function paperByIndex(i) { return P[i]; }
  function paperById(id) { for (var i = 0; i < P.length; i++) if (P[i].id === id) return P[i]; return null; }
  function pindex(id) { for (var i = 0; i < P.length; i++) if (P[i].id === id) return i; return -1; }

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
  function availableQuestion(id) {
    var it = parseQid(id), paper = paperById(it.pid);
    return !!paper && Number.isInteger(it.qi) && it.qi >= 0 && it.qi < paper.n;
  }

  function availableFavorites() { return favs.filter(availableQuestion); }
  function $(s, r) { return (r || document).querySelector(s); }
  function totalQ() { var n = 0; for (var i = 0; i < P.length; i++) n += P[i].n; return n; }
  function stats() {
    var done = 0, ok = 0;
    for (var k in progress) {
      if (availableQuestion(k)) { done++; if (progress[k].r > 0) ok++; }
    }
    return { done: done, ok: ok, acc: done ? Math.round(ok * 100 / done) : 0 };
  }
  var SECTION_ORDER = ['选择题', '填空题', '解答题', '计算题', '证明题', '判断题', '综合题', '应用题'];

  /* ---------------- app state ---------------- */
  var ctx = { list: null, title: '', back: '' };
  var searchState = { q: '', limit: 60 };

  /* ---------------- 导航状态：tab 记忆 + 层级返回 ---------------- */
  var TAB_ROOT = { papers: '#/papers', tags: '#/tags', search: '#/search', me: '#/me' };
  var TAB_LAST = { papers: '#/papers', tags: '#/tags', search: '#/search', me: '#/me' };
  var SCROLL = {};              // hash -> scrollY，切 tab 回来时还原位置
  var lastHash = '';
  var statsParent = '#/me';
  var qParent = '#/papers';     // 单题页的上一级

  function sectionOf(h) {
    var parts = String(h || '').replace(/^#/, '').split('/').filter(function (x) { return x; });
    var p = parts[0] || 'home';
    if (p === 'paper' || p === 'track' || p === 'random') return 'papers';
    if (p === 'tag' || p === 'random-tag') return 'tags';
    if (p === 'sec' || p === 'random-sec') return 'tags';
    if (p === 'search') return 'search';
    if (p === 'me' || p === 'favs' || p === 'wrong' || p === 'random-all') return 'me';
    return '';
  }

  function upHash() {
    var parts = (location.hash.replace(/^#/, '') || '/').split('/').filter(function (x) { return x; });
    var p = parts[0];
    if (!p || p === 'home') return null;
    if (p === 'q') return qParent || '#/papers';
    if (p === 'paper' || p === 'random') { var pp = paperById(parts[1]); return pp ? '#/track/' + pp.tr : '#/papers'; }
    if (p === 'track') return '#/papers';
    if (p === 'tag' || p === 'random-tag') return '#/tags';
    if (p === 'sec') return '#/tags';
    if (p === 'random-sec') return '#/sec/' + parts[1] + (parts[2] ? '/' + parts[2] : '');
    if (p === 'stats') return statsParent;
    if (p === 'favs' || p === 'wrong') return '#/me';
    if (p === 'random-all') return '#/home';
    return '#/home';
  }
  function goUp() {
    var u = upHash();
    if (u) { location.hash = u; return true; }
    return false;
  }
  window.__back = function () { return goUp() ? 'up' : 'exit'; };

  /* ---------------- render: shells ---------------- */
  function topbar(title, sub, backHash, hist) {
    var back = '';
    if (hist) back = '<button class="iconbtn back" data-act="up">‹</button>';
    else if (backHash) back = '<button class="iconbtn back" data-go="' + backHash + '">‹</button>';
    return '<div class="top">' + back +
      '<h1>' + esc(title) + (sub ? '<span class="sub">' + esc(sub) + '</span>' : '') + '</h1>' +
      '</div>';
  }
  function navbar(active) {
    var items = [
      ['papers', '试卷', 'Ǝ'],
      ['tags', '知识点', '#'],
      ['search', '搜索', '⌕'],
      ['me', '我的', '☺']
    ];
    var h = '<nav class="nav">';
    items.forEach(function (it) {
      h += '<a href="#/' + it[0] + '" data-tab="' + it[0] + '" class="' + (active === it[0] ? 'on' : '') + '">' +
        '<span class="i">' + it[2] + '</span><span>' + it[1] + '</span></a>';
    });
    return h + '</nav>';
  }

  function homeHTML() {
    var st = stats(), tq = totalQ();
    var h = topbar('考研数学真题', '');
    h += '<div class="main">';
    h += '<div class="hero"><h2>数学一 · 二 · 三 全量真题</h2><p>1987–2026 · ' + P.length + ' 套试卷 · ' + tq + ' 道题 · 按知识点刷题</p></div>';
    h += '<div class="stats">' +
      '<div class="stat"><b>' + tq + '</b><span>题目总数</span></div>' +
      '<div class="stat"><b>' + st.done + '</b><span>已做</span></div>' +
      '<div class="stat"><b>' + st.acc + '%</b><span>正确率</span></div>' +
      '</div>';
    h += '<div class="entry tap" data-go="#/papers"><div class="ico">▤</div><div class="txt"><b>按试卷浏览</b><small>数学一 / 二 / 三，1987–2026 逐套刷</small></div><div class="arrow">›</div></div>';
    h += '<div class="entry tap" data-go="#/tags"><div class="ico">#</div><div class="txt"><b>按知识点 / 章节</b><small>高等数学 · 线性代数 · 概率统计 三级标签</small></div><div class="arrow">›</div></div>';
    h += '<div class="entry tap" data-go="#/search"><div class="ico">⌕</div><div class="txt"><b>搜索题目</b><small>输入知识点、关键词或公式片段</small></div><div class="arrow">›</div></div>';
    h += '<div class="grid2" style="margin-top:14px">' +
      '<div class="card tap" data-go="#/favs"><h3>★ 收藏</h3><p>' + favs.length + ' 题</p></div>' +
      '<div class="card tap" data-go="#/wrong"><h3>✗ 错题本</h3><p>' + wrongList().length + ' 题</p></div>' +
      '</div>';
    h += '<div class="entry tap" data-go="#/random-all"><div class="ico">⟳</div><div class="txt"><b>随机练 10 题</b><small>从全部 2679 题里抽，检验手感</small></div><div class="arrow">›</div></div>';
    h += '</div>';
    h += navbar('home');
    return h;
  }

  function papersHTML() {
    var h = topbar('试卷', '');
    h += '<div class="main">';
    TRACKS.forEach(function (tr) {
      var list = P.filter(function (p) { return p.tr === tr.k; });
      var n = 0; list.forEach(function (p) { n += p.n; });
      h += '<div class="entry tap" data-go="#/track/' + tr.k + '"><div class="ico">' + (tr.k === 'old' ? '⌛' : tr.t.slice(-1)) + '</div>' +
        '<div class="txt"><b>' + tr.t + '</b><small>' + list.length + ' 套 · ' + n + ' 题</small></div><div class="arrow">›</div></div>';
    });
    h += '</div>' + navbar('papers');
    return h;
  }

  function trackHTML(tr) {
    var list = P.filter(function (p) { return p.tr === tr; });
    var h = topbar(TRACK_NAME[tr] || tr, '', '#/papers');
    h += '<div class="main">';
    if (tr === 'old') {
      var years = {};
      list.forEach(function (p) { (years[p.y] = years[p.y] || []).push(p); });
      Object.keys(years).sort(function (a, b) { return b - a; }).forEach(function (y) {
        h += '<div class="sec-title">' + y + ' 年</div><div class="yeargroup">';
        years[y].sort(function (a, b) { return a.pn - b.pn; }).forEach(function (p) {
          h += '<button class="chip" data-go="#/paper/' + p.id + '">卷 ' + p.pn + ' <span class="muted">(' + p.n + ')</span></button>';
        });
        h += '</div>';
      });
    } else {
      list.sort(function (a, b) { return b.y - a.y; });
      list.forEach(function (p) {
        var d = doneOf(p.id);
        h += '<div class="row tap" data-go="#/paper/' + p.id + '"><div class="t">' + esc(p.name) +
          '<small>' + p.n + ' 题' + (d ? ' · 已做 ' + d + '/' + p.n : '') + '</small></div>' +
          '<span class="badge">' + p.y + '</span></div>';
      });
    }
    h += '</div>' + navbar('papers');
    return h;
  }

  function doneOf(pid) {
    var n = 0;
    for (var k in progress) if (k.indexOf(pid + '#') === 0) n++;
    return n;
  }

  function paperHTML(pid) {
    var paper = paperData(pid);
    if (!paper) return topbar('加载失败') + '<div class="main"><p class="empty">数据缺失</p></div>';
    var items = paper.q.map(function (_, i) { return { pid: pid, qi: i }; });
    ctx.list = { key: 'paper:' + pid, items: items };
    ctx.title = (paperById(pid) || {}).name || pid;
    var d = doneOf(pid);
    var h = topbar(ctx.title, d ? '已做 ' + d + '/' + paper.q.length : '', '#/papers');
    h += '<div class="main">';
    h += '<div class="phead"><div class="pt1">' + esc((paperById(pid) || {}).name || pid) + '</div>' +
      '<div class="pt2">试题 · 共 ' + paper.q.length + ' 题</div></div>';
    h += '<div class="qfoot" style="margin:0 0 6px"><button class="btn small" data-go="#/random/' + pid + '">⟳ 随机 10 题</button>' +
      '<button class="btn small" data-go="#/paper/' + pid + '/allsol">展开全部解析</button></div>';
    var lastSec = null, secIdx = 0;
    var CN = ['一', '二', '三', '四', '五', '六', '七', '八'];
    paper.q.forEach(function (q, i) {
      if (q.s !== lastSec) {
        var cnt = 0;
        for (var k = 0; k < paper.q.length; k++) if (paper.q[k].s === q.s) cnt++;
        h += '<div class="sec-title">' + (CN[secIdx] || (secIdx + 1)) + '、' + esc(q.s) +
          '<span class="secn">（共 ' + cnt + " 小题）</span></div>";
        secIdx++;
        lastSec = q.s;
      }
      h += qCard(pid, i, false);
    });
    h += '</div>' + navbar('papers');
    return h;
  }

  function tagLeaf(parts) {
    var t = META.tagTree;
    var l3 = t[parts[0]] && t[parts[0]][parts[1]] && t[parts[0]][parts[1]][parts[2]];
    return l3 || null;
  }

  function tagsHTML() {
    var tree = META.tagTree;
    var h = topbar('知识点 / 章节', '', '');
    h += '<div class="main">';
    h += '<div class="tree">';
    Object.keys(tree).forEach(function (l1) {
      var c1 = 0;
      Object.keys(tree[l1]).forEach(function (l2) { Object.keys(tree[l1][l2]).forEach(function (l3) { c1 += tree[l1][l2][l3]; }); });
      h += '<details><summary>' + esc(l1) + '<span class="cnt">' + c1 + ' 题</span>' +
        '<span class="gochip" data-go="#/sec/' + encodeURIComponent(l1) + '">练整节</span></summary>';
      h += '<div class="secgo tap" data-go="#/sec/' + encodeURIComponent(l1) + '">⟳ 直接练「' + esc(l1) + '」全部 ' + c1 + ' 题</div>';
      Object.keys(tree[l1]).forEach(function (l2) {
        var c2 = 0;
        Object.keys(tree[l1][l2]).forEach(function (l3) { c2 += tree[l1][l2][l3]; });
        h += '<details><summary>' + esc(l2) + '<span class="cnt">' + c2 + '</span>' +
          '<span class="gochip" data-go="#/sec/' + encodeURIComponent(l1) + '/' + encodeURIComponent(l2) + '">练本节</span></summary>';
        h += '<div class="secgo tap small" data-go="#/sec/' + encodeURIComponent(l1) + '/' + encodeURIComponent(l2) + '">⟳ 练本节 ' + c2 + ' 题</div>';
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
    ctx.list = { key: 'tag:' + l1 + l2 + l3, items: list.map(function (x) { return { pid: P[x[0]].id, qi: x[1] }; }) };
    ctx.title = l3;
    var h = topbar(l3, list.length + ' 题', '#/tags');
    h += '<div class="main">';
    h += '<div class="qfoot" style="margin:0 0 12px">' +
      '<button class="btn small primary" data-go="#/random-tag/' + encodeURIComponent(l1) + '/' + encodeURIComponent(l2) + '/' + encodeURIComponent(l3) + '">⟳ 随机练 10 题</button>' +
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
    ctx.list = { key: 'sec:' + l1 + '/' + (l2 || ''), items: list.map(function (x) { return { pid: P[x[0]].id, qi: x[1] }; }) };
    ctx.title = title;
    var h = topbar(title, list.length + ' 题', '#/tags');
    h += '<div class="main">';
    h += '<div class="qfoot" style="margin:0 0 12px">' +
      '<button class="btn small primary" data-go="#/random-sec/' + encodeURIComponent(l1) + (l2 ? '/' + encodeURIComponent(l2) : '') + '">⟳ 随机练 10 题</button>' +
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
    h += '<div class="searchbox"><input id="q" type="search" placeholder="输入知识点、关键词，如：洛必达、级数、特征值" value="' + esc(searchState.q) + '"></div>';
    h += '<div id="results">' + resultsHTML() + '</div>';
    h += '</div>' + navbar('search');
    return h;
  }

  function resultsHTML() {
    var q = searchState.q.trim().toLowerCase();
    var qn = q.replace(/\s+/g, "");
    if (qn.length < 1) return '<p class="empty">输入关键词开始搜索<br><small>支持题目内容与标签匹配</small></p>';
    var idx = searchIndex(), hits = [];
    for (var i = 0; i < idx.length; i++) {
      if (idx[i][2].toLowerCase().indexOf(qn) >= 0) hits.push(idx[i]);
    }
    if (!hits.length) return '<p class="empty">没有找到「' + esc(searchState.q) + '」</p>';
    var lim = Math.min(hits.length, searchState.limit);
    var h = '<div class="search-summary"><span>找到 ' + hits.length + ' 题' +
      (hits.length > lim ? '，已显示 ' + lim + ' 题' : '') + '</span>' +
      buildArm('练习这 ' + lim + ' 题', 'studio-start', 'primary') + '</div>';
    for (var j = 0; j < lim; j++) {
      var pi = hits[j][0], qi = hits[j][1], p = P[pi];
      var stemText = (hits[j][3] || hits[j][2]).slice(0, 190);
      h += '<div class="qres tap" data-go="#/q/' + p.id + '/' + qi + '"><div class="body">' +
        '<div class="snip">' + hi(stemText, q) + '</div>' +
        '<div class="meta">' + esc(questionSource(p.name, qi + 1)) + '</div></div></div>';
    }
    if (hits.length > lim) h += '<button class="btn" style="width:100%" data-act="more">加载更多</button>';
    ctx.list = { key: 'search:' + q, items: hits.slice(0, lim).map(function (x) { return { pid: P[x[0]].id, qi: x[1] }; }) };
    ctx.title = '搜索：' + searchState.q;
    return h;
  }
  function hi(text, q) {
    var t = esc(text), k = esc(q);
    try { return t.replace(new RegExp(k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), function (m) { return '<mark>' + m + '</mark>'; }); }
    catch (e) { return t; }
  }

  function meHTML() {
    var st = stats();
    var h = topbar('我的', '', '');
    h += '<div class="main">';
    h += '<div class="stats"><div class="stat"><b>' + st.done + '</b><span>已做题</span></div>' +
      '<div class="stat"><b>' + st.ok + '</b><span>已答对</span></div>' +
      '<div class="stat"><b>' + availableFavorites().length + '</b><span>收藏</span></div></div>';
    h += '<div class="entry tap" data-go="#/favs"><div class="ico">★</div><div class="txt"><b>我的收藏</b><small>' + availableFavorites().length + ' 题</small></div><div class="arrow">›</div></div>';
    h += '<div class="entry tap" data-go="#/wrong"><div class="ico">✗</div><div class="txt"><b>错题本</b><small>' + wrongList().length + ' 题 · 答错的题自动收录</small></div><div class="arrow">›</div></div>';
    h += '<div class="sec-title">设置</div>';
    var updateRow = '';
    if (window.Native && window.Native.checkUpdates) {
      var appVersion = window.Native.versionName();
      updateRow = '<div class="setrow"><span>检查更新' + (appVersion ? ' · v' + esc(appVersion) : '') +
        '</span><button class="btn small" data-act="check-updates">检查</button></div>';
    }
    h += '<div class="card">' +
      '<div class="setrow"><span>主题</span><span class="segmented"><button data-act="sets-theme" data-v="auto" class="' + (sets.theme === 'auto' ? 'on' : '') + '">跟随</button>' +
      '<button data-act="sets-theme" data-v="light" class="' + (sets.theme === 'light' ? 'on' : '') + '">浅色</button>' +
      '<button data-act="sets-theme" data-v="dark" class="' + (sets.theme === 'dark' ? 'on' : '') + '">深色</button></span></div>' +
      '<div class="setrow"><span>题目与解析字号</span><span class="segmented">' +
      [16, 18, 20].map(function (size, i) {
        var selected = sets.reading === size;
        return '<button data-act="sets-reading" data-v="' + size + '" aria-pressed="' + selected + '" class="' +
          (selected ? 'on' : '') + '">' + ['标准', '大', '特大'][i] + '</button>';
      }).join('') + '</span></div>' +
      '<div class="setrow"><span>清空做题记录</span><button class="btn small" data-act="clear-progress">清空</button></div>' +
      updateRow +
      '</div>';
    h += '<div class="sec-title">跨设备同步</div>';
    h += '<div class="card" style="margin-bottom:14px"><h3>同步做题记录</h3>' +
      '<p>用二维码在设备间同步作答和收藏，不通过服务器。记录较多会自动分成多张二维码。</p>' +
      '<div class="qfoot" style="margin-top:8px">' +
      '<button class="btn small" data-act="sync-new">生成同步二维码</button>' +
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

  function listHTML(title, ids, back) {
    ctx.list = { key: 'list:' + title, items: ids.map(function (id) { var o = parseQid(id); return { pid: o.pid, qi: o.qi }; }) };
    var h = topbar(title, ids.length + ' 题', back);
    h += '<div class="main">';
    if (!ids.length) h += '<p class="empty">还没有内容</p>';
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
    var isFav = !!favSet[id];
    var h = '<section class="qcard" id="qc-' + qi + '" data-pid="' + pid + '" data-qi="' + qi + '">';
    h += '<div class="qtop"><span class="qno">' + esc(q.n) + '</span><span class="qsec">' + esc(q.s) + '</span>' +
      '<span class="spacer"></span><button class="iconbtn fav' + (isFav ? ' on' : '') + '" data-act="fav">' + (isFav ? '★' : '☆') + '</button></div>';
    h += '<div class="stem">' + q.h + '</div>';
    if (q.o && q.o.length) {
      h += '<div class="opts">' + q.o.map(function (o) {
        return '<button class="opt" data-act="opt" data-k="' + esc(o.k) + '"><b>' + esc(o.k) + '</b><span class="ohtml">' + o.h + '</span></button>';
      }).join('') + '</div>';
    }
    h += '<div class="qfoot">' + aiButton(pid, qi);
    if (q.o && q.o.length) {
      h += '<button class="btn small" data-act="toggle-sol">' + (rec ? '收起解析' : '看答案解析') + '</button>';
      h += '<span class="res ' + (rec ? (rec.r > 0 ? 'ok' : 'bad') : '') + '">' + (rec ? (rec.r > 0 ? '答对' : '答错') : '') + '</span>';
    } else {
      h += '<button class="btn small" data-act="toggle-sol">查看答案与解析</button>';
      h += '<button class="btn small" data-act="mark-ok">答对了</button>';
      h += '<button class="btn small" data-act="mark-bad">答错了</button>';
      h += '<span class="res ' + (rec ? (rec.r > 0 ? 'ok' : 'bad') : '') + '">' + (rec ? (rec.r > 0 ? '已标记正确' : '已标记错误') : '') + '</span>';
    }
    h += '</div>';
    h += '<div class="sol hidden">' + (q.x ? q.x : '<p class="muted">暂无解析</p>') + '</div>';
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

  function markAnsweredCards(container) {
    var cards = container.querySelectorAll('.qcard');
    for (var i = 0; i < cards.length; i++) {
      var pid = cards[i].getAttribute('data-pid'), qi = +cards[i].getAttribute('data-qi');
      var rec = progress[qid(pid, qi)];
      if (rec) markCard(cards[i], paperData(pid).q[qi], rec);
    }
  }
  function markCard(section, q, rec) {
    var opts = section.querySelectorAll('.opt');
    for (var i = 0; i < opts.length; i++) {
      var k = opts[i].getAttribute('data-k');
      opts[i].classList.remove('correct', 'wrong', 'dim');
      if (q.a && k === q.a) opts[i].classList.add('correct');
      else if (rec && rec.k && k === rec.k && rec.r < 0) opts[i].classList.add('wrong');
      else if (rec) opts[i].classList.add('dim');
    }
    var sol = section.querySelector('.sol');
    var chip = section.querySelector('.answerchip');
    if (sol) sol.classList.remove('hidden');
    if (chip) chip.classList.remove('hidden');
    var t = section.querySelector('[data-act=toggle-sol]');
    if (t) { t.style.display = ''; t.textContent = '收起解析'; }
    var res = section.querySelector('.res');
    if (res && rec) { res.textContent = rec.r > 0 ? (q.o && q.o.length ? '答对' : '已标记正确') : (q.o && q.o.length ? '答错' : '已标记错误'); res.className = 'res ' + (rec.r > 0 ? 'ok' : 'bad'); }
  }

  /* ---------------- 跨设备同步 ---------------- */
  function strToBytes(s) {
    var enc = unescape(encodeURIComponent(s)), u = new Uint8Array(enc.length);
    for (var i = 0; i < enc.length; i++) u[i] = enc.charCodeAt(i);
    return u;
  }
  function bytesToStr(u) {
    var s = '';
    for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return decodeURIComponent(escape(s));
  }
  function b64u(u) {
    var s = '';
    for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function unb64u(str) {
    var s = String(str).replace(/-/g, '+').replace(/_/g, '/').replace(/\s+/g, '');
    while (s.length % 4) s += '=';
    var bin = atob(s), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function syncPack() {
    var p = {}, n = 0;
    for (var k in progress) { var r = progress[k]; p[k] = [r.r > 0 ? 1 : -1, r.k || '', r.t || 0]; n++; }
    var obj = { v: 1, t: Date.now(), p: p, f: favs.slice(), s: { theme: sets.theme } };
    return 'KM1.' + b64u(pako.deflateRaw(strToBytes(JSON.stringify(obj))));
  }
  function syncApply(code) {
    var c = String(code || '').replace(/\s+/g, '');
    if (c.indexOf('KM1.') === 0) c = c.slice(4);
    if (!c) throw new Error('empty');
    var obj = JSON.parse(bytesToStr(pako.inflateRaw(unb64u(c))));
    if (!obj || !obj.p) throw new Error('bad');
    var add = 0, upd = 0, fadd = 0;
    for (var k in obj.p) {
      var a = obj.p[k], mine = progress[k];
      if (!mine) { progress[k] = { r: a[0], k: a[1] || null, t: a[2] || 0 }; add++; }
      else if ((a[2] || 0) > (mine.t || 0)) { progress[k] = { r: a[0], k: a[1] || null, t: a[2] || 0 }; upd++; }
    }
    (obj.f || []).forEach(function (id) { if (!favSet[id]) { favSet[id] = 1; favs.push(id); fadd++; } });
    persist();
    var cnt = 0; for (var z in progress) cnt++;
    return { add: add, upd: upd, fav: fadd, total: cnt, favTotal: favs.length };
  }
  function syncEl(tag, id) { return (id ? document.getElementById(id) : null) || document.querySelector(tag); }

  function openSync(isImport) {
    var old = document.getElementById('syncov');
    if (old && old.parentNode) old.parentNode.removeChild(old);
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
  function applySync() {
    try {
      var r = syncApply(syncText());
      var ov = document.getElementById('syncov');
      if (ov && ov.parentNode) ov.parentNode.removeChild(ov);
      route();
      toast('合并完成：新增 ' + r.add + ' 题，更新 ' + r.upd + ' 题，收藏 +' + r.fav + '（共 ' + r.total + ' 题已做）');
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
    var parts = hash.split('/').filter(function (x) { return x !== ''; });
    if (META.legacyTags && /^(sec|tag|random-sec|random-tag)$/.test(parts[0])) {
      var updated = META.legacyTags[JSON.stringify(parts.slice(1).map(decodeURIComponent))];
      if (updated) { location.replace('#/' + parts[0] + '/' + updated.map(encodeURIComponent).join('/')); return; }
    }
    var h = '', active = '';
    if (lastHash && lastHash !== hash) SCROLL[lastHash] = window.scrollY || 0;
    var restoreY = SCROLL[hash] || 0;
    window.scrollTo(0, 0);
    // 记住本页作为「单题页的上一级」
    if (parts[0] === 'paper' || parts[0] === 'tag' || parts[0] === 'sec' || parts[0] === 'search' ||
      parts[0] === 'favs' || parts[0] === 'wrong' || parts[0] === 'random' || parts[0] === 'random-tag' || parts[0] === 'random-sec') {
      qParent = '#' + hash;
    }
    if (parts[0] !== 'q') { ctx.list = null; ctx.cur = null; }
    if (parts[0] === 'stats' && lastHash.indexOf('/stats/') !== 0) {
      statView.chart = 'accuracy';
      statsParent = lastHash === '/' || lastHash === '/home' ? '#/' : '#/me';
    }
    if (parts[0] === 'practice' && lastHash !== hash) restoreY = 0;
    if (parts.length === 0) { h = homeHTML(); active = 'home'; }
    else if (parts[0] === 'mix') { h = mixHTML(); active = 'home'; }
    else if (parts[0] === 'papers') { h = papersHTML(); active = 'papers'; }
    else if (parts[0] === 'track') { h = trackHTML(parts[1]); active = 'papers'; }
    else if (parts[0] === 'paper') { h = paperHTML(parts[1]); active = 'papers'; }
    else if (parts[0] === 'tags') { h = tagsHTML(); active = 'tags'; }
    else if (parts[0] === 'tag') { h = tagHTML(decodeURIComponent(parts[1]), decodeURIComponent(parts[2]), decodeURIComponent(parts[3])); active = 'tags'; }
    else if (parts[0] === 'sec') { h = secHTML(decodeURIComponent(parts[1]), parts[2] ? decodeURIComponent(parts[2]) : null); active = 'tags'; }
    else if (parts[0] === 'search') { h = searchHTML(); active = 'search'; }
    else if (parts[0] === 'me') { qParent = '#/me'; h = meHTML(); active = 'me'; }
    else if (parts[0] === 'stats') { h = (window.studyStatsHTML ? window.studyStatsHTML(parts[1] || '7') : homeHTML()); active = 'me'; }
    else if (parts[0] === 'favs') { h = listHTML('我的收藏', availableFavorites(), '#/me'); active = 'me'; }
    else if (parts[0] === 'wrong') { h = listHTML('错题本', wrongList(), '#/me'); active = 'me'; }
    else if (parts[0] === 'q') { h = qHTML(parts[1], +parts[2]); active = ctx.list ? '' : ''; }
    else if (parts[0] === 'random') { h = randomHTML('paper', parts[1]); active = 'papers'; }
    else if (parts[0] === 'random-tag') { h = randomHTML('tag', parts.slice(1).map(decodeURIComponent)); active = 'tags'; }
    else if (parts[0] === 'random-sec') { h = randomHTML('sec', parts.slice(1).map(decodeURIComponent)); active = 'tags'; }
    else if (parts[0] === 'random-all') { h = randomHTML('all'); active = 'home'; }
    else { h = homeHTML(); active = 'home'; }
    document.documentElement.setAttribute('data-route', parts[0] || 'home');
    document.body.setAttribute('data-route', parts[0] || 'home');
    app.innerHTML = h;
    markAnsweredCards(app);
    if (parts[0] === 'stats') {
      var bars = $('.stat-bars');
      if (bars) bars.scrollLeft = bars.scrollWidth;
    }
    if (parts[0] === 'paper' && parts[2] === 'allsol') {
      var s = app.querySelectorAll('.sol');
      for (var j = 0; j < s.length; j++) s[j].classList.remove('hidden');
    }
    // 记录每个 tab 的最后页面，切回来时不会掉回分类首页
    var sec = sectionOf(hash);
    if (sec && hash !== TAB_ROOT[sec].replace(/^#/, '')) TAB_LAST[sec] = '#' + hash;
    lastHash = hash;
    if (restoreY) setTimeout(function () { window.scrollTo(0, restoreY); }, 0);
  }

  function qHTML(pid, qi) {
    var paper = paperData(pid);
    if (!paper || !paper.q[qi]) return topbar('题目不存在', '', '#/');
    var p = paperById(pid) || {};
    ctx.cur = { pid: pid, qi: qi };
    if (!ctx.list) ctx.list = { key: 'single', items: [{ pid: pid, qi: qi }] };
    var pos = -1;
    for (var i = 0; i < ctx.list.items.length; i++) {
      var it = ctx.list.items[i];
      if (it.pid === pid && it.qi === qi) { pos = i; break; }
    }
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
      var list = META.tagList[arg[0]][arg[1]][arg[2]] || [];
      list.forEach(function (x) { items.push({ pid: P[x[0]].id, qi: x[1] }); });
    } else if (kind === 'sec') {
      secList(arg[0], arg[1] || null).forEach(function (x) { items.push({ pid: P[x[0]].id, qi: x[1] }); });
    } else {
      P.forEach(function (p) { for (var i = 0; i < p.n; i++) items.push({ pid: p.id, qi: i }); });
    }
    items = drawRandomItems(items, 10);
    ctx.list = { key: 'random', items: items };
    ctx.title = '随机练习';
    var h = topbar('随机练习 · 10 题', '', '#/papers');
    h += '<div class="main">';
    items.forEach(function (it) { h += qCard(it.pid, it.qi, true); });
    h += '</div>';
    return h;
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
      if (window.kmRefresh) window.kmRefresh();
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

    if (act === 'theme') { cycleTheme(); return; }

    if (act === 'sets-theme') { sets.theme = btn.getAttribute('data-v'); applyTheme(); persist(); route(); return; }
    if (act === 'sets-reading') {
      sets.reading = Number(btn.getAttribute('data-v'));
      applyTheme();
      persist();
      refreshStudy(false);
      return;
    }
    if (act === 'clear-progress') {
      if (confirm('确定清空所有做题记录与错题本？收藏会保留。')) { progress = {}; persist(); route(); }
      return;
    }
    if (act === 'more-cards') {
      var batch = document.createElement('template');
      batch.innerHTML = browseCards(visibleCards[ctx.list.key]);
      markAnsweredCards(batch.content);
      btn.parentNode.replaceChild(batch.content, btn);
      return;
    }
    if (act === 'more') { searchState.limit += 60; var r = $('#results'); if (r) r.innerHTML = resultsHTML(); return; }
    if (act === 'prev') { navQ(-1); return; }
    if (act === 'next') { navQ(1); return; }
    if (act === 'back') { if (history.length > 1) history.back(); else location.hash = '#/'; return; }
    if (act === 'up') { goUp(); return; }
    if (act === 'check-updates') { window.Native.checkUpdates(); return; }
    if (act === 'sync-new') { openSync(false); return; }
    if (act === 'sync-in') { openSync(true); return; }
    if (act === 'sync-close') { var ov = $('#syncov'); if (ov) ov.parentNode.removeChild(ov); return; }
    if (act === 'sync-do') { applySync(); return; }
    if (act === 'sync-copy') { doCopy(); return; }
    if (act === 'sync-share') { doShare(); return; }
    if (act === 'stat-period') {
      if (window.__statView) {
        var np = btn.getAttribute('data-v') || '7';
        window.__statView.period = np;
        if (np !== 'custom') { window.__statView.from = ''; window.__statView.to = ''; }
        var target = '#/stats/' + np;
        if ((location.hash || '') !== target) location.hash = target; else route();
      }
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

    if (act === 'fav') {
      var wasFav = !!favSet[id];
      if (wasFav) { delete favSet[id]; favs = favs.filter(function (x) { return x !== id; }); btn.classList.remove('on'); btn.textContent = '☆'; }
      else { favSet[id] = 1; favs.push(id); btn.classList.add('on'); btn.textContent = '★'; }
      persist();
      return;
    }
    if (act === 'toggle-sol') {
      var sol = card.querySelector('.sol'), chip = card.querySelector('.answerchip');
      var open = sol && !sol.classList.contains('hidden');
      if (sol) sol.classList.toggle('hidden', open);
      if (chip) chip.classList.toggle('hidden', open);
      btn.textContent = open ? '看答案解析' : '收起解析';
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
      var right = (String(q.a || '').toUpperCase().indexOf(k.toUpperCase()) >= 0);
      recordCardAnswer(card, pid, qi, k, right ? 1 : -1);
      return;
    }
  });

  function navQ(delta) {
    if (!ctx.list || !ctx.cur) return;
    var pos = -1;
    for (var i = 0; i < ctx.list.items.length; i++) {
      var it = ctx.list.items[i];
      if (it.pid === ctx.cur.pid && it.qi === ctx.cur.qi) { pos = i; break; }
    }
    var tgt = ctx.list.items[pos + delta];
    if (tgt) location.hash = '#/q/' + tgt.pid + '/' + tgt.qi;
  }

  document.addEventListener('change', function (e) {
    var el = e.target.closest('[data-act]');
    if (!el || !window.__statView) return;
    var act = el.getAttribute('data-act');
    if (act === 'study-goal') {
      sets.goal = Number(el.value);
      persist();
      refreshStudy(false);
      return;
    }
    if (act === 'stat-from') { window.__statView.period = 'custom'; window.__statView.from = el.value || ''; route(); return; }
    if (act === 'stat-to') { window.__statView.period = 'custom'; window.__statView.to = el.value || ''; route(); return; }
  });

  document.addEventListener('input', function (e) {
    if (e.target.id === 'q') {
      searchState.q = e.target.value;
      searchState.limit = 60;
      ctx.list = null;
      var results = $('#results');
      results.textContent = '';
      clearTimeout(window.__st);
      window.__st = setTimeout(function () {
        if (results === $('#results')) results.innerHTML = resultsHTML();
      }, 90);
      return;
    }
  });

  /* ---------------- theme ---------------- */
  function applyTheme() {
    document.documentElement.style.setProperty('--reading-size', sets.reading + 'px');
    var t = sets.theme;
    if (t === 'auto') t = (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', t);
    var m = document.querySelector('meta[name=theme-color]');
    if (m) m.setAttribute('content', t === 'dark' ? '#0f1115' : '#f4f5f7');
    try { if (window.Native && window.Native.setTheme) window.Native.setTheme(t); } catch (e) { }
  }
  function cycleTheme() {
    sets.theme = sets.theme === 'auto' ? 'light' : sets.theme === 'light' ? 'dark' : 'auto';
    persist(); applyTheme();
    var b = document.querySelector('[data-act=theme]');
    if (b) b.textContent = sets.theme === 'auto' ? '◐' : sets.theme === 'light' ? '☀' : '☾';
  }

  /* ---------------- boot ---------------- */
  applyTheme();
  window.kmToast = toast;
  window.kmApplyFavorites = function (list) {
    if (!Array.isArray(list)) return;
    favs = list.slice(); favSet = {}; favs.forEach(function (x) { favSet[x] = 1; });
    persist();
  };
  window.kmRefresh = route;
  window.addEventListener('hashchange', route);
  if (sets.theme === 'auto' && window.matchMedia) {
    try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme); } catch (e) { }
  }
  route();
})();
