/* CryptoPulse – Interaktive Vergleichsanalyse: bis zu 6 Coins auf gemeinsamer Zeitachse.
   Modi: Performance, Drawdown, rollierende Volatilität, relative Stärke zu BTC. Fadenkreuz mit Werten aller Linien,
   Zeitfenster per Ziehen markierbar (Brush), Kennzahlen-Tabelle sortierbar. */
(function (root) {
  'use strict';
  const ST = root.CPStats, $ = id => document.getElementById(id);
  const COLORS = ['#7c5cff', '#00e0c6', '#ffc35c', '#ff5c7a', '#5bb8ff', '#c38bff'];
  const BARS_YEAR = { '5m': 105120, '15m': 35040, '1h': 8760, '4h': 2190 };
  let ctx = null, data = null;
  const st = { sel: [], hidden: new Set(), n: 168, mode: 'perf', hover: -1, brush: null, drag: null, sortK: 'ret', sortD: -1, series: null, layout: null };
  const U = () => root.CPLab.util;

  function okSyms() { return data ? Object.keys(data.results).filter(s => !data.results[s].err) : []; }

  function defaults() {
    const ok = okSyms(); if (!ok.length) return [];
    const top = ok.slice().sort((a, b) => data.results[b].res.sig.score - data.results[a].res.sig.score).slice(0, 3);
    if (ok.includes('BTC') && !top.includes('BTC')) top.push('BTC');
    return top;
  }

  // Gemeinsame Zeitstempel (nur abgeschlossene Kerzen), letzte N
  function build() {
    const syms = st.sel.filter(s => data.results[s] && !data.results[s].err);
    if (!syms.length) return null;
    const maps = {}; syms.forEach(s => { const r = data.results[s], m = new Map(); for (let i = 0; i < r.res.I.c.length; i++) m.set(r.raw[i].t, r.res.I.c[i]); maps[s] = m; });
    let ts = [...maps[syms[0]].keys()].filter(t => syms.every(s => maps[s].has(t))).sort((a, b) => a - b);
    ts = ts.slice(-st.n);
    if (ts.length < 10) return null;
    const btc = data.results.BTC && !data.results.BTC.err ? (() => { const m = new Map(); const r = data.results.BTC; for (let i = 0; i < r.res.I.c.length; i++) m.set(r.raw[i].t, r.res.I.c[i]); return m; })() : null;
    const out = {};
    syms.forEach(s => {
      const px = ts.map(t => maps[s].get(t)), base = px[0];
      const perf = px.map(v => (v / base - 1) * 100);
      let peak = -Infinity; const dd = px.map(v => { peak = Math.max(peak, v); return (v / peak - 1) * 100; });
      const lr = px.map((v, i) => i ? Math.log(v / px[i - 1]) : 0);
      const W = 24, vol = lr.map((_, i) => { if (i < W) return NaN; const w = lr.slice(i - W + 1, i + 1), m = w.reduce((a, b) => a + b, 0) / W; return Math.sqrt(w.reduce((a, b) => a + (b - m) ** 2, 0) / (W - 1)) * Math.sqrt(BARS_YEAR[ctx.getS().tf] || 8760) * 100; });
      const rel = btc && ts.every(t => btc.has(t)) ? px.map((v, i) => ((v / base) / (btc.get(ts[i]) / btc.get(ts[0])) - 1) * 100) : null;
      out[s] = { px, perf, dd, vol, rel, lr };
    });
    return { ts, syms, out, btc };
  }

  function stats(S) {
    const rows = [];
    const bl = S.btc ? S.ts.map((t, i) => i ? Math.log(S.btc.get(t) / S.btc.get(S.ts[i - 1])) : 0).slice(1) : null;
    const a = st.brush ? Math.min(st.brush[0], st.brush[1]) : 0, b = st.brush ? Math.max(st.brush[0], st.brush[1]) : S.ts.length - 1;
    for (const s of S.syms) {
      const o = S.out[s], px = o.px.slice(a, b + 1), lr = o.lr.slice(a + 1, b + 1);
      let peak = -Infinity, mdd = 0; px.forEach(v => { peak = Math.max(peak, v); mdd = Math.min(mdd, (v / peak - 1) * 100); });
      const m = lr.reduce((x, y) => x + y, 0) / (lr.length || 1), sd = Math.sqrt(lr.reduce((x, y) => x + (y - m) ** 2, 0) / Math.max(1, lr.length - 1));
      let beta = NaN, rho = NaN;
      if (bl && s !== 'BTC') {
        const bb = bl.slice(a, b); rho = ST.pearson(lr, bb);
        const mb = bb.reduce((x, y) => x + y, 0) / (bb.length || 1); let cov = 0, vb = 0;
        for (let i = 0; i < Math.min(lr.length, bb.length); i++) { cov += (lr[i] - m) * (bb[i] - mb); vb += (bb[i] - mb) ** 2; }
        beta = vb > 0 ? cov / vb : NaN;
      }
      rows.push({ s, ret: (px[px.length - 1] / px[0] - 1) * 100, vol: sd * Math.sqrt(BARS_YEAR[ctx.getS().tf] || 8760) * 100, mdd, rho, beta,
        sharpe: sd > 0 ? m / sd * Math.sqrt(BARS_YEAR[ctx.getS().tf] || 8760) : NaN, score: data.results[s].res.sig.score });
    }
    return rows;
  }

  function seriesOf(o) { return st.mode === 'perf' ? o.perf : st.mode === 'dd' ? o.dd : st.mode === 'vol' ? o.vol : o.rel; }
  const UNIT = { perf: 'Performance %', dd: 'Drawdown %', vol: 'Volatilität p.a. % (24 K. rollierend)', rel: 'Relativ zu BTC %' };

  function draw() {
    const u = U(), c = u.canvas($('cmpCv')); if (!c) return;
    const { x, w, h } = c, S = st.series;
    if (!S) { x.font = '600 12px "Segoe UI",sans-serif'; x.fillStyle = u.css('--mut'); x.textAlign = 'center'; x.fillText(okSyms().length ? 'Mindestens einen Coin auswählen' : 'Noch keine Daten', w / 2, h / 2); return; }
    if (st.mode === 'rel' && !S.btc) { x.font = '600 12px "Segoe UI",sans-serif'; x.fillStyle = u.css('--mut'); x.textAlign = 'center'; x.fillText('BTC ist nicht unter den gescannten Paaren', w / 2, h / 2); return; }
    const GUT = 56, B = 22, W = w - GUT, PH = h - B, N = S.ts.length;
    let mn = Infinity, mx = -Infinity;
    for (const s of S.syms) { if (st.hidden.has(s)) continue; for (const v of seriesOf(S.out[s]) || []) if (isFinite(v)) { mn = Math.min(mn, v); mx = Math.max(mx, v); } }
    if (!isFinite(mn)) { mn = -1; mx = 1; }
    const pad = (mx - mn) * 0.08 || 1; mn -= pad; mx += pad;
    const X = i => i / (N - 1) * W, Y = v => 6 + (1 - (v - mn) / (mx - mn)) * (PH - 12);
    st.layout = { W, N, X };
    u.grid(x, W, PH, 5);
    x.font = u.MONO; x.fillStyle = u.css('--mut'); x.textAlign = 'left';
    for (let k = 0; k <= 4; k++) { const v = mx - (mx - mn) * k / 4; x.fillText(u.f(v, 1) + '%', W + 6, Y(v) + 3); }
    if (st.mode !== 'vol') { x.strokeStyle = 'rgba(139,144,168,.6)'; x.setLineDash([3, 3]); x.beginPath(); x.moveTo(0, Y(0)); x.lineTo(W, Y(0)); x.stroke(); x.setLineDash([]); }
    x.textAlign = 'center';
    const step = Math.max(1, Math.round(N / 6));
    for (let i = 0; i < N; i += step) { const d = new Date(S.ts[i]); x.fillText(d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }), u.clamp(X(i), 30, W - 30), h - 6); }
    if (st.brush) { const a = Math.min(st.brush[0], st.brush[1]), b = Math.max(st.brush[0], st.brush[1]); x.fillStyle = 'rgba(124,92,255,.12)'; x.fillRect(X(a), 0, X(b) - X(a), PH); x.strokeStyle = 'rgba(124,92,255,.6)'; x.strokeRect(X(a) + 0.5, 0.5, X(b) - X(a), PH - 1); }
    S.syms.forEach((s, k) => {
      if (st.hidden.has(s)) return;
      const arr = seriesOf(S.out[s]); x.beginPath(); let started = false;
      arr.forEach((v, i) => { if (!isFinite(v)) return; started ? x.lineTo(X(i), Y(v)) : x.moveTo(X(i), Y(v)); started = true; });
      x.strokeStyle = COLORS[st.sel.indexOf(s) % COLORS.length]; x.lineWidth = s === 'BTC' ? 2.4 : 1.8; x.stroke();
      const lv = arr[N - 1]; if (isFinite(lv)) { x.fillStyle = x.strokeStyle; x.beginPath(); x.arc(X(N - 1), Y(lv), 3, 0, 7); x.fill(); }
    });
    if (st.hover >= 0 && st.hover < N) {
      const i = st.hover; x.strokeStyle = 'rgba(139,144,168,.8)'; x.setLineDash([3, 3]); x.beginPath(); x.moveTo(X(i), 0); x.lineTo(X(i), PH); x.stroke(); x.setLineDash([]);
      S.syms.forEach(s => { if (st.hidden.has(s)) return; const v = seriesOf(S.out[s])[i]; if (!isFinite(v)) return; x.fillStyle = COLORS[st.sel.indexOf(s) % COLORS.length]; x.beginPath(); x.arc(X(i), Y(v), 4, 0, 7); x.fill(); });
    }
    $('cmpUnit').textContent = UNIT[st.mode] + ' · ' + N + ' Kerzen' + (st.brush ? ' · Auswahl ' + (Math.abs(st.brush[1] - st.brush[0]) + 1) + ' Kerzen' : '');
  }

  function renderTable() {
    const u = U(), el = $('cmpTbl'); if (!st.series) { el.innerHTML = ''; return; }
    const rows = stats(st.series).sort((a, b) => ((isFinite(a[st.sortK]) ? a[st.sortK] : -1e9) - (isFinite(b[st.sortK]) ? b[st.sortK] : -1e9)) * st.sortD);
    const cols = [['s', 'Coin'], ['ret', 'Rendite'], ['vol', 'Vola p.a.'], ['mdd', 'Max. DD'], ['sharpe', 'Sharpe'], ['rho', 'ρ zu BTC'], ['beta', 'β zu BTC'], ['score', 'Score']];
    el.innerHTML = '<table class="mtx cmp"><thead><tr>' + cols.map(([k, n]) => '<th><button type="button" data-k="' + k + '">' + n + (st.sortK === k ? (st.sortD > 0 ? ' ▲' : ' ▼') : '') + '</button></th>').join('') + '</tr></thead><tbody>' +
      rows.map(r => '<tr data-s="' + u.esc(r.s) + '" tabindex="0"><th><i class="sw" style="background:' + COLORS[st.sel.indexOf(r.s) % COLORS.length] + '"></i>' + u.esc(r.s) + '</th><td class="' + (r.ret >= 0 ? 'up' : 'dn') + '">' + u.fp(r.ret, 2, true) + '</td><td>' + u.fp(r.vol, 1) + '</td><td class="dn">' + u.fp(r.mdd, 2) + '</td><td>' + u.f(r.sharpe, 2) + '</td><td>' + u.f(r.rho, 2) + '</td><td>' + u.f(r.beta, 2) + '</td><td><b>' + r.score + '</b></td></tr>').join('') +
      '</tbody></table><p class="note">' + (st.brush ? 'Kennzahlen für den markierten Zeitraum. Doppeltipp in die Grafik hebt die Markierung auf.' : 'Im Diagramm waagerecht wischen, um einen Zeitraum zu markieren – die Tabelle rechnet dann nur diesen Abschnitt. Tippen zeigt die Werte.') + ' Zeile anklicken öffnet die Analyse.</p>';
  }

  function renderChips() {
    const u = U(), ok = okSyms().sort();
    $('cmpChips').innerHTML = ok.map(s => { const i = st.sel.indexOf(s), on = i >= 0, hid = st.hidden.has(s);
      return '<button type="button" class="cchip' + (on ? ' on' : '') + (hid ? ' hid' : '') + '" data-s="' + u.esc(s) + '" aria-pressed="' + on + '" title="' + (on ? 'Klick: entfernen · Umschalt+Klick: aus-/einblenden' : 'Hinzufügen (max. 6)') + '">' + (on ? '<i class="sw" style="background:' + COLORS[i % COLORS.length] + '"></i>' : '') + u.esc(s) + '</button>'; }).join('');
  }

  function refresh() { st.series = data ? build() : null; if (st.brush && st.series && Math.max(...st.brush) >= st.series.ts.length) st.brush = null; renderChips(); draw(); renderTable(); }

  function idxAt(ev) { const L = st.layout; if (!L) return -1; const r = $('cmpCv').getBoundingClientRect(); const px = ev.clientX - r.left; if (px > L.W) return -1; return U().clamp(Math.round(px / L.W * (L.N - 1)), 0, L.N - 1); }

  function bind() {
    $('cmpChips').addEventListener('click', ev => {
      const b = ev.target.closest('button[data-s]'); if (!b) return; const s = b.dataset.s;
      if (ev.shiftKey && st.sel.includes(s)) { st.hidden.has(s) ? st.hidden.delete(s) : st.hidden.add(s); }
      else if (st.sel.includes(s)) { st.sel = st.sel.filter(x => x !== s); st.hidden.delete(s); }
      else if (st.sel.length < 6) st.sel.push(s); else ctx.toast('Maximal 6 Coins im Vergleich');
      st.brush = null; refresh();
    });
    $('cmpRange').addEventListener('click', ev => { const b = ev.target.closest('button[data-n]'); if (!b) return; st.n = b.dataset.n === 'all' ? 5000 : +b.dataset.n; st.brush = null; $('cmpRange').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); refresh(); });
    $('cmpMode').addEventListener('click', ev => { const b = ev.target.closest('button[data-m]'); if (!b) return; st.mode = b.dataset.m; $('cmpMode').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); draw(); });
    const cv = $('cmpCv');
    let lastTap = 0;
    cv.addEventListener('pointerdown', ev => { const i = idxAt(ev); if (i >= 0) { st.drag = i; st.brush = [i, i]; } if (ev.pointerType !== 'mouse') { const now = Date.now(); if (now - lastTap < 320) { st.drag = null; st.brush = null; draw(); renderTable(); } lastTap = now; } });
    cv.addEventListener('pointermove', ev => {
      const i = idxAt(ev); st.hover = i;
      if (st.drag !== null && i >= 0) { st.brush = [st.drag, i]; }
      draw();
      const S = st.series; if (!S || i < 0) return U().untip();
      const u = U(), d = new Date(S.ts[i]);
      U().tip('<b>' + d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + '</b><br>' + S.syms.filter(s => !st.hidden.has(s)).map(s => '<span style="color:' + COLORS[st.sel.indexOf(s) % COLORS.length] + '">■</span> ' + u.esc(s) + ' ' + u.fp(seriesOf(S.out[s])[i], 2, st.mode !== 'vol')).join('<br>'), ev);
    });
    const brushEnd = () => { if (st.drag === null) return; st.drag = null; if (st.brush && Math.abs(st.brush[1] - st.brush[0]) < 3) st.brush = null; draw(); renderTable(); };
    window.addEventListener('pointerup', brushEnd); window.addEventListener('pointercancel', () => { if (st.drag === null) return; st.drag = null; st.brush = null; draw(); });
    cv.addEventListener('pointerleave', ev => { if (ev.pointerType !== 'mouse') return; st.hover = -1; U().untip(); draw(); });
    cv.addEventListener('dblclick', () => { st.brush = null; draw(); renderTable(); });
    $('cmpTbl').addEventListener('click', ev => { const b = ev.target.closest('button[data-k]'); if (b) { const k = b.dataset.k; st.sortD = st.sortK === k ? -st.sortD : (k === 's' ? 1 : -1); st.sortK = k; renderTable(); return; } const tr = ev.target.closest('tr[data-s]'); if (tr) ctx.openDetail(tr.dataset.s); });
    $('cmpTbl').addEventListener('keydown', ev => { if (ev.key === 'Enter') { const tr = ev.target.closest('tr[data-s]'); if (tr) ctx.openDetail(tr.dataset.s); } });
    let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (U().visible(cv)) draw(); }, 170); });
  }

  function afterScan(d) {
    data = d;
    const ok = new Set(okSyms());
    st.sel = st.sel.filter(s => ok.has(s));
    if (!st.sel.length) st.sel = defaults();
    refresh();
  }

  function init(c) { ctx = c; bind(); }
  root.CPCompare = { init, afterScan, redraw: () => draw() };
})(this);
