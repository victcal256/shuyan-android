  // Question-scoped dialogue rules. No DOM or Android bridge dependencies.
  var aiThread = (function () {
    var MAX_HISTORY = 7, MAX_TURNS = 48;
    function aiQuery(turn) {
      if (!turn.refs.length) return turn.query;
      return turn.parts.map(function(p){
        return typeof p==='string'?p:'\n【引用片段】\n'+p.quote+'\n【引用结束】\n';
      }).join('').trim();
    }
    // A draft can be automatic (null), explicitly on, or explicitly off.
    function aiRoute(chat, parts) {
      var ids = new Set((parts || chat.draft).filter(p=>p.quote).map(p=>p.uid));
      var branch = chat.branch == null ? ids.size > 0 : chat.branch;
      if (!branch) return {branch:false, parent:null};
      // A comparison across answers belongs to the main thread, not the last quoted branch.
      var source = chat.target || (ids.size === 1 ? ids.values().next().value : null);
      var parent = chat.turns.find(t=>t.uid===source);
      if (!parent) parent = lastMainTurn(chat.turns);
      return {branch:true, parent:parent ? parent.uid : null};
    }
    function lastMainTurn(turns) {
      for (var i = turns.length - 1; i >= 0; i--) {
        if (!turns[i].branch && turns[i].state === 'done') return turns[i];
      }
      return null;
    }
    function aiHistory(chat, turn) {
      var history = [], parent = turn.parent;
      for (var i=chat.turns.length-1; i>=0 && history.length < MAX_HISTORY; i--) {
        var prev=chat.turns[i];
        if (prev === turn) continue;
        if (turn.branch && parent) {
          if (prev.uid!==parent) continue;
          parent=prev.parent;
        } else if (prev.branch) continue;
        if (prev.state==='done' && prev.answer.trim()) history.unshift(prev);
      }
      return history;
    }
    function aiTyped(parts){
      return parts.filter(function(p){return typeof p==='string';}).join('').trim();
    }

    function quoteLength(parts) {
      return parts.reduce(function (total, part) { return total + (part.quote || '').length; }, 0);
    }

    function newTurn(chat, query, parts) {
      var last = chat.turns[chat.turns.length - 1];
      // A continuation belongs to the last answer. Keep any unsent draft intact.
      var route = parts ? aiRoute(chat, parts) : { branch: !!last && last.branch, parent: last && last.branch ? last.uid : null };
      parts = parts || [query];
      return { query: query, parts: parts, refs: parts.filter(p => p.quote), branch: route.branch, parent: route.parent };
    }

    function append(chat, turn) {
      // Request order is chronological. A parent always precedes its children.
      var turns = chat.turns, parent = turn.parent;
      for (var i = turns.length - 1; i >= 0 && parent; i--) {
        if (turns[i].uid !== parent) continue;
        turns[i].folded = false;
        parent = turns[i].parent;
      }
      turns.push(turn);
      if (turns.length > MAX_TURNS) {
        var removed = turns.shift();
        turns.forEach(function (t) { if (t.parent === removed.uid) t.parent = null; });
      }
    }

    function fold(turns, turn, folded) {
      turn.folded = folded;
      if (!folded) return;
      var descendants = new Set([turn.uid]);
      turns.forEach(function (t) {
        if (!descendants.has(t.parent)) return;
        descendants.add(t.uid);
        if (t.state !== 'waiting') t.folded = true;
      });
    }

    return { route: aiRoute, query: aiQuery, history: aiHistory, typed: aiTyped, quoteLength: quoteLength,
      newTurn: newTurn, append: append, fold: fold };
  })();
