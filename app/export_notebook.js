  /* Local notebook editor. A saved history snapshot keeps IDs in export order. */
  var kmExportHistory = load('km.export.history', []), kmExportEditor = null, kmExportPending = null;
  if (!Array.isArray(kmExportHistory)) kmExportHistory = [];
  function exportButton(source, label) {
    return '<button class="btn" data-act="export-open" data-source="' + source + '">' + label + '</button>';
  }
  function exportShortcuts(source) {
    var buttons = source ? exportButton(source, '筛选并导出') :
      exportButton('wrong', '导出错题') + exportButton('fav', '导出收藏');
    return '<div class="export-shortcut">' + buttons +
      '<button class="btn" data-act="export-history">导出记录</button></div>';
  }
  function exportSettingsHTML() {
    return '<div class="sec-title">导出 PDF 或 Word</div><div class="card export-settings">' +
      exportShortcuts() + '</div>';
  }
  function kmExportItem(id) {
    if (typeof id !== 'string') return null;
    var it = parseQid(id), p = paperById(it.pid);
    if (!p || !validItem(it)) return null;
    var q = paperData(it.pid).q[it.qi];
    return q ? {id:id, q:q, label:questionSource(p.name,q.n), tags:q.g || [], search:[p.name,q.n,q.snip || q.txt || '',(q.g || []).join(' ')].join(' ').toLowerCase()} : null;
  }
  function kmExportItems(ids) {
    var seen = Object.create(null);
    return ids.map(function(id){if(seen[id]) return null; seen[id]=1; return kmExportItem(id);}).filter(Boolean);
  }
  function kmPdfSolution(q) {
    return (q.x || '').replace(/^<p class="correct-answer-text">参考答案：[A-D]<\/p>/, '');
  }
  function kmExportHTML(h, label) {
    var n = document.createElement('template'); n.innerHTML = h || '';
    Array.prototype.forEach.call(n.content.querySelectorAll('script,iframe,link,style,object,embed,form,input,button,video,audio,foreignObject,meta,base,animate,set'),function(el){el.parentNode.removeChild(el);});
    Array.prototype.forEach.call(n.content.querySelectorAll('*'),function(el){
      Array.prototype.slice.call(el.attributes).forEach(function(a){
        var k=a.name.toLowerCase(), v=a.value;
        if (k==='src' && el.localName==='img' && /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(v)) return;
        if (k==='data-cuts' && el.localName==='img' && /^\d+(,\d+)*$/.test(v)) return;
        if (/^(class|style|width|height|viewbox|d|xmlns|fill|stroke|stroke-width|preserveaspectratio|colspan|rowspan|aria-hidden)$/.test(k) && !/(?:url\s*\(|expression\s*\(|@import)/i.test(v)) return;
        el.removeAttribute(a.name);
      });
      if(el.localName==='img' && !el.getAttribute('src')) el.parentNode.replaceChild(document.createTextNode('[配图未收录]'),el);
    });
    return n.innerHTML || (label ? '<p>'+esc(label)+'</p>' : '');
  }
  function kmExportClose() {
    if (!kmExportEditor) return false;
    var root=kmExportEditor.root; kmExportEditor=null;
    root.parentNode.removeChild(root); app.removeAttribute('inert'); app.removeAttribute('aria-hidden');
    document.body.classList.remove('km-export-open');
    return true;
  }
  function kmExportOpen(source, history) {
    if(kmExportEditor) kmExportClose();
    var root=document.createElement('section');root.className='export-window';root.setAttribute('role','dialog');root.setAttribute('aria-modal','true');root.setAttribute('aria-label','题单导出');
    var src=history ? history.source : source, saved=history ? history.ids.slice() : [], current=src==='wrong'?wrongList():src==='fav'?Array.from(favorites):[];
    // On a history re-export, keep questions originally in the snapshot even if now corrected/unstarred.
    var all=kmExportItems(current.concat(saved)), byId=Object.create(null), cats=Object.create(null);
    all.forEach(function(it){
      byId[it.id]=it;
      it.categories=it.tags.map(function(_,i){return it.tags.slice(0,i+1).join(' / ');});
      if(!it.categories.length) it.categories=['未分类'];
      it.categories.forEach(function(cat){cats[cat]=(cats[cat] || 0)+1;});
    });
    kmExportEditor={root:root, source:src, selected:saved.filter(function(id){return byId[id];}), all:all, byId:byId, cats:cats, cat:'', query:'', page:0, orderPage:0, layout:history?history.layout:'split', format:history?history.format:'pdf', historyOnly:src==='history', record:history?history.id:null, replacements:false};
    document.body.appendChild(root); document.body.classList.add('km-export-open');app.setAttribute('inert',''); app.setAttribute('aria-hidden','true');
    kmExportMount();
  }
  function kmExportTitle(s){ return s==='fav'?'收藏题单':'错题本'; }
  function kmExportVisible(e){return e.all.filter(function(it){return (!e.cat || it.categories.indexOf(e.cat)>=0) && (!e.query || it.search.indexOf(e.query)>=0);});}
  function kmExportMount() {
    var e=kmExportEditor, catalogs=Object.keys(e.cats).sort();
    var controls='<label>按知识点筛选<select id="km-export-cat"><option value="">全部类别</option>'+catalogs.map(function(c){return '<option value="'+esc(c)+'">'+esc(c)+'（'+e.cats[c]+'）</option>';}).join('')+'</select></label><label>搜索题目<input id="km-export-query" type="search" placeholder="年份、试卷、题干关键词"></label>';
    e.root.innerHTML='<header class="export-head"><button class="btn" data-act="export-close">返回</button><h1>'+esc(e.historyOnly?'导出记录':'导出'+kmExportTitle(e.source))+'</h1>'+(e.historyOnly?'':'<button class="btn" data-act="export-history">导出记录</button>')+'</header>'+
      (e.historyOnly?'<div class="export-body" id="km-export-history-list"></div>':'<div class="export-body export-grid"><section class="export-pane"><h2>选题</h2>'+controls+'<div class="export-shortcut"><button class="btn" data-act="export-add-filter">加入当前筛选</button><button class="btn" data-act="export-remove-filter">移除当前筛选</button></div><div id="km-export-available"></div></section><section class="export-pane"><h2>已选顺序 · <span id="km-export-count"></span></h2><div id="km-export-order"></div></section></div><footer class="export-footer"><label>格式<select id="km-export-format"><option value="pdf">PDF</option><option value="word">Word（.docx）</option></select></label><label>答案布局<select id="km-export-layout"><option value="split">题目和答案分开</option><option value="inline">每题后附答案</option></select></label><div id="km-export-actions" class="export-shortcut"></div><p id="km-export-status" class="muted" role="status"></p></footer>');
    if (e.historyOnly) { kmExportDrawHistory(); return; }
    $('#km-export-cat',e.root).value=e.cat; $('#km-export-query',e.root).value=e.query;
    $('#km-export-format',e.root).value=e.format; $('#km-export-layout',e.root).value=e.layout;
    kmExportDraw();
  }
  function kmExportPager(type,at,total,size){return total>size?'<div class="export-pager"><button class="btn" data-act="export-page" data-field="'+type+'" data-delta="-1"'+(at<=0?' disabled':'')+'>上一页</button><span>'+(at+1)+' / '+Math.ceil(total/size)+'</span><button class="btn" data-act="export-page" data-field="'+type+'" data-delta="1"'+((at+1)*size>=total?' disabled':'')+'>下一页</button></div>':'';}
  function kmExportDraw() {
    var e=kmExportEditor, list=kmExportVisible(e), selected=Object.create(null), size=36;
    e.selected.forEach(function(id){selected[id]=true;});
    e.page=Math.min(e.page,Math.max(0,Math.ceil(list.length/size)-1));
    e.orderPage=Math.min(e.orderPage,Math.max(0,Math.ceil(e.selected.length/size)-1));
    $('#km-export-count',e.root).textContent=e.selected.length+' 题';
    $('#km-export-available',e.root).innerHTML='<p class="muted">符合筛选 '+list.length+' 题</p>'+list.slice(e.page*size,(e.page+1)*size).map(function(it){
      var desc=it.tags.join(' · ');
      return '<label class="export-row"><input type="checkbox" data-export-id="'+esc(it.id)+'"'+(selected[it.id]?' checked':'')+'><span><b>'+esc(it.label)+'</b>'+(desc?'<small>'+esc(desc)+'</small>':'')+'<small class="stem-preview">'+stemPreview(it.q,e.query)+'</small></span></label>';
    }).join('')+kmExportPager('page',e.page,list.length,size);
    $('#km-export-order',e.root).innerHTML=(e.selected.length?'':'<p class="empty">先勾选题目，或加入当前筛选。</p>')+e.selected.slice(e.orderPage*size,(e.orderPage+1)*size).map(function(id,i){
      var pos=e.orderPage*size+i;return '<div class="export-row export-ordered"><span><b>'+(pos+1)+'. '+esc(e.byId[id].label)+'</b></span><div class="export-row-buttons"><button class="btn" data-act="export-move" data-i="'+pos+'" data-delta="-1" aria-label="上移"'+(pos===0?' disabled':'')+'>↑</button><button class="btn" data-act="export-move" data-i="'+pos+'" data-delta="1" aria-label="下移"'+(pos+1>=e.selected.length?' disabled':'')+'>↓</button><button class="btn" data-act="export-position" data-i="'+pos+'">移到</button><button class="btn" data-act="export-remove" data-i="'+pos+'" aria-label="移除">×</button></div></div>';
    }).join('')+kmExportPager('orderPage',e.orderPage,e.selected.length,size);
    var btn=function(part,text){return '<button class="btn primary" data-act="export-save" data-part="'+part+'"'+(!e.selected.length || kmExportPending?' disabled':'')+'>'+text+'</button>';};
    $('#km-export-actions',e.root).innerHTML=e.layout==='inline'?btn('inline','导出完整题单'):btn('questions','导出题目')+btn('answers','导出答案');
    $('#km-export-status',e.root).textContent=kmExportPending?'正在准备文件…':e.format==='pdf'?'打印时选择「另存为 PDF」':'';
  }
  function kmExportDrawHistory(){
    var slot=$('#km-export-history-list',kmExportEditor.root);
    slot.innerHTML=kmExportHistory.length?kmExportHistory.map(function(h,i){
      var label=Object.keys(h.parts || {}).map(function(k){var part=k==='inline'?'题解合排':k==='questions'?'题目':'答案';return part+(h.parts[k]==='print'?'（已打开打印）':'（已保存）');}).join('、');
      return '<article class="export-record"><div><b>'+esc(kmExportTitle(h.source))+' · '+h.ids.length+' 题</b><span>'+esc(new Date(h.time).toLocaleString())+' · '+(h.format==='word'?'Word':'PDF')+' · '+(h.layout==='split'?'题解分开':'每题后附答案')+(label?' · '+esc(label):'')+'</span></div><div class="export-shortcut"><button class="btn" data-act="export-restore" data-i="'+i+'">重新导出 / 调整</button><button class="btn" data-act="export-forget" data-i="'+i+'">删除记录</button></div></article>';
    }).join(''):'<p class="empty">暂无导出记录。</p>';
  }
  function kmExportSave(part){
    var e=kmExportEditor;
    if(!e || e.historyOnly || !e.selected.length || kmExportPending) return;
    if(!window.Native || typeof window.Native.notebookExport!=='function') {toast('请在 Android 安装版中导出'); return;}
    var time=Date.now(), txn='export-'+time, ids=e.selected.slice(), format=e.format, rows=ids.map(function(id){return e.byId[id];}), base=kmExportTitle(e.source);
    var title=base+(part==='inline'?' · 题目与解析':part==='questions'?' · 题目':' · 答案与解析');
    var date=new Date(time);
    var filename=title.replace(' · ','-')+'-'+date.getFullYear()+'-'+('0'+(date.getMonth()+1)).slice(-2)+'-'+('0'+date.getDate()).slice(-2);
    kmExportPending={txn:txn, editor:e, format:format, source:e.source, ids:ids, layout:e.layout, time:time, part:part};
    kmExportDraw();
    function fail(err) {
      kmExportPending=null;
      if(kmExportEditor && !kmExportEditor.historyOnly) kmExportDraw();
      toast(err && err.message && err.message.length<100 ? err.message : '导出失败，请稍后再试。');
    }
    function send(data) {
      try {
        var status=window.Native.notebookExport(txn,format,filename,data);
        if(status!=='ok') throw new Error(status==='large'?'选题过多，请分批导出。':'无法开始导出，请稍后再试。');
      } catch(err) { fail(err); }
    }
    setTimeout(function(){
      try {
        rows = rows.map(function(row){
          var q = row.q;
          if (!q.pdf) return row;
          return Object.assign({},row,{q:Object.assign({},q,{
            h:part==='answers' ? '' : inlinePdfImages(q.h,format),
            x:part==='questions' ? '' : inlinePdfImages(q.x,format)
          })});
        });
        if (format==='word') {
          send(JSON.stringify(kmWordDocument(title,rows.map(function(row,i){return {label:(i+1)+'. '+row.label,q:row.q};}),part)));
        } else {
          kmExportPaginate(kmExportPdfFlow(title,rows,part), send, fail);
        }
      } catch(err) { fail(err); }
    },35);
  }
  window.__notebookExportEvent=function(txn,status){
    var p=kmExportPending; if(!p || p.txn!==txn) return;
    kmExportPending=null;
    if(status==='saved' || status==='print'){
      var old=kmExportHistory.filter(function(h){return h.source===p.source && h.layout===p.layout && h.format===p.format && JSON.stringify(h.ids)===JSON.stringify(p.ids);})[0];
      if(!old) old={id:p.txn, source:p.source, layout:p.layout, format:p.format, ids:p.ids, parts:{}};
      old.time=p.time; old.parts[p.part]=status;
      kmExportHistory=[old].concat(kmExportHistory.filter(function(h){return h!==old;}));
      try { localStorage.setItem('km.export.history', JSON.stringify(kmExportHistory)); }
      catch (e) { toast('导出记录未能写入本地，导出的文件不受影响'); }
    }
    if(kmExportEditor) {if(kmExportEditor.historyOnly) kmExportDrawHistory(); else kmExportDraw();}
    if(status==='saved') toast('Word 文件已保存');
    if(status==='error') toast('导出失败，请检查存储位置后重试');
  };
  document.addEventListener('change',function(ev){
    var e=kmExportEditor, t=ev.target; if(!e || !e.root.contains(t)) return;
    if(t.closest('.export-row-buttons')) return;
    if(t.id==='km-export-cat'){e.cat=t.value;e.page=0;}
    else if(t.id==='km-export-format') e.format=t.value;
    else if(t.id==='km-export-layout') e.layout=t.value;
    else if(t.hasAttribute('data-export-id')){
      var id=t.getAttribute('data-export-id');if(t.checked && e.selected.indexOf(id)<0)e.selected.push(id);
      if(!t.checked)e.selected=e.selected.filter(function(x){return x!==id;});
    } else return;
    kmExportDraw();
  });
  document.addEventListener('input',function(ev){var e=kmExportEditor;if(e && ev.target.id==='km-export-query'){e.query=ev.target.value.toLowerCase().trim();e.page=0;kmExportDraw();}});
  document.addEventListener('click',function(ev){
    var b=ev.target.closest('[data-act^="export-"]');if(!b)return;
    var act=b.dataset.act,e=kmExportEditor,i=+b.dataset.i;
    if(act==='export-open') {kmExportOpen(b.dataset.source);return;}
    if(act==='export-history') {kmExportOpen('history');return;}
    if(act==='export-close') {kmExportClose();return;}
    if(!e) return;
    if(act==='export-restore'){var record=kmExportHistory[i];if(record)kmExportOpen(record.source,record);return;}
    if(act==='export-forget'){
      var actions=b.parentElement;
      actions.innerHTML='<span>仅删除记录，保留文件</span><button class="btn" data-act="export-cancel">取消</button><button class="btn" data-act="export-confirm" data-i="'+i+'">确认删除</button>';
      return;
    }
    if(act==='export-cancel'){kmExportDrawHistory();return;}
    if(act==='export-confirm'){
      kmExportHistory.splice(i,1);save('km.export.history',kmExportHistory);kmExportDrawHistory();return;
    }
    if(act==='export-position'){
      var row=b.parentElement;
      row.innerHTML='<label>移到第 <input type="number" inputmode="numeric" min="1" max="'+e.selected.length+'" value="'+(i+1)+'" required> 题</label><button class="btn" data-act="export-reset">取消</button><button class="btn" data-act="export-place" data-i="'+i+'">确定</button>';
      var input=$('input',row);
      input.focus();input.select();
      input.onkeydown=function(event){if(event.key==='Enter') $('[data-act="export-place"]',row).click();};
      return;
    }
    if(act==='export-reset'){kmExportDraw();return;}
    if(act==='export-save'){kmExportSave(b.dataset.part);return;}
    if(act==='export-add-filter' || act==='export-remove-filter'){
      var keys=Object.create(null); kmExportVisible(e).forEach(function(it){keys[it.id]=true;});
      if(act==='export-add-filter') {var existing=Object.create(null);e.selected.forEach(function(id){existing[id]=1;});e.all.forEach(function(it){if(keys[it.id]&&!existing[it.id])e.selected.push(it.id);});}
      else e.selected=e.selected.filter(function(id){return !keys[id];});
    } else if(act==='export-page') e[b.dataset.field]+=Number(b.dataset.delta);
    else if(act==='export-remove') e.selected.splice(i,1);
    else if(act==='export-move' || act==='export-place') {
      var dest=i+Number(b.dataset.delta);
      if(act==='export-place'){
        var position=$('input',b.parentElement);
        if(!position.reportValidity())return;
        dest=Number(position.value)-1;
      }
      if(dest%1===0 && dest>=0 && dest<e.selected.length){e.selected.splice(dest,0,e.selected.splice(i,1)[0]);e.orderPage=Math.floor(dest/36);}
    } else return;
    kmExportDraw();
  });
