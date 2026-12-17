/* Inject into the app.js closure before boot; load qrcode.js, jsQR.js and sha256.min.js first. */
var kmQrSync = (function (win) {
  'use strict';
  var FRAME_SIZE = 400;
  var MAX_FRAMES = 512;
  var MAX_CODE = FRAME_SIZE * MAX_FRAMES;
  var MAX_JSON = 2 * 1024 * 1024;
  var MAX_IMAGE_B64 = 3 * 1024 * 1024;
  var MAX_IMAGES = 64;
  var FRAME = /^KMQ1\.([a-f0-9]{64})\.([1-9][0-9]{0,2})\.([1-9][0-9]{0,2})\.([A-Za-z0-9_.-]+)$/;
  var KM_CODE = /^KM1\.[A-Za-z0-9_-]+$/;
  var RECORD_ID = /^[^#\u0000-\u001f\u007f]{1,100}#[0-9]{1,9}$/;
  var active, serial = 0;

  function validCode(code) {
    return typeof code === 'string' && code.length <= MAX_CODE && KM_CODE.test(code) &&
      !/\s/.test(code) && (code.length - 4) % 4 !== 1;
  }
  function hash(code) {
    var sha = win ? win.sha256 : require('./qr-vendor/sha256.min.js');
    return sha(code);
  }
  function frames(code) {
    if (!validCode(code)) throw new Error('Invalid or oversized sync code');
    var group = hash(code), total = Math.ceil(code.length / FRAME_SIZE), out = [];
    for (var i = 0; i < total; i++) {
      out.push('KMQ1.' + group + '.' + (i + 1) + '.' + total + '.' + code.slice(i * FRAME_SIZE, (i + 1) * FRAME_SIZE));
    }
    return out;
  }
  function parseFrame(text) {
    if (typeof text !== 'string' || text.length > FRAME_SIZE + 78) return null;
    var m = FRAME.exec(text);
    if (!m || m[0].length !== text.length) return null;
    var index = +m[2], total = +m[3], data = m[4];
    if (total > MAX_FRAMES || index > total || data.length > FRAME_SIZE ||
        (index < total && data.length !== FRAME_SIZE)) return null;
    if (index === 1 ? !/^KM1\.[A-Za-z0-9_-]+$/.test(data) : data.indexOf('.') !== -1) return null;
    return { group: m[1], index: index, total: total, data: data };
  }
  function Collector() { this.reset(); }
  Collector.prototype.reset = function () {
    this.group = ''; this.total = 0; this.count = 0; this.parts = []; this.code = '';
  };
  Collector.prototype.add = function (text) {
    var f = parseFrame(text);
    if (!f) return { kind: 'invalid' };
    if (!this.group) { this.group = f.group; this.total = f.total; }
    if (f.group !== this.group) return { kind: 'foreign' };
    if (f.total !== this.total) return { kind: 'conflict' };
    if (this.parts[f.index - 1] !== undefined) {
      return { kind: this.parts[f.index - 1] === f.data ? 'duplicate' : 'conflict', index: f.index };
    }
    this.parts[f.index - 1] = f.data;
    this.count++;
    if (this.count !== this.total) return { kind: 'accepted', index: f.index };
    var code = this.parts.join('');
    // A corrupted frame could have arrived earlier; do not guess which one to replace.
    if (!validCode(code) || hash(code) !== this.group) return { kind: 'checksum' };
    this.code = code;
    return { kind: 'complete', code: code, index: f.index };
  };
  Collector.prototype.missing = function () {
    var indices = [];
    for (var i = 0; i < this.total; i++) if (this.parts[i] === undefined) indices.push(i + 1);
    return indices;
  };

  function verifyPayload(code, codec) {
    if (!validCode(code)) throw new Error('Unrecognized sync code');
    var compressed = codec.unb64u(code.slice(4));
    var stream = new codec.pako.Inflate({ raw: true, chunkSize: 32768 });
    var size = 0, chunks = [];
    stream.onData = function (data) {
      size += data.length;
      if (size > MAX_JSON) throw new Error('Sync record exceeds decompression limit');
      chunks.push(data);
    };
    if (!stream.push(compressed, true) || stream.err) throw new Error('Invalid deflate payload');
    var bytes = new Uint8Array(size), offset = 0;
    chunks.forEach(function (chunk) { bytes.set(chunk, offset); offset += chunk.length; });
    var obj = JSON.parse(codec.bytesToStr(bytes));
    if (!obj || obj.v !== 1 || !obj.p || typeof obj.p !== 'object' || Array.isArray(obj.p) ||
        !Array.isArray(obj.f)) throw new Error('Invalid sync record');
    var keys = Object.keys(obj.p);
    if (keys.length > 25000 || obj.f.length > 25000) throw new Error('Too many sync records');
    function validId(id) { var m = typeof id === 'string' && RECORD_ID.exec(id); return m && m[0] === id; }
    keys.forEach(function (id) {
      var a = obj.p[id];
      if (!validId(id) || !Array.isArray(a) || a.length !== 3 || (a[0] !== 1 && a[0] !== -1) ||
          typeof a[1] !== 'string' || a[1].length > 32 || !Number.isSafeInteger(a[2]) || a[2] < 0) {
        throw new Error('Invalid question record');
      }
    });
    if (!obj.f.every(validId)) throw new Error('Invalid favourite record');
    return obj;
  }

  function useBridge(action, id) {
    try {
      var b = win.AndroidQrSync;
      if (b && typeof b[action] === 'function') { b[action](id); return true; }
    } catch (e) { /* Browser upload inputs are the fallback. */ }
    return false;
  }
  function connected(s) { return s && active === s && s.ov.parentNode; }
  function close(restoreFocus) {
    if (!active) return false;
    var s = active;
    // Detached dialogs can occur if existing Android Back handling removed #syncov.
    var wasOpen = !!s.ov.parentNode;
    active = null;
    if (s.observer) s.observer.disconnect();
    if (s.request) useBridge('cancel', s.request);
    s.chunks = null;
    if (wasOpen) s.ov.parentNode.removeChild(s.ov);
    if (restoreFocus !== false && s.focus && s.focus.isConnected && s.focus.focus) s.focus.focus();
    return wasOpen;
  }
  function makeDialog(doc, title, body, ops, importing) {
    close(false);
    var ov = doc.createElement('div');
    var state = { ov: ov, ops: ops, focus: doc.activeElement, importing: importing, request: '', busy: false };
    ov.id = 'syncov'; ov.className = 'ov km-qr-overlay';
    ov.innerHTML = '<section class="ovbox km-qr-box" role="dialog" aria-modal="true" aria-labelledby="km-qr-title">' +
      '<h3 id="km-qr-title" tabindex="-1">' + title + '</h3>' + body +
      '<div class="km-qr-footer"><button type="button" class="btn small" data-qr="legacy">旧文本码</button>' +
      '<button type="button" class="btn small" data-qr="close">关闭</button></div></section>';
    state.el = function (selector) { return ov.querySelector(selector); };
    ov.addEventListener('click', function (event) {
      var action = event.target.getAttribute('data-qr');
      if (action === 'close') close();
      if (action === 'legacy') { close(false); ops.legacy(importing); }
    });
    ov.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') { event.preventDefault(); close(); }
      if (event.key !== 'Tab') return;
      var buttons = ov.querySelectorAll('button:not([disabled]):not([hidden])');
      if (!buttons.length) return;
      var first = buttons[0], last = buttons[buttons.length - 1];
      if (event.shiftKey && (doc.activeElement === first || doc.activeElement === state.el('h3'))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && doc.activeElement === last) {
        event.preventDefault(); first.focus();
      }
    });
    active = state;
    doc.body.appendChild(ov);
    if (win.MutationObserver) {
      state.observer = new win.MutationObserver(function () {
        if (active === state && !ov.parentNode) close(false);
      });
      state.observer.observe(doc.body, { childList: true });
    }
    state.el('h3').focus();
    return state;
  }
  function drawQr(canvas, text) {
    var qr = win.qrcode(0, 'M');
    qr.addData(text, 'Byte');
    qr.make();
    var n = qr.getModuleCount(), unit = 6, margin = 4;
    canvas.width = canvas.height = (n + margin * 2) * unit;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000';
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) {
      if (qr.isDark(y, x)) ctx.fillRect((x + margin) * unit, (y + margin) * unit, unit, unit);
    }
  }
  function openExport(doc, ops) {
    var parts;
    try { parts = frames(ops.pack()); } catch (e) {
      makeDialog(doc, '无法生成二维码', '<p>记录过多或无法读取。可尝试使用旧文本码。</p>', ops, false);
      return;
    }
    var s = makeDialog(doc, '同步二维码',
      '<p>在接收设备打开「扫码导入」，拍下每张二维码，或导入每张的截图。多张可以乱序导入。</p>' +
      '<div class="km-qr-stage"><canvas role="img" aria-label="同步二维码"></canvas></div>' +
      '<div class="km-qr-pager"><button type="button" class="btn" data-qr="prev">上一张</button>' +
      '<span class="km-qr-page" aria-live="polite"></span>' +
      '<button type="button" class="btn" data-qr="next">下一张</button></div>' +
      '<p class="km-qr-note">二维码含做题和收藏记录，仅分享给可信的人。</p>', ops, false);
    var page = 0, canvas = s.el('canvas');
    function show() {
      drawQr(canvas, parts[page]);
      s.el('.km-qr-page').textContent = '第 ' + (page + 1) + ' / ' + parts.length + ' 张';
      canvas.setAttribute('aria-label', '同步二维码，第 ' + (page + 1) + ' 张，共 ' + parts.length + ' 张');
      s.el('[data-qr="prev"]').disabled = page === 0;
      s.el('[data-qr="next"]').disabled = page + 1 === parts.length;
    }
    s.ov.addEventListener('click', function (event) {
      var k = event.target.getAttribute('data-qr');
      if (k === 'prev' && page > 0) { page--; show(); }
      if (k === 'next' && page + 1 < parts.length) { page++; show(); }
    });
    show();
  }

  function status(s, text) { s.el('.km-qr-status').textContent = text; }
  function renderImport(s) {
    var c = s.collector, pending = s.busy, missing = c.missing();
    s.el('.km-qr-progress').textContent = !c.total ? '尚未收到分片' : '已收到 ' + c.count + ' / ' + c.total + ' 张';
    s.el('.km-qr-missing').textContent = !missing.length ? '' : '还缺：' + missing.slice(0, 16).join('、') +
      (missing.length > 16 ? ' 等 ' + missing.length + ' 张' : '');
    ['pick', 'capture'].forEach(function (k) { s.el('[data-qr="' + k + '"]').disabled = pending || !!s.code; });
    s.el('[data-qr="merge"]').disabled = pending || !s.code;
    s.el('[data-qr="reset"]').disabled = pending || (!c.count && !s.code);
    s.el('.km-qr-working').hidden = !pending;
  }
  function acceptText(s, decoded) {
    if (!decoded) { status(s, '没识别到二维码。请让二维码占据画面中央，保持清晰并保留白边。'); return; }
    if (s.code) return;
    var result = s.collector.add(decoded);
    if (result.kind === 'invalid') status(s, '这张不是可用的学习版同步二维码。旧文本码请走下方入口。');
    if (result.kind === 'foreign') status(s, '这张来自另一组，未计入。要切换组，请先清除已收分片。');
    if (result.kind === 'conflict') status(s, '分片数据有冲突，未计入。请用发送端的同一组二维码。');
    if (result.kind === 'checksum') status(s, '分片已收齐，但完整性校验失败。请清除后重新导入同一组。');
    if (result.kind === 'duplicate') status(s, '第 ' + result.index + ' 张已收过，未重复计入。');
    if (result.kind === 'accepted') status(s, '已识别第 ' + result.index + ' 张。');
    if (result.kind === 'complete') {
      try {
        verifyPayload(result.code, s.ops.codec);
        s.code = result.code;
        status(s, '已收齐并校验，请确认合并。');
      } catch (e) { status(s, '数据格式不兼容，未合并。请重新生成二维码。'); }
    }
    renderImport(s);
  }
  function decodeImage(src, callback) {
    var img = new win.Image();
    img.onerror = function () { callback(''); };
    img.onload = function () {
      var result = '', canvas = win.document.createElement('canvas');
      try {
        var w = img.naturalWidth, h = img.naturalHeight;
        if (!w || !h) throw new Error('Empty image');
        var ctx = canvas.getContext('2d', { willReadFrequently: true });
        function attempt(x, y, iw, ih, max) {
          var ratio = Math.min(1, max / Math.max(iw, ih));
          canvas.width = Math.max(1, Math.round(iw * ratio));
          canvas.height = Math.max(1, Math.round(ih * ratio));
          ctx.drawImage(img, x, y, iw, ih, 0, 0, canvas.width, canvas.height);
          var pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
          var found = win.jsQR(pixels.data, canvas.width, canvas.height, { inversionAttempts: 'attemptBoth' });
          return found ? found.data : '';
        }
        result = attempt(0, 0, w, h, 1050);
        if (!result && Math.max(w, h) > 1050) result = attempt(0, 0, w, h, 1920);
        if (!result && Math.max(w, h) > 1.25 * Math.min(w, h)) {
          var d = Math.min(w, h);
          result = attempt((w - d) / 2, (h - d) / 2, d, d, 1500);
        }
      } catch (e) { /* Decoder failure is shown just like a photo without a QR code. */ }
      canvas.width = canvas.height = 1;
      callback(result);
    };
    img.src = src;
  }
  function browserImages(s, files) {
    if (!connected(s) || !files.length) return;
    var index = 0, count = Math.min(files.length, MAX_IMAGES);
    s.busy = true; renderImport(s);
    function next() {
      if (!connected(s)) return;
      if (s.code || index >= count) {
        s.busy = false;
        if (!s.code && files.length > count) status(s, '本次只读取了前 ' + count + ' 张，请继续选取其他图片。');
        renderImport(s); return;
      }
      var file = files[index++], url;
      try {
        if (file.size > 48 * 1024 * 1024) throw new Error('Image too large');
        url = win.URL.createObjectURL(file);
      } catch (e) { status(s, '无法读取其中一张图片，请换一张重试。'); win.setTimeout(next, 0); return; }
      decodeImage(url, function (decoded) {
        win.URL.revokeObjectURL(url);
        if (!connected(s)) return;
        acceptText(s, decoded);
        win.setTimeout(next, 0);
      });
    }
    next();
  }
  function openImport(doc, ops) {
    var s = makeDialog(doc, '扫码导入',
      '<p>可用系统相机逐张拍摄，也可从相册一次选择多张。每张照片只保留一个二维码；顺序不限。</p>' +
      '<div class="km-qr-actions"><button type="button" class="btn" data-qr="capture">拍照识别</button>' +
      '<button type="button" class="btn" data-qr="pick">从相册选图</button></div>' +
      '<input type="file" class="km-qr-file" accept="image/*" multiple hidden>' +
      '<input type="file" class="km-qr-camera" accept="image/*" capture="environment" hidden>' +
      '<div class="km-qr-summary"><div class="km-qr-progress"></div><p class="km-qr-missing"></p>' +
      '<p class="km-qr-working" hidden>正在读取图片…</p><p class="km-qr-status" role="status"></p></div>' +
      '<div class="km-qr-actions"><button type="button" class="btn" data-qr="merge" disabled>合并记录</button>' +
      '<button type="button" class="btn small" data-qr="reset" disabled>清除已收分片</button></div>', ops, true);
    s.collector = new Collector(); s.code = ''; renderImport(s);
    ['.km-qr-file', '.km-qr-camera'].forEach(function (selector) {
      var input = s.el(selector);
      input.addEventListener('change', function () {
        var files = Array.prototype.slice.call(input.files);
        input.value = '';
        browserImages(s, files);
      });
    });
    s.ov.addEventListener('click', function (event) {
      var k = event.target.getAttribute('data-qr');
      if (k === 'pick' || k === 'capture') {
        if (s.busy || s.code) return;
        s.request = 'q' + Date.now().toString(36) + '-' + (++serial).toString(36);
        s.busy = true; renderImport(s);
        if (!useBridge(k === 'pick' ? 'pickImages' : 'capturePhoto', s.request)) {
          s.request = ''; s.busy = false; renderImport(s);
          s.el(k === 'pick' ? '.km-qr-file' : '.km-qr-camera').click();
        }
      }
      if (k === 'reset') {
        s.collector.reset(); s.code = '';
        status(s, '已清除，可开始导入另一组。'); renderImport(s);
      }
      if (k === 'merge' && s.code && !s.busy) {
        var r;
        try { r = ops.apply(s.code); }
        catch (e) { status(s, '未能合并记录。请返回后重试。'); return; }
        close(false);
        ops.refresh(r);
      }
    });
  }
  function nativeEvent(id, kind, value) {
    var s = active;
    if (!connected(s) || s.request !== id) { useBridge('cancel', id); return; }
    if (kind === 'start') { s.chunks = []; s.bytes = 0; }
    if (kind === 'chunk' && s.chunks) {
      s.bytes += value.length;
      if (s.bytes > MAX_IMAGE_B64) s.chunks = null;
      else s.chunks.push(value);
    }
    function next() {
      if (!connected(s) || s.request !== id) return;
      if (s.code) {
        useBridge('cancel', id); s.request = ''; s.busy = false; renderImport(s);
      } else if (!useBridge('next', id)) {
        s.request = ''; s.busy = false; status(s, '无法继续读取图片，请重试。'); renderImport(s);
      }
    }
    if (kind === 'image') {
      var src = s.chunks && s.chunks.length ? 'data:image/jpeg;base64,' + s.chunks.join('') : '';
      s.chunks = null;
      if (!src) { status(s, '无法读取其中一张图片。'); next(); }
      else decodeImage(src, function (decoded) {
        if (!connected(s) || s.request !== id) return;
        acceptText(s, decoded); next();
      });
    }
    if (kind === 'skip') { status(s, value); next(); }
    if (kind === 'notice') status(s, value);
    if (kind === 'done') { s.request = ''; s.chunks = null; s.busy = false; renderImport(s); }
  }
  return {
    frames: frames, parseFrame: parseFrame, Collector: Collector, verifyPayload: verifyPayload,
    close: close, nativeEvent: nativeEvent,
    open: function (isImport, ops) {
      if (!win.qrcode || !win.jsQR || !win.sha256) { ops.legacy(isImport); return; }
      if (isImport) openImport(win.document, ops);
      else openExport(win.document, ops);
    }
  };
})(typeof window === 'object' ? window : null);

if (typeof module === 'object' && module.exports) {
  module.exports = kmQrSync;
} else {
  (function () {
    'use strict';
    var ops = {
      pack: syncPack, apply: syncApply, legacy: openSync,
      codec: { pako: window.pako, unb64u: unb64u, bytesToStr: bytesToStr },
      refresh: function (r) {
        route();
        toast('合并完成：新增 ' + r.add + ' 题，更新 ' + r.upd + ' 题，收藏 +' + r.fav + '（共 ' + r.total + ' 题已做）');
      }
    };
    openSync = function (isImport) { kmQrSync.open(isImport, ops); };
    window.MathQrSync = { nativeEvent: kmQrSync.nativeEvent, close: kmQrSync.close, openSync: openSync };
  })();
}
