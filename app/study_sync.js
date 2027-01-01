  var studySync = (function () {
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
      for (var k in progress) { var r = progress[k]; p[k] = [r.r > 0 ? 1 : -1, r.k == null ? '' : String(r.k), Number(r.t) || 0]; }
      var obj = { v: 1, t: Date.now(), p: p, f: Array.from(favorites), s: { theme: sets.theme } };
      return 'KM1.' + b64u(pako.deflateRaw(new TextEncoder().encode(JSON.stringify(obj))));
    }
    var codec = { pako: window.pako, unb64u: unb64u, bytesToStr: bytesToStr };
    function mergeSync(obj) {
      var next = Object.assign({}, progress), nextFav = new Set(favorites);
      var add = 0, upd = 0, before = favorites.size;
      Object.keys(obj.p).forEach(function (id) {
        var a = obj.p[id], mine = progress[id];
        if (mine && (a[2] || 0) <= (mine.t || 0)) return;
        next[id] = { r: a[0], k: a[1] || null, t: a[2] || 0 };
        if (mine) upd++; else add++;
      });
      obj.f.forEach(function (id) { nextFav.add(id); });
      // Persist before changing either live collection. A quota error must be retryable.
      var previous = localStorage.getItem('km.progress');
      if (add || upd) localStorage.setItem('km.progress', JSON.stringify(next));
      try {
        if (nextFav.size !== before) localStorage.setItem('km.favs', JSON.stringify(Array.from(nextFav)));
      } catch (err) {
        if (add || upd) {
          if (previous == null) localStorage.removeItem('km.progress');
          else localStorage.setItem('km.progress', previous);
        }
        throw err;
      }
      progress = next;
      favorites = nextFav;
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
        codec: codec,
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
      var payload, result;
      try { payload = kmQrSync.verifyText(syncText(), codec); }
      catch (e) {
        var ta = document.getElementById('syncta');
        if (ta) ta.style.borderColor = '#dc2626';
        toast('同步码无法识别，请确认复制完整');
        return;
      }
      try { result = mergeSync(payload); }
      catch (e) { toast('合并失败，请检查本机存储空间。'); return; }
      closeSync();
      syncComplete(result);
    }

    function handleAction(act) {
      if (act === 'sync-new') { openSync(false); return; }
      if (act === 'sync-in') { openSync(true); return; }
      if (act === 'sync-close') { closeSync(); return; }
      if (act === 'sync-do') { applySync(); return; }
      if (act === 'sync-copy') { doCopy(); return; }
      if (act === 'sync-share') { doShare(); return; }
    }
    window.MathQrSync = { nativeEvent: kmQrSync.nativeEvent, close: closeSync, openSync: openSync };
    return { close: closeSync, handleAction: handleAction };
  })();
