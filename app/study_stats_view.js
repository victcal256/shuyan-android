  function studyDataPct(part, total) { return total ? Math.round(part * 100 / total) + '%' : '—'; }
  function studyDataTime(ms) {
    var seconds = Math.floor(Math.max(0, Number(ms) || 0) / 1000);
    if (seconds < 60) return seconds + ' 秒';
    var m = Math.floor(seconds / 60);
    if (m < 60) return m + ' 分 ' + (seconds % 60) + ' 秒';
    return Math.floor(m / 60) + ' 小时 ' + (m % 60) + ' 分';
  }
  function studyDataWhen(at) {
    if (!at) return '时间未知';
    var d = new Date(Number(at)), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  // Keep chart state and presentation outside the storage and reporting layers.
  var statsView = (function () {
    var statsParent = '#/me';
    function studyDataQuestion(id) {
      var it = parseQid(id);
      if (!validItem(it)) return { text: id, hash: '' };
      return { text: questionSource(paperById(it.pid).name, it.qi + 1), hash: '#/q/' + it.pid + '/' + it.qi };
    }
    var studyDataSources = { paper: '整卷', chapter: '章节', topic: '知识点', random: '随机', wrong: '错题本', favs: '收藏', search: '搜索', custom: '自定义' };
    function studyOverviewHTML() {
      var ov = StudyDB.overview();
      var h = '<div class="sec-title study-title" data-go="#/stats/7"><span>学习数据</span><span class="study-more">查看统计 ›</span></div><div class="card study-data">';
      if (!ov.total && !ov.totalMs) {
        h += '<p class="study-data-empty">暂无作答记录</p>';
      } else {
        h += '<div class="study-kpis">' +
          '<div class="study-kpi"><b>' + ov.total + '</b><span>作答次数</span><small>今日 +' + ov.todayAttempts + '</small></div>' +
          '<div class="study-kpi"><b>' + studyDataTime(ov.totalMs) + '</b><span>有效学习</span><small>今日 ' + studyDataTime(ov.todayMs) + '</small></div>' +
          '</div>';
        h += '<p class="study-data-note">覆盖 ' + ov.questions + ' 道题 · ' + ov.sessions + ' 次练习' +
          (ov.todaySessions ? ' · 今日 ' + ov.todaySessions + ' 次' : '') + '</p>';
        if (ov.recent.length) {
          h += '<div class="study-recent-title">最近作答</div>';
          ov.recent.forEach(function (a) {
            var q = studyDataQuestion(a.qid), src = studyDataSources[a.source] || a.source || '';
            h += '<div class="study-recent' + (q.hash ? ' tap' : '') + '"' + (q.hash ? ' data-go="' + q.hash + '"' : '') + '>' +
              '<span class="study-recent-mark ' + (a.ok ? 'ok' : 'bad') + '">' + (a.ok ? '✓' : '✗') + '</span>' +
              '<div class="study-recent-main"><b>' + esc(q.text) + '</b><small>' + studyDataWhen(a.at) + (src ? ' · ' + esc(src) : '') +
              (a.number > 1 ? ' · 第 ' + a.number + ' 次' : '') + (a.duration != null ? ' · ' + studyDataTime(a.duration) : '') + '</small></div>' +
              '<button class="study-del" data-act="study-del" data-id="' + esc(a.id) + '" aria-label="删除这条作答">×</button>' +
              '<span class="study-recent-arrow">›</span></div>';
          });
        }
      }
      return h + '</div>';
    }

    var statView = { period: '7', from: '', to: '', chart: 'accuracy' };

    function statOptions() {
      var period = statView.period;
      if (period === 'custom') {
        if (!statView.from || !statView.to || statView.from > statView.to) return { period: '7', bucket: 'day' };
        var days = Math.round((Date.parse(statView.to) - Date.parse(statView.from)) / 86400000) + 1;
        return { bucket: days <= 7 ? 'day' : days <= 60 ? 'week' : 'month', from: statView.from, to: statView.to };
      }
      return { period: period, bucket: period === 'all' ? 'month' : period === '30' ? 'week' : 'day' };
    }

    function statPlotHTML(selected) {
      var bars = statView.bars, accuracy = statView.chart === 'accuracy', peak = 100, suffix = accuracy ? '%' : '';
      if (!accuracy) {
        var max = Math.max.apply(null, bars.map(function (b) { return b.total; }));
        peak = Math.max(2, Math.ceil(max / 2) * 2);
      }
      var h = '<div class="stat-chart"><div class="stat-axis" aria-hidden="true"><span>' + peak + suffix +
        '</span><span>' + peak / 2 + suffix + '</span><span>0' + suffix + '</span></div>' +
        '<div class="stat-bars" role="list" aria-label="' + (accuracy ? '正确率' : '作答次数') +
        '" style="--bar-count:' + bars.length + '">';
      if (selected == null) {
        selected = bars.length - 1;
        while (selected > 0 && !bars[selected].total) selected--;
      }
      var detail = '';
      bars.forEach(function (b, i) {
        var d = new Date(b.from);
        var label = statView.bucket === 'month' ? String(d.getFullYear()).slice(2) + '/' + (d.getMonth() + 1) :
          (d.getMonth() + 1) + '/' + d.getDate();
        var value = accuracy ? (b.total ? Math.round(b.accuracy * 100) : null) : b.total;
        var display = value === null ? '—' : value + suffix;
        var description = b.key + (statView.bucket === 'day' ? '' : ' 起') + ' · ' +
          (b.total ? '作答 ' + b.total + ' 次，答对 ' + b.correct + ' 次' : '暂无作答');
        if (i === selected) detail = description;
        h += '<div class="stat-bar-col" role="listitem"><button type="button" data-act="stat-bar" aria-pressed="' +
          (i === selected) + '" aria-label="' + description + '">' +
          '<span class="stat-bar-track"><span' + (value ? ' class="filled"' : '') + ' style="--bar-height:' + (value || 0) * 100 / peak + '%"><b>' +
          display + '</b></span></span><small>' + label + '</small></button></div>';
      });
      return h + '</div></div><p class="stat-detail" aria-live="polite">' + detail + '</p>';
    }

    function switchStatChart(button) {
      var chart = button.dataset.v;
      if (chart === statView.chart) return;
      statView.chart = chart;
      $('.stat-chart-switch [aria-pressed=true]').setAttribute('aria-pressed', 'false');
      button.setAttribute('aria-pressed', 'true');
      var plot = $('.stat-plot');
      if (!plot) return;
      // Only the metric changes. Keep the user's selected period and horizontal position.
      var bars = $('.stat-bars', plot), left = bars.scrollLeft;
      var selected = Array.from(bars.querySelectorAll('button')).findIndex(function (b) {
        return b.getAttribute('aria-pressed') === 'true';
      });
      plot.innerHTML = statPlotHTML(selected);
      $('.stat-bars', plot).scrollLeft = left;
      $('.stat-bars', plot).classList.add('chart-enter');
    }

    function studyStatsHTML(period, previous) {
      if (!/^\/stats(?:\/|$)/.test(previous)) {
        statView.chart = 'accuracy';
        statsParent = previous === '/' || previous === '/home' ? '#/' : '#/me';
      }
      var labels = [['7', '近 7 天'], ['30', '近 30 天'], ['all', '全部'], ['custom', '自定义']];
      if (labels.some(function (p) { return p[0] === period; })) statView.period = period;
      period = statView.period;
      var opts = statOptions(), report = StudyStats.report(opts), k = report.kpis;
      var h = topbar('学习统计', '', statsParent) + '<main class="main stat-page">';
      h += '<div class="stat-range"><div class="stat-seg stat-period" role="group" aria-label="统计范围">' + labels.map(function (p) {
        var selected = p[0] === period;
        return '<button type="button" data-act="stat-period" data-v="' + p[0] + '" aria-pressed="' + selected +
          '"' + (selected ? ' class="on"' : '') + '>' + p[1] + '</button>';
      }).join('') + '</div><button type="button" class="btn stat-export" data-act="stat-csv">导出 CSV</button></div>';
      if (period === 'custom') {
        h += '<div class="stat-dates"><label>开始日期<input type="date" data-act="stat-from" value="' + esc(statView.from) + '"></label>' +
          '<label>结束日期<input type="date" data-act="stat-to" value="' + esc(statView.to) + '"></label></div>';
        if (!opts.from) h += '<p class="stat-note">' + (statView.from && statView.to ?
          '开始日期晚于结束日期。当前显示近 7 天。' : '请选择起止日期。当前显示近 7 天。') + '</p>';
      }

      var metrics = [
        ['target', '正确率', studyDataPct(k.correct, k.total), k.total ? '答对 ' + k.correct + ' / ' + k.total + ' 次' : '暂无作答'],
        ['papers', '已练题目', k.questions + ' 题', '按题目去重'],
        ['time', '有效学习', studyDataTime(k.durationMs), '累计练习时长']
      ];
      h += '<div class="stat-grid">' + metrics.map(function (m) {
        return '<div class="stat-kpi"><span class="i">' + studioIcon(m[0]) + '</span><div><span>' + m[1] +
          '</span><b>' + m[2] + '</b><small>' + m[3] + '</small></div></div>';
      }).join('') + '</div>';

      var step = { day: '按日', week: '按周', month: '按月' }[report.bucket];
      h += '<section class="stat-block"><header class="stat-heading"><span class="i">' + studioIcon('chart') +
        '</span><div><h2>练习趋势</h2><p>' + step + '统计</p></div></header>' +
        '<div class="stat-chart-switch" role="group" aria-label="趋势指标">' + [['accuracy', '正确率'], ['count', '作答次数']].map(function (m) {
          var selected = statView.chart === m[0];
          return '<button type="button" data-act="stat-chart" data-v="' + m[0] + '" aria-pressed="' + selected +
            '">' + m[1] + '</button>';
        }).join('') + '</div>';
      statView.bucket = report.bucket;
      statView.bars = report.buckets.slice(-12);
      if (k.total) {
        h += '<div class="stat-plot">' + statPlotHTML() + '</div>';
        if (statView.bars.length < report.buckets.length) h += '<p class="stat-note">图中显示最近 12 个时段。</p>';
      } else h += '<p class="stat-empty">这段时间还没有作答。</p>';
      h += '</section>';
      var subjects = Object.keys(report.subjects).sort(function (a, b) { return report.subjects[b] - report.subjects[a]; });
      if (subjects.length) {
        h += '<section class="stat-block subject-review"><h2>练习分布</h2>';
        subjects.forEach(function (subject) {
          var count = report.subjects[subject];
          var link = META.tagTree[subject] ? '#/sec/' + encodeURIComponent(subject) : '';
          var row = '<b>' + esc(TRACK_NAME[subject] || subject) + '</b><span class="meter"><i style="width:' +
            count * 100 / k.questions + '%"></i></span><span>' + count + ' 题</span>';
          h += link ? '<a href="' + link + '" data-go="' + link + '">' + row + studioIcon('arrow') + '</a>' : '<div>' + row + '</div>';
        });
        h += '</section>';
      }
      if (report.unknown.legacy || report.unknown.missingSubmittedAt) {
        h += '<p class="stat-note">统计范围按正式作答的提交日期计算。早期记录和无提交时间的记录未纳入。</p>';
      }
      return h + '</main>' + navbar('me');
    }

    function deleteRecent(del) {
      var aid = del.getAttribute('data-id') || '';
      if (!aid || !confirm('删除这条作答记录？题单和做题进度会保留。')) return;
      var dr = StudyDB.deleteAttempt(aid);
      if (!dr.ok) { toast('删除失败：' + (dr.error || '未知错误')); return; }
      toast('已删除这条作答。');
      route();
    }
    function changeDate(field, value) {
      statView.period = 'custom';
      statView[field] = value;
      route();
    }
    function handleAction(act, btn) {
      if (act === 'stat-period') {
        var np = btn.getAttribute('data-v') || '7';
        statView.period = np;
        if (np !== 'custom') { statView.from = ''; statView.to = ''; }
        var target = '#/stats/' + np;
        if (location.hash !== target) location.hash = target; else route();
        return;
      }
      if (act === 'stat-chart') { switchStatChart(btn); return; }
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
    }
    return { overview: studyOverviewHTML, render: studyStatsHTML, parent: function () { return statsParent; },
      handleAction: handleAction, changeDate: changeDate, deleteRecent: deleteRecent };
  })();
