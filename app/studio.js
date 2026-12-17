  /* Offline workspace. This module is inserted before app.js boots. */
  var STUDY_KEY = 'km.study';
  var study = load(STUDY_KEY, null);
  // Keep the current list at the root so older single-list data loads as-is.
  var savedStudies = study && Array.isArray(study.savedStudies) ? study.savedStudies : [];
  if (study && Array.isArray(study.items)) delete study.savedStudies;
  else study = null;
  var studyFromShelf = false;
  var studyOpen = false;
  var studyMap = false;
  var studyDbState = StudyDB.init();
  var qClock = { id: null, since: 0, ms: 0, active: false };

  function monoNow() {
    try { return window.performance && performance.now ? performance.now() : Date.now(); }
    catch (e) { return Date.now(); }
  }
  function studySource(back) {
    var h = String(back || '');
    if (h.indexOf('#/paper/') === 0) return 'paper';
    if (h.indexOf('#/wrong') === 0) return 'wrong';
    if (h.indexOf('#/favs') === 0) return 'favs';
    if (h.indexOf('#/search') === 0) return 'search';
    if (h.indexOf('#/sec/') === 0) return 'chapter';
    if (h.indexOf('#/tag/') === 0 || h.indexOf('#/track/') === 0) return 'topic';
    if (h.indexOf('#/random') === 0) return 'random';
    return 'custom';
  }
  function studyMeta(it) {
    var p = paperById(it.pid) || {}, q = (paperData(it.pid) || { q: [] }).q[it.qi] || {};
    var name = String(p.name || ''), year = (name.match(/(?:19|20)\d{2}/) || [null])[0];
    var tags = Array.isArray(q.g) ? q.g.slice(0, 12) : [];
    var subject = /高等数学|线性代数|概率/.test(String(tags[0] || '')) ? tags[0] : null;
    var chapter = tags.length > 1 ? tags[1] : null;
    return {
      paper_id: it.pid, paper_name: name,
      exam_track: p.tr || null, subject: subject, chapter: chapter,
      knowledge_tags: tags.slice(2), question_type: q.s || null,
      year: year, number: q.n == null ? it.qi + 1 : q.n,
      section: chapter, tags: tags
    };
  }
  function ensureStudySession() {
    if (!study) return null;
    if (study.sessionId) {
      var old = StudyDB.getSession(study.sessionId);
      if (old && (old.status === 'active' || old.status === 'paused')) return old;
    }
    var previousIds = studySessionIds(study, study.sessionIds ? [] : StudyDB.attemptList());
    var r = StudyDB.beginSession({
      source: study.source || studySource(study.back),
      title: study.title || '', back: study.back || '',
      total: study.items ? study.items.length : 0,
      completed: study.results ? Object.keys(study.results).length : 0,
      legacyResults: study.results ? Object.keys(study.results).length : 0
    });
    if (!r.ok) { studyDbState = { ok: false, error: r.error }; return null; }
    study.sessionId = r.session.id;
    study.sessionIds = previousIds.concat(study.sessionId);
    if (!study.qTimes) study.qTimes = {};
    saveStudy();
    return r.session;
  }
  function clockFinish() {
    var ms = Number(qClock.ms) || 0;
    if (qClock.active && qClock.id) ms += Math.max(0, monoNow() - qClock.since);
    ms = Math.max(0, Math.min(ms, 6 * 3600 * 1000));
    if (qClock.id && study) {
      if (!study.qTimes) study.qTimes = {};
      study.qTimes[qClock.id] = ms;
    }
    qClock.id = null; qClock.since = 0; qClock.ms = 0; qClock.active = false;
    return ms;
  }
  function clockSwitch(id) {
    if (qClock.id === id) { clockResume(); return; }
    clockFinish();
    qClock.id = id;
    qClock.ms = study && study.qTimes ? Number(study.qTimes[id]) || 0 : 0;
    qClock.active = document.visibilityState !== 'hidden';
    qClock.since = monoNow();
  }
  function clockPause() {
    if (!qClock.active || !qClock.id) return;
    qClock.ms += Math.max(0, monoNow() - qClock.since);
    qClock.active = false; qClock.since = 0;
    if (study) {
      if (!study.qTimes) study.qTimes = {};
      study.qTimes[qClock.id] = Math.min(qClock.ms, 6 * 3600 * 1000);
    }
  }
  function clockResume() {
    if (!qClock.id || qClock.active || document.visibilityState === 'hidden') return;
    qClock.active = true; qClock.since = monoNow();
  }
  function clockSubmit() {
    var ms = clockFinish();
    if (study && study.qTimes && study.results) delete study.qTimes[studyId(study.items[study.pos])];
    return ms;
  }
  function endStudySession(status) {
    if (!study || !study.sessionId) return;
    StudyDB.endSession(study.sessionId, status || 'interrupted');
  }
  var ICON = {
    home:'<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 21v-7h6v7"/>',
    papers:'<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6m-6 4h6m-6 4h4"/>',
    tags:'<rect x="3" y="3" width="6" height="6" rx="1.3"/><rect x="15" y="3" width="6" height="6" rx="1.3"/><rect x="9" y="15" width="6" height="6" rx="1.3"/><path d="M6 9v3h12V9m-6 3v3"/>',
    search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
    me:'<circle cx="12" cy="8" r="3.5"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/>',
    star:'<path d="m12 3 2.7 5.5 6.1.9-4.4 4.3 1 6-5.4-2.8-5.4 2.8 1-6-4.4-4.3 6.1-.9z"/>',
    wrong:'<path d="M3 12a9 9 0 1 1 3 6.7M3 12V7m0 5h5m2-3 5 5m0-5-5 5"/>',
    target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    time:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    chart:'<path d="M4 4v16h16M8 15v-3m5 3V8m5 7V5"/>',
    trash:'<path d="M4 7h16m-10 0V4h4v3M6 7l1 13h10l1-13m-8 4v5m4-5v5"/>',
    arrow:'<path d="M4 12h15m-6-6 6 6-6 6"/>'
  };
  function studioIcon(name) {
    return '<svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + ICON[name] + '</svg>';
  }
  navbar = function (active) {
    var items = [['home','首页'],['papers','试卷'],['tags','知识点'],['search','搜索'],['me','我的']];
    var practiceSection = study && sectionOf(study.back);
    if (active === 'practice') active = practiceSection || 'home';
    return '<nav class="nav" aria-label="主导航">' + items.map(function (it) {
      var key = it[0], home = key === 'home', on = active === key;
      return '<a href="' + (home ? '#/' : '#/' + key) + '"' + (home ? ' data-go="#/"' : ' data-tab="' + key + '"') +
        (on ? ' class="on" aria-current="page"' : '') + '>' + studioIcon(key) + '<span>' + it[1] + '</span></a>';
    }).join('') + '</nav>';
  };
  function dashboardLink(icon, title, detail, hash) {
    return '<a class="dash-link" href="' + hash + '" data-go="' + hash + '"><span class="dash-icon">' + studioIcon(icon) + '</span><span class="dash-copy"><b>' +
      esc(title) + '</b><small>' + esc(detail) + '</small></span>' + studioIcon('arrow') + '</a>';
  }
  function validItem(it) {
    var p = it && paperById(it.pid);
    return !!(p && typeof it.qi === 'number' && it.qi % 1 === 0 && it.qi >= 0 && it.qi < p.n);
  }
  function validStudy(list) {
    return !!(list && Array.isArray(list.items) && validItem(list.items[list.pos]) && list.results);
  }
  function activeStudy() { return validStudy(study); }
  function studyId(it) { return qid(it.pid, it.qi); }
  function studyCount(list) { return Object.keys((list || study).results).length; }
  function studySessionIds(list, attempts) {
    if (Array.isArray(list.sessionIds)) return list.sessionIds;
    // Older lists kept only their latest session ID. Match earlier submissions by question and timestamp.
    var ids = new Set();
    if (list.sessionId) ids.add(list.sessionId);
    attempts.forEach(function (a) {
      var rec = list.results[a.qid];
      if (!a.legacy && a.session_id && rec && rec.t === a.submitted_at &&
          a.source === (list.source || studySource(list.back))) ids.add(a.session_id);
    });
    return Array.from(ids);
  }
  function writeStudies(current, saved) {
    try {
      var archive = { savedStudies: saved };
      var data = current ? Object.assign({}, current, archive) : (saved.length ? archive : null);
      localStorage.setItem(STUDY_KEY, JSON.stringify(data));
      return true;
    } catch (e) { return false; }
  }
  function saveStudy() {
    if (!writeStudies(study, savedStudies)) toast('题单保存失败，请检查本机存储空间。');
  }
  function workingRoute() { return location.hash || '#/'; }
  function openStudy() {
    if (workingRoute() === '#/practice') route(); else location.hash = '#/practice';
  }
  function switchStudy(next, nextSaved, fromShelf) {
    var wasActive = qClock.active;
    clockPause();
    // Commit the selected list and archive together before changing the current session.
    if (!writeStudies(next, nextSaved)) {
      if (wasActive) clockResume();
      toast('无法保存题单，当前题单未切换。请检查本机存储空间。');
      return;
    }
    if (study && study.sessionId) {
      var previous = StudyDB.getSession(study.sessionId);
      if (previous && (previous.status === 'active' || previous.status === 'paused'))
        StudyDB.endSession(study.sessionId, 'interrupted');
    }
    clockFinish();
    study = next; savedStudies = nextSaved;
    studyOpen = false; studyMap = false; studyFromShelf = fromShelf;
    if (fromShelf) SCROLL['/practice'] = 0;
    openStudy();
  }
  function launchStudy(items, title, back) {
    var seen = {};
    items = items.filter(function (it) {
      if (!validItem(it) || seen[studyId(it)]) return false;
      seen[studyId(it)] = 1; return true;
    });
    if (!items.length) { toast('没有符合条件的题目'); return; }
    var next = { items: items, title: title, back: back, results: {}, pos: 0, qTimes: {}, sessionIds: [], source: studySource(back), createdAt: Date.now() };
    switchStudy(next, study ? [study].concat(savedStudies) : savedStudies, false);
  }
  function resumeSavedStudy(index) {
    if (index === -1 && activeStudy()) { studyFromShelf = true; openStudy(); return; }
    if (!validStudy(savedStudies[index])) return;
    var rest = savedStudies.filter(function (_, i) { return i !== index; });
    if (study) rest.unshift(study);
    switchStudy(savedStudies[index], rest, true);
  }
  function studyShelfHTML() {
    var rows = [], at = Date.now(), lists = [study].concat(savedStudies).filter(validStudy);
    var attempts = lists.some(function (l) { return !Array.isArray(l.sessionIds); }) ? StudyDB.attemptList() : [];
    var sessions = new Map(StudyDB.sessionList().map(function (s) { return [s.id, s]; }));
    function card(list, index) {
      if (!validStudy(list)) return;
      var total = list.items.length, done = studyCount(list);
      var correct = Object.keys(list.results).filter(function (id) { return list.results[id].r > 0; }).length;
      var duration = 0, timed = false;
      studySessionIds(list, attempts).forEach(function (id) {
        var session = sessions.get(id);
        if (!session || session.status === 'cancelled') return;
        timed = true;
        duration += StudyDB.sessionOverlapMs(session, 0, at, at);
      });
      var title = esc(list.title || '练习题单');
      rows.push('<li class="study-shelf-card"><article class="study-shelf-item">' +
        '<header><span class="dash-icon">' + studioIcon('papers') + '</span><div class="dash-copy"><b>' + title +
        '</b><small>' + (index === -1 ? '当前题单 · ' : '') + '停在第 ' + (list.pos + 1) + ' 题</small></div></header>' +
        '<dl class="study-shelf-metrics"><div><dt>完成度</dt><dd>' + done + ' / ' + total + ' 题</dd></div>' +
        '<div><dt>正确率</dt><dd>' + studyDataPct(correct, done) + '</dd></div>' +
        '<div><dt>总用时</dt><dd>' + (timed ? studyDataTime(duration) : done ? '—' : '0 秒') + '</dd></div></dl>' +
        '<span class="meter" role="progressbar" aria-label="题单完成度" aria-valuenow="' + done + '" aria-valuemax="' + total +
        '"><i style="width:' + (done * 100 / total) + '%"></i></span>' +
        '<footer><button type="button" class="btn study-shelf-status" data-act="study-resume" data-index="' + index + '">' +
        (done >= total ? '回看题单' : '继续练习') + studioIcon('arrow') +
        '</button><button type="button" class="btn study-shelf-delete" data-act="study-delete" data-index="' + index +
        '" aria-label="删除题单：' + title + '">' + studioIcon('trash') + '删除</button></footer></article></li>');
    }
    card(study, -1);
    savedStudies.forEach(card);
    return topbar('已保存题单', rows.length + ' 组', '#/') + '<main class="main study-shelf">' +
      (rows.length ? '<ul class="study-shelf-list">' + rows.join('') + '</ul>' : '<div class="surface">还没有题单，先开始一组练习吧。</div>') +
      '</main>' + navbar('home');
  }
  function deleteSavedStudy(index) {
    var current = index === -1, list = current ? study : savedStudies[index];
    if (!validStudy(list) || !confirm('删除「' + (list.title || '练习题单') + '」？已提交的作答记录会保留。')) return;
    var remaining = current ? savedStudies : savedStudies.filter(function (_, i) { return i !== index; });
    if (!writeStudies(current ? null : study, remaining)) { toast('删除失败，请检查本机存储空间。'); return; }
    savedStudies = remaining;
    if (current) {
      var session = list.sessionId && StudyDB.getSession(list.sessionId);
      if (session && (session.status === 'active' || session.status === 'paused')) endStudySession('interrupted');
      clockFinish();
      study = null; studyOpen = false; studyMap = false; studyFromShelf = false;
    }
    refreshStudy(false);
    toast('题单已删除');
  }
  function allItems() {
    var items = [];
    P.forEach(function (p) { for (var i = 0; i < p.n; i++) items.push({ pid: p.id, qi: i }); });
    return items;
  }
  function buildArm(label, act, cls) {
    return '<button class="btn ' + (cls || '') + '" data-act="' + act + '">' + label + '</button>';
  }
  homeHTML = function () {
    var randomLabel = '随机练 ' + Math.min(totalQ(), 10) + ' 题';
    var st = stats(), tq = totalQ(), has = activeStudy(), incomplete = has && studyCount() < study.items.length;
    var h = topbar('数研工坊', '考研数学') + '<main class="main dashboard">';
    h += '<section class="dash-hero"><div class="hero-copy"><span class="hero-kicker">练习台</span>' +
      '<h2>' + (has ? (incomplete ? '继续练习' : '上次练习') : '开始练习') + '</h2>';
    if (has) h += '<a class="resume-tile" href="#/practice" data-go="#/practice"><b>' + esc(study.title) + '</b><small>已答 ' + studyCount() + ' / ' + study.items.length + ' 题 · 停在第 ' + (study.pos + 1) + ' 题</small><span class="meter" role="progressbar" aria-label="练习进度" aria-valuenow="' + studyCount() + '" aria-valuemax="' + study.items.length + '"><i style="width:' + (studyCount() * 100 / study.items.length) + '%"></i></span></a>';
    h += '<div class="hero-actions">' +
      (has ? '<a class="hero-primary" href="#/practice" data-go="#/practice">' + (incomplete ? '返回题目' : '回看题单') + studioIcon('arrow') + '</a>' : buildArm(randomLabel + ' ' + studioIcon('arrow'), 'studio-random', 'hero-primary')) +
      '<a class="hero-secondary" href="#/papers" data-go="#/papers">浏览试卷</a></div></div>' +
      '<svg class="hero-plot" aria-hidden="true" focusable="false" viewBox="0 0 230 160" preserveAspectRatio="xMaxYMid slice"><defs><pattern id="hero-grid" width="16" height="16" patternUnits="userSpaceOnUse"><path d="M0 16V0H16" fill="none" stroke="#4e4e48"/></pattern><linearGradient id="hero-fade"><stop stop-color="#222425"/><stop offset="1" stop-color="#222425" stop-opacity="0"/></linearGradient></defs>' +
      '<path d="M0 0H230V160H0Z" fill="url(#hero-grid)"/><g fill="none" stroke="#777269"><path d="M20 119H228M164 7V154M62 142Q157-35 224 139" stroke-dasharray="3 4"/></g><path d="M24 137C87 137 112 46 164 46S201 107 230 124" fill="none" stroke="#ff9a65" stroke-width="1.5"/><circle cx="164" cy="46" r="3" fill="#ff9a65"/><path d="M0 0H230V160H0Z" fill="url(#hero-fade)"/></svg></section>';
    h += '<div class="dash-stats">' + [['已作答',st.done + ' / ' + tq],['已答对',st.ok],['待订正',wrongList().length]].map(function (s) {
      return '<div class="dash-stat"><span>' + s[0] + '</span><b>' + s[1] + '</b></div>';
    }).join('') + '</div>';
    h += '<div class="dash-columns"><section class="dash-panel"><h3>开始刷题</h3>' +
      dashboardLink('papers','按试卷练习', P.length + ' 套真题 · 可筛未做题','#/papers') +
      dashboardLink('tags','按知识点练习','高数、线代、概率统计','#/tags') +
      dashboardLink('search','搜索题目','支持知识点和题干关键词','#/search') + '</section>' +
      '<section class="dash-panel"><h3>复习与续练</h3>';
    h += dashboardLink('papers','已保存题单',(savedStudies.filter(validStudy).length + (has ? 1 : 0)) + ' 组 · 随时继续','#/study-lists') +
      dashboardLink('wrong','错题本',wrongList().length + ' 题 · 可重新作答','#/wrong') +
      dashboardLink('star','我的收藏',availableFavorites().length + ' 题','#/favs');
    if (has) h += buildArm(randomLabel, 'studio-random', 'dash-random');
    return h + '</section></div></main>' + navbar('home');
  };
  var basePaper = paperHTML, baseTag = tagHTML, baseSec = secHTML, baseList = listHTML, baseSearch = searchHTML, baseRandom = randomHTML;
  function injectActions(html, title, opts) {
    var bar = '<section class="practice-entry"><div><strong>' + esc(title) + '</strong><small>逐题作答 · 退出后可从首页继续</small></div><div class="practice-entry-actions">' + opts + '</div></section>';
    return html.replace('<div class="main">','<div class="main">' + bar);
  }
  paperHTML = function (pid) {
    var html = basePaper(pid);
    return paperById(pid) ? injectActions(html, '套卷练习', buildArm('顺序练习','studio-start','primary') + buildArm('只练未做题','studio-pending')) : html;
  };
  tagHTML = function (a, b, c) { return injectActions(baseTag(a,b,c), '知识点练习', buildArm('开始练习','studio-start','primary')); };
  secHTML = function (a, b) { return injectActions(baseSec(a,b), '专项练习', buildArm('开始练习','studio-start','primary')); };
  listHTML = function (title, ids, back) {
    var html = baseList(title, ids, back);
    ctx.title = title;
    return ids.length ? injectActions(html, title === '错题本' ? '错题重做' : '收藏练习', buildArm(title === '错题本' ? '重新作答' : '开始练习','studio-start','primary')) : html;
  };
  randomHTML = function (kind, arg) {
    // Keep the old preview route; the button starts the exact previewed selection.
    var html = baseRandom(kind, arg);
    return injectActions(html.replace('随机练习 · 10 题', '随机练习 · ' + ctx.list.items.length + ' 题'), '本组随机题', buildArm('开始练习','studio-start','primary')) + navbar(kind === 'paper' ? 'papers' : (kind === 'all' ? 'home' : 'tags'));
  };
  searchHTML = function () {
    return baseSearch().replace('id="q" type="search"','id="q" type="search" aria-label="搜索真题"');
  };
  var baseUp = upHash;
  upHash = function () {
    if (workingRoute() === '#/study-lists') return '#/';
    if (workingRoute() === '#/practice') return studyFromShelf ? '#/study-lists' : (activeStudy() && study.back || '#/');
    return baseUp();
  };

  function optionKey(q) {
    var a = String(q.a || '').trim().toUpperCase();
    return q.o && q.o.some(function (o) { return o.k.toUpperCase() === a; }) ? a : '';
  }
  function practiceHTML() {
    if (!activeStudy()) return topbar('单题练习', '', '#/') + '<main class="main"><p class="empty">还没有练习，请先选择一组题目。</p></main>' + navbar('home');
    var pos = study.pos, len = study.items.length, it = study.items[pos], p = paperById(it.pid), q = paperData(it.pid).q[it.qi];
    var id = studyId(it), rec = study.results[id], show = !!rec || studyOpen, auto = optionKey(q), favorite = !!favSet[id], done = studyCount();
    var currentSession = ensureStudySession();
    if (currentSession && currentSession.status === 'paused' && document.visibilityState !== 'hidden') {
      StudyDB.resumeSession(currentSession.id);
    }
    clockSwitch(id);
    var h = topbar(study.title, (pos + 1) + ' / ' + len, null, true) + '<main class="main study-main">';
    h += '<div class="study-toolbar"><div class="study-count"><b>' + (pos + 1) + ' / ' + len + '</b><span>已答 ' + done + ' 题</span></div>' +
      '<div class="study-step"><button class="btn" data-act="study-prev"' + (pos === 0 ? ' disabled' : '') + '>上一题</button>' +
      '<button class="btn ' + (pos < len - 1 ? 'primary' : '') + '" data-act="study-next"' + (pos === len - 1 ? ' disabled' : '') + '>下一题</button>' +
      '<button class="btn mobile-map" data-act="study-map" aria-expanded="' + studyMap + '" aria-controls="study-map">题号</button></div></div>';
    var source = isPaperPage(study.back) ? '<h2>' + esc(questionLabel(q.n)) + '</h2><p>' + esc(p.name) + '</p>' : '<h2 class="study-source">' + esc(questionSource(p.name, q.n)) + '</h2>';
    h += '<div class="study-layout"><div class="study-left"><section class="study-question surface"><header class="study-section-head"><div><span class="eyebrow">题目 · ' + esc(q.s) + '</span>' + source + '</div>' +
      '<button class="iconbtn study-fav ' + (favorite ? 'on' : '') + '" data-act="study-fav" aria-pressed="' + favorite + '" aria-label="收藏本题">' + studioIcon('star') + '</button></header>';
    h += '<div class="stem">' + q.h + '</div>';
    if (q.o && q.o.length) {
      h += '<div class="opts">' + q.o.map(function (o) {
        var k = o.k.toUpperCase(), cl = rec && auto ? (k === auto ? ' correct' : (k === rec.k ? ' wrong' : '')) : '';
        var inner = '<b>' + esc(o.k) + '</b><span class="ohtml">' + o.h + '</span>' + (cl === ' correct' ? '<span class="option-flag">正确答案</span>' : cl === ' wrong' ? '<span class="option-flag">你的选择</span>' : '');
        if (!auto) return '<div class="opt">' + inner + '</div>';
        return '<button class="opt' + cl + '" data-act="study-option" data-k="' + esc(k) + '"' + (rec ? ' disabled' : '') + '>' + inner + '</button>';
      }).join('') + '</div>';
    }
    if (q.g && q.g.length) h += '<div class="tags">' + q.g.map(function (g) { return '<span class="tag">' + esc(g) + '</span>'; }).join('') + '</div>';
    h += '<div class="study-actions">' + buildArm(show ? '跳到解析' : '查看答案与解析', 'study-reveal', show ? '' : 'primary') + aiButton(it.pid, it.qi) + '</div></section>';
    var review = '<aside id="study-review" class="study-review surface" tabindex="-1"><header class="review-head"><div><span class="eyebrow">复盘</span><h2>答案与解析</h2></div>' +
      (rec ? '<span class="state-label ' + (rec.r > 0 ? 'ok' : 'bad') + '">' + (rec.r > 0 ? '✓ 答对' : '× 答错') + '</span>' : '') + '</header>';
    if (!show) {
      review += '<p class="review-placeholder">' + (auto ? '选一个选项即可判分。也可以先独立思考，再手动展开解析。' : '先在草稿纸上算一遍，再展开解析并自评。') + '</p>';
    } else {
      if (auto) review += '<div class="answerchip"><b>参考答案</b>' + esc(auto) + '</div>';
      review += '<div class="sol">' + (q.x || '<p class="muted">这道题暂未收录解析。</p>') + '</div>';
      if (!auto && !rec) review += '<div class="study-actions"><span class="muted">对照解析自评</span>' + buildArm('答对了', 'study-ok', 'grade-ok') + buildArm('答错了', 'study-bad', 'grade-bad') + '</div>';
    }
    h += '<section id="study-map" class="study-map surface' + (studyMap ? ' map-open' : '') + '"><h2>题号导航</h2><div class="meter" role="progressbar" aria-label="练习进度" aria-valuenow="' + done + '" aria-valuemax="' + len + '"><i style="width:' + done * 100 / len + '%"></i></div>';
    var start = Math.floor(pos / 24) * 24, end = Math.min(start + 24, len);
    h += '<div class="map-buttons">';
    for (var i = start; i < end; i++) {
      var r = study.results[studyId(study.items[i])], state = r ? (r.r > 0 ? '答对' : '答错') : '未作答';
      h += '<button class="map-number' + (r ? (r.r > 0 ? ' ok' : ' bad') : '') + (i === pos ? ' current' : '') + '" data-act="study-jump" data-i="' + i + '" aria-label="第 ' + (i + 1) + ' 题，' + state + '"' + (i === pos ? ' aria-current="step"' : '') + '>' + (i + 1) + '</button>';
    }
    h += '</div><p class="map-legend"><span class="ok">● 答对</span><span class="bad">● 答错</span><span>○ 未答</span></p>';
    if (len > 24) h += '<div class="map-pager">' + (start > 0 ? '<button class="btn" data-act="study-jump" data-i="' + (start - 1) + '">上一组</button>' : '') + (end < len ? '<button class="btn" data-act="study-jump" data-i="' + end + '">下一组</button>' : '') + '</div>';
    h += '</section></div>' + review + '</aside></div>';
    if (done === len) h += '<section class="study-finished" role="status"><b>本组练习完成</b> · 答对 ' + Object.keys(study.results).filter(function (k) { return study.results[k].r > 0; }).length + ' / ' + len + ' 题' + buildArm('返回来源','up') + '</section>';
    return h + '</main>' + navbar('practice');
  }
  function editStudyResult(key, grade) {
    var id = studyId(study.items[study.pos]);
    if (study.results[id]) return;
    var it = study.items[study.pos], q = paperData(it.pid).q[it.qi], auto = optionKey(q);
    var duration = clockSubmit();
    var session = ensureStudySession();
    var completed = Object.keys(study.results).length + 1;
    var submitted = Date.now();
    var recorded = StudyDB.recordAttempt({
      token: (study.sessionId || 'nostudy') + ':' + id + ':' + submitted.toString(36) + ':' + Math.random().toString(36).slice(2, 8),
      qid: id, session_id: study.sessionId || null,
      source: study.source || studySource(study.back),
      is_correct: grade > 0,
      started_at: duration > 0 ? submitted - duration : null,
      submitted_at: submitted, duration_ms: duration,
      answer: { selected: key, correct: auto || null, type: auto ? 'choice' : 'self' },
      meta: studyMeta(it), completed: completed
    });
    if (!recorded.ok) {
      toast('学习记录保存失败：' + (recorded.error || '本地存储不可用'));
      if (study.qTimes) study.qTimes[id] = duration;
      qClock.id = id; qClock.ms = duration;
      qClock.active = document.visibilityState !== 'hidden';
      qClock.since = monoNow();
      return;
    }
    study.results[id] = progress[id] = { r: grade, k: key, t: submitted };
    if (completed === study.items.length && session) StudyDB.endSession(session.id, 'completed');
    studyOpen = true; persist(); saveStudy(); refreshStudy(!key);
  }
  function focusStudy(el) {
    if (el) { el.focus(); el.scrollIntoView({ block: 'nearest' }); }
  }
  function refreshStudy(review) {
    var y = window.scrollY;
    route();
    window.scrollTo(0, y);
    if (review) focusStudy($('#study-review'));
  }
  function clearStudy() {
    if (!writeStudies(null, [])) { toast('无法清空已保存题单。'); return false; }
    if (study && study.sessionId) StudyDB.endSession(study.sessionId, 'cancelled');
    clockFinish();
    study = null; savedStudies = []; studyOpen = false; studyMap = false; studyFromShelf = false;
    return true;
  }
  function studyVisibility(hidden) {
    if (!study) return;
    if (hidden) {
      clockPause();
      if (study.sessionId) StudyDB.pauseSession(study.sessionId);
      saveStudy();
    } else if (workingRoute() === '#/practice' && document.visibilityState !== 'hidden') {
      if (study.sessionId) StudyDB.resumeSession(study.sessionId);
      clockResume();
    }
  }
  document.addEventListener('visibilitychange', function () {
    studyVisibility(document.visibilityState === 'hidden');
  });
  window.addEventListener('pagehide', function () { studyVisibility(true); });
  window.addEventListener('pageshow', function () { studyVisibility(false); });
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-act]');
    if (!btn) return;
    var act = btn.getAttribute('data-act');
    if (act.indexOf('studio-') !== 0 && act.indexOf('study-') !== 0) return;
    if (act === 'study-resume') { resumeSavedStudy(Number(btn.getAttribute('data-index'))); return; }
    if (act === 'study-delete') { deleteSavedStudy(Number(btn.getAttribute('data-index'))); return; }
    if (act === 'studio-random') { launchStudy(drawRandomItems(allItems(), 10), '随机练习', workingRoute()); return; }
    if (act === 'studio-start' || act === 'studio-pending') {
      if (!ctx.list) return;
      var items = ctx.list.items;
      if (act === 'studio-pending') items = items.filter(function (it) { return !progress[studyId(it)]; });
      launchStudy(items, ctx.title || '单题练习', workingRoute()); return;
    }
    if (!activeStudy()) return;
    var it = study.items[study.pos], id = studyId(it), q = paperData(it.pid).q[it.qi];
    if (act === 'study-prev' || act === 'study-next' || act === 'study-jump') {
      var p = act === 'study-jump' ? Number(btn.getAttribute('data-i')) : study.pos + (act === 'study-next' ? 1 : -1);
      if (p >= 0 && p < study.items.length && p !== study.pos) { study.pos = p; studyOpen = false; studyMap = false; saveStudy(); route(); }
    } else if (act === 'study-reveal') { studyOpen = true; refreshStudy(true); }
    else if (act === 'study-map') {
      if (window.matchMedia && matchMedia('(min-width:940px)').matches) {
        btn.setAttribute('aria-expanded', 'true');
        focusStudy($('#study-map .current'));
        return;
      }
      studyMap = !studyMap;
      $('#study-map').classList.toggle('map-open', studyMap);
      btn.setAttribute('aria-expanded', String(studyMap));
      if (studyMap) focusStudy($('#study-map .current'));
    } else if (act === 'study-option') {
      var a = optionKey(q), k = btn.getAttribute('data-k');
      if (a) editStudyResult(k, a === k ? 1 : -1);
    } else if (act === 'study-ok' || act === 'study-bad') {
      if (!optionKey(q) && studyOpen) editStudyResult(null, act === 'study-ok' ? 1 : -1);
    } else if (act === 'study-fav') {
      if (favSet[id]) { delete favSet[id]; favs = favs.filter(function (x) { return x !== id; }); }
      else { favSet[id] = 1; favs.push(id); }
      btn.classList.toggle('on', !!favSet[id]); btn.setAttribute('aria-pressed', String(!!favSet[id])); persist();
    }
  });
