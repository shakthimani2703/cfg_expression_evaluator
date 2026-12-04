/* ui.js — shared helpers for every page: expression bar, tree drawing, error box */
(function (g) {
  'use strict';
  const KEY = 'cfg-evaluator-expr';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function getExpr() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function setExpr(v) { try { localStorage.setItem(KEY, v); } catch (e) { /* storage unavailable */ } }

  /* Wires #exprForm, #expr and .chip[data-x]; runs onRun(src) now and on every change */
  function bar(onRun, fallback, opts) {
    opts = opts || {};
    const form = document.getElementById('exprForm');
    const input = document.getElementById('expr');
    const saved = getExpr();
    input.value = opts.ignoreSaved || saved === null ? fallback : saved;
    let timer = null;
    const go = () => { if (!opts.ignoreSaved) setExpr(input.value); onRun(input.value); };
    form.addEventListener('submit', e => { e.preventDefault(); go(); });
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(go, 250); });
    document.querySelectorAll('.chip[data-x]').forEach(b => b.addEventListener('click', () => {
      input.value = b.dataset.x; go(); input.focus();
    }));
    go();
  }

  function errorBox(src, err) {
    const pos = Math.max(0, Math.min(err.pos, src.length));
    return `<div class="err" role="alert">
      <p class="errhead"><span class="tag">${esc(err.type)}</span> at position ${pos}: ${esc(err.message)}</p>
      <pre class="errpre">${esc(src) || ' '}\n<span class="caret">${' '.repeat(pos)}^</span></pre>
      ${err.hint ? `<p class="hint">${esc(err.hint)}</p>` : ''}</div>`;
  }

  /* Draws the AST as an SVG tree at real pixel size.
     opts.done: Set of evaluated node ids, opts.now: current id, opts.values: Map id → value */
  function drawTree(el, ast, opts) {
    opts = opts || {};
    if (!ast) { el.innerHTML = '<p class="note">No tree yet. Fix the error above and the tree appears here.</p>'; return; }
    let leaf = 0, maxD = 0;
    const nodes = [], edges = [];
    (function walk(n, d) {
      maxD = Math.max(maxD, d);
      const kids = n.kind === 'bin' ? [n.left, n.right] : n.kind === 'neg' ? [n.operand] : [];
      let x;
      if (!kids.length) x = leaf++;
      else { const xs = kids.map(k => walk(k, d + 1)); x = xs.reduce((a, b) => a + b, 0) / xs.length; }
      const p = { n, x, d };
      nodes.push(p);
      kids.forEach(k => edges.push([p, k]));
      n._p = p;
      return x;
    })(ast, 0);
    const SX = 66, SY = 76, PAD = 34;
    const W = Math.max(1, leaf - 1) * SX + PAD * 2, H = maxD * SY + PAD * 2 + 22;
    const X = p => PAD + p.x * SX + (leaf === 1 ? SX / 2 : 0), Y = p => PAD + p.d * SY;
    const w = leaf === 1 ? W + SX : W;
    let s = `<svg class="tree" width="${w}" height="${H}" viewBox="0 0 ${w} ${H}" role="img" aria-label="Abstract syntax tree">`;
    edges.forEach(([a, k]) => { s += `<line x1="${X(a)}" y1="${Y(a)}" x2="${X(k._p)}" y2="${Y(k._p)}"/>`; });
    nodes.forEach(p => {
      const n = p.n;
      const label = n.kind === 'num' ? n.text : n.kind === 'neg' ? '−' : Engine.SYM[n.op];
      let cls = 'n ' + (n.kind === 'num' ? 'leaf' : 'op');
      if (opts.done && n.kind !== 'num') cls += opts.done.has(n.id) ? ' done' : ' todo';
      if (opts.now === n.id) cls += ' now';
      const lbl = label.length > 5 ? label.slice(0, 5) + '…' : label;
      s += `<g class="${cls}"><circle cx="${X(p)}" cy="${Y(p)}" r="23"/><text x="${X(p)}" y="${Y(p)}">${esc(lbl)}</text>`;
      if (opts.values && opts.values.has(n.id)) {
        s += `<text class="val" x="${X(p)}" y="${Y(p) + 40}">= ${esc(Engine.fmt(opts.values.get(n.id)))}</text>`;
      }
      s += '</g>';
    });
    el.innerHTML = s + '</svg>';
  }

  g.UI = { esc, bar, errorBox, drawTree, getExpr, setExpr };
})(window);
