  // Translate the packaged presentation HTML into compact maths text; never send HTML.
  var aiMath = (function () {
    var imageRx = /^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
    function all(nodes) { return Array.prototype.slice.call(nodes || []); }
    function has(n, name) { return !!(n && n.classList && n.classList.contains(name)); }
    function find(n, name) { return n.getElementsByClassName(name)[0] || null; }
    function compact(s) { return s.replace(/[\u200b\u200c\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim(); }
    function mathChildren(node, ignore) {
      return all(node.childNodes).filter(function (c) { return !ignore || !ignore(c); }).map(mathNode).join('');
    }
    function vertical(node) {
      var v = find(node, 'vlist');
      return all(v && v.children).filter(function (x) { return !!(x.firstElementChild && has(x.firstElementChild, 'pstrut')); });
    }
    function shift(node) {
      return (parseFloat(node.style.top) || 0) + (parseFloat(node.firstElementChild.style.height) || 0);
    }
    function mathNode(node) {
      if (node.nodeType === 3) return node.nodeValue.replace(/[\u200b\ufeff\r\n]/g, '');
      if (node.nodeType !== 1) return '';
      if (['strut','pstrut','vlist-s','mspace','frac-line','svg-align'].some(function (k) {return has(node,k);}) && !has(node,'sqrt')) return '';
      if (node.localName === 'svg' || node.localName === 'math') return '';
      if (has(node, 'mfrac')) {
        var f = vertical(node).filter(function (x) {return !all(x.children).some(function(c){return has(c,'frac-line');});}).map(function (x) {return compact(mathChildren(x));});
        if (f.length === 2) return '\\frac{' + f[1] + '}{' + f[0] + '}';
      }
      if (has(node, 'msupsub')) {
        var script = vertical(node).map(function (x) { return { y:shift(x),text:compact(mathChildren(x)) }; });
        if (script.length > 1) script.sort(function (a,b) { return b.y - a.y; });
        return script.map(function (x,i) { return ((script.length > 1 ? i === 0 : x.y > .015) ? '_' : '^') + '{' + x.text + '}'; }).join('');
      }
      if (has(node, 'op-limits')) {
        var rows = vertical(node), middle = -1;
        rows.forEach(function (r,i) { if (all(r.children).some(function(c){return has(c,'mop') || has(c,'op-symbol') || !!c.querySelector('.op-symbol') || /^(?:lim|liminf|limsup|min|max|inf|sup|\\(?:lim|liminf|limsup|min|max|inf|sup))$/.test(compact(c.textContent));})) middle = i; });
        if (middle >= 0) {
          var op = compact(mathChildren(rows[middle]));
          rows.forEach(function(r,i){ if (i !== middle) op += (i < middle ? '_' : '^')+'{'+compact(mathChildren(r))+'}'; });
          return op;
        }
      }
      if (has(node, 'sqrt')) {
        var root = node.querySelector('.root'), value = vertical(node).map(function (x) {return compact(mathChildren(x));}).filter(Boolean);
        if (root) {
          var idx = compact(mathChildren(root));
          value = value.filter(function(x){return x!==idx;});
          var values = all(node.children).filter(function(x){return x!==root;});
          if (values.length) {
            var r = vertical(values[0]).map(function(x){return compact(mathChildren(x));}).filter(Boolean);
            if (r.length) value = r;
          }
          if (value.length) return '\\sqrt[' + idx + ']{' + value[0] + '}';
        } else if (value.length) return '\\sqrt{' + value[0] + '}';
      }
      if (has(node, 'mtable')) {
        var columns = all(node.children).filter(function(c){return /\bcol-align-/.test(c.className);}).map(function (col) {
          return vertical(col).sort(function(a,b){return shift(a)-shift(b);}).map(function(x){return compact(mathChildren(x));});
        });
        var count = columns.reduce(function(a,c){return Math.max(a,c.length);},0), matrix = [];
        for (var i=0;i<count;i++) matrix.push(columns.map(function(c){return c[i] || '';}).join(' & '));
        if (matrix.length) return '\\begin{matrix}' + matrix.join(' \\\\ ') + '\\end{matrix}';
      }
      if (has(node, 'fx-rows')) {
        var data = all(node.querySelectorAll('.fx-row')).map(function(r){return all(r.children).map(function(c){return compact(mathChildren(c));}).join(' & ');});
        if (data.length) return '\\begin{matrix}' + data.join(' \\\\ ') + '\\end{matrix}';
      }
      if (has(node,'accent')) {
        var accent = node.querySelector('.accent-body');
        var val = vertical(node).filter(function(r){return !(accent && r.contains(accent));}).map(function(r){return compact(mathChildren(r));}).filter(Boolean);
        if (val.length) {
          var s = accent && (accent.textContent || '') || '';
          var command = accent && find(accent, 'vec') ? 'vec' : /[ˆ^]/.test(s) ? 'hat' : /[~˜]/.test(s) ? 'tilde' : /[¨]/.test(s) ? 'ddot' : /[˙]/.test(s) ? 'dot' : '';
          if (command) return '\\' + command + '{' + val[0] + '}';
        }
      }
      if (has(node,'overline') || has(node,'underline')) {
        var content = vertical(node).map(function(r){return compact(mathChildren(r));}).filter(Boolean);
        if (content.length) return '\\' + (has(node,'overline')?'overline':'underline') + '{' + content[0] + '}';
      }
      return mathChildren(node);
    }
    function formula(n) {
      var exact = n.querySelector('annotation[encoding="application/x-tex"]');
      return exact ? compact(exact.textContent) : compact(mathNode(find(n, 'katex-html') || n));
    }
    function fragmentText(html, figures, allowImages) {
      var template = document.createElement('template');
      template.innerHTML = html || '';
      function walk(n) {
        if (n.nodeType === 3) return n.nodeValue;
        if (n.nodeType !== 1 && n.nodeType !== 11) return '';
        if (has(n,'katex')) return ' $' + formula(n) + '$ ';
        var name = n.localName || '';
        if (/^(script|style|iframe|object|noscript)$/i.test(name)) return '';
        if (name === 'br') return '\n';
        if (name === 'img') {
          figures.found++;
          var img = n.getAttribute('src') || '', index = figures.images.indexOf(img);
          if (allowImages && index >= 0) return ' [配图 ' + (index+1) + '] ';
          if (allowImages && figures.images.length < 3 && img.length < 450000 && figures.size + img.length < 800000 && imageRx.test(img)) {
            figures.images.push(img); figures.size += img.length;
            return ' [配图 ' + figures.images.length + '] ';
          }
          figures.skipped++;
          return ' [题库配图未随请求提供] ';
        }
        if (name === 'svg' || name === 'canvas') { figures.found++; figures.skipped++; return ' [题库配图未随请求提供] '; }
        var nested = all(n.childNodes).map(walk).join('');
        return /^(p|div|li|tr|section|figure|blockquote|h[1-6])$/.test(name) ? '\n' + nested + '\n' : nested;
      }
      return walk(template.content || template).replace(/[\u200b\ufeff]/g,'').replace(/[\t \u00a0]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim();
    }
    function cap(x,n){ return x.length>n ? x.slice(0,n)+'\n[内容较长，以下省略]' : x; }
    function question(q, name, flash) {
      var figures = { images:[], found:0, skipped:0, size:0 };
      function pdfText(html,text) {
        var note = '';
        if (flash) {
          try { note = fragmentText(inlinePdfImages(html),figures,true); }
          catch (e) { figures.skipped++; }
        }
        return text+'\n'+note;
      }
      var stem = q.pdf ? pdfText(q.h,q.txt) : fragmentText(q.h, figures, flash);
      var options = (q.pdf ? [] : q.o || []).map(function(o){return o.k+'. '+cap(fragmentText(o.h,figures,flash),2000);});
      var missing = !figures.found && /如图|图中|图示|下图|上图|所示图|图所示|配图/.test(stem);
      var solution = q.pdf ? pdfText(q.x,q.solution && q.solution.length>25 ? q.solution : '') : fragmentText(q.x,figures,flash);
      var choice = (q.pdf || options.length) && /^[A-F]$/i.test(String(q.a || '').trim()) ? String(q.a).trim() : '';
      // Non-choice q.a may be flattened KaTeX HTML (e.g. 1/2 becomes 21).
      // Only use a labeled answer reconstructed from the original solution.
      var labeled = !options.length && solution.match(/^[ \t]*(?:【(?:参考)?答案】|(?:参考)?答案[：:])[ \t]*(?:\n[ \t]*){0,2}(?!【|(?:参考)?解析[：:])(\S[^\n]*)/m);
      var answer = choice || (labeled ? cap(labeled[1].trim(),1000) : '');
      var ctx = '题目来源：' + name + '\n题型：' + q.s + '\n\n【题干】\n' + cap(stem,10000);
      if (q.pdf) ctx += '\n[PDF 提取文字的分式、上下标可能丢失。以原图为准，缺图且公式不清时请用户确认。]';
      if (missing) ctx += '\n[题干提到图，但题库没有这张题干配图；不得猜测曲线或数据。]';
      if (options.length) ctx += '\n\n【选项】\n' + options.join('\n');
      if (answer) ctx += '\n\n【参考答案】\n' + answer;
      ctx += '\n\n【题库参考解析】\n' + (solution ? cap(solution,13500) : '未收录解析。');
      return { text:cap(ctx,36000), images:figures.images, missing:missing, skipped:figures.skipped };
    }
    function element(tag, cls) {
      var e = document.createElement(tag); if (cls) e.className = cls; return e;
    }
    function renderFormula(dst, expr, original, display) {
      var inline = element(display?'div':'span',display?'ai-math-display':'ai-math-inline');
      try {
        if (!window.katex || expr.length > 3500) throw new Error('formula too long');
        window.katex.render(expr, inline, {displayMode:display, throwOnError:true, trust:false, strict:'ignore', maxExpand:500, maxSize:12});
      } catch(e) { inline.textContent = original; }
      dst.appendChild(inline);
    }
    function escaped(text,index) {
      var slashes=0;
      while (index > 0 && text.charAt(--index) === '\\') slashes++;
      return slashes % 2 === 1;
    }
    function renderInline(dst, text) {
      var re = /\\\(([^\n]*?)\\\)|\$((?:\\[^\n]|[^$\\\n])+)\$|\*\*((?:[^*\n]|\*(?!\*))+?)\*\*|`([^`\n]+)`/g, mark, last=0;
      while((mark=re.exec(text))) {
        if (escaped(text,mark.index)) continue;
        dst.appendChild(document.createTextNode(text.slice(last,mark.index)));
        if (mark[1] != null || mark[2] != null) renderFormula(dst,mark[1] != null ? mark[1] : mark[2],mark[0],false);
        else if (mark[3] != null) { var strong = element('strong'); renderInline(strong,mark[3]); dst.appendChild(strong); }
        else { var code = element('code'); code.textContent = mark[4]; dst.appendChild(code); }
        last = re.lastIndex;
      }
      dst.appendChild(document.createTextNode(text.slice(last)));
    }
    function renderLines(dst,text) {
      text.split('\n').forEach(function(line){
        if (!line.trim()) return;
        if (/^ {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)) { dst.appendChild(element('hr')); return; }
        var header = line.match(/^#{1,6}\s+(.*)$/), li = line.match(/^\s*([-*•]|\d+[.)])\s+(.*)$/);
        var block = element(header?'h3':'p', li?'ai-list-line':'');
        if (li) { var b = element('span','ai-list-mark'); b.textContent = li[1].length===1 ? '• ' : li[1]+' '; block.appendChild(b); }
        renderInline(block,header?header[1]:li?li[2]:line); dst.appendChild(block);
      });
    }
    function renderBlocks(dst,text,depth) {
      // A quote starts before its display math. Strip only the container's prefix,
      // leaving genuine mathematical > signs and fenced code content intact.
      var expr=/^ {0,3}>[^\n]*(?:\n {0,3}>[^\n]*)*|```[^\n]*\n([\s\S]*?)```|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|`[^`\n]+`/gm, m, last=0;
      while ((m=expr.exec(text))) {
        if (escaped(text,m.index) || (m[0].charAt(0) === '`' && m[1] == null)) continue;
        var quoted = /^ {0,3}>/.test(m[0]);
        if (quoted && depth >= 16) continue;
        renderLines(dst,text.slice(last,m.index));
        if (quoted) {
          var quote = element('blockquote');
          renderBlocks(quote,m[0].replace(/^ {0,3}>[ \t]?/gm,''),depth+1);
          dst.appendChild(quote);
        } else if (m[1] != null) {
          var pre = element('pre'); pre.textContent=m[1]; dst.appendChild(pre);
        } else renderFormula(dst,(m[2] || m[3]).trim(),m[0],true);
        last=expr.lastIndex;
      }
      renderLines(dst,text.slice(last));
    }
    function render(dst,text) {
      dst.textContent = '';
      renderBlocks(dst,text.replace(/\r\n?/g,'\n'),0);
    }
    return { question:question, render:render, formula:formula };
  })();
