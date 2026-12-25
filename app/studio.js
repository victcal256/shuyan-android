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
    if (h.indexOf('#/random') === 0 || h === '#/' || h === '#/home') return 'random';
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
    var previousIds = studySessionIds(study);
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
    back:'<path d="M20 12H4m7-7-7 7 7 7"/>',
    shuffle:'<path d="M3 6h3c4 0 7 12 11 12h4m-3-3 3 3-3 3M3 18h3c1.4 0 2.7-1.4 4-3.3m4-5.4C15.3 7.4 16.6 6 18 6h3m-3-3 3 3-3 3"/>',
    lists:'<path d="M9 5h11M9 12h11M9 19h11M3 5l1 1 2-2M3 12l1 1 2-2M3 19l1 1 2-2"/>',
    pencil:'<path d="M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4"/>',
    home:'<path fill="currentColor" fill-opacity=".13" d="M3 11Q3 9 5 8L10 4Q12 2.4 14 4L19 8Q21 9 21 11V18Q21 21 18 21H6Q3 21 3 18Z"/><path d="M9 16h6"/>',
    papers:'<path fill="currentColor" fill-opacity=".13" d="M2 5Q7 4 12 7Q17 4 22 5V19Q17 18 12 21Q7 18 2 19Z"/><path d="M12 7V21M5 9l3 .6M16 9.6l3-.6"/>',
    tags:'<path d="M8 8l3 7m5-7-3 7M9 6h6"/><g fill="var(--weak)"><circle cx="6" cy="6" r="3.5"/><circle cx="18" cy="6" r="3.5"/><circle cx="12" cy="18" r="3.5"/></g>',
    search:'<circle cx="10.25" cy="10.25" r="7.25" fill="currentColor" fill-opacity=".12"/><path d="m16 16 5 5M7 10q.2-2.5 3-3"/>',
    me:'<g fill="currentColor" fill-opacity=".13"><circle cx="12" cy="7" r="4.2"/><path d="M4 19C4 12 20 12 20 19Q20 21 18 21H6Q4 21 4 19Z"/></g>',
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
  // A render can also be a filter, a grade or a preference change.
  // Only animate the part that actually changed.
  function animateScreen(hash, oldPosition, oldReview, oldTab, oldChart) {
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    function enter(el, name) { if (el) el.classList.add(name); }
    var tab = $('.nav .on'), chart = $('.stat-chart-switch [aria-pressed=true]');
    if (tab && (!oldTab || tab.hash !== oldTab.hash)) enter(tab, 'tab-enter');
    if (hash !== lastHash) {
      enter($('#app > .main'), 'screen-enter');
      enter($('#app > .top h1'), 'screen-enter');
    } else if (hash === '/practice') {
      var pos = $('.study-count b');
      if (pos && oldPosition && pos.textContent !== oldPosition.textContent) {
        enter($('.study-question'), parseInt(pos.textContent,10) > parseInt(oldPosition.textContent,10) ? 'next-question' : 'prev-question');
        enter($('#study-review'), 'screen-enter');
      } else if (!oldReview && $('#study-review .sol')) {
        enter($('#study-review'), 'screen-enter');
        enter($('.study-question .correct .option-flag'), 'tab-enter');
      }
    }
    if (chart && (!oldChart || oldChart.textContent !== chart.textContent || hash !== lastHash))
      enter($('.stat-bars'), 'chart-enter');
  }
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
  function attemptsByQuestion() {
    var index = new Map();
    StudyDB.attemptList().forEach(function (a) {
      if (a.legacy || !a.session_id) return;
      if (!index.has(a.qid)) index.set(a.qid, []);
      index.get(a.qid).push(a);
    });
    return index;
  }
  function studySessionIds(list, index) {
    if (Array.isArray(list.sessionIds)) return list.sessionIds;
    // Older lists kept only their latest session ID. Match earlier submissions by question and timestamp.
    var ids = new Set();
    if (list.sessionId) ids.add(list.sessionId);
    var keys = Object.keys(list.results);
    if (!keys.length) return Array.from(ids);
    index = index || attemptsByQuestion();
    var source = list.source || studySource(list.back);
    keys.forEach(function (key) {
      var rec = list.results[key], matches = index.get(key);
      if (!rec || !matches) return;
      matches.forEach(function (a) {
        if (rec.t === a.submitted_at && a.source === source) ids.add(a.session_id);
      });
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
    SCROLL['/practice'] = 0;
    openStudy();
  }
  function launchStudy(items, title, back, source) {
    var seen = {};
    items = items.filter(function (it) {
      if (!validItem(it) || seen[studyId(it)]) return false;
      seen[studyId(it)] = 1; return true;
    });
    if (!items.length) { toast('没有符合条件的题目'); return; }
    var next = { items: items, title: title, back: back, results: {}, pos: 0, qTimes: {}, sessionIds: [], source: source || studySource(back), createdAt: Date.now() };
    switchStudy(next, study ? [study].concat(savedStudies) : savedStudies, false);
  }
  function resumeSavedStudy(index) {
    if (index === -1 && activeStudy()) { studyFromShelf = true; openStudy(); return; }
    if (!validStudy(savedStudies[index])) return;
    var rest = savedStudies.filter(function (_, i) { return i !== index; });
    if (study) rest.unshift(study);
    switchStudy(savedStudies[index], rest, true);
  }
  var shelfFilter = 'all';
  function missedItems(list) {
    return list.items.filter(function (it) {
      var rec = list.results[studyId(it)];
      return rec && rec.r < 0;
    });
  }
  function studyShelfHTML() {
    var rows = [], at = Date.now(), lists = [study].concat(savedStudies).filter(validStudy);
    if (!lists.length) shelfFilter = 'all';
    var attempts = lists.some(function (l) { return !Array.isArray(l.sessionIds); }) ? attemptsByQuestion() : null;
    var sessions = new Map(StudyDB.sessionList().map(function (s) { return [s.id, s]; }));
    function card(list, index) {
      if (!validStudy(list)) return;
      var total = list.items.length, done = studyCount(list);
      if (shelfFilter === 'pending' && done >= total) return;
      if (shelfFilter === 'finished' && done < total) return;
      var missed = missedItems(list).length, correct = done - missed;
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
        '</b><small>' + (index === -1 ? '当前题单 · ' : '') + (done === total ? '已完成' : '停在第 ' + (list.pos + 1) + ' 题') +
        (list.createdAt ? ' · ' + studyDataWhen(list.createdAt) : '') + '</small></div>' +
        '<button class="iconbtn" data-act="study-rename" data-index="' + index + '" aria-label="重命名题单">' + studioIcon('pencil') + '</button></header>' +
        '<dl class="study-shelf-metrics"><div><dt>完成度</dt><dd>' + done + ' / ' + total + ' 题</dd></div>' +
        '<div><dt>正确率</dt><dd>' + studyDataPct(correct, done) + '</dd></div>' +
        '<div><dt>总用时</dt><dd>' + (timed ? studyDataTime(duration) : done ? '—' : '0 秒') + '</dd></div></dl>' +
        '<span class="meter" role="progressbar" aria-label="题单完成度" aria-valuenow="' + done + '" aria-valuemax="' + total +
        '"><i style="width:' + (done * 100 / total) + '%"></i></span>' +
        '<footer><button type="button" class="btn study-shelf-status" data-act="study-resume" data-index="' + index + '">' +
        (done >= total ? '回看题单' : '继续练习') + studioIcon('arrow') +
        '</button>' + (missed ? '<button class="btn" data-act="study-retry" data-index="' + index + '">重练错题 ' + missed + '</button>' : '') +
        '<button type="button" class="btn study-shelf-delete" data-act="study-delete" data-index="' + index +
        '" aria-label="删除题单：' + title + '">' + studioIcon('trash') + '删除</button></footer></article></li>');
    }
    card(study, -1);
    savedStudies.forEach(card);
    var filters = [['all','全部'], ['pending','进行中'], ['finished','已完成']];
    var controls = '<div class="shelf-filter" role="group" aria-label="筛选题单">' + filters.map(function (item) {
      return '<button data-act="study-filter" data-v="' + item[0] + '" aria-pressed="' +
        (shelfFilter === item[0]) + '">' + item[1] + '</button>';
    }).join('') + '</div>';
    return topbar('已保存题单', lists.length + ' 组', '#/') + '<main class="main study-shelf">' +
      (lists.length ? controls : '') +
      (rows.length ? '<ul class="study-shelf-list">' + rows.join('') + '</ul>' :
        '<div class="surface">' + (lists.length ? '这个分类下还没有题单。' : '还没有题单，先开始一组练习吧。') + '</div>') +
      '</main>' + navbar('home');
  }
  function renameList(list) {
    if (!validStudy(list)) return;
    var name = prompt('题单名称（最多 40 字）', list.title || '');
    if (name === null) return;
    name = name.trim();
    if (!name || Array.from(name).length > 40) { toast('请输入 1 到 40 个字'); return; }
    var previous = list.title;
    list.title = name;
    if (!writeStudies(study, savedStudies)) {
      list.title = previous;
      toast('保存失败，请检查本机存储空间。');
      return;
    }
    refreshStudy(false);
  }
  function retryMissed(list) {
    if (!validStudy(list)) return;
    var name = String(list.title || '题单').replace(/^错题重练 · /, '');
    launchStudy(missedItems(list), '错题重练 · ' + name, '#/study-lists', 'wrong');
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
  function deskIllustration() {
    // A family of tilted ellipses visualises the cross-sections of a torus.
    var lines = '';
    for (var i = 0; i < 42; i++) {
      var angle = i * Math.PI / 21;
      var x = 97 + 61 * Math.cos(angle), y = 78 + 32 * Math.sin(angle);
      lines += '<ellipse cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) +
        '" rx="26" ry="35" transform="rotate(' + Math.round(28 * Math.sin(2 * angle)) +
        ' ' + x.toFixed(1) + ' ' + y.toFixed(1) + ')"/>';
    }
    return '<svg class="hero-plot" viewBox="0 0 192 158" aria-hidden="true" focusable="false">' +
      '<g transform="rotate(-32 97 78)" fill="none" stroke-width=".85" stroke="currentColor">' + lines + '</g></svg>';
  }
  function todayHTML() {
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    var report = StudyStats.report({ from: today.getTime(), to: tomorrow.getTime(), bucket: 'day' }).kpis;
    var done = report.total, goal = sets.goal;
    return '<section class="day-plan"><header><b>今日练习</b><label>目标' +
      '<select data-act="study-goal" aria-label="每日作答目标">' + [5, 10, 15, 20, 30].map(function (n) {
        return '<option value="' + n + '"' + (n === goal ? ' selected' : '') + '>' + n + ' 次</option>';
      }).join('') + '</select></label></header>' +
      '<a href="#/stats/7" data-go="#/stats/7"><span class="day-total">已答 <b>' + done +
      '</b> 次 · ' + studyDataTime(report.durationMs) + '</span><span>学习统计 ' + studioIcon('arrow') + '</span></a>' +
      '<span class="meter" role="progressbar" aria-label="今日作答目标" aria-valuenow="' + Math.min(done, goal) +
      '" aria-valuemax="' + goal + '"><i style="width:' + Math.min(100, done * 100 / goal) + '%"></i></span></section>';
  }
  homeHTML = function () {
    var has = activeStudy(), done = has ? studyCount() : 0;
    var complete = has && done >= study.items.length;
    var randomLabel = '随机练 ' + Math.min(totalQ(), 10) + ' 题';
    var h = topbar('考研数学练习台', '') + '<main class="main dashboard">';
    h += '<section class="dash-hero">' + deskIllustration() + '<div class="hero-copy">' +
      '<h2>' + (has ? (complete ? '上次练习' : '继续练习') : '开始练习') + '</h2>';
    if (has) {
      h += '<a class="resume-tile" href="#/practice" data-go="#/practice"><b>' + esc(study.title) +
        '</b><small>已答 ' + done + ' / ' + study.items.length + ' 题 · ' +
        (complete ? '已完成' : '停在第 ' + (study.pos + 1) + ' 题') + '</small></a>';
    } else {
      h += '<p>' + P.length + ' 套试卷 · ' + totalQ().toLocaleString('en-US') + ' 道真题</p>';
    }
    h += '<div class="hero-actions">' + (has ?
      '<a class="hero-primary" href="#/practice" data-go="#/practice">' + (complete ? '回看题单' : '返回题目') + studioIcon('arrow') + '</a>' :
      buildArm(randomLabel + studioIcon('arrow'), 'studio-random', 'hero-primary')) +
      '<a class="hero-secondary" href="#/mix" data-go="#/mix">自选组卷</a></div></div></section>';
    h += todayHTML();
    h += '<div class="dash-columns"><section class="dash-panel"><h3>专项练习</h3>' +
      dashboardLink('papers','历年试卷', P.length + ' 套 · 可只练未做题','#/papers') +
      dashboardLink('tags','知识点','高数、线代、概率统计','#/tags') +
      (has ? '<button class="dash-link quick-random" data-act="studio-random"><span class="dash-icon">' + studioIcon('shuffle') +
        '</span><span class="dash-copy"><b>' + randomLabel + '</b><small>跨试卷抽题，自动去重</small></span>' + studioIcon('arrow') + '</button>' :
        dashboardLink('search','搜索题目','按题干或知识点组题','#/search')) + '</section>' +
      '<section class="dash-panel"><h3>复习与续练</h3>' +
      dashboardLink('lists','已保存题单',(savedStudies.filter(validStudy).length + (has ? 1 : 0)) + ' 组','#/study-lists') +
      dashboardLink('wrong','错题本',wrongList().length + ' 题待订正','#/wrong') +
      dashboardLink('star','我的收藏',availableFavorites().length + ' 题','#/favs');
    return h + '</section></div></main>' + navbar('home');
  };

  var mix = { track: '', subject: '', scope: 'all', count: '10' };
  var scopes = { all: '全部', pending: '未做题', wrong: '错题', favs: '收藏' };
  function mixHTML() {
    var pool = mix.subject ? secList(mix.subject).map(function (pair) {
      return { pid: P[pair[0]].id, qi: pair[1] };
    }) : allItems();
    var tracks = Object.create(null);
    P.forEach(function (paper) { tracks[paper.id] = paper.tr; });
    var eligible = pool.filter(function (it) {
      var id = studyId(it);
      if (mix.track && tracks[it.pid] !== mix.track) return false;
      if (mix.scope === 'pending') return !progress[id];
      if (mix.scope === 'wrong') return progress[id] && progress[id].r < 0;
      if (mix.scope === 'favs') return !!favSet[id];
      return true;
    });
    var items = drawRandomItems(eligible, Number(mix.count));
    ctx.list = { key: 'mix', items: items };
    ctx.title = [TRACK_NAME[mix.track], mix.subject, mix.scope === 'all' ? '' : scopes[mix.scope]].filter(Boolean).join(' · ') || '自选组卷';
    function choices(key, title, values) {
      return '<fieldset><legend>' + title + '</legend><div>' + values.map(function (v) {
        return '<button type="button" data-act="studio-mix" data-field="' + key + '" data-v="' + esc(v[0]) +
          '" aria-pressed="' + (mix[key] === v[0]) + '">' + esc(v[1]) + '</button>';
      }).join('') + '</div></fieldset>';
    }
    return topbar('自选组卷', '', '#/') + '<main class="main mix-page"><section class="surface">' +
      choices('track','试卷类型', [['','不限']].concat(TRACKS.filter(function (tr) {
        return P.some(function (p) { return p.tr === tr.k; });
      }).map(function (tr) { return [tr.k, tr.t]; }))) +
      choices('subject','科目', [['','不限']].concat(Object.keys(META.tagTree).map(function (name) { return [name, name]; }))) +
      choices('scope','练习范围', Object.keys(scopes).map(function (key) { return [key, scopes[key]]; })) +
      choices('count','题量', ['5','10','15','20'].map(function (n) { return [n, n + ' 题']; })) +
      '<div class="mix-footer"><p role="status">' + (items.length ? '符合条件 ' + eligible.length + ' 题 · 去重后随机抽取 ' +
        items.length + ' 题' : '没有符合条件的题目，请调整范围。') + '</p>' +
      '<button class="btn primary" data-act="studio-start"' + (items.length ? '' : ' disabled') +
      '>开始练习' + studioIcon('arrow') + '</button></div></section></main>' + navbar('home');
  }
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
    if (workingRoute() === '#/study-lists' || workingRoute() === '#/mix') return '#/';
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
    var currentSession = done < len ? ensureStudySession() : null;
    if (currentSession && currentSession.status === 'paused' && document.visibilityState !== 'hidden') {
      StudyDB.resumeSession(currentSession.id);
    }
    if (done < len) clockSwitch(id);
    else clockFinish();
    var h = topbar(study.title, '', null, true) + '<main class="main study-main">';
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
    if (done < len) h += buildArm('跳到下一道未答题', 'study-unanswered', 'find-unanswered');
    var start = Math.floor(pos / 24) * 24, end = Math.min(start + 24, len);
    h += '<div class="map-buttons">';
    for (var i = start; i < end; i++) {
      var r = study.results[studyId(study.items[i])], state = r ? (r.r > 0 ? '答对' : '答错') : '未作答';
      h += '<button class="map-number' + (r ? (r.r > 0 ? ' ok' : ' bad') : '') + (i === pos ? ' current' : '') + '" data-act="study-jump" data-i="' + i + '" aria-label="第 ' + (i + 1) + ' 题，' + state + '"' + (i === pos ? ' aria-current="step"' : '') + '>' + (i + 1) + '</button>';
    }
    h += '</div><p class="map-legend"><span class="ok">● 答对</span><span class="bad">● 答错</span><span>○ 未答</span></p>';
    if (len > 24) h += '<div class="map-pager">' + (start > 0 ? '<button class="btn" data-act="study-jump" data-i="' + (start - 1) + '">上一组</button>' : '') + (end < len ? '<button class="btn" data-act="study-jump" data-i="' + end + '">下一组</button>' : '') + '</div>';
    h += '</section></div>' + review + '</aside></div>';
    if (done === len) {
      var missed = missedItems(study).length;
      h += '<section class="study-finished" role="status"><div><b>本组练习完成</b> · 答对 ' + (len - missed) +
        ' / ' + len + ' 题 · 正确率 ' + studyDataPct(len - missed, len) + '</div>' +
        (missed ? '<button class="btn primary" data-act="study-retry" data-index="-1">重练本组错题 ' + missed + '</button>' : '') +
        buildArm('返回来源','up') + '</section>';
    }
    return h + '</main>' + navbar('practice');
  }
  function recordCardAnswer(card, pid, qi, key, grade) {
    var it = { pid: pid, qi: qi }, id = studyId(it), q = paperData(pid).q[qi];
    var submitted = Date.now();
    var result = StudyDB.recordAttempt({
      qid: id, source: studySource(workingRoute().indexOf('#/q/') === 0 ? qParent : workingRoute()),
      is_correct: grade > 0, submitted_at: submitted, meta: studyMeta(it),
      answer: { selected: key, correct: optionKey(q) || null, type: key ? 'choice' : 'self' }
    });
    if (!result.ok) { toast('学习记录保存失败，请重试。'); return; }
    progress[id] = { r: grade, k: key, t: submitted };
    persist();
    markCard(card, q, progress[id]);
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
    if (!study || studyCount() === study.items.length) return;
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
    if (act === 'study-filter') {
      shelfFilter = btn.getAttribute('data-v');
      route();
      return;
    }
    if (act === 'study-rename' || act === 'study-retry') {
      var index = Number(btn.getAttribute('data-index'));
      var list = index === -1 ? study : savedStudies[index];
      if (act === 'study-rename') renameList(list);
      else retryMissed(list);
      return;
    }
    if (act === 'study-resume') { resumeSavedStudy(Number(btn.getAttribute('data-index'))); return; }
    if (act === 'study-delete') { deleteSavedStudy(Number(btn.getAttribute('data-index'))); return; }
    if (act === 'studio-mix') {
      var key = btn.getAttribute('data-field');
      mix[key] = btn.getAttribute('data-v');
      refreshStudy(false);
      var selected = $('[data-field="' + key + '"][aria-pressed=true]');
      if (selected) selected.focus({ preventScroll: true });
      return;
    }
    if (act === 'studio-random') { launchStudy(drawRandomItems(allItems(), 10), '随机练习', workingRoute(), 'random'); return; }
    if (act === 'studio-start' || act === 'studio-pending') {
      if (!ctx.list) return;
      var items = ctx.list.items;
      if (act === 'studio-pending') items = items.filter(function (it) { return !progress[studyId(it)]; });
      launchStudy(items, ctx.title || '单题练习', workingRoute()); return;
    }
    if (!activeStudy()) return;
    var it = study.items[study.pos], id = studyId(it), q = paperData(it.pid).q[it.qi];
    if (act === 'study-prev' || act === 'study-next' || act === 'study-jump' || act === 'study-unanswered') {
      var p = study.pos;
      if (act === 'study-unanswered') {
        for (var step = 1; step <= study.items.length; step++) {
          p = (study.pos + step) % study.items.length;
          if (!study.results[studyId(study.items[p])]) break;
        }
      } else if (act === 'study-jump') p = Number(btn.getAttribute('data-i'));
      else p += act === 'study-next' ? 1 : -1;
      if (p >= 0 && p < study.items.length && (p !== study.pos || studyMap)) {
        clockFinish();
        study.pos = p;
        studyOpen = false;
        studyMap = false;
        SCROLL['/practice'] = 0;
        saveStudy();
        route();
      }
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
