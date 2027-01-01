  // Offline Word export. Returns UTF-8 word/document.xml plus its image parts;
  // no ZIP, styles part, or network requests are needed in the WebView.
  var kmWordDocument = (function () {
    var mathNS = 'http://schemas.openxmlformats.org/officeDocument/2006/math';
    var relNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    var drawNS = 'http://schemas.openxmlformats.org/drawingml/2006/';
    var fonts = '<w:rFonts w:ascii="Cambria" w:hAnsi="Cambria" w:eastAsia="SimSun"/>';
    var hidden = /^(script|style|iframe|object|embed|noscript|template|link|meta)$/;
    var block = /^(address|article|aside|blockquote|dd|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|ol|p|pre|section|table|tr|ul)$/;
    var accent = {'^':'̂','ˆ':'̂','~':'̃','˜':'̃','˙':'̇','¨':'̈','→':'⃗','´':'́','`':'̀','ˇ':'̌','˘':'̆','ˉ':'̄','¯':'̄'};
    var nary = /^[∫∬∭∮∯∰∑∏∐⋂⋃⋁⋀⨀⨁⨂⨆]$/;
    var imageTypes = {png:'png', jpeg:'jpg', gif:'gif', webp:'webp'};

    function xml(s) {
      return String(s == null ? '' : s).replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
        .replace(/[&<>"']/g, function (c) { return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]; });
    }
    function list(ns) { return Array.prototype.slice.call(ns || []); }
    function has(n, c) { return n.classList && n.classList.contains(c); }
    function fragment(html) {
      // A template is inert, including embedded img, script and iframe elements.
      var template = document.createElement('template');
      template.innerHTML = String(html == null ? '' : html);
      return template.content;
    }
    function run(s, props) {
      return '<w:r>' + (props ? '<w:rPr>' + props + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + xml(s) + '</w:t></w:r>';
    }
    function para(runs, props) { return '<w:p>' + (props ? '<w:pPr>' + props + '</w:pPr>' : '') + runs + '</w:p>'; }
    function m(tag, contents) { return '<m:' + tag + '>' + contents + '</m:' + tag + '>'; }
    function mv(tag, val) { return '<m:' + tag + ' m:val="' + xml(val) + '"/>'; }
    function mathRun(s, style, script, normal) {
      if (!s) return '';
      var props = (normal ? '<m:nor/>' : '') + (script ? mv('scr', script) : '') + (style ? mv('sty', style) : '');
      return m('r', (props ? m('rPr', props) : '') + '<m:t xml:space="preserve">' + xml(s) + '</m:t>');
    }
    function token(node) {
      var tag = node.localName, variant = node.getAttribute('mathvariant') || '', normal = tag === 'mtext' || tag === 'ms';
      var plain = tag !== 'mi' || Array.from(node.textContent).length !== 1;
      var style = /bold-italic|bold-script|bold-fraktur/.test(variant) ? 'bi' : /bold/.test(variant) ? 'b' : /italic/.test(variant) ? 'i' : (variant === 'normal' || plain) ? 'p' : '';
      var script = /double-struck|fraktur|script|sans-serif|monospace/.exec(variant);
      return mathRun(node.textContent, style, script && script[0], normal);
    }
    function delimiter(left, right, expr) {
      return m('d', m('dPr', mv('begChr', left) + mv('sepChr', '') + mv('endChr', right)) + m('e', expr));
    }
    function scriptMath(base, low, high) {
      return m(low != null && high != null ? 'sSubSup' : low != null ? 'sSub' : 'sSup', m('e', base) +
        (low == null ? '' : m('sub', low)) + (high == null ? '' : m('sup', high)));
    }
    function operator(base, low, high, underOver, argument) {
      return m('nary', m('naryPr', mv('chr', base.textContent) + mv('limLoc', underOver ? 'undOvr' : 'subSup') +
        (low == null ? mv('subHide', '1') : '') + (high == null ? mv('supHide', '1') : '')) +
        m('sub', low || '') + m('sup', high || '') + m('e', argument || ''));
    }
    function limits(base, low, high, underOver) {
      if (base.localName === 'mo' && nary.test(base.textContent)) return operator(base, low, high, underOver);
      var b = mathNode(base);
      if (!underOver) return scriptMath(b, low, high);
      if (low != null) b = m('limLow', m('e', b) + m('lim', low));
      return high == null ? b : m('limUpp', m('e', b) + m('lim', high));
    }
    function mathRow(children) {
      // KaTeX \\left/\\right uses stretchy <mo fence="true"> at the ends.
      var first = children[0], last = children[children.length - 1];
      function isFence(x) { return x && x.localName === 'mo' && x.getAttribute('fence') === 'true' && x.getAttribute('stretchy') !== 'false'; }
      var opens = isFence(first), closes = isFence(last);
      if (children.length > 1 && (opens || closes)) {
        return delimiter(opens ? first.textContent : '', closes ? last.textContent : '',
          mathRow(children.slice(opens ? 1 : 0, closes ? -1 : children.length)));
      }
      var out = '';
      for (var i = 0; i < children.length; i++) {
        var elem = children[i], tag = elem.localName;
        var base = /^(msub|msup|msubsup|munder|mover|munderover)$/.test(tag) ? elem.children[0] : elem;
        var next = children[i + 1];
        if (base && base.localName === 'mo' && nary.test(base.textContent) && next && /^(mi|mn|mfrac|msqrt|mroot|mrow|msub|msup|msubsup|mfenced)$/.test(next.localName) &&
          !(next.firstElementChild && next.firstElementChild.localName === 'mo' && nary.test(next.firstElementChild.textContent))) {
          // Use the next unambiguous operand so Word does not show an empty slot.
          var low = /^(msub|msubsup|munder|munderover)$/.test(tag) ? mathNode(elem.children[1]) : null;
          var high = /^(msubsup|munderover)$/.test(tag) ? mathNode(elem.children[2]) : /^(msup|mover)$/.test(tag) ? mathNode(elem.children[1]) : null;
          out += operator(base, low, high, /^(munder|mover|munderover)$/.test(tag), mathNode(next));
          i++;
        } else out += mathNode(elem);
      }
      return out;
    }
    function mathNode(n) {
      if (!n) return '';
      var k = list(n.children), a, b, c, tag = n.localName;
      function part(i) { return mathNode(k[i]); }
      switch (tag) {
        case 'math': case 'semantics': case 'mrow': case 'mstyle': case 'mpadded': case 'mtd':
          return mathRow(k);
        case 'mi': case 'mn': case 'mo': case 'mtext': case 'ms': return token(n);
        case 'annotation': case 'annotation-xml': case 'mphantom': return '';
        case 'mspace': return parseFloat(n.getAttribute('width')) > 0 ? mathRun(' ', 'p') : '';
        case 'mfrac':
          a = n.getAttribute('linethickness');
          return m('f', (a !== null && parseFloat(a) === 0 ? m('fPr', mv('type', 'noBar')) : n.getAttribute('bevelled') === 'true' ? m('fPr', mv('type', 'skw')) : '') + m('num', part(0)) + m('den', part(1)));
        case 'msqrt': case 'mroot':
          return m('rad', (tag === 'msqrt' ? m('radPr', mv('degHide', '1')) : '') + m('deg', tag === 'msqrt' ? '' : part(1)) + m('e', tag === 'msqrt' ? mathRow(k) : part(0)));
        case 'msub': return limits(k[0], part(1), null, false);
        case 'msup': return limits(k[0], null, part(1), false);
        case 'msubsup': return limits(k[0], part(1), part(2), false);
        case 'munder': case 'mover':
          a = k[1] && k[1].textContent;
          if (/^[¯ˉ‾_̲]$/.test(a)) return m('bar', m('barPr', mv('pos', tag === 'mover' ? 'top' : 'bot')) + m('e', part(0)));
          if (tag === 'mover' && a && (n.getAttribute('accent') === 'true' || accent[a])) {
            return m('acc', m('accPr', mv('chr', accent[a] || a)) + m('e', part(0)));
          }
          return limits(k[0], tag === 'munder' ? part(1) : null, tag === 'mover' ? part(1) : null, true);
        case 'munderover': return limits(k[0], part(1), part(2), true);
        case 'mfenced':
          a = n.hasAttribute('open') ? n.getAttribute('open') : '(';
          b = n.hasAttribute('close') ? n.getAttribute('close') : ')';
          c = (n.hasAttribute('separators') ? n.getAttribute('separators') : ',').replace(/\s/g, '');
          return delimiter(a, b, k.map(function (node, i) { return (i && c ? mathRun(c[Math.min(i - 1, c.length - 1)], 'p') : '') + mathNode(node); }).join(''));
        case 'mtable':
          a = k.map(function (row) {
            return list(row.children).filter(function (cell) { return cell.localName === 'mtd'; }).map(mathNode);
          }).filter(function (row) { return row.length; });
          b = a.reduce(function (max, row) { return Math.max(max, row.length); }, 0);
          return b ? m('m', a.map(function (row) {
            var cells = '';
            for (var i = 0; i < b; i++) cells += m('e', row[i] || '');
            return m('mr', cells);
          }).join('')) : '';
        case 'menclose':
          a = n.getAttribute('notation');
          if (a === 'box' || a === 'roundedbox') return m('borderBox', m('e', mathRow(k)));
          if (a === 'top' || a === 'bottom') return m('bar', m('barPr', mv('pos', a === 'top' ? 'top' : 'bot')) + m('e', mathRow(k)));
          break;
      }
      // Don't silently flatten a structure we cannot represent: keep its TeX.
      throw new Error('Unsupported MathML element: ' + tag);
    }
    function editableFormula(tex, math, display) {
      try {
        if (!math && tex && tex.length <= 12000 && window.katex) {
          var markup = window.katex.renderToString(tex, {
            output:'mathml', displayMode:display, trust:false, strict:'ignore', throwOnError:true, maxExpand:500, maxSize:12
          });
          math = fragment(markup).querySelector('math');
        }
        var body = math && mathNode(math);
        if (body) return m('oMath', body);
      } catch (e) { /* Preserve the original TeX if parsing/conversion is unavailable. */ }
      return '';
    }
    function restoreTexMarkers(n) {
      var copy = n.cloneNode(true);
      var names = /^(arg|cos|cosh|cot|coth|csc|deg|det|dim|exp|gcd|hom|inf|ker|lg|lim|liminf|limsup|ln|log|max|min|Pr|sec|sin|sinh|sup|tan|tanh|arcsin|arccos|arctan)$/;
      list(copy.querySelectorAll('.mop')).forEach(function (op) {
        var name = op.textContent.trim();
        if (names.test(name) && !op.querySelector('.mop,.msupsub,.vlist-t')) {
          op.textContent = '\\' + name + ' ';
          // aiMath recognizes nested operator rows by their .op-symbol marker.
          op.classList.add('op-symbol');
        }
      });
      var chars = {'{':'\\{','}':'\\}','⎧':'\\{','⎫':'\\}','⟨':'\\langle','⟩':'\\rangle','⌊':'\\lfloor','⌋':'\\rfloor','⌈':'\\lceil','⌉':'\\rceil','‖':'\\Vert','∥':'\\Vert'};
      function fence(n) {
        if (has(n, 'nulldelimiter')) return '.';
        var c = n.textContent.trim();
        return c === '(' || c === ')' || c === '[' || c === ']' || c === '|' ? c : chars[c] || chars[c[0]] || '';
      }
      list(copy.querySelectorAll('.minner')).forEach(function (inner) {
        var left = inner.firstElementChild, right = inner.lastElementChild;
        if (!left || left === right || !has(left, 'mopen') || !has(right, 'mclose')) return;
        var l = fence(left), r = fence(right);
        if (!l || !r || (l === '.' && r === '.')) return;
        left.textContent = '\\left' + l + ' ';
        right.textContent = '\\right' + r + ' ';
      });
      list(copy.querySelectorAll('.mopen,.mclose')).forEach(function (delim) {
        var s = delim.textContent.trim();
        if (s === '{' || s === '}') delim.textContent = '\\' + s + ' ';
      });
      return copy;
    }
    function texFrom(n, math) {
      var exact = n.querySelector('annotation[encoding="application/x-tex"]');
      if (exact) return exact.textContent.trim();
      if (!math && typeof aiMath !== 'undefined' && aiMath.formula && has(n, 'katex')) {
        try { return aiMath.formula(restoreTexMarkers(n)); } catch (e) { /* retain presentation text below */ }
      }
      return '';
    }
    function mathText(n, math) {
      if (!math) return (n.querySelector('.katex-html') || n).textContent;
      var copy = math.cloneNode(true);
      list(copy.querySelectorAll('annotation,annotation-xml')).forEach(function (el) { el.remove(); });
      return copy.textContent;
    }

    function dimensions(type, b) {
      function at(i) { return b.charCodeAt(i) || 0; }
      function be(i) { return at(i) * 256 + at(i + 1); }
      function le(i) { return at(i) + at(i + 1) * 256; }
      function le3(i) { return le(i) + at(i + 2) * 65536; }
      if (type === 'png' && b.slice(0, 8) === '\x89PNG\r\n\x1a\n' && b.slice(12, 16) === 'IHDR') return [be(16) * 65536 + be(18), be(20) * 65536 + be(22)];
      if (type === 'gif' && /^GIF8[79]a/.test(b)) return [le(6), le(8)];
      if (type === 'jpeg' && be(0) === 0xffd8) {
        for (var i = 2; i + 8 < b.length;) {
          if (at(i++) !== 0xff) break;
          while (i < b.length && at(i) === 0xff) i++;
          var mark = at(i++), sz = be(i);
          if (mark === 0xda || mark === 0xd9 || sz < 2 || i + sz > b.length) break;
          if (mark >= 0xc0 && mark <= 0xcf && [0xc4, 0xc8, 0xcc].indexOf(mark) < 0 && sz >= 8) return [be(i + 5), be(i + 3)];
          i += sz;
        }
      }
      if (type === 'webp' && b.slice(0, 4) === 'RIFF' && b.slice(8, 12) === 'WEBP') {
        var kind = b.slice(12, 16);
        if (kind === 'VP8X' && b.length >= 30) return [le3(24) + 1, le3(27) + 1];
        if (kind === 'VP8L' && at(20) === 0x2f && b.length >= 25) return [(le(21) & 16383) + 1, (((at(22) >>> 6) | (at(23) << 2) | (at(24) << 10)) & 16383) + 1];
        if (kind === 'VP8 ' && b.slice(23, 26) === '\x9d\x01\x2a') return [le(26) & 16383, le(28) & 16383];
      }
      return null;
    }
    function drawing(name, rid, id, cx, cy, alt, svgRid) {
      var extension = svgRid ? '<a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}">' +
        '<asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="' +
        svgRid + '"/></a:ext></a:extLst>' : '';
      var size = ' cx="' + cx + '" cy="' + cy + '"', props = ' name="' + xml(name) + '" descr="' + xml(alt) + '"';
      return '<w:r><w:drawing><wp:inline><wp:extent' + size + '/><wp:docPr id="' + id + '"' + props + '/>' +
        '<a:graphic><a:graphicData uri="' + drawNS + 'picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0"' + props + '/><pic:cNvPicPr/>' +
        '</pic:nvPicPr><pic:blipFill><a:blip r:embed="' + rid + '">' + extension + '</a:blip><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
        '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext' + size + '/></a:xfrm><a:prstGeom prst="rect"><a:avLst/>' +
        '</a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
    }

    function build(title, rows, part) {
      if (part !== 'questions' && part !== 'answers' && part !== 'inline') throw new RangeError('Invalid Word export part');
      var media = [], bySource = new Map(), picId = 0, body = [];
      var centered = '<w:jc w:val="center"/>';
      function addImage(node) {
        var src = node.getAttribute('src') || '', alt = node.getAttribute('alt') || '';
        var found = bySource.get(src);
        if (!found) {
          var uri = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(src);
          if (!uri || uri[2].length > 24 * 1024 * 1024) return '';
          var type = uri[1].toLowerCase(), size;
          try { size = dimensions(type, atob(uri[2])); } catch (e) { return ''; }
          if (!size || !size[0] || !size[1]) return '';
          var index = media.length + 1, name = 'image' + index + '.' + imageTypes[type];
          var scale = has(node, 'pdf-fragment') ? Math.min(15 / 33.6, 646 / size[0], 800 / size[1]) :
            Math.min(1, 600 / size[0], 560 / size[1]);
          found = { name:name, rid:'rIdImg' + index, cx:Math.round(size[0] * scale * 9525), cy:Math.round(size[1] * scale * 9525) };
          bySource.set(src, found);
          // Zero-based media[i] -> document.xml.rels rIdImg${i+1}; Target media/${name}.
          // ZIP word/media/${name}; `type` is the image MIME type; `data` is bare base64.
          media.push({name:name, type:'image/' + type, data:uri[2]});
          var svg = node.getAttribute('data-svg');
          if (svg && has(node, 'pdf-fragment') && /^[A-Za-z0-9+/]+={0,2}$/.test(svg)) {
            found.svgRid = 'rIdImg' + (index + 1);
            media.push({name:'image' + index + '.svg', type:'image/svg+xml', data:svg});
          }
        }
        return drawing(found.name, found.rid, ++picId, Math.max(1, found.cx), Math.max(1, found.cy), alt, found.svgRid);
      }
      function addContent(value, prefix, isHTML) {
        var runs = [], space = false, hasContent = false;
        function flush() { if (runs.length) body.push(para(runs.join(''))); runs = []; space = false; }
        function add(s, props) {
          s = String(s == null ? '' : s)
            .replace(/[。，、；：？！]/g, function (c) {
              return { '。': '. ', '，': ', ', '、': ', ', '；': '; ', '：': ': ', '？': '? ', '！': '! ' }[c];
            })
            .replace(/（/g, '(').replace(/）/g, ')')
            .replace(/【/g, '[').replace(/】/g, ']')
            .replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
            .replace(/——/g, '-').replace(/……/g, '...')
            .replace(/\s+([,.;:!?)\]])/g, '$1').replace(/\(\s+/g, '(')
            .replace(/[\u200b\ufeff]/g, '').replace(/[\t\r\n\f \u00a0]+/g, ' ');
          if (!s) return;
          if (s.trim()) {
            if (runs.length && (space || s[0] === ' ')) runs.push(run(' ', props));
            runs.push(run(s.trim(), props));
            hasContent = true;
          }
          space = s.slice(-1) === ' ';
        }
        function atom(s) {
          if (space && runs.length) runs.push(run(' '));
          runs.push(s); space = false; hasContent = true;
        }
        function formula(tex, math, display, fallback) {
          var equation = editableFormula(tex, math, display);
          if (display) {
            flush();
            body.push(para(equation ? m('oMathPara', m('oMathParaPr', mv('jc', 'center')) + equation) : run(fallback), centered));
            hasContent = true;
          } else if (equation) atom(equation);
          else add(fallback);
        }
        function text(s, props) {
          // Raw LaTeX may coexist with HTML-rendered KaTeX, including in an answer.
          var re = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([^\n]+?)\\\)|\$([^$\n]+?)\$/g, match, last = 0;
          while ((match = re.exec(s))) {
            if (match.index && s[match.index - 1] === '\\') continue;
            add(s.slice(last, match.index), props);
            formula((match[1] || match[2] || match[3] || match[4]).trim(), null, !!(match[1] || match[2]), match[0]);
            last = re.lastIndex;
          }
          add(s.slice(last), props);
        }
        function walk(node, format, depth) {
          if (node.nodeType === 3) { text(node.nodeValue, format); return; }
          if (node.nodeType !== 1 && node.nodeType !== 11) return;
          var tag = node.localName || '';
          if (hidden.test(tag) || (node.nodeType === 1 && (node.hasAttribute('hidden') || /(?:^|;)\s*display\s*:\s*none\b/i.test(node.getAttribute('style') || '')))) return;
          if (has(node, 'katex') || tag === 'math') {
            var math = tag === 'math' ? node : node.querySelector('math'), tex = texFrom(node, math);
            var display = (math && math.getAttribute('display') === 'block') || (node.parentElement && has(node.parentElement, 'katex-display'));
            formula(tex, math, !!display, tex ? (display ? '\\[' + tex + '\\]' : '\\(' + tex + '\\)') : mathText(node, math));
            return;
          }
          if (tag === 'img' || tag === 'svg' || tag === 'canvas') {
            var img = tag === 'img' && addImage(node);
            if (img) atom(img);
            else {
              var alt = node.getAttribute('alt') || node.getAttribute('aria-label');
              add(alt ? '[配图：' + alt + ']' : '[配图未导出]', '');
            }
            return;
          }
          if (tag === 'br') { flush(); return; }
          if (depth > 160) { add(node.textContent, format); return; }
          var isBlock = block.test(tag);
          if (isBlock && hasContent) flush();
          if (tag === 'li') add('• ', '');
          if (tag === 'td' || tag === 'th') space = runs.length > 0;
          var next = format;
          if (/^(b|strong|th|h[1-6])$/.test(tag) && next.indexOf('<w:b/>') < 0) next += '<w:b/>';
          if (/^(i|em)$/.test(tag) && next.indexOf('<w:i/>') < 0) next += '<w:i/>';
          if (tag === 'u' && next.indexOf('<w:u ') < 0) next += '<w:u w:val="single"/>';
          if ((tag === 'sup' || tag === 'sub') && next.indexOf('<w:vertAlign ') < 0) next += '<w:vertAlign w:val="' + (tag === 'sup' ? 'superscript' : 'subscript') + '"/>';
          list(node.childNodes).forEach(function (child) { walk(child, next, depth + 1); });
          if (isBlock) flush();
        }
        if (prefix) { runs.push(run(prefix, '<w:b/>')); space = true; }
        if (isHTML) walk(fragment(value), '', 0);
        else text(String(value == null ? '' : value), '');
        flush();
        return hasContent;
      }

      body.push(para(run(title, fonts + '<w:b/><w:sz w:val="36"/>'), '<w:keepNext/><w:spacing w:after="200"/>' + centered));
      (rows || []).forEach(function (row) {
        var q = row.q || {}, heading = row.label || '';
        if (q.s) heading += (heading ? ' · ' : '') + q.s;
        if (heading) body.push(para(run(heading, fonts + '<w:b/><w:sz w:val="25"/>'), '<w:keepNext/><w:spacing w:before="240" w:after="100"/>'));
        if (part !== 'answers') {
          addContent(q.h, '', true);
          (q.pdf ? [] : q.o || []).forEach(function (opt) { addContent(opt.h, opt.k ? opt.k + '.' : '', true); });
        }
        if (part !== 'questions') {
          var answer = q.a == null ? '' : String(q.a).trim();
          if (q.pdf) {
            var detail = kmPdfSolution(q);
            var label = answer ? '答案 ' + answer : '解析';
            body.push(para(run(label, '<w:b/>'), (detail ? '<w:keepNext/>' : '') + '<w:spacing w:before="80" w:after="60"/>'));
            if (detail) addContent(detail, '', true);
            return;
          }
          var choice = (q.o || []).some(function(o){return o.k === answer;});
          // Non-choice q.a can be a flattened fraction. Keep the formatted answer in q.x.
          if (answer && (choice || !q.x)) addContent(answer, '答案:', false);
          if (q.x && String(q.x).trim()) addContent(q.x, '解析:', true);
          else body.push(para(run('暂无解析')));
        }
      });
      return {
        xml:'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="' + mathNS + '" xmlns:r="' + relNS +
          '" xmlns:wp="' + drawNS + 'wordprocessingDrawing" xmlns:a="' + drawNS + 'main" xmlns:pic="' + drawNS + 'picture"><w:body>' + body.join('') +
          '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1020" w:right="1020" w:bottom="1020" w:left="1020" w:header="600" w:footer="600" w:gutter="0"/>' +
          '</w:sectPr></w:body></w:document>',
        media:media
      };
    }
    return build;
  })();
