/* CryptoPulse – Analyse-Labor: Heartbeat, Telemetrie, Signal-Matrix, Korrelation, Streudiagramm,
   interaktiver Chart, Faktor-Profil, What-if, Sensitivität, Renditestatistik, Monte-Carlo, Protokoll.
   Alle Darstellungen beruhen auf tatsächlich berechneten Werten – keine Deko-Zahlen. */
(function (root) {
  'use strict';
  const E = root.CPEngine, ST = root.CPStats;
  const $ = id => document.getElementById(id);
  const reduceMotion = false;   // Herzschlag ist eine Statusanzeige und läuft immer
  const FACT = [
    { k: 'trend', n: 'Trend', l: 'Kurs vs. EMA200', max: 20 }, { k: 'mid', n: 'Mittel', l: 'EMA21 vs. EMA50', max: 10 },
    { k: 'cross', n: 'Cross', l: 'Golden-Cross EMA9/21', max: 15 }, { k: 'htf', n: 'HTF', l: 'Höherer Zeitrahmen', max: 15 },
    { k: 'macd', n: 'MACD', l: 'MACD-Momentum', max: 12 }, { k: 'rsi', n: 'RSI', l: 'Relative Stärke', max: 15 },
    { k: 'vol', n: 'Volumen', l: 'Volumen-z-Score', max: 10 }, { k: 'adx', n: 'ADX', l: 'Trendstärke', max: 5 },
    { k: 'squeeze', n: 'Squeeze', l: 'Bollinger-Squeeze-Ausbruch', max: 10 }
  ];
  const BARS_YEAR = { '5m': 105120, '15m': 35040, '1h': 8760, '4h': 2190 };

  let ctx = null, data = null, det = null;
  const t0 = Date.now();

  // ---------- Hilfsfunktionen (auch für andere Module) ----------
  function css(v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); }
  function dark() { return !matchMedia('(prefers-color-scheme: light)').matches; }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function f(x, d) { return isFinite(x) ? x.toFixed(d === undefined ? 2 : d).replace('.', ',') : '–'; }
  function fp(x, d, sign) { return isFinite(x) ? (sign && x > 0 ? '+' : '') + f(x, d === undefined ? 2 : d) + ' %' : '–'; }
  function fpx(x) { if (!isFinite(x)) return '–'; const a = Math.abs(x); return f(x, a >= 1000 ? 0 : a >= 1 ? 2 : a >= 0.01 ? 4 : 6); }
  function dur(ms) { if (!isFinite(ms) || ms < 0) return '–'; const s = Math.floor(ms / 1000); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), ss = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(ss).padStart(2, '0'); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function canvas(cv) {
    if (!cv) return null;
    const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return null;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h);
    return { x, w, h };
  }
  function heat(v, max) {
    const a = clamp(Math.abs(v) / (max || 1), 0, 1);
    if (!v) return 'transparent';
    return v > 0 ? 'rgba(34,227,154,' + (0.12 + a * 0.55).toFixed(2) + ')' : 'rgba(255,92,122,' + (0.12 + a * 0.55).toFixed(2) + ')';
  }
  const MONO = '600 10px "Cascadia Mono",Consolas,monospace';
  function grid(x, w, h, rows) { x.strokeStyle = dark() ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.07)'; x.lineWidth = 1; for (let k = 1; k < rows; k++) { x.beginPath(); x.moveTo(0, h * k / rows); x.lineTo(w, h * k / rows); x.stroke(); } }
  function visible(el) { return !!(el && el.offsetParent !== null && el.clientWidth > 0); }

  let tipEl;
  function tip(html, ev) {
    if (!tipEl) { tipEl = document.createElement('div'); tipEl.className = 'labtip'; tipEl.setAttribute('role', 'tooltip'); document.body.appendChild(tipEl); }
    tipEl.innerHTML = html; tipEl.style.display = 'block';
    const r = tipEl.getBoundingClientRect();
    let lx = ev.clientX + 14, ly = ev.clientY + 14;
    if (lx + r.width > innerWidth - 8) lx = ev.clientX - r.width - 14;
    if (ly + r.height > innerHeight - 8) ly = ev.clientY - r.height - 14;
    tipEl.style.left = Math.max(4, lx) + 'px'; tipEl.style.top = Math.max(4, ly) + 'px';
  }
  function untip() { if (tipEl) tipEl.style.display = 'none'; }
  document.addEventListener('touchstart', ev => { if (!(ev.target && ev.target.closest && ev.target.closest('canvas'))) untip(); }, { passive: true });
  window.addEventListener('scroll', () => untip(), { passive: true });

  // ---------- Systemprotokoll ----------
  const LOG = [];
  let logFilter = 'all';
  function log(msg, lvl) { LOG.unshift({ t: Date.now(), msg: String(msg), lvl: lvl || 'info' }); if (LOG.length > 250) LOG.length = 250; renderLog(); }
  function renderLog() {
    const el = $('labLog'); if (!el) return;
    const rows = LOG.filter(e => logFilter === 'all' || e.lvl === logFilter).slice(0, 120);
    el.innerHTML = rows.length ? rows.map(e => '<li class="lg-' + e.lvl + '"><span>' + new Date(e.t).toLocaleTimeString('de-DE') + '.' + String(e.t % 1000).padStart(3, '0') +
      '</span><b>' + e.lvl.toUpperCase() + '</b>' + esc(e.msg) + '</li>').join('') : '<li class="lg-info">Keine Einträge</li>';
  }

  // ---------- Telemetrie ----------
  const NET = { ok: 0, err: 0, lat: NaN, last: 0 };
  let ping = { ok: null, ms: NaN, ts: 0, fails: 0 };
  let scanning = false, scans = 0, lastBeatTs = 0;
  function net(url, ms, ok, status) {
    if (ok) NET.ok++; else NET.err++;
    NET.lat = isFinite(NET.lat) ? NET.lat * 0.85 + ms * 0.15 : ms; NET.last = Date.now();
    hb.blip(ok);
    if (!ok) { let host = url; try { host = new URL(url, location.href).host; } catch (e) { /* relativ */ } log('Anfrage fehlgeschlagen: ' + host + ' (' + (status || 'Netzwerk') + ', ' + Math.round(ms) + ' ms)', 'warn'); }
  }
  function setPing(ok, ms) {
    const wasDead = ping.fails >= 2;
    ping = { ok, ms, ts: Date.now(), fails: ok ? 0 : ping.fails + 1 };
    if (!ok && ping.fails === 2) log('Lokaler Server antwortet nicht – läuft das Konsolenfenster noch?', 'err');
    if (ok && wasDead) log('Verbindung zum lokalen Server wiederhergestellt', 'ok');
  }
  function tele() {
    if (!ctx || !$('tele')) return;
    const S = ctx.getS(), now = Date.now(), next = ctx.nextScanTs();
    const ageMs = data ? now - data.lastScanTs : NaN, left = isFinite(next) ? next - now : NaN, span = S.int * 60000;
    const set = (id, v, cls) => { const e = $(id); if (e) { e.textContent = v; e.className = cls || ''; } };
    set('tUp', dur(now - t0)); set('tScans', String(scans));
    set('tReq', NET.ok + ' / ' + NET.err, NET.err && NET.err > NET.ok * 0.2 ? 'wn' : '');
    set('tLat', isFinite(NET.lat) ? Math.round(NET.lat) + ' ms' : '–', NET.lat > 2500 ? 'wn' : '');
    set('tAge', isFinite(ageMs) ? dur(ageMs) : '–', ageMs > Math.max(span, 300000) * 1.5 ? 'wn' : '');
    set('tNext', scanning ? 'läuft' : S.int > 0 && isFinite(left) ? dur(Math.max(0, left)) : 'aus');
    const bar = $('tNextBar'); if (bar) bar.style.width = (scanning ? 100 : S.int > 0 && isFinite(left) ? clamp(100 - left / span * 100, 0, 100) : 0) + '%';
    set('tSrv', !ctx.local ? (navigator.onLine ? 'online' : 'offline') : !navigator.onLine ? 'offline' : ping.ok === null ? 'prüfe' : ping.ok ? Math.round(ping.ms) + ' ms' : 'offline', (!navigator.onLine || (ctx.local && ping.ok === false)) ? 'dn' : '');
    set('tPairs', data ? String(Object.keys(data.results).filter(s => !data.results[s].err).length) : '–');
    set('tBeat', lastBeatTs ? new Date(lastBeatTs).toLocaleTimeString('de-DE') : '–');
    hb.update();
  }

  // ---------- Heartbeat (EKG) ----------
  const hb = {
    mode: 'ok', bpm: 62, buf: [], acc: 0, last: 0, nextBeat: 0, beats: [], blips: [], raf: 0,
    g(t, m, s) { return Math.exp(-0.5 * ((t - m) / s) ** 2); },
    shape(t) { return 0.12 * this.g(t, 0.08, 0.025) - 0.12 * this.g(t, 0.165, 0.008) + 1.0 * this.g(t, 0.19, 0.009) - 0.26 * this.g(t, 0.215, 0.01) + 0.28 * this.g(t, 0.40, 0.04); },
    blip(ok) { this.blips.push({ t: performance.now() / 1000, a: ok ? 0.22 : -0.22 }); if (this.blips.length > 20) this.blips.shift(); },
    update() {
      const offline = !navigator.onLine || (ctx && ctx.local && ping.fails >= 2);
      this.mode = offline ? 'dead' : scanning ? 'busy' : data && data.demo ? 'warn' : 'ok';
      this.bpm = this.mode === 'dead' ? 0 : this.mode === 'busy' ? 118 : 62;
      const lab = $('hbLab'), bpm = $('hbBpm'), wrap = $('hb');
      if (wrap) wrap.className = 'hb hb-' + this.mode;
      if (lab) lab.textContent = { ok: 'AKTIV', busy: 'SCANNT', warn: 'DEMO', dead: 'KEINE VERBINDUNG' }[this.mode];
      if (bpm) bpm.textContent = this.bpm ? this.bpm + ' BPM' : '— BPM';
      if (reduceMotion) this.draw(0);
    },
    sample(now) {
      if (this.bpm && now >= this.nextBeat) { this.beats.push(now); this.nextBeat = now + 60 / this.bpm; lastBeatTs = Date.now(); if (this.beats.length > 4) this.beats.shift(); }
      let v = 0;
      if (this.bpm) for (const b of this.beats) { const dt = now - b; if (dt >= 0 && dt < 0.6) v += this.shape(dt); }
      for (const b of this.blips) { const dt = now - b.t; if (dt >= 0 && dt < 0.05) v += b.a * this.g(dt, 0.02, 0.006); }
      return v + (this.bpm ? (Math.random() - 0.5) * 0.03 : 0);
    },
    frame(ts) {
      const now = ts / 1000;
      if (!this.last) { this.last = now; this.nextBeat = now; }
      const dt = Math.min(0.1, now - this.last); this.last = now;
      this.acc += dt * 55;
      while (this.acc >= 1) { this.acc -= 1; this.buf.push(this.sample(now - this.acc / 55)); }
      this.draw(); this.raf = requestAnimationFrame(t => this.frame(t));
    },
    draw(staticMode) {
      const c = canvas($('hbCv')); if (!c) return;
      const { x, w, h } = c;
      if (this.buf.length > w) this.buf.splice(0, this.buf.length - w);
      const col = { ok: '#22e39a', busy: '#00e0c6', warn: '#ffc35c', dead: '#ff5c7a' }[this.mode];
      x.strokeStyle = dark() ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.06)';
      for (let gx = 0; gx < w; gx += 8) { x.beginPath(); x.moveTo(gx + 0.5, 0); x.lineTo(gx + 0.5, h); x.stroke(); }
      for (let gy = 0; gy < h; gy += 8) { x.beginPath(); x.moveTo(0, gy + 0.5); x.lineTo(w, gy + 0.5); x.stroke(); }
      const base = h * 0.66, amp = h * 0.55;
      if (staticMode !== undefined || reduceMotion) {
        x.strokeStyle = col; x.lineWidth = 1.6; x.beginPath();
        for (let px = 0; px < w; px++) { const t = (px % 60) / 55; const v = this.mode === 'dead' ? 0 : this.shape(t); px ? x.lineTo(px, base - v * amp) : x.moveTo(px, base - v * amp); }
        x.stroke(); return;
      }
      const n = this.buf.length, off = w - n;
      x.lineWidth = 1.6; x.strokeStyle = col; x.shadowColor = col; x.shadowBlur = 6;
      x.beginPath();
      for (let i = 0; i < n; i++) { const px = off + i, py = base - this.buf[i] * amp; i ? x.lineTo(px, py) : x.moveTo(px, py); }
      x.stroke(); x.shadowBlur = 0;
      const gr = x.createLinearGradient(0, 0, w, 0); gr.addColorStop(0, dark() ? 'rgba(7,8,15,1)' : 'rgba(238,240,248,1)'); gr.addColorStop(0.25, 'rgba(0,0,0,0)');
      x.fillStyle = gr; x.fillRect(0, 0, w * 0.25, h);
      if (n) { x.fillStyle = '#fff'; x.beginPath(); x.arc(w - 1.5, base - this.buf[n - 1] * amp, 2.2, 0, 7); x.fill(); }
    },
    start() { if (reduceMotion) { this.draw(0); return; } if (!this.raf) { this.last = 0; this.raf = requestAnimationFrame(t => this.frame(t)); } },
    stop() { if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; }
  };

  // ---------- Radar: Labor-Tabs ----------
  let labTab = 'matrix', sortKey = 'score', sortDir = -1, corrWin = 300, scatterPts = [];
  function okSyms() { return data ? Object.keys(data.results).filter(s => !data.results[s].err) : []; }

  function renderMatrix() {
    const el = $('labMatrix'); if (!el) return;
    const syms = okSyms();
    if (!syms.length) { el.innerHTML = '<p class="note">Noch keine Daten.</p>'; return; }
    const val = (s, k) => {
      const r = data.results[s].res, g = r.sig;
      if (k === 'sym') return s; if (k === 'score') return g.score; if (k === 'atr') return r.atrPct; if (k === 'crv') return g.crv;
      if (k === 'cost') return g.feeOk ? 1 : 0; return g.factors ? g.factors[k] : 0;
    };
    syms.sort((a, b) => { const va = val(a, sortKey), vb = val(b, sortKey); return (typeof va === 'string' ? va.localeCompare(vb) : (va - vb)) * sortDir; });
    const cols = [{ k: 'sym', n: 'Coin' }, { k: 'score', n: 'Σ Score' }].concat(FACT.map(x => ({ k: x.k, n: x.n, t: x.l + ' (max ±' + x.max + ')' })), [{ k: 'cost', n: 'Kosten', t: 'Kostenfilter bestanden (CRV nach Kosten ≥ 1,2)' }, { k: 'atr', n: 'ATR %', t: 'Average True Range relativ zum Kurs' }, { k: 'crv', n: 'CRV', t: 'Chance-Risiko-Verhältnis nach Kosten' }]);
    const head = '<thead><tr>' + cols.map(c => '<th scope="col" aria-sort="' + (sortKey === c.k ? (sortDir > 0 ? 'ascending' : 'descending') : 'none') + '"><button type="button" data-sort="' + c.k + '"' + (c.t ? ' title="' + esc(c.t) + '"' : '') + '>' + c.n + (sortKey === c.k ? (sortDir > 0 ? ' ▲' : ' ▼') : '') + '</button></th>').join('') + '</tr></thead>';
    const body = syms.map(s => {
      const r = data.results[s].res, g = r.sig, F = g.factors || {};
      return '<tr data-s="' + esc(s) + '" tabindex="0"><th scope="row">' + esc(s) + '</th><td style="background:' + heat(g.score, 80) + '"><b>' + g.score + '</b></td>' +
        FACT.map(x => '<td style="background:' + heat(F[x.k] || 0, x.max) + '">' + (F[x.k] ? (F[x.k] > 0 ? '+' : '') + F[x.k] : '·') + '</td>').join('') +
        '<td class="' + (g.feeOk ? 'up' : 'dn') + '">' + (g.feeOk ? '✓' : '✗') + '</td><td>' + f(r.atrPct, 2) + '</td><td class="' + (g.crv >= 1.2 ? 'up' : 'dn') + '">' + f(g.crv, 2) + '</td></tr>';
    }).join('');
    el.innerHTML = '<div class="tblwrap"><table class="mtx">' + head + '<tbody>' + body + '</tbody></table></div><p class="note">Zeile anklicken öffnet die Analyse. Spaltenköpfe sortieren. Farbintensität = Beitrag relativ zum Maximalwert des Faktors.</p>';
  }

  function renderCorr() {
    const el = $('labCorr'); if (!el) return;
    const syms = okSyms().slice(0, 25);
    if (syms.length < 2) { el.innerHTML = '<p class="note">Mindestens zwei Paare nötig.</p>'; return; }
    const ser = {}; syms.forEach(s => { ser[s] = data.results[s].raw; });
    const { M } = ST.corrMatrix(ser, corrWin);
    let sum = 0, cnt = 0, maxP = { v: -2 }, minP = { v: 2 };
    for (let i = 0; i < syms.length; i++) for (let j = i + 1; j < syms.length; j++) { const v = M[i][j]; if (isFinite(v)) { sum += v; cnt++; if (v > maxP.v) maxP = { v, a: syms[i], b: syms[j] }; if (v < minP.v) minP = { v, a: syms[i], b: syms[j] }; } }
    const avg = cnt ? sum / cnt : NaN;
    const head = '<thead><tr><th></th>' + syms.map(s => '<th scope="col" class="vt"><span>' + esc(s) + '</span></th>').join('') + '</tr></thead>';
    const body = syms.map((a, i) => '<tr><th scope="row">' + esc(a) + '</th>' + syms.map((b, j) => {
      const v = M[i][j], bg = !isFinite(v) ? 'transparent' : v >= 0 ? 'rgba(124,92,255,' + (0.08 + v * 0.75).toFixed(2) + ')' : 'rgba(255,92,122,' + (0.08 - v * 0.75).toFixed(2) + ')';
      return '<td style="background:' + bg + '" title="ρ(' + esc(a) + ', ' + esc(b) + ') = ' + f(v, 3) + '" data-i="' + i + '" data-j="' + j + '">' + (i === j ? '' : f(v, 2).replace('0,', ',')) + '</td>';
    }).join('') + '</tr>').join('');
    el.innerHTML = '<div class="row between wrapf" style="margin-bottom:8px"><div class="kv"><span>ρ̄ (Mittel)</span><b>' + f(avg, 3) + '</b></div>' +
      '<div class="kv"><span>max</span><b>' + (maxP.a ? esc(maxP.a + '/' + maxP.b) + ' ' + f(maxP.v, 2) : '–') + '</b></div><div class="kv"><span>min</span><b>' + (minP.a ? esc(minP.a + '/' + minP.b) + ' ' + f(minP.v, 2) : '–') + '</b></div>' +
      '<label class="inl">Fenster <select id="corrWin"><option value="100">100 Kerzen</option><option value="300">300 Kerzen</option><option value="900">900 Kerzen</option></select></label></div>' +
      '<div class="tblwrap"><table class="corr">' + head + '<tbody>' + body + '</tbody></table></div>' +
      '<p class="note">Pearson-Korrelation der Log-Renditen auf identischen Kerzen-Zeitstempeln. ' + (avg > 0.7 ? '<b class="wn">Hohe Gleichläufigkeit: mehrere Positionen sind faktisch eine Wette.</b>' : avg > 0.4 ? 'Mittlere Gleichläufigkeit.' : 'Geringe Gleichläufigkeit – gute Streuung.') + '</p>';
    $('corrWin').value = String(corrWin);
  }

  function renderScatter() {
    const c = canvas($('labScatter')); if (!c) return;
    const { x, w, h } = c, L = 42, R = 14, T = 12, B = 38;
    const syms = okSyms();
    scatterPts = [];
    if (!syms.length) return;
    const pts = syms.map(s => { const r = data.results[s]; const k = r.raw.slice(-24); const turn = k.reduce((a, b) => a + b.v * b.c, 0); return { s, xv: r.res.atrPct, yv: r.res.sig.score, turn, sig: r.res.sig.signal, crv: r.res.sig.crv }; });
    const xs = pts.map(p => p.xv), spanX = (Math.max(...xs) - Math.min(...xs)) || Math.max(...xs) * 0.2 || 1;
    const minX = Math.max(0, Math.min(...xs) - spanX * 0.25), maxX = Math.max(...xs) + spanX * 0.25;
    const maxT = Math.max(...pts.map(p => p.turn)) || 1;
    const X = v => L + (v - minX) / (maxX - minX) * (w - L - R);
    const Yc = v => T + (1 - (v + 100) / 200) * (h - T - B);
    x.font = MONO; x.fillStyle = css('--mut'); x.strokeStyle = dark() ? 'rgba(255,255,255,.08)' : 'rgba(0,0,0,.08)';
    for (const v of [-100, -50, 0, 25, 50, 100]) { x.beginPath(); x.moveTo(L, Yc(v)); x.lineTo(w - R, Yc(v)); x.stroke(); x.textAlign = 'right'; x.fillText(String(v), L - 6, Yc(v) + 3); }
    for (let k = 0; k <= 4; k++) { const v = minX + (maxX - minX) * k / 4; x.textAlign = 'center'; x.fillText(f(v, 2) + '%', clamp(X(v), L + 14, w - R - 14), h - B + 14); }
    x.fillStyle = 'rgba(34,227,154,.06)'; x.fillRect(L, Yc(100), w - L - R, Yc(50) - Yc(100));
    x.fillStyle = css('--mut'); x.textAlign = 'left'; x.fillText('KAUF-ZONE', L + 4, Yc(100) + 12);
    x.textAlign = 'center'; x.fillText('Volatilität ATR % →', (w + L) / 2, h - 4);
    x.save(); x.translate(10, (h - B) / 2); x.rotate(-Math.PI / 2); x.fillText('Signal-Score →', 0, 0); x.restore();
    for (const p of pts.sort((a, b) => b.turn - a.turn)) {
      const px = X(p.xv), py = Yc(p.yv), rad = 4 + Math.sqrt(p.turn / maxT) * 14;
      const col = p.sig === 'KAUF-SETUP' ? '34,227,154' : p.sig === 'BEOBACHTEN' ? '255,195,92' : p.sig === 'MEIDEN' ? '255,92,122' : '139,144,168';
      x.fillStyle = 'rgba(' + col + ',.28)'; x.strokeStyle = 'rgb(' + col + ')'; x.lineWidth = 1.4;
      x.beginPath(); x.arc(px, py, rad, 0, 7); x.fill(); x.stroke();
      x.fillStyle = css('--tx'); x.font = '700 10px "Segoe UI",sans-serif'; x.textAlign = 'center'; x.fillText(p.s, px, py - rad - 3);
      scatterPts.push({ px, py, rad, p });
    }
  }

  function renderLab() { if (labTab === 'matrix') renderMatrix(); else if (labTab === 'corr') renderCorr(); else if (labTab === 'scatter') renderScatter(); else renderLog(); }

  // ---------- Detail: interaktiver Chart ----------
  const CH = { n: 120, end: 0, show: { e9: false, e21: true, e50: true, e200: true, bb: true, vol: true, trades: true, lv: true }, low: 'rsi', hover: -1, drag: null };

  function drawMain() {
    if (!det) return;
    const c = canvas($('chart')); if (!c) return;
    const { x, w, h } = c, I = det.r.res.I, g = det.r.res.sig, raw = det.r.raw, N = I.c.length;
    const GUT = 58, W = w - GUT, ph = h * 0.66, lt = h * 0.74, lh = h - lt - 4;
    CH.n = clamp(CH.n, 20, N); CH.end = clamp(CH.end, 0, N - CH.n);
    const e = N - CH.end, s = e - CH.n, cw = W / CH.n;
    let mn = Infinity, mx = -Infinity;
    for (let i = s; i < e; i++) { mn = Math.min(mn, I.l[i]); mx = Math.max(mx, I.h[i]); if (CH.show.bb && isFinite(I.bb.up[i])) { mx = Math.max(mx, I.bb.up[i]); mn = Math.min(mn, I.bb.lo[i]); } }
    if (CH.show.lv && CH.end === 0) { mn = Math.min(mn, g.stop); mx = Math.max(mx, g.target); }
    const pad = (mx - mn) * 0.06; mn -= pad; mx += pad;
    const Y = v => ph - (v - mn) / (mx - mn) * ph, X = i => (i - s) * cw + cw / 2;
    const dk = dark(), mut = css('--mut');
    grid(x, W, ph, 5);
    x.font = MONO; x.fillStyle = mut; x.textAlign = 'left';
    for (let k = 0; k <= 5; k++) { const v = mx - (mx - mn) * k / 5; x.fillText(fpx(v), W + 6, Math.min(ph - 2, Math.max(9, ph * k / 5 + 3))); }
    const step = Math.max(1, Math.round(CH.n / 6));
    x.textAlign = 'center';
    for (let i = s; i < e; i += step) { const d = new Date(raw[i].t); x.fillText(d.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }), X(i), ph + 14); }
    if (CH.show.bb) {
      x.fillStyle = 'rgba(124,92,255,.08)'; x.beginPath(); let st = false;
      for (let i = s; i < e; i++) if (isFinite(I.bb.up[i])) { st ? x.lineTo(X(i), Y(I.bb.up[i])) : x.moveTo(X(i), Y(I.bb.up[i])); st = true; }
      for (let i = e - 1; i >= s; i--) if (isFinite(I.bb.lo[i])) x.lineTo(X(i), Y(I.bb.lo[i]));
      x.closePath(); x.fill();
    }
    if (CH.show.vol) {
      let vm = 0; for (let i = s; i < e; i++) vm = Math.max(vm, I.v[i]);
      for (let i = s; i < e; i++) { const vh = I.v[i] / (vm || 1) * ph * 0.18; x.fillStyle = I.c[i] >= I.o[i] ? 'rgba(34,227,154,.18)' : 'rgba(255,92,122,.18)'; x.fillRect(X(i) - cw * 0.35, ph - vh, cw * 0.7, vh); }
    }
    for (let i = s; i < e; i++) {
      const up = I.c[i] >= I.o[i]; x.strokeStyle = x.fillStyle = up ? '#22e39a' : '#ff5c7a';
      x.beginPath(); x.moveTo(X(i), Y(I.h[i])); x.lineTo(X(i), Y(I.l[i])); x.stroke();
      const y1 = Y(Math.max(I.o[i], I.c[i])), y2 = Y(Math.min(I.o[i], I.c[i]));
      x.fillRect(X(i) - cw * 0.33, y1, Math.max(1, cw * 0.66), Math.max(1, y2 - y1));
    }
    const line = (arr, col, lw) => { x.beginPath(); let st = false; for (let i = s; i < e; i++) { if (!isFinite(arr[i])) continue; st ? x.lineTo(X(i), Y(arr[i])) : x.moveTo(X(i), Y(arr[i])); st = true; } x.strokeStyle = col; x.lineWidth = lw || 1.5; x.stroke(); };
    if (CH.show.e9) line(I.e9, '#ffc35c', 1.2);
    if (CH.show.e21) line(I.e21, dk ? 'rgba(255,255,255,.85)' : 'rgba(10,15,40,.8)');
    if (CH.show.e50) line(I.e50, '#b8a9ff');
    if (CH.show.e200) line(I.e200, '#ff8a5c', 1.8);
    if (CH.show.trades) for (const t of det.r.res.bt.trades) {
      if (t.i0 >= s && t.i0 < e) { x.fillStyle = '#00e0c6'; const yy = Y(I.l[t.i0]) + 10; x.beginPath(); x.moveTo(X(t.i0), yy - 6); x.lineTo(X(t.i0) - 5, yy + 2); x.lineTo(X(t.i0) + 5, yy + 2); x.fill(); }
      if (t.i1 >= s && t.i1 < e) { x.fillStyle = t.ret > 0 ? '#22e39a' : '#ff5c7a'; const yy = Y(I.h[t.i1]) - 10; x.beginPath(); x.moveTo(X(t.i1), yy + 6); x.lineTo(X(t.i1) - 5, yy - 2); x.lineTo(X(t.i1) + 5, yy - 2); x.fill(); }
    }
    if (CH.show.lv) {
      const hl = (v, col, lbl) => { if (v < mn || v > mx) return; x.setLineDash([5, 4]); x.strokeStyle = col; x.lineWidth = 1.1; x.beginPath(); x.moveTo(0, Y(v)); x.lineTo(W, Y(v)); x.stroke(); x.setLineDash([]);
        x.fillStyle = col; x.fillRect(W, Y(v) - 7, GUT, 14); x.fillStyle = '#0b0d18'; x.font = MONO; x.textAlign = 'left'; x.fillText(lbl, W + 3, Y(v) + 3); };
      hl(g.target, '#22e39a', 'ZIEL'); hl(g.stop, '#ff5c7a', 'STOP'); hl(g.entry, '#00e0c6', 'ENTRY');
    }
    x.fillStyle = dk ? 'rgba(255,255,255,.035)' : 'rgba(0,0,0,.035)'; x.fillRect(0, lt, W, lh);
    const PY = (v, lo, hi) => lt + lh - (v - lo) / (hi - lo) * lh;
    x.font = MONO; x.fillStyle = mut; x.textAlign = 'left';
    if (CH.low === 'rsi' || CH.low === 'adx') {
      const arr = CH.low === 'rsi' ? I.rsi : I.adx, lines = CH.low === 'rsi' ? [[70, 'rgba(255,92,122,.5)'], [30, 'rgba(34,227,154,.5)'], [50, 'rgba(139,144,168,.3)']] : [[25, 'rgba(255,195,92,.5)'], [15, 'rgba(139,144,168,.4)']];
      for (const [v, col] of lines) { x.strokeStyle = col; x.beginPath(); x.moveTo(0, PY(v, 0, 100)); x.lineTo(W, PY(v, 0, 100)); x.stroke(); x.fillText(String(v), W + 6, PY(v, 0, 100) + 3); }
      x.beginPath(); let st = false; for (let i = s; i < e; i++) { if (!isFinite(arr[i])) continue; const yy = PY(arr[i], 0, 100); st ? x.lineTo(X(i), yy) : x.moveTo(X(i), yy); st = true; }
      x.strokeStyle = CH.low === 'rsi' ? '#ffc35c' : '#00e0c6'; x.lineWidth = 1.4; x.stroke();
      x.fillText(CH.low.toUpperCase() + '(14) ' + f(arr[e - 1], 1), 4, lt + 11);
    } else {
      let a = 0; for (let i = s; i < e; i++) for (const v of [I.macd[i], I.macdSig[i], I.macdHist[i]]) if (isFinite(v)) a = Math.max(a, Math.abs(v));
      a = a || 1; const z = PY(0, -a, a);
      x.strokeStyle = 'rgba(139,144,168,.4)'; x.beginPath(); x.moveTo(0, z); x.lineTo(W, z); x.stroke();
      for (let i = s; i < e; i++) { const v = I.macdHist[i]; if (!isFinite(v)) continue; x.fillStyle = v >= 0 ? 'rgba(34,227,154,.55)' : 'rgba(255,92,122,.55)'; const yy = PY(v, -a, a); x.fillRect(X(i) - cw * 0.3, Math.min(z, yy), cw * 0.6, Math.abs(yy - z)); }
      const ln = (arr, col) => { x.beginPath(); let st = false; for (let i = s; i < e; i++) { if (!isFinite(arr[i])) continue; const yy = PY(arr[i], -a, a); st ? x.lineTo(X(i), yy) : x.moveTo(X(i), yy); st = true; } x.strokeStyle = col; x.lineWidth = 1.3; x.stroke(); };
      ln(I.macd, '#00e0c6'); ln(I.macdSig, '#ff8a5c');
      x.fillStyle = mut; x.fillText('MACD(12,26,9) ' + f(I.macdHist[e - 1], 4), 4, lt + 11);
    }
    const hi = CH.hover;
    if (hi >= s && hi < e) {
      x.strokeStyle = dk ? 'rgba(255,255,255,.35)' : 'rgba(0,0,0,.35)'; x.setLineDash([3, 3]); x.lineWidth = 1;
      x.beginPath(); x.moveTo(X(hi), 0); x.lineTo(X(hi), h); x.stroke();
      x.beginPath(); x.moveTo(0, Y(I.c[hi])); x.lineTo(W, Y(I.c[hi])); x.stroke(); x.setLineDash([]);
      x.fillStyle = '#7c5cff'; x.fillRect(W, Y(I.c[hi]) - 7, GUT, 14); x.fillStyle = '#fff'; x.textAlign = 'left'; x.fillText(fpx(I.c[hi]), W + 3, Y(I.c[hi]) + 3);
    }
    readout(hi >= s && hi < e ? hi : e - 1);
    const zoomEl = $('chZoom'); if (zoomEl) zoomEl.textContent = CH.n + ' Kerzen' + (CH.end ? ' · −' + CH.end : '');
  }

  function readout(i) {
    const el = $('chRead'); if (!el || !det) return;
    const I = det.r.res.I, d = new Date(det.r.raw[i].t), chg = i > 0 ? (I.c[i] / I.c[i - 1] - 1) * 100 : NaN;
    el.innerHTML = '<span>' + d.toLocaleDateString('de-DE') + ' ' + d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + '</span>' +
      '<span>O <b>' + fpx(I.o[i]) + '</b></span><span>H <b>' + fpx(I.h[i]) + '</b></span><span>L <b>' + fpx(I.l[i]) + '</b></span><span>C <b>' + fpx(I.c[i]) + '</b></span>' +
      '<span class="' + (chg >= 0 ? 'up' : 'dn') + '">' + fp(chg, 2, true) + '</span><span>EMA21 <b>' + fpx(I.e21[i]) + '</b></span><span>RSI <b>' + f(I.rsi[i], 1) + '</b></span>' +
      '<span>ADX <b>' + f(I.adx[i], 1) + '</b></span><span>ATR <b>' + fpx(I.atr[i]) + '</b></span><span>Vol-z <b>' + f(I.volZ[i], 2) + '</b></span>';
  }

  function chartIndexAt(ev) {
    const r = $('chart').getBoundingClientRect(), W = r.width - 58;
    const N = det.r.res.I.c.length, e = N - CH.end, s = e - CH.n;
    const px = ev.clientX - r.left; if (px > W) return -1;
    return clamp(s + Math.floor(px / (W / CH.n)), s, e - 1);
  }

  function bindChart() {
    const cv = $('chart');
    cv.addEventListener('mousemove', ev => {
      if (!det) return;
      if (CH.drag) { const W = cv.clientWidth - 58; const d = Math.round((ev.clientX - CH.drag.x) / (W / CH.n)); CH.end = CH.drag.end + d; drawMain(); return; }
      CH.hover = chartIndexAt(ev); drawMain();
    });
    cv.addEventListener('mouseleave', () => { CH.hover = -1; CH.drag = null; if (det) drawMain(); });
    cv.addEventListener('mousedown', ev => { CH.drag = { x: ev.clientX, end: CH.end }; cv.style.cursor = 'grabbing'; });
    window.addEventListener('mouseup', () => { CH.drag = null; cv.style.cursor = 'crosshair'; });
    cv.addEventListener('wheel', ev => {
      if (!det) return; ev.preventDefault();
      const N = det.r.res.I.c.length, i = chartIndexAt(ev), old = CH.n;
      CH.n = clamp(Math.round(CH.n * (ev.deltaY > 0 ? 1.15 : 0.87)), 20, N);
      if (i >= 0) { const e = N - CH.end, frac = (e - i) / old; CH.end = clamp(N - Math.round(i + frac * CH.n), 0, N - CH.n); }
      drawMain();
    }, { passive: false });
    cv.addEventListener('dblclick', () => { CH.n = 120; CH.end = 0; drawMain(); });
    // Touch: ein Finger waagerecht = verschieben, zwei Finger = zoomen, Tippen = Werte, Doppeltipp = Reset
    const tp = new Map(); let pinch = null, pan = null, lastTap = 0;
    cv.addEventListener('pointerdown', ev => { if (ev.pointerType === 'mouse' || !det) return; tp.set(ev.pointerId, ev.clientX);
      if (tp.size === 2) { const xs = [...tp.values()]; pinch = { d: Math.abs(xs[0] - xs[1]) || 1, n: CH.n, end: CH.end }; pan = null; }
      else pan = { x: ev.clientX, end: CH.end, moved: false }; });
    cv.addEventListener('pointermove', ev => { if (ev.pointerType === 'mouse' || !det || !tp.has(ev.pointerId)) return; tp.set(ev.pointerId, ev.clientX);
      const N = det.r.res.I.c.length, W = cv.clientWidth - 58;
      if (pinch && tp.size === 2) { const xs = [...tp.values()], d = Math.abs(xs[0] - xs[1]) || 1; CH.n = clamp(Math.round(pinch.n * pinch.d / d), 20, N); CH.end = clamp(pinch.end, 0, N - CH.n); CH.hover = -1; drawMain(); return; }
      if (pan) { const dx = ev.clientX - pan.x; if (Math.abs(dx) > 6) pan.moved = true; if (pan.moved) { CH.end = pan.end + Math.round(dx / (W / CH.n)); CH.hover = -1; drawMain(); } } });
    const tEnd = ev => { if (ev.pointerType === 'mouse' || !tp.has(ev.pointerId)) return; tp.delete(ev.pointerId);
      if (ev.type === 'pointerup' && pan && !pan.moved && !pinch && det) { const now = Date.now(); if (now - lastTap < 320) { CH.n = 120; CH.end = 0; CH.hover = -1; } else CH.hover = chartIndexAt(ev); lastTap = now; drawMain(); }
      if (tp.size < 2) pinch = null; if (!tp.size) pan = null; };
    cv.addEventListener('pointerup', tEnd); cv.addEventListener('pointercancel', tEnd);
    cv.addEventListener('keydown', ev => {
      if (!det) return; const k = ev.key;
      if (k === 'ArrowLeft') CH.end += Math.max(1, Math.round(CH.n / 10)); else if (k === 'ArrowRight') CH.end -= Math.max(1, Math.round(CH.n / 10));
      else if (k === '+' || k === '=') CH.n = Math.round(CH.n * 0.85); else if (k === '-') CH.n = Math.round(CH.n * 1.18); else if (k === 'Home') { CH.n = 120; CH.end = 0; } else return;
      ev.preventDefault(); drawMain();
    });
    $('chTools').addEventListener('change', ev => { const t = ev.target; if (t.dataset.ind) { CH.show[t.dataset.ind] = t.checked; drawMain(); } if (t.id === 'chLow') { CH.low = t.value; drawMain(); } });
    $('chRange').addEventListener('click', ev => { const b = ev.target.closest('button[data-n]'); if (!b || !det) return; CH.n = b.dataset.n === 'all' ? det.r.res.I.c.length : +b.dataset.n; CH.end = 0; document.querySelectorAll('#chRange button').forEach(x => x.classList.toggle('on', x === b)); drawMain(); });
  }

  // ---------- Detail: Faktor-Profil ----------
  let spiderPts = [];
  function drawSpider() {
    if (!det) return;
    const c = canvas($('spider')); if (!c) return;
    const { x, w, h } = c, cx = w / 2, cy = h / 2 + 4, R = Math.min(w, h) / 2 - 30, F = det.r.res.sig.factors || {}, n = FACT.length;
    const ang = i => -Math.PI / 2 + i * 2 * Math.PI / n;
    x.strokeStyle = dark() ? 'rgba(255,255,255,.1)' : 'rgba(0,0,0,.1)'; x.lineWidth = 1;
    for (const q of [0.25, 0.5, 0.75, 1]) { x.beginPath(); for (let i = 0; i <= n; i++) { const a = ang(i % n); const px = cx + Math.cos(a) * R * q, py = cy + Math.sin(a) * R * q; i ? x.lineTo(px, py) : x.moveTo(px, py); } x.stroke(); }
    x.strokeStyle = 'rgba(139,144,168,.6)'; x.setLineDash([2, 3]); x.beginPath(); for (let i = 0; i <= n; i++) { const a = ang(i % n); const px = cx + Math.cos(a) * R * 0.5, py = cy + Math.sin(a) * R * 0.5; i ? x.lineTo(px, py) : x.moveTo(px, py); } x.stroke(); x.setLineDash([]);
    spiderPts = [];
    x.font = '600 10px "Segoe UI",sans-serif'; x.fillStyle = css('--mut');
    const poly = FACT.map((fa, i) => { const v = clamp((F[fa.k] || 0) / fa.max, -1, 1), q = 0.5 + v * 0.5, a = ang(i); const px = cx + Math.cos(a) * R * q, py = cy + Math.sin(a) * R * q; spiderPts.push({ px, py, fa, val: F[fa.k] || 0 });
      x.textAlign = Math.cos(a) > 0.2 ? 'left' : Math.cos(a) < -0.2 ? 'right' : 'center'; x.fillText(fa.n, cx + Math.cos(a) * (R + 8), cy + Math.sin(a) * (R + 8) + 3); return [px, py]; });
    x.beginPath(); poly.forEach(([px, py], i) => i ? x.lineTo(px, py) : x.moveTo(px, py)); x.closePath();
    const sc = det.r.res.sig.score;
    x.fillStyle = sc >= 25 ? 'rgba(34,227,154,.22)' : sc <= -25 ? 'rgba(255,92,122,.22)' : 'rgba(124,92,255,.22)'; x.fill();
    x.strokeStyle = sc >= 25 ? '#22e39a' : sc <= -25 ? '#ff5c7a' : '#7c5cff'; x.lineWidth = 2; x.stroke();
    for (const p of spiderPts) { x.fillStyle = p.val > 0 ? '#22e39a' : p.val < 0 ? '#ff5c7a' : '#8b90a8'; x.beginPath(); x.arc(p.px, p.py, 3.5, 0, 7); x.fill(); }
  }

  // ---------- Detail: What-if & Sensitivität ----------
  const WI = { stop: 1.5, target: 3, hold: 48, fee: 0.25 };
  function runWhatIf() {
    if (!det) return;
    const r = det.r, I = r.res.I, closed = r.raw.slice(0, I.c.length);
    const res = E.withCfg({ stopAtr: WI.stop, targetAtr: WI.target }, () => ({ bt: E.backtest(I, closed, WI.fee, WI.hold), sig: E.scoreAt(I, I.c.length - 1, WI.fee, false) }));
    const g = res.sig, bt = res.bt, rt = 2 * WI.fee, be = (g.riskPct + rt) / (g.targetPct + g.riskPct) * 100;
    const set = (id, v, cls) => { const e = $(id); if (e) { e.textContent = v; if (cls !== undefined) e.className = cls; } };
    set('wiStopV', f(WI.stop, 1) + '×'); set('wiTgtV', f(WI.target, 1) + '×'); set('wiHoldV', WI.hold + ' K.'); set('wiFeeV', f(WI.fee, 2) + ' %');
    set('wiCrv', f(g.crv, 2) + ' : 1', g.crv >= 1.2 ? 'up' : 'dn'); set('wiRisk', fp(-g.riskPct)); set('wiTgt2', fp(g.targetPct, 2, true));
    set('wiBe', fp(be, 1)); set('wiN', String(bt.n)); set('wiWin', bt.n ? fp(bt.winRate, 1) : '–', bt.n ? (bt.winRate >= be ? 'up' : 'dn') : '');
    set('wiNet', fp(bt.net, 2, true), bt.net >= 0 ? 'up' : 'dn'); set('wiPf', !bt.n ? '–' : isFinite(bt.pf) ? f(bt.pf, 2) : '∞'); set('wiDD', fp(-bt.maxDD, 1));
    set('wiSig', g.signal + ' (' + g.score + ')');
    drawEquity(bt, I);
  }
  function drawEquity(bt, I) {
    const c = canvas($('wiEq')); if (!c) return;
    const { x, w, h } = c, s0 = 210, N = I.c.length;
    if (N <= s0 + 2) return;
    const eq = new Array(N).fill(NaN); let cur = 100, ti = 0; const tr = bt.trades;
    for (let i = s0; i < N; i++) { while (ti < tr.length && tr[ti].i1 <= i) { cur = tr[ti].eq; ti++; } eq[i] = cur; }
    const bh = I.c.map((v, i) => i < s0 ? NaN : v / I.c[s0] * 100);
    let mn = Infinity, mx = -Infinity; for (let i = s0; i < N; i++) { mn = Math.min(mn, eq[i], bh[i]); mx = Math.max(mx, eq[i], bh[i]); }
    const pad = (mx - mn) * 0.08 || 1; mn -= pad; mx += pad;
    const X = i => (i - s0) / (N - 1 - s0) * (w - 40), Y = v => h - 14 - (v - mn) / (mx - mn) * (h - 22);
    grid(x, w - 40, h - 14, 4);
    x.font = MONO; x.fillStyle = css('--mut'); x.textAlign = 'left';
    for (let k = 0; k <= 3; k++) { const v = mn + (mx - mn) * k / 3; x.fillText(f(v, 0), w - 36, Y(v) + 3); }
    x.strokeStyle = 'rgba(139,144,168,.6)'; x.setLineDash([2, 3]); x.beginPath(); x.moveTo(0, Y(100)); x.lineTo(w - 40, Y(100)); x.stroke(); x.setLineDash([]);
    const ln = (arr, col, lw) => { x.beginPath(); let st = false; for (let i = s0; i < N; i++) { if (!isFinite(arr[i])) continue; st ? x.lineTo(X(i), Y(arr[i])) : x.moveTo(X(i), Y(arr[i])); st = true; } x.strokeStyle = col; x.lineWidth = lw; x.stroke(); };
    ln(bh, 'rgba(139,144,168,.8)', 1.2); ln(eq, '#7c5cff', 2);
    x.fillStyle = '#7c5cff'; x.fillText('Strategie', 4, 10); x.fillStyle = css('--mut'); x.fillText('Buy & Hold', 70, 10);
  }
  let sensRun = 0;
  async function runSens() {
    if (!det) return;
    const run = ++sensRun, sym = det.sym, btn = $('sensBtn'); btn.disabled = true;
    const t = performance.now(), r = det.r, I = r.res.I, closed = r.raw.slice(0, I.c.length);
    const stops = [0.75, 1, 1.5, 2, 2.5, 3], tgts = [1.5, 2, 3, 4, 5, 6], M = stops.map(() => []);
    for (let i = 0; i < stops.length; i++) for (let j = 0; j < tgts.length; j++) {
      if (run !== sensRun || !det || det.sym !== sym) { btn.disabled = false; return; }
      M[i][j] = E.withCfg({ stopAtr: stops[i], targetAtr: tgts[j] }, () => E.backtest(I, closed, WI.fee, WI.hold));
      btn.textContent = 'Berechne ' + (i * tgts.length + j + 1) + '/36 …';
      await new Promise(res => setTimeout(res, 0));
    }
    let best = null; M.forEach((row, i) => row.forEach((b, j) => { if (b.n && (!best || b.net > best.b.net)) best = { b, i, j }; }));
    const mxAbs = Math.max(1, ...M.flat().map(b => Math.abs(b.net))), ms = Math.round(performance.now() - t);
    $('sensOut').innerHTML = '<div class="tblwrap"><table class="mtx sens"><thead><tr><th>Stop ↓ · Ziel →</th>' + tgts.map(v => '<th>' + f(v, 1) + '×</th>').join('') + '</tr></thead><tbody>' +
      M.map((row, i) => '<tr><th scope="row">' + f(stops[i], 2) + '×</th>' + row.map((b, j) => '<td tabindex="0" data-st="' + stops[i] + '" data-tg="' + tgts[j] + '" style="background:' + heat(b.net, mxAbs) + (best && best.i === i && best.j === j ? ';outline:2px solid #00e0c6' : '') + '" title="' + b.n + ' Trades · Treffer ' + f(b.winRate, 0) + ' % · PF ' + (isFinite(b.pf) ? f(b.pf, 2) : '∞') + ' · MaxDD ' + f(b.maxDD, 1) + ' %">' + (b.n ? fp(b.net, 1, true) : '–') + '<small>n=' + b.n + '</small></td>').join('') + '</tr>').join('') +
      '</tbody></table></div><p class="note">36 Backtests in ' + ms + ' ms. Zelle anklicken übernimmt die Parameter. <b class="wn">Achtung Overfitting:</b> Der beste Wert auf derselben Historie ist kein verlässlicher Zukunftswert.</p>';
    btn.disabled = false; btn.textContent = 'Neu berechnen';
    log('Sensitivitätsanalyse ' + sym + ': 36 Parameter-Kombinationen in ' + ms + ' ms', 'info');
  }

  // ---------- Detail: Statistik ----------
  let histMeta = null;
  function renderStats() {
    if (!det) return;
    const S = ctx.getS(), st = ST.riskStats(det.r.res.I.c, BARS_YEAR[S.tf] || 8760);
    const el = $('statTbl'); if (!el) return;
    if (!st) { el.innerHTML = '<p class="note">Zu wenig Daten.</p>'; return; }
    const hI = st.hurst > 0.55 ? 'trendfolgend' : st.hurst < 0.45 ? 'mean-reverting' : 'Zufallsweg-nah';
    const rows = [
      ['n', String(st.n), 'Anzahl Log-Renditen (max. 500 Kerzen)'], ['μ', fp(st.mean * 100, 4, true), 'Mittlere Log-Rendite je Kerze'],
      ['σ', fp(st.sd * 100, 3), 'Standardabweichung je Kerze'], ['σ p.a.', fp(st.annVol * 100, 1), 'Annualisierte Volatilität (σ·√Kerzen/Jahr)'],
      ['Schiefe γ₁', f(st.skew, 3), 'Asymmetrie: < 0 = häufiger große Verluste'], ['Exz.-Kurtosis γ₂', f(st.exKurt, 3), 'Fat Tails: > 0 = Extremereignisse häufiger als normalverteilt'],
      ['Jarque-Bera', f(st.jb, 1) + ' (p=' + (st.jbP < 0.001 ? '<0,001' : f(st.jbP, 3)) + ')', 'Test auf Normalverteilung; p < 0,05 → nicht normalverteilt'],
      ['VaR 95 %', fp(-st.var95 * 100, 3), 'In 95 % der Kerzen ist der Verlust kleiner als dieser Wert (historisch)'],
      ['CVaR 95 %', fp(-st.cvar95 * 100, 3), 'Durchschnittsverlust in den schlechtesten 5 % der Kerzen'],
      ['Sharpe p.a.', f(st.sharpe, 2), 'Rendite/Risiko annualisiert, ohne risikolosen Zins'], ['Sortino p.a.', f(st.sortino, 2), 'Wie Sharpe, nur Abwärtsrisiko'],
      ['ρ₁ Autokorr.', f(st.ac1, 3), 'Korrelation aufeinanderfolgender Renditen'], ['Hurst H', f(st.hurst, 3) + ' · ' + hI, 'R/S-Schätzung: > 0,5 trendfolgend, < 0,5 mean-reverting']
    ];
    el.innerHTML = '<table class="kvt">' + rows.map(r => '<tr title="' + esc(r[2]) + '"><th>' + r[0] + '</th><td>' + r[1] + '</td></tr>').join('') + '</table>';
    drawHist(st);
  }
  function drawHist(st) {
    const c = canvas($('hist')); if (!c) return;
    const { x, w, h } = c, H = ST.histogram(st.r, 40); if (!H) return;
    const B = 16, maxC = Math.max(...H.cnt), bw = w / H.cnt.length;
    histMeta = { H, bw, st };
    grid(x, w, h - B, 4);
    H.cnt.forEach((n, i) => { const mid = H.lo + (i + 0.5) * H.w; x.fillStyle = mid < -st.var95 ? 'rgba(255,92,122,.65)' : mid < 0 ? 'rgba(255,92,122,.35)' : 'rgba(34,227,154,.4)'; const bh = n / maxC * (h - B - 10); x.fillRect(i * bw + 1, h - B - bh, bw - 2, bh); });
    x.beginPath(); for (let px = 0; px <= w; px += 2) { const v = H.lo + px / w * (H.hi - H.lo); const pdf = Math.exp(-0.5 * ((v - st.mean) / st.sd) ** 2) / (st.sd * Math.sqrt(2 * Math.PI)); const yy = h - B - pdf * H.w * H.n / maxC * (h - B - 10); px ? x.lineTo(px, yy) : x.moveTo(px, yy); }
    x.strokeStyle = '#b8a9ff'; x.lineWidth = 1.6; x.stroke();
    const vx = (-st.var95 - H.lo) / (H.hi - H.lo) * w;
    x.strokeStyle = '#ff5c7a'; x.setLineDash([4, 3]); x.beginPath(); x.moveTo(vx, 0); x.lineTo(vx, h - B); x.stroke(); x.setLineDash([]);
    x.font = MONO; x.fillStyle = '#ff5c7a'; x.textAlign = 'left'; x.fillText('VaR95', vx + 3, 10);
    x.fillStyle = css('--mut'); x.textAlign = 'center';
    for (const q of [0, 0.25, 0.5, 0.75, 1]) { const v = H.lo + (H.hi - H.lo) * q; x.fillText(f(v * 100, 2) + '%', clamp(q * w, 22, w - 22), h - 3); }
    x.textAlign = 'right'; x.fillStyle = '#b8a9ff'; x.fillText('N(μ,σ)', w - 4, 10);
  }

  // ---------- Detail: Monte-Carlo ----------
  const MC = { paths: 1000, horizon: 48, seed: 7, res: null, timer: 0 };
  function runMC() {
    if (!det) return;
    const g = det.r.res.sig, r = ST.logReturns(det.r.res.I.c).slice(-500);
    if (r.length < 50 || !(g.entry > g.stop)) { $('mcMeta').textContent = 'Zu wenig Daten'; return; }
    const t = performance.now();
    MC.res = ST.monteCarlo(r, { paths: MC.paths, horizon: MC.horizon, seed: MC.seed, entry: g.entry, stop: g.stop, target: g.target });
    const m = MC.res, ms = Math.round(performance.now() - t);
    const set = (id, v, cls) => { const e = $(id); if (e) { e.textContent = v; if (cls !== undefined) e.className = cls; } };
    set('mcPathsV', String(MC.paths)); set('mcHorV', MC.horizon + ' K.');
    set('mcPT', fp(m.pTarget * 100, 1), 'up'); set('mcPS', fp(m.pStop * 100, 1), 'dn'); set('mcPN', fp(m.pNone * 100, 1));
    set('mcMed', fp(m.medEnd * 100, 2, true)); set('mcQ', fp(m.q05End * 100, 1, true) + ' … ' + fp(m.q95End * 100, 1, true));
    const ev = m.pTarget * (g.targetPct - 2 * WI.fee) - m.pStop * (g.riskPct + 2 * WI.fee);
    set('mcEV', fp(ev, 2, true), ev >= 0 ? 'up' : 'dn');
    set('mcMeta', MC.paths + ' Pfade × ' + MC.horizon + ' Schritte · Seed ' + MC.seed + ' · ' + ms + ' ms');
    drawFan();
  }
  function drawFan(hover) {
    if (!MC.res) return;
    const c = canvas($('mcCv')); if (!c) return;
    const { x, w, h } = c, m = MC.res, H = MC.horizon, GUT = 70, W = w - GUT;
    let mn = Math.min(m.dn * 1.3, m.bands[0][H]), mx = Math.max(m.up * 1.3, m.bands[4][H]);
    for (const p of m.samples) for (const v of p) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
    const X = i => i / H * W, Y = v => h - 16 - (v - mn) / (mx - mn) * (h - 26);
    grid(x, W, h - 16, 4);
    for (const p of m.samples) { x.beginPath(); p.forEach((v, i) => i ? x.lineTo(X(i), Y(v)) : x.moveTo(X(i), Y(v))); x.strokeStyle = 'rgba(124,92,255,.12)'; x.lineWidth = 1; x.stroke(); }
    const band = (a, b, col) => { x.beginPath(); for (let i = 0; i <= H; i++) x.lineTo(X(i), Y(m.bands[a][i])); for (let i = H; i >= 0; i--) x.lineTo(X(i), Y(m.bands[b][i])); x.closePath(); x.fillStyle = col; x.fill(); };
    band(0, 4, 'rgba(0,224,198,.10)'); band(1, 3, 'rgba(0,224,198,.20)');
    x.beginPath(); for (let i = 0; i <= H; i++) i ? x.lineTo(X(i), Y(m.bands[2][i])) : x.moveTo(X(i), Y(m.bands[2][i])); x.strokeStyle = '#00e0c6'; x.lineWidth = 2; x.stroke();
    const hl = (v, col, l) => { x.setLineDash([5, 4]); x.strokeStyle = col; x.lineWidth = 1.2; x.beginPath(); x.moveTo(0, Y(v)); x.lineTo(W, Y(v)); x.stroke(); x.setLineDash([]); x.fillStyle = col; x.font = MONO; x.textAlign = 'left'; x.fillText(l + ' ' + fp((Math.exp(v) - 1) * 100, 1, true), W + 2, Y(v) + 3); };
    hl(m.up, '#22e39a', 'Z'); hl(m.dn, '#ff5c7a', 'S'); hl(0, 'rgba(139,144,168,.7)', '0');
    x.fillStyle = css('--mut'); x.font = MONO; x.textAlign = 'center';
    for (let k = 0; k <= 4; k++) { const i = Math.round(H * k / 4); x.fillText('t+' + i, clamp(X(i), 14, W - 14), h - 3); }
    if (hover !== undefined && hover >= 0) {
      x.strokeStyle = 'rgba(139,144,168,.7)'; x.beginPath(); x.moveTo(X(hover), 0); x.lineTo(X(hover), h - 16); x.stroke();
      const qs = m.bands.map(b => (Math.exp(b[hover]) - 1) * 100);
      $('mcHover').textContent = 't+' + hover + ' · P5 ' + f(qs[0], 2) + ' % · P25 ' + f(qs[1], 2) + ' % · Median ' + f(qs[2], 2) + ' % · P75 ' + f(qs[3], 2) + ' % · P95 ' + f(qs[4], 2) + ' %';
    }
  }

  // ---------- Depot: Equity-Kurve ----------
  let lastP = null;
  function depot(P) {
    lastP = P;
    const c = canvas($('depEq')); if (!c) return;
    const { x, w, h } = c, hist = P.hist.slice().reverse();
    const pts = [P.start]; hist.forEach(t => pts.push(pts[pts.length - 1] + t.pnl));
    if (pts.length < 2) { x.font = '600 12px "Segoe UI",sans-serif'; x.fillStyle = css('--mut'); x.textAlign = 'center'; x.fillText('Equity-Kurve erscheint nach dem ersten abgeschlossenen Trade', w / 2, h / 2); return; }
    let mn = Math.min(...pts), mx = Math.max(...pts); const pad = (mx - mn) * 0.1 || 1; mn -= pad; mx += pad;
    const X = i => i / (pts.length - 1) * (w - 50), Y = v => h - 8 - (v - mn) / (mx - mn) * (h - 16);
    grid(x, w - 50, h, 4);
    let peak = pts[0]; x.fillStyle = 'rgba(255,92,122,.15)';
    pts.forEach((v, i) => { peak = Math.max(peak, v); if (v < peak && i) x.fillRect(X(i - 1), Y(peak), X(i) - X(i - 1), Y(v) - Y(peak)); });
    x.beginPath(); pts.forEach((v, i) => i ? x.lineTo(X(i), Y(v)) : x.moveTo(X(i), Y(v))); x.strokeStyle = '#7c5cff'; x.lineWidth = 2; x.stroke();
    x.font = MONO; x.fillStyle = css('--mut'); x.textAlign = 'left'; x.fillText(f(mx - pad, 0) + ' €', w - 46, 12); x.fillText(f(mn + pad, 0) + ' €', w - 46, h - 4);
  }

  // ---------- Öffentliche Schnittstelle ----------
  function afterScan(d) {
    data = d; scans++;
    const n = okSyms().length, buys = okSyms().filter(s => d.results[s].res.sig.signal === 'KAUF-SETUP');
    log('Scan #' + scans + ' abgeschlossen: ' + n + ' Paare, ' + buys.length + ' Kauf-Setup(s)' + (buys.length ? ' [' + buys.join(', ') + ']' : '') + (d.demo ? ' · DEMO-Daten' : ''), d.demo ? 'warn' : 'ok');
    renderLab();
  }
  function scanState(on) { scanning = on; if (on) log('Scan gestartet', 'info'); tele(); }
  function syncWI() { $('wiStop').value = WI.stop; $('wiTgt').value = WI.target; $('wiHold').value = WI.hold; $('wiFee').value = WI.fee; }
  function detail(sym, r) {
    const changed = !det || det.sym !== sym;
    det = { sym, r };
    if (changed) { CH.end = 0; CH.hover = -1; WI.stop = E.CFG.stopAtr; WI.target = E.CFG.targetAtr; WI.hold = 48; WI.fee = Number(ctx.getS().fee); syncWI(); $('sensOut').innerHTML = '<p class="note">Berechnet 36 Backtests (Stop × Ziel) auf der vorhandenen Historie.</p>'; $('sensBtn').textContent = 'Sensitivität berechnen'; }
    requestAnimationFrame(() => { drawMain(); drawSpider(); runWhatIf(); renderStats(); runMC(); });
  }
  function redrawAll() {
    if (visible($('labScatter')) && labTab === 'scatter') renderScatter();
    if (det && visible($('chart'))) { drawMain(); drawSpider(); runWhatIf(); renderStats(); drawFan(); }
    if (lastP && visible($('depEq'))) depot(lastP);
  }

  function bind() {
    bindChart();
    $('labTabs').addEventListener('click', ev => {
      const b = ev.target.closest('button[data-t]'); if (!b) return; labTab = b.dataset.t;
      document.querySelectorAll('#labTabs button').forEach(x => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-selected', String(on)); });
      document.querySelectorAll('.labpane').forEach(p => { p.hidden = p.dataset.t !== labTab; });
      renderLab();
    });
    $('labMatrix').addEventListener('click', ev => { const sb = ev.target.closest('button[data-sort]'); if (sb) { const k = sb.dataset.sort; sortDir = sortKey === k ? -sortDir : (k === 'sym' ? 1 : -1); sortKey = k; renderMatrix(); return; } const tr = ev.target.closest('tr[data-s]'); if (tr) ctx.openDetail(tr.dataset.s); });
    $('labMatrix').addEventListener('keydown', ev => { if (ev.key !== 'Enter') return; const tr = ev.target.closest('tr[data-s]'); if (tr) ctx.openDetail(tr.dataset.s); });
    $('labCorr').addEventListener('change', ev => { if (ev.target.id === 'corrWin') { corrWin = +ev.target.value; renderCorr(); } });
    $('labCorr').addEventListener('mouseover', ev => { const td = ev.target.closest('td[data-i]'); const tb = $('labCorr').querySelector('table'); if (!tb) return; tb.querySelectorAll('.hl').forEach(e => e.classList.remove('hl')); if (!td) return; const i = +td.dataset.i, j = +td.dataset.j; tb.querySelectorAll('td[data-i="' + i + '"],td[data-j="' + j + '"]').forEach(e => e.classList.add('hl')); });
    const sc = $('labScatter');
    const hit = ev => { const r = sc.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top; let best = null; for (const q of scatterPts) { const d = Math.hypot(q.px - mx, q.py - my); if (d <= q.rad + 3 && (!best || d < best.d)) best = { d, q }; } return best && best.q; };
    sc.addEventListener('mousemove', ev => { const q = hit(ev); sc.style.cursor = q ? 'pointer' : 'default'; if (q) tip('<b>' + esc(q.p.s) + '</b> · ' + q.p.sig + '<br>Score ' + q.p.yv + ' · ATR ' + f(q.p.xv, 2) + ' %<br>CRV ' + f(q.p.crv, 2) + ' · Umsatz 24 K. ' + f(q.p.turn / 1e6, 2) + ' Mio €', ev); else untip(); });
    sc.addEventListener('mouseleave', untip);
    sc.addEventListener('click', ev => { const q = hit(ev); if (q) { untip(); ctx.openDetail(q.p.s); } });
    $('logFilter').addEventListener('change', ev => { logFilter = ev.target.value; renderLog(); });
    $('logClear').addEventListener('click', () => { LOG.length = 0; renderLog(); });
    const sp = $('spider');
    sp.addEventListener('mousemove', ev => { const r = sp.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top; const p = spiderPts.find(q => Math.hypot(q.px - mx, q.py - my) < 10); if (p) tip('<b>' + esc(p.fa.l) + '</b><br>Beitrag ' + (p.val > 0 ? '+' : '') + p.val + ' von max. ±' + p.fa.max, ev); else untip(); });
    sp.addEventListener('mouseleave', untip);
    let wiT = 0;
    $('wiForm').addEventListener('input', ev => {
      const t = ev.target, v = parseFloat(t.value); if (!isFinite(v)) return;
      if (t.id === 'wiStop') WI.stop = clamp(v, 0.5, 4); if (t.id === 'wiTgt') WI.target = clamp(v, 1, 8); if (t.id === 'wiHold') WI.hold = Math.round(clamp(v, 6, 200)); if (t.id === 'wiFee') WI.fee = clamp(v, 0, 2);
      clearTimeout(wiT); wiT = setTimeout(runWhatIf, 60);
    });
    $('wiReset').addEventListener('click', () => { WI.stop = E.CFG.stopAtr; WI.target = E.CFG.targetAtr; WI.hold = 48; WI.fee = Number(ctx.getS().fee); syncWI(); runWhatIf(); });
    $('sensBtn').addEventListener('click', runSens);
    $('sensOut').addEventListener('click', ev => { const td = ev.target.closest('td[data-st]'); if (!td) return; WI.stop = +td.dataset.st; WI.target = +td.dataset.tg; syncWI(); runWhatIf(); log('What-if übernommen: Stop ' + WI.stop + '× / Ziel ' + WI.target + '× ATR', 'info'); });
    $('sensOut').addEventListener('keydown', ev => { if (ev.key === 'Enter') { const td = ev.target.closest('td[data-st]'); if (td) td.click(); } });
    $('hist').addEventListener('mousemove', ev => { if (!histMeta) return; const r = $('hist').getBoundingClientRect(), i = Math.floor((ev.clientX - r.left) / histMeta.bw), H = histMeta.H; if (i < 0 || i >= H.cnt.length) return untip(); tip('Rendite ' + f((H.lo + i * H.w) * 100, 3) + ' … ' + f((H.lo + (i + 1) * H.w) * 100, 3) + ' %<br>Häufigkeit ' + H.cnt[i] + ' (' + f(H.cnt[i] / H.n * 100, 1) + ' %)', ev); });
    $('hist').addEventListener('mouseleave', untip);
    $('mcForm').addEventListener('input', ev => {
      const t = ev.target, v = parseFloat(t.value); if (!isFinite(v)) return;
      if (t.id === 'mcPaths') MC.paths = Math.round(clamp(v, 200, 5000)); if (t.id === 'mcHor') MC.horizon = Math.round(clamp(v, 6, 96));
      $('mcPathsV').textContent = String(MC.paths); $('mcHorV').textContent = MC.horizon + ' K.';
      clearTimeout(MC.timer); MC.timer = setTimeout(runMC, 120);
    });
    $('mcRoll').addEventListener('click', () => { MC.seed = (MC.seed * 48271 + 11) % 2147483647; runMC(); });
    $('mcCv').addEventListener('mousemove', ev => { if (!MC.res) return; const r = $('mcCv').getBoundingClientRect(); const i = Math.round(clamp((ev.clientX - r.left) / (r.width - 70), 0, 1) * MC.horizon); drawFan(i); });
    $('mcCv').addEventListener('mouseleave', () => { drawFan(); $('mcHover').textContent = 'Grafik antippen für Perzentile je Zeitschritt'; });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') hb.start(); else hb.stop(); });
    window.addEventListener('online', () => { log('Netzwerk wieder verfügbar', 'ok'); tele(); });
    window.addEventListener('offline', () => { log('Netzwerkverbindung verloren', 'err'); tele(); });
    let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(redrawAll, 160); });
  }

  function init(c) {
    ctx = c; bind(); hb.start(); setInterval(tele, 1000); tele();
    // iOS: Animation nach Hintergrund/Neustart wieder anwerfen, falls sie hängt
    window.addEventListener('pageshow', () => { hb.stop(); hb.start(); });
    setInterval(() => { if (document.visibilityState === 'visible' && (!hb.raf || performance.now() / 1000 - hb.last > 2)) { hb.stop(); hb.start(); } }, 2000);
    log('CryptoPulse gestartet · Engine Stop ' + E.CFG.stopAtr + '×ATR / Ziel ' + E.CFG.targetAtr + '×ATR / min. CRV ' + E.CFG.minCrv, 'ok');
  }

  root.CPLab = { init, net, ping: setPing, log, scanState, afterScan, detail, depot, redrawAll, redrawMain: drawMain,
    util: { css, dark, esc, f, fp, fpx, clamp, canvas, heat, grid, tip, untip, visible, MONO } };
})(this);
