  /* Notebook PDF layout: measure real block heights, paginate, then print fixed A4 content pages.
     The exported HTML is fully static because the Android print WebView runs without JavaScript. */
  function kmPdfCss() {
    return '@page{size:A4;margin:10mm 15mm 8mm 15mm}' +
      '*{box-sizing:border-box}' +
      'html,body{margin:0;padding:0;background:#fff;-webkit-text-size-adjust:100%;text-size-adjust:100%}' +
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
      '.qsep{height:24px;padding-top:11px}.qsep:before{display:block;content:"";border-top:1px solid #d2dcdf}' +
      '.qhead{font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;font-size:11.1pt;line-height:1.45;font-weight:700;color:#155565;break-after:avoid;margin:0}' +
      '.qhead.cont{font-weight:600;color:#475569;height:28px;font-size:10pt}' +
      '.pblk{display:block;min-width:0}' +
      '.pblk,.pblk p,.pblk div,.pblk ul,.pblk ol,.pblk li,.pblk table{margin-top:0!important;margin-bottom:0!important}' +
      '.stem{color:#0E6E7A}' +
      '.opt{display:flex;align-items:baseline;gap:2mm;color:#0E6E7A}' +
      '.opt-key{flex:none;font-weight:700;color:#0E8FA0;font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif}' +
      '.opt-body{flex:1;min-width:0}' +
      '.pblk{break-inside:avoid}.ans-label{break-after:avoid}.pdf-part{font-size:11.25pt;line-height:0}.pdf-fragment{display:block;max-height:none}' +
      '.ans-label{font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;font-size:11.2pt;line-height:1.4;color:#475569;font-weight:600}' +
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
      var q = it.q;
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
        var ans = q.pdf ? kmExportHTML(kmPdfSolution(q)) : kmPdfPunct(kmPdfCleanAnswer(kmExportHTML(q.x)));
        var label = q.pdf && q.a ? '答案  ' + esc(q.a) : '解析';
        if (!ans && !q.pdf) ans = '<p>' + esc(q.a || '未收录答案或解析.') + '</p>';
        html += '<div class="ans-body" data-q="' + i + '"><div class="ans-label">' + label + '</div>';
        kmPdfBlocks(ans).forEach(function (b) { html += '<div class="pblk">' + b.innerHTML + '</div>'; });
        html += '</div>';
      }
    });
    html += '</div>';
    return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">' +
      (rows.every(function (r) { return r.q.pdf; }) ? '' : '<style>' + kmPdfCssText() + '</style>') + '<style>' + kmPdfCss() + '</style></head><body>' + html + '</body></html>';
  }
  // Measure once, then consider only real paragraph boundaries and precomputed gaps
  // in the source. Adjacent slices are rejoined before serializing a printed page.
  function kmPdfPieces(doc) {
    var pieces = [];
    Array.from(doc.querySelectorAll('.flow > .qhead')).forEach(function (head) {
      var q = {first: pieces.length, height: 0, title: head.textContent};
      function push(node, gap, kind, start, end, full) {
        var h = node.getBoundingClientRect().height;
        if (full) h *= (end - start) / full;
        pieces.push({node:node, q:q, gap:gap, h:h, kind:kind, start:start, end:end, full:full, before:q.height});
        q.height += h + gap;
      }
      push(head, 0, 'head');
      for (var el = head.nextElementSibling; el && !el.classList.contains('qhead'); el = el.nextElementSibling) {
        if (!el.classList.contains('ans-body')) {
          push(el, 6, 'stem');
          continue;
        }
        q.answer = q.height;
        Array.from(el.children).forEach(function (block, i) {
          if (!i) { push(block, q.first + 1 === pieces.length ? 3 : 8, 'label'); return; }
          var img = block.querySelector('img.pdf-fragment[data-cuts]');
          if (!img) { push(block, 5, 'answer'); return; }
          var full = Number(img.getAttribute('height')), start = 0;
          img.dataset.cuts.split(',').map(Number).concat(full).forEach(function (end) {
            push(block, start ? 0 : 5, 'answer', start, end, full);
            start = end;
          });
        });
      }
    });
    return pieces;
  }

  function kmPdfPagePlan(items, cap) {
    // A break belongs to the item starting the next page. Never strand a heading
    // or the answer label. Reserve a little space for the continuation caption.
    var between = 24, continuation = 28, count = items.length;
    function penalty(i) {
      if (i === count || items[i].kind === 'head') return 0;
      var p = items[i], q = p.q, prev = items[i-1].kind;
      if (prev === 'head' || prev === 'label') return Infinity;
      if (p.kind !== 'answer') return q.height < cap ? Infinity : 2;
      if (q.height < cap * .48) return Infinity;
      var short = p.before - q.answer < 95 || q.height - p.before < 85;
      return (short ? 1.1 : .24) + (p.start ? .04 : 0);
    }
    var plan = [];
    plan[count] = {cost:0};
    for (var i = count - 1; i >= 0; i--) {
      if (!isFinite(penalty(i))) continue;
      var used = items[i].kind === 'head' ? 0 : continuation;
      for (var j = i; j < count; j++) {
        var item = items[j];
        used += item.h + (j === i ? 0 : item.kind === 'head' ? between : item.gap);
        if (used > cap) break;
        if (!plan[j+1]) continue;
        var spare = 1 - used / cap;
        var cost = 1 + (j+1 === count ? 0 : 2.5 * spare * spare) + penalty(j+1) + plan[j+1].cost;
        if (!plan[i] || cost < plan[i].cost) plan[i] = {cost:cost, end:j+1, used:used};
      }
    }
    var pages = [];
    for (var at = 0; at < count; at = plan[at].end) {
      if (!plan[at]) throw new Error('Oversized print block');
      pages.push({items:items.slice(at, plan[at].end), used:plan[at].used});
    }
    return pages;
  }

  function kmPdfPieceHTML(first, last) {
    var el = first.node.cloneNode(true);
    el.removeAttribute('data-q');
    if (first.full) {
      var img = el.querySelector('img');
      img.removeAttribute('data-cuts');
      if (first.start || last.end !== first.full) {
        // Crop the viewport, not the drawing. Keep Chinese text and math paths in the PDF.
        var h = last.end - first.start;
        var svg = atob(img.src.split(',')[1]).replace(/height="\d+" viewBox="([^"]+)"/, function (_, box) {
          var v = box.split(' ').map(Number), scale = v[3] / first.full;
          v[1] += first.start * scale;
          v[3] = h * scale;
          return 'height="' + h + '" viewBox="' + v.join(' ') + '"';
        });
        img.src = 'data:image/svg+xml;base64,' + btoa(svg);
        img.height = h;
      }
    }
    return el.outerHTML;
  }

  function kmPdfRenderPage(page, n) {
    var items = page.items, inAnswer = false;
    var html = '<section class="sheet ' + (n % 2 ? 'odd' : 'even') + '"><div class="pbody">';
    if (items[0].kind !== 'head') {
      html += '<div class="qhead cont">' + esc(items[0].q.title) + ' · 续</div>';
    }
    for (var i = 0; i < items.length; i++) {
      var item = items[i], answer = item.kind === 'label' || item.kind === 'answer';
      if (answer !== inAnswer) html += answer ? '<div class="ans-body">' : '</div>';
      inAnswer = answer;
      if (i && item.kind === 'head') html += '<div class="qsep"></div>';
      else if (i && item.gap) html += '<div class="sp" style="height:' + item.gap + 'px"></div>';
      while (i+1 < items.length && items[i+1].node === item.node) i++;
      html += kmPdfPieceHTML(item, items[i]);
    }
    return html + (inAnswer ? '</div>' : '') + '</div><div class="pfoot"><span class="pno">' + n + '</span></div></section>';
  }

  function kmPaginateDocument(doc) {
    var cap = 268 * 96 / 25.4 - 5;
    var pages = kmPdfPagePlan(kmPdfPieces(doc), cap);
    var html = pages.map(function (page, i) { return kmPdfRenderPage(page, i+1); }).join('');
    return '<!doctype html><html lang="zh-CN">' + doc.head.outerHTML + '<body>' + html + '</body></html>';
  }

  function kmExportPaginate(flowHtml, done, fail) {
    var frame = document.createElement('iframe');
    frame.setAttribute('scrolling', 'no');
    frame.style.cssText = 'position:fixed;left:-20000px;top:0;width:180mm;height:1200px;border:0;visibility:hidden';
    document.body.appendChild(frame);
    var finished = false, timer;
    function finish(html) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try { frame.parentNode.removeChild(frame); } catch (e) {}
      done(html);
    }
    function run() {
      if (finished) return;
      var doc = frame.contentDocument;
      if (Array.from(doc.images).some(function (img) { return !img.complete || !img.naturalWidth; })) {
        if (!fail) { finish(flowHtml); return; }
        finished = true;
        clearTimeout(timer);
        frame.remove();
        fail(new Error('有题目或解析加载失败，请重试。'));
        return;
      }
      try { finish(kmPaginateDocument(doc)); } catch (e) { finish(flowHtml); }
    }
    try {
      var doc = frame.contentDocument;
      var start = function () {
        if (finished) return;
        var fonts = doc.fonts && doc.fonts.ready ? doc.fonts.ready : Promise.resolve();
        fonts.then(run, run);
      };
      doc.open(); doc.write(flowHtml); doc.close();
      if (doc.readyState === 'complete') start(); else frame.addEventListener('load', start);
      timer = setTimeout(start, 15000);
    } catch (e) { finish(flowHtml); }
  }
  if (typeof window !== 'undefined') { window.kmPdfFlow = kmExportPdfFlow; window.kmPdfPaginate = kmExportPaginate; }
