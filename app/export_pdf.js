  /* Notebook PDF layout: measure real block heights, paginate, then print fixed A4 content pages.
     The exported HTML is fully static because the Android print WebView runs without JavaScript. */
  var KM_PDF_MM = 96 / 25.4, KM_PDF_PT = 96 / 72;
  var KM_PDF = { contentW: 180, contentH: 268, gap: 3.8, headGap: 4, stemAnsGap: 10, labelGap: 4, qGap: 20 };
  function kmPdfCss() {
    return '@page{size:A4;margin:10mm 15mm 8mm 15mm}' +
      '*{box-sizing:border-box}' +
      'html,body{margin:0;padding:0;background:#fff}' +
      'body{color:#334155;font:10.2pt/14pt "KM Serif","Noto Serif CJK SC","Noto Serif SC","Source Han Serif SC","Source Han Serif CN","Songti SC",STSong,STZhongsong,"SimSun",Georgia,serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}' +
      '.flow{width:180mm;margin:0;padding:0}' +
      '.sheet{position:relative;width:180mm;height:275mm;break-after:page;page-break-after:always}' +
      '.sheet:last-child{break-after:auto;page-break-after:auto}' +
      '.pbody{position:absolute;left:0;top:0;width:180mm;height:268mm;overflow:hidden}' +
      '.pfoot{position:absolute;left:0;right:0;bottom:0;height:7mm;display:flex;align-items:flex-end;font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;color:#6B807D}' +
      '.pfoot .pno{font-size:10pt;line-height:1;font-weight:600;color:#334155;font-variant-numeric:tabular-nums;letter-spacing:.02em}' +
      '.sheet.odd .pfoot{justify-content:flex-end}' +
      '.sheet.even .pfoot{justify-content:flex-start}' +
      '.sp{width:100%;overflow:hidden;font-size:0;line-height:0}' +
      '.qsep{height:0;border-top:.7pt solid #DDE6E3}' +
      '.qhead{font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;font-size:11.1pt;line-height:1.45;font-weight:700;color:#0E8FA0;padding-left:5.5pt;border-left:3pt solid #0E8FA0;margin:0}' +
      '.qhead.cont{font-weight:600;color:#475569;border-left-color:#CBD5E1}' +
      '.pblk{display:block;min-width:0}' +
      '.pblk,.pblk p,.pblk div,.pblk ul,.pblk ol,.pblk li,.pblk table{margin-top:0!important;margin-bottom:0!important}' +
      '.stem{color:#0E6E7A}' +
      '.opt{display:flex;align-items:baseline;gap:2mm;color:#0E6E7A}' +
      '.opt-key{flex:none;font-weight:700;color:#0E8FA0;font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif}' +
      '.opt-body{flex:1;min-width:0}' +
      '.ans-body{border-left:1.3pt solid #CBD5E1;padding-left:6pt}' +
      '.ans-label,.ans-cont{font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;font-size:11.2pt;line-height:1.4;color:#475569;font-weight:600}' +
      '.ans-cont{font-weight:500}' +
      '.ans-body .pblk{color:#334155}' +

      'p{margin:0}' +
      'img{max-width:100%!important;max-height:200mm;height:auto!important;object-fit:contain}' +
      '.katex-display{margin:0!important;max-width:100%;overflow-wrap:normal}' +
      '.katex{font-size:1em}' +
      '.fx-cases{display:inline-block;vertical-align:middle;margin:0 .08em;line-height:1.5}' +
      '.fx-rows{display:inline-table;border-collapse:collapse;vertical-align:middle;text-align:left}' +
      '.fx-row{display:table-row}' +
      '.fx-cell{display:table-cell;white-space:nowrap;vertical-align:middle;padding:1px 0}' +
      '.fx-cell+.fx-cell{padding-left:1em}' +
      'table{max-width:100%;border-collapse:collapse}';
  }
  function kmPdfIsBlock(el) {
    return /^(P|DIV|SECTION|ARTICLE|TABLE|UL|OL|LI|BLOCKQUOTE|PRE|H[1-6]|FIGURE|HR)$/.test(el.tagName);
  }
  function kmPdfBlocks(html) {
    var host = document.createElement('div');
    host.innerHTML = html || '';
    var blocks = [], run = null;
    function flush() {
      if (!run) return;
      var d = document.createElement('div');
      d.className = 'pblk';
      while (run.firstChild) d.appendChild(run.firstChild);
      if (d.textContent.replace(/\s+/g, '') || d.querySelector('img,svg,.katex')) blocks.push(d);
      run = null;
    }
    function addBlock(node) {
      if (node.nodeType === 1 && /^(DIV|SECTION|ARTICLE)$/.test(node.tagName)) {
        var kids = Array.prototype.filter.call(node.children, function (c) { return kmPdfIsBlock(c); });
        if (kids.length && kids.length === node.children.length) { kids.forEach(addBlock); return; }
      }
      var d = document.createElement('div');
      d.className = 'pblk';
      d.appendChild(node);
      if (d.textContent.replace(/\s+/g, '') || d.querySelector('img,svg,.katex')) blocks.push(d);
    }
    Array.prototype.slice.call(host.childNodes).forEach(function (node) {
      if (node.nodeType === 1 && kmPdfIsBlock(node)) {
        flush();
        addBlock(node);
      } else {
        if (!run) run = document.createElement('div');
        run.appendChild(node);
      }
    });
    flush();
    return blocks;
  }
  function kmPdfCssText() {
    var styles = document.querySelectorAll('head style');
    var katex = styles[0] ? styles[0].textContent : '';
    var app = styles[1] ? styles[1].textContent : '';
    var end = app.indexOf('*{box-sizing');
    return katex + (end > 0 ? app.slice(0, end) : '');
  }
  function kmPdfCleanAnswer(html) {
    var host = document.createElement('div');
    host.innerHTML = html || '';
    Array.prototype.slice.call(host.querySelectorAll('.explanation,.analysis,.answer-body,.ans-content,.pblk,.td-max-width-on-larger-screens')).forEach(function (el) {
      while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
      el.parentNode.removeChild(el);
    });
    Array.prototype.slice.call(host.querySelectorAll('strong,b,span,em')).forEach(function (el) {
      if (/^(?:参考答案|正确答案)[:：]\s*\S+$/.test((el.textContent || '').replace(/\s+/g, ''))) {
        el.parentNode.removeChild(el);
      }
    });
    var blocks = host.querySelectorAll('p,div,h1,h2,h3,h4,h5,h6,section,article,li');
    Array.prototype.slice.call(blocks).forEach(function (el) {
      if (el.querySelector('p,div,h1,h2,h3,h4,h5,h6,section,article,li')) return;
      var t = (el.textContent || '').replace(/\s+/g, '');
      if (/^(?:答案与解析|答案|解析|【解析】|【答案】.*|参考答案[:：].*|正确答案[:：].*)$/.test(t)) {
        el.parentNode.removeChild(el);
      }
    });
    var walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, null, false), node, k;
    while ((node = walker.nextNode())) {
      for (k = 0; k < 4; k++) {
        node.nodeValue = node.nodeValue
          .replace(/^\s*(?:【解析】|【答案】)\s*/, '')
          .replace(/^\s*(?:参考答案|正确答案)[:：]\s*[A-Za-z0-9.]+\s*/, '');
      }
    }
    function emptyInline(el) {
      return !(el.textContent || '').replace(/\s+/g, '') && !el.querySelector('img,svg,.katex');
    }
    Array.prototype.slice.call(host.querySelectorAll('strong,b,em')).forEach(function (el) {
      if (emptyInline(el)) el.parentNode.removeChild(el);
    });
    Array.prototype.slice.call(host.querySelectorAll('p,div,li')).forEach(function (el) {
      while (el.firstChild) {
        var c = el.firstChild;
        if (c.nodeName === 'BR') { el.removeChild(c); continue; }
        if (c.nodeType === 1 && emptyInline(c)) { el.removeChild(c); continue; }
        break;
      }
    });
    return host.innerHTML;
  }
  function kmPdfPunct(html) {
    var host = document.createElement('div');
    host.innerHTML = html || '';
    var walker = document.createTreeWalker(host, NodeFilter.SHOW_TEXT, null, false), node;
    while ((node = walker.nextNode())) {
      node.nodeValue = node.nodeValue
        .replace(/[。，、；：？！]/g, function (c) {
          return { '。': '. ', '，': ', ', '、': ', ', '；': '; ', '：': ': ', '？': '? ', '！': '! ' }[c];
        })
        .replace(/（/g, '(')
        .replace(/）/g, ')')
        .replace(/【/g, '[')
        .replace(/】/g, ']')
        .replace(/[“”]/g, '"')
        .replace(/[‘’]/g, "'")
        .replace(/——/g, '-')
        .replace(/……/g, '...')
        .replace(/\s+([,.;:!?)\]])/g, '$1')
        .replace(/\(\s+/g, '(');
    }
    return host.innerHTML;
  }
  function kmExportPdfFlow(title, rows, part) {
    var html = '<div class="flow" data-title="' + esc(title) + '">';
    rows.forEach(function (it, i) {
      var q = it.q, answer = q.pdf ? kmPdfPunct(kmExportHTML(q.x.replace(/参考答案：([A-D])/, '$1'))) : kmPdfPunct(kmPdfCleanAnswer(kmExportHTML(q.x)));
      html += '<div class="qhead" data-q="' + i + '">' + (i + 1) + '. ' + esc(it.label) + '</div>';
      if (part !== 'answers') {
        kmPdfBlocks(kmPdfPunct(kmExportHTML(q.h, '未收录题干'))).forEach(function (b) {
          html += '<div class="' + b.className + ' stem" data-q="' + i + '">' + b.innerHTML + '</div>';
        });
        (q.pdf ? [] : q.o || []).forEach(function (o) {
          html += '<div class="pblk opt" data-q="' + i + '"><b class="opt-key">' + esc(o.k) + '.</b><div class="opt-body">' + kmPdfPunct(kmExportHTML(o.h)) + '</div></div>';
        });
      }
      if (part !== 'questions') {
        html += '<div class="ans-body" data-q="' + i + '"><div class="ans-label">解析</div>';
        var ans = answer || (q.a ? kmPdfPunct('<p>' + esc(q.a) + '</p>') : '<p>未收录答案或解析.</p>');
        kmPdfBlocks(ans).forEach(function (b) { html += '<div class="pblk">' + b.innerHTML + '</div>'; });
        html += '</div>';
      }
    });
    html += '</div>';
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      '<style>' + kmPdfCssText() + '</style><style>' + kmPdfCss() + '</style></head><body>' + html + '</body></html>';
  }
  function kmPdfMeasure(el) {
    return el.getBoundingClientRect().height;
  }
  function kmPdfNodeHTML(doc, node) {
    var box = doc.createElement('div');
    box.appendChild(node.cloneNode(true));
    return box.innerHTML;
  }
  function kmPdfGapHTML(pt) {
    return pt > 0 ? '<div class="sp" style="height:' + (Math.round(pt * 100) / 100) + 'px"></div>' : '';
  }
  function kmPdfRenderPage(doc, title, page, total, index) {
    var html = '<section class="sheet ' + (index % 2 === 0 ? 'odd' : 'even') + '"><div class="pbody">';
    page.groups.forEach(function (g) {
      html += kmPdfGapHTML(g.gap);
      if (g.kind === 'sep') {
        html += '<div class="qsep"></div>';
      } else if (g.kind === 'ans') {
        html += '<div class="ans-body">';
        g.nodes.forEach(function (n) {
          html += kmPdfGapHTML(n.gap);
          html += '<div class="pblk' + (n.cont ? ' ans-cont' : '') + '">' + kmPdfNodeHTML(doc, n.node) + '</div>';
        });
        html += '</div>';
      } else {
        g.nodes.forEach(function (n) {
          html += kmPdfGapHTML(n.gap);
          html += kmPdfNodeHTML(doc, n.node);
        });
      }
    });
    return html + '</div><div class="pfoot"><span class="pno">' + (index + 1) + '</span></div></section>';
  }
  function kmPaginateDocument(doc) {
    var flow = doc.querySelector('.flow');
    if (!flow) throw new Error('missing flow');
    var CAP = KM_PDF.contentH * KM_PDF_MM, PT = KM_PDF_PT;
    var qs = [], list = [];
    Array.prototype.forEach.call(flow.children, function (el) {
      var i = Number(el.getAttribute('data-q'));
      var q = qs[i];
      if (!q) q = qs[i] = { i: i, stem: [], opts: [], blocks: [] };
      if (el.classList.contains('qhead')) q.head = el;
      else if (el.classList.contains('ans-body')) {
        Array.prototype.slice.call(el.children).forEach(function (c) {
          if (c.classList.contains('ans-label')) q.label = c; else q.blocks.push(c);
        });
      } else if (el.classList.contains('opt')) q.opts.push(el);
      else q.stem.push(el);
    });
    qs.forEach(function (q) {
      if (!q.head) return;
      q.headH = kmPdfMeasure(q.head);
      q.seq = q.stem.map(function (el) { return { node: el, h: kmPdfMeasure(el) }; })
        .concat(q.opts.map(function (el) { return { node: el, h: kmPdfMeasure(el) }; }));
      q.stemH = q.headH;
      q.seq.forEach(function (it, i) { q.stemH += (i === 0 ? KM_PDF.headGap : KM_PDF.gap) * PT + it.h; });
      q.labelH = q.label ? kmPdfMeasure(q.label) : 0;
      q.ansItems = q.blocks.map(function (el) { return { node: el, h: kmPdfMeasure(el) }; });
      q.ansTextH = q.ansItems.reduce(function (s, it) { return s + it.h; }, 0);
      q.ansH = q.label ? KM_PDF.stemAnsGap * PT + q.labelH : 0;
      q.ansItems.forEach(function (it, i) { q.ansH += (i === 0 ? KM_PDF.labelGap : KM_PDF.gap) * PT + it.h; });
      list.push(q);
    });
    var pages = [], page = null;
    function newPage() {
      page = { groups: [], used: 0 };
      pages.push(page);
      return page;
    }
    function addGroup(kind, gap, nodes) {
      var total = gap;
      nodes.forEach(function (n) { total += n.gap + n.h; });
      page.used += total;
      page.groups.push({ kind: kind, gap: gap, nodes: nodes });
      return total;
    }
    function qsepNode() {
      var d = doc.createElement('div');
      d.className = 'qsep';
      return d;
    }
    function contHead(q) {
      var d = q.head.cloneNode(true);
      d.className = 'qhead cont';
      d.textContent = '第 ' + (q.i + 1) + ' 题 题干·续';
      return d;
    }
    function placeHead(q, gap) {
      addGroup('stem', gap, [{ gap: 0, node: q.head, h: q.headH }]);
    }
    function flowStem(q) {
      q.seq.forEach(function (it, i) {
        var extra = (i === 0 ? KM_PDF.headGap : KM_PDF.gap) * PT;
        if (page.used > 0 && page.used + extra + it.h > CAP + 0.5) {
          newPage();
          addGroup('stem', 0, [{ gap: 0, node: contHead(q), h: q.headH }]);
          extra = 0;
        }
        addGroup('stem', extra, [{ gap: 0, node: it.node, h: it.h }]);
      });
    }
    function answerFit(q, avail) {
      var k = 0, used = 0;
      while (k < q.ansItems.length) {
        var add = (k === 0 ? KM_PDF.labelGap : KM_PDF.gap) * PT + q.ansItems[k].h;
        if (used + add > avail + 0.5) break;
        used += add; k++;
      }
      return { k: k, h: used };
    }
    function placeAnswer(q) {
      var outer = KM_PDF.stemAnsGap * PT;
      if (page.used === 0) {
        if (q.ansH <= CAP + 0.5) {
          addGroup('ans', 0, [{ gap: 0, node: q.label, h: q.labelH }].concat(
            q.ansItems.map(function (it, i) { return { gap: (i === 0 ? KM_PDF.labelGap : KM_PDF.gap) * PT, node: it.node, h: it.h }; })));
        } else flowAnswer(q, 0);
        return;
      }
      if (page.used + outer + q.ansH <= CAP + 0.5) {
        addGroup('ans', outer, [{ gap: 0, node: q.label, h: q.labelH }].concat(
          q.ansItems.map(function (it, i) { return { gap: (i === 0 ? KM_PDF.labelGap : KM_PDF.gap) * PT, node: it.node, h: it.h }; })));
        return;
      }
      var avail = CAP - page.used - outer - q.labelH - KM_PDF.labelGap * PT;
      var fit = answerFit(q, avail);
      var k = fit.k, used = fit.h;
      var carry = q.ansH - (outer + q.labelH + used);
      if (k >= 1 && used >= q.ansTextH * 0.3 - 0.5) {
        addGroup('ans', outer, [{ gap: 0, node: q.label, h: q.labelH }].concat(
          q.ansItems.slice(0, k).map(function (it, i) { return { gap: (i === 0 ? KM_PDF.labelGap : KM_PDF.gap) * PT, node: it.node, h: it.h }; })));
        splits.push({ i: q.i, split: true, fit: k, carry: carry, ansH: q.ansH });
        newPage();
        flowAnswer(q, k);
        return;
      }
      splits.push({ i: q.i, split: false, fit: k, carry: carry, ansH: q.ansH });
      newPage();
      flowAnswer(q, 0, true);
    }
    function flowAnswer(q, start, numbered) {
      var at = start, outer = 0;
      while (at < q.ansItems.length) {
        outer = page.used > 0 ? KM_PDF.stemAnsGap * PT : 0;
        var cont = at > 0;
        var firstGap = (cont ? KM_PDF.gap : KM_PDF.labelGap) * PT;
        if (page.used > 0 && page.used + outer + q.labelH + firstGap + q.ansItems[at].h > CAP + 0.5) {
          newPage();
          outer = 0;
        }
        var label = cont ? q.label.cloneNode(true) : q.label;
        if (cont) { label.className = 'ans-label ans-cont'; label.textContent = '第 ' + (q.i + 1) + ' 题 解析·续'; }
        else if (numbered) { label = q.label.cloneNode(true); label.className = 'ans-label ans-cont'; label.textContent = '第 ' + (q.i + 1) + ' 题 解析'; }
        var nodes = [{ gap: 0, node: label, h: q.labelH, cont: cont }];
        var total = q.labelH, placed = 0;
        while (at < q.ansItems.length) {
          var g = (placed === 0 ? (cont ? KM_PDF.gap : KM_PDF.labelGap) : KM_PDF.gap) * PT;
          if (placed > 0 && page.used + outer + total + g + q.ansItems[at].h > CAP + 0.5) break;
          total += g + q.ansItems[at].h;
          nodes.push({ gap: g, node: q.ansItems[at].node, h: q.ansItems[at].h });
          placed++; at++;
        }
        if (!placed) {
          total += q.ansItems[at].h;
          nodes.push({ gap: 0, node: q.ansItems[at].node, h: q.ansItems[at].h });
          at++;
        }
        addGroup('ans', outer, nodes);
        if (at < q.ansItems.length) { newPage(); outer = 0; }
      }
    }
    var splits = [];
    newPage();
    list.forEach(function (q) {
      var gap = page.used > 0 ? KM_PDF.qGap * PT : 0;
      if (page.used > 0) {
        var availForAnswer = CAP - (page.used + gap + q.stemH + KM_PDF.stemAnsGap * PT + q.labelH + KM_PDF.labelGap * PT);
        var room = q.label ? answerFit(q, availForAnswer) : { h: 0 };
        if (q.label && room.h < q.ansTextH * 0.3 - 0.5) { newPage(); gap = 0; }
        else if (page.used + gap + q.stemH > CAP + 0.5) { newPage(); gap = 0; }
      }
      if (gap) {
        addGroup('sep', 10 * PT, [{ gap: 0, node: qsepNode(), h: 0.7 * PT }]);
        placeHead(q, 9.3 * PT);
      } else {
        placeHead(q, 0);
      }
      if (q.stemH > CAP + 0.5) flowStem(q);
      else {
        q.seq.forEach(function (it, i) {
          addGroup('stem', (i === 0 ? (gap || q.seq.length ? KM_PDF.headGap : 0) : KM_PDF.gap) * PT, [{ gap: 0, node: it.node, h: it.h }]);
        });
      }
      if (q.label) placeAnswer(q);
    });
    var title = flow.getAttribute('data-title') || '错题本';
    var total = pages.length;
    var out = '';
    pages.forEach(function (pg, i) { out += kmPdfRenderPage(doc, title, pg, total, i); });
    if (typeof window !== 'undefined') window.__kmPdfDebug = { pages: total, splits: splits, cap: CAP, heights: list, used: pages.map(function (p) { return p.used; }), groups: pages.map(function (p) { return p.groups.map(function (g) { return { k: g.kind, gap: g.gap, total: g.nodes.reduce(function (s, n) { return s + n.gap + n.h; }, g.gap) }; }); }) };
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      Array.prototype.map.call(doc.head.querySelectorAll('style'), function (s) { return s.outerHTML; }).join('') +
      '</head><body>' + out + '</body></html>';
  }
  function kmExportPaginate(flowHtml, done) {
    var frame = document.createElement('iframe');
    frame.setAttribute('scrolling', 'no');
    frame.style.cssText = 'position:fixed;left:-20000px;top:0;width:180mm;height:1200px;border:0;visibility:hidden';
    document.body.appendChild(frame);
    var finished = false;
    function finish(html) {
      if (finished) return;
      finished = true;
      try { frame.parentNode.removeChild(frame); } catch (e) {}
      done(html);
    }
    function run() {
      try {
        var doc = frame.contentDocument;
        var images = Array.prototype.slice.call(doc.images);
        var pending = images.filter(function (img) { return !img.complete; });
        if (!pending.length) { finish(kmPaginateDocument(doc)); return; }
        var left = pending.length, timer = setTimeout(go, 1200);
        function one() { if (--left <= 0) { clearTimeout(timer); go(); } }
        function go() { try { finish(kmPaginateDocument(doc)); } catch (e) { finish(flowHtml); } }
        pending.forEach(function (img) { img.addEventListener('load', one); img.addEventListener('error', one); });
      } catch (e) { finish(flowHtml); }
    }
    try {
      var doc = frame.contentDocument;
      doc.open(); doc.write(flowHtml); doc.close();
      var start = function () {
        var fonts = doc.fonts && doc.fonts.ready ? doc.fonts.ready : Promise.resolve();
        fonts.then(function () { setTimeout(run, 40); }, function () { run(); });
      };
      if (doc.readyState === 'complete') start(); else frame.addEventListener('load', start);
      setTimeout(function () { if (!finished) start(); }, 1500);
    } catch (e) { finish(flowHtml); }
  }
  if (typeof window !== 'undefined') { window.kmPdfFlow = kmExportPdfFlow; window.kmPdfPaginate = kmExportPaginate; }
