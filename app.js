/* CryptoPulse – App-Logik (UI, Marktdaten, Paper-Trading, optionale Bitpanda-Anbindung) */
(function () {
  'use strict';
  const E = window.CPEngine;
  const $ = id => document.getElementById(id);
  const LS = { s: 'cp_settings_v1', p: 'cp_paper_v1', ack: 'cp_ack_v1' };
  const DEF = { tf: '1h', coins: 'BTC,ETH,SOL,XRP,ADA,DOGE,LINK,AVAX,DOT,LTC', feeP: '0.25', fee: 0.25, cap: 1000, risk: 1, int: 5,
    auto: false, wake: false, bp: false, key: '', base: 'https://api.public.bitpanda.com' };

  let S = load(LS.s, DEF); S = Object.assign({}, DEF, S);
  let P = load(LS.p, null) || freshPaper();
  let results = {};          // sym -> {res, raw, src, live, err}
  let current = null, filter = 'all', scanning = false, timer = null, wakeLock = null, lastScanTs = 0;

  function load(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* Speicher evtl. voll/gesperrt */ } }
  function freshPaper() { return { cash: Number(S.cap) || 1000, start: Number(S.cap) || 1000, pos: [], hist: [] }; }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function clamp(v, lo, hi, d) { v = parseFloat(String(v).replace(',', '.')); return isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; }

  // ---------- Formatierung ----------
  function eur(x) {
    if (!isFinite(x)) return '–';
    const d = Math.abs(x) >= 1000 ? 0 : Math.abs(x) >= 1 ? 2 : Math.abs(x) >= 0.01 ? 4 : 6;
    return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', minimumFractionDigits: d, maximumFractionDigits: d }).format(x);
  }
  function pct(x, sign) { return isFinite(x) ? (sign && x > 0 ? '+' : '') + x.toFixed(2).replace('.', ',') + ' %' : '–'; }
  function hue(sym) { let h = 0; for (const ch of sym) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; }
  function icStyle(sym) { const h = hue(sym); return 'background:linear-gradient(135deg,hsl(' + h + ',80%,55%),hsl(' + ((h + 50) % 360) + ',80%,42%))'; }
  function sigClass(s) { return s === 'KAUF-SETUP' ? 'b-buy' : s === 'BEOBACHTEN' ? 'b-watch' : s === 'MEIDEN' ? 'b-avoid' : 'b-neu'; }
  function ringColor(sc) { return sc >= 50 ? 'var(--up)' : sc >= 25 ? 'var(--warn)' : sc <= -25 ? 'var(--dn)' : 'var(--mut)'; }

  let toastT;
  function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3200); }

  // ---------- Marktdaten ----------
  async function getJSON(url, headers, ms) {
    const ac = new AbortController(); const to = setTimeout(() => ac.abort(), ms || 12000);
    try {
      const r = await fetch(url, { headers: headers || {}, signal: ac.signal, cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(to); }
  }

  async function fromBinance(sym, tf) {
    const hosts = ['https://data-api.binance.vision', 'https://api.binance.com'];
    let last;
    for (const h of hosts) {
      try {
        const d = await getJSON(h + '/api/v3/klines?symbol=' + sym + 'EUR&interval=' + tf + '&limit=1000');
        if (!Array.isArray(d) || d.length < 50) throw new Error('zu wenig Daten');
        const raw = d.map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], ct: k[6] }));
        return { raw, src: 'Binance' };
      } catch (e) { last = e; }
    }
    throw last;
  }

  async function fromCoinbase(sym, tf) {
    const g = { '5m': 300, '15m': 900, '1h': 3600 }[tf];
    if (!g) throw new Error('Zeitrahmen nicht unterstützt');
    const d = await getJSON('https://api.exchange.coinbase.com/products/' + sym + '-EUR/candles?granularity=' + g);
    if (!Array.isArray(d) || d.length < 50) throw new Error('zu wenig Daten');
    const raw = d.map(k => ({ t: k[0] * 1000, l: +k[1], h: +k[2], o: +k[3], c: +k[4], v: +k[5], ct: k[0] * 1000 + g * 1000 - 1 })).reverse();
    return { raw, src: 'Coinbase' };
  }

  function demoCandles(sym, tf) {
    const ms = E.TF_MS[tf]; const base = { BTC: 62000, ETH: 3100, SOL: 140, XRP: 0.55, ADA: 0.42, DOGE: 0.12, LINK: 14, AVAX: 30, DOT: 6, LTC: 75 }[sym] || 10;
    let seed = hue(sym) * 997 + 13; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const n = 600, now = Math.floor(Date.now() / ms) * ms; let p = base; const raw = [];
    for (let i = 0; i < n; i++) {
      const o = p; p = p * (1 + Math.sin(i / (60 + hue(sym) % 40)) * 0.0015 + (rnd() - 0.5) * 0.012);
      raw.push({ t: now - (n - 1 - i) * ms, o, h: Math.max(o, p) * (1 + rnd() * 0.004), l: Math.min(o, p) * (1 - rnd() * 0.004), c: p, v: 100 + rnd() * 100 + (rnd() > 0.95 ? 300 : 0), ct: now - (n - 2 - i) * ms - 1 });
    }
    return { raw, src: 'DEMO' };
  }

  async function loadCoin(sym, tf, demo) {
    if (demo) return demoCandles(sym, tf);
    try { return await fromBinance(sym, tf); } catch (e1) {
      try { return await fromCoinbase(sym, tf); } catch (e2) { throw new Error('Keine Kursdaten (' + (e2.message || e1.message) + ')'); }
    }
  }

  function coinList() { return S.coins.split(',').map(x => x.trim().toUpperCase()).filter(x => /^[A-Z0-9]{2,10}$/.test(x)).slice(0, 25); }

  async function scan() {
    if (scanning) return;
    scanning = true; $('scanIc').classList.add('spin'); setSrc('scan', 'scanne …');
    const coins = coinList(), tf = S.tf, fee = Number(S.fee);
    const next = {};
    let demo = false;
    const work = async sym => {
      try {
        const d = await loadCoin(sym, tf, demo);
        const live = d.raw[d.raw.length - 1].c;
        const closed = d.raw.filter(k => k.ct < Date.now());         // nur abgeschlossene Kerzen -> kein "Repainting"
        if (closed.length < 220) throw new Error('Zu wenig Historie (' + closed.length + ' Kerzen)');
        next[sym] = { res: E.analyze(closed, tf, fee), raw: d.raw, src: d.src, live };
      } catch (e) { next[sym] = { err: e.message || String(e) }; }
    };
    await Promise.all(coins.map(work));
    if (coins.length && coins.every(s => next[s].err)) {   // komplett offline/blockiert -> Demo-Modus
      demo = true; await Promise.all(coins.map(work));
      toast('Keine Live-Daten erreichbar – DEMO-Daten aktiv');
    }
    results = next; lastScanTs = Date.now();
    const srcs = [...new Set(Object.values(results).filter(r => !r.err).map(r => r.src))];
    setSrc(demo ? 'demo' : 'live', demo ? 'DEMO-Daten' : 'Live · ' + (srcs.join('/') || '–'));
    paperUpdate();
    if (S.auto) autopilot();
    renderList(); renderDepot();
    if (current && results[current] && !results[current].err) renderDetail(current);
    scanning = false; $('scanIc').classList.remove('spin');
  }

  function setSrc(kind, txt) { $('srcDot').className = 'dot ' + (kind === 'live' ? 'live' : kind === 'demo' ? 'demo' : ''); $('srcTxt').textContent = txt; }

  // ---------- Radar ----------
  function renderList() {
    const syms = Object.keys(results);
    const ok = syms.filter(s => !results[s].err);
    if (ok.length) {
      const avg = ok.reduce((a, s) => a + results[s].res.sig.score, 0) / ok.length;
      const buys = ok.filter(s => results[s].res.sig.signal === 'KAUF-SETUP').length;
      $('moodVal').textContent = Math.round(avg);
      $('moodRing').style.setProperty('--v', Math.abs(avg)); $('moodRing').style.setProperty('--c', ringColor(avg));
      $('moodTxt').textContent = avg >= 25 ? 'Bullisch' : avg >= 5 ? 'Leicht positiv' : avg <= -25 ? 'Bärisch' : avg <= -5 ? 'Leicht negativ' : 'Neutral';
      $('lastScan').textContent = buys + ' Kauf-Setup(s) · ' + S.tf + ' · ' + new Date(lastScanTs).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
    }
    const order = syms.slice().sort((a, b) => (results[b].err ? -999 : results[b].res.sig.score) - (results[a].err ? -999 : results[a].res.sig.score));
    const shown = order.filter(s => filter === 'all' || (!results[s].err && results[s].res.sig.signal === filter));
    if (!shown.length) { $('list').innerHTML = '<div class="empty">' + (syms.length ? 'Aktuell keine Treffer in diesem Filter.' : 'Tippe auf ↻ um den Markt zu scannen.') + '</div>'; return; }
    $('list').innerHTML = shown.map(s => {
      const r = results[s];
      if (r.err) return '<div class="card coin" style="cursor:default"><div class="ic" style="' + icStyle(s) + '">' + esc(s.slice(0, 4)) + '</div><div><div class="sym">' + esc(s) + '</div><div class="sub wn">' + esc(r.err) + '</div></div><div></div><div></div></div>';
      const g = r.res.sig, ch = (r.live / r.res.I.c[Math.max(0, r.res.I.c.length - Math.round(86400000 / E.TF_MS[S.tf]))] - 1) * 100;
      return '<div class="card coin" role="button" tabindex="0" data-s="' + esc(s) + '" aria-label="' + esc(s) + ' Details">' +
        '<div class="ic" style="' + icStyle(s) + '">' + esc(s.slice(0, 4)) + '</div>' +
        '<div style="min-width:0"><div class="sym">' + esc(s) + '<span class="sub">/EUR</span></div><span class="badge ' + sigClass(g.signal) + '">' + g.signal + '</span><canvas class="spark" data-s="' + esc(s) + '"></canvas></div>' +
        '<div class="px">' + eur(r.live) + '<div class="chg ' + (ch >= 0 ? 'up' : 'dn') + '">' + pct(ch, true) + ' 24h</div></div>' +
        '<div class="ring" style="--v:' + Math.abs(g.score) + ';--c:' + ringColor(g.score) + '"><span>' + g.score + '</span></div></div>';
    }).join('');
    document.querySelectorAll('canvas.spark').forEach(cv => spark(cv, results[cv.dataset.s]));
  }

  function spark(cv, r) {
    const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (!w) return;
    cv.width = w * dpr; cv.height = h * dpr; const x = cv.getContext('2d'); x.scale(dpr, dpr);
    const d = r.raw.slice(-60).map(k => k.c), mn = Math.min(...d), mx = Math.max(...d), rg = mx - mn || 1;
    const up = d[d.length - 1] >= d[0];
    const gr = x.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, up ? 'rgba(34,227,154,.35)' : 'rgba(255,92,122,.35)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    x.beginPath(); d.forEach((v, i) => { const px = i / (d.length - 1) * w, py = h - 2 - (v - mn) / rg * (h - 4); i ? x.lineTo(px, py) : x.moveTo(px, py); });
    x.strokeStyle = up ? '#22e39a' : '#ff5c7a'; x.lineWidth = 1.6; x.stroke();
    x.lineTo(w, h); x.lineTo(0, h); x.closePath(); x.fillStyle = gr; x.fill();
  }

  // ---------- Detail ----------
  function openDetail(sym) { current = sym; renderDetail(sym); show('detail'); }

  function renderDetail(sym) {
    const r = results[sym];
    if (!r || r.err) return;
    const g = r.res.sig, bt = r.res.bt, I = r.res.I;
    $('dIc').setAttribute('style', icStyle(sym)); $('dIc').textContent = sym.slice(0, 4);
    $('dSym').textContent = sym + ' / EUR'; $('dSrc').textContent = 'Quelle: ' + r.src + ' · Analyse auf abgeschlossenen Kerzen';
    $('dTf').textContent = 'Zeitrahmen ' + S.tf;
    $('dPx').textContent = eur(r.live);
    $('dChg').textContent = pct(r.res.chg24, true) + ' 24h'; $('dChg').className = 'chg ' + (r.res.chg24 >= 0 ? 'up' : 'dn');
    $('dSig').innerHTML = '<span class="badge ' + sigClass(g.signal) + '" style="font-size:13px">' + g.signal + '</span>';
    $('dScore').textContent = g.score; $('dRing').style.setProperty('--v', Math.abs(g.score)); $('dRing').style.setProperty('--c', ringColor(g.score));
    $('kEntry').textContent = eur(g.entry); $('kStop').textContent = eur(g.stop) + ' (' + pct(-g.riskPct) + ')';
    $('kTarget').textContent = eur(g.target) + ' (' + pct(g.targetPct, true) + ')';
    $('kCrv').textContent = isFinite(g.crv) ? g.crv.toFixed(2).replace('.', ',') + ' : 1' : '–'; $('kCrv').className = g.crv >= 1.3 ? 'up' : g.crv >= 1 ? 'wn' : 'dn';
    const sz = sizeFor(g); $('kSize').textContent = sz ? eur(sz.value) : '–';
    $('kAtr').textContent = pct(r.res.atrPct);
    $('dReasons').innerHTML = g.reasons.map(x => '<div class="reason"><div class="p ' + (x.pts > 0 ? 'up' : x.pts < 0 ? 'dn' : 'wn') + '">' + (x.pts > 0 ? '+' : '') + (x.pts || '!') + '</div><div>' + esc(x.txt) + '</div></div>').join('');
    $('bN').textContent = bt.n; $('bW').textContent = bt.n ? pct(bt.winRate) : '–';
    $('bNet').textContent = pct(bt.net, true); $('bNet').className = bt.net >= 0 ? 'up' : 'dn';
    $('bDD').textContent = pct(-bt.maxDD);
    const c = r.res.I, n = c.c.length;
    $('btRange').textContent = (n - 210) + ' Kerzen getestet · Kosten ' + pct(Number(S.fee)) + ' je Ausführung · Profit-Faktor ' + (isFinite(bt.pf) ? bt.pf.toFixed(2).replace('.', ',') : '∞');
    const hasPos = P.pos.some(p => p.sym === sym);
    $('paperBuy').disabled = hasPos || !g.ready; $('paperBuy').textContent = hasPos ? 'Position offen' : 'Paper-Kauf';
    requestAnimationFrame(() => drawChart(r, g, I));
  }

  function drawChart(r, g, I) {
    const cv = $('chart'), dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (!w) return;
    cv.width = w * dpr; cv.height = h * dpr; const x = cv.getContext('2d'); x.scale(dpr, dpr);
    const N = Math.min(90, I.c.length), s = I.c.length - N, ph = h * 0.74, rTop = h * 0.8, rh = h * 0.2;
    let mn = Infinity, mx = -Infinity;
    for (let i = s; i < I.c.length; i++) { mn = Math.min(mn, I.l[i]); mx = Math.max(mx, I.h[i]); }
    mn = Math.min(mn, g.stop); mx = Math.max(mx, g.target); const pad = (mx - mn) * 0.07; mn -= pad; mx += pad;
    const Y = v => ph - (v - mn) / (mx - mn) * ph, cw = w / N;
    const dark = !matchMedia('(prefers-color-scheme: light)').matches;
    x.strokeStyle = dark ? 'rgba(255,255,255,.06)' : 'rgba(0,0,0,.06)'; x.lineWidth = 1;
    for (let k = 1; k < 4; k++) { x.beginPath(); x.moveTo(0, ph * k / 4); x.lineTo(w, ph * k / 4); x.stroke(); }
    for (let i = s; i < I.c.length; i++) {
      const j = i - s, cx = j * cw + cw / 2, up = I.c[i] >= I.o[i];
      x.strokeStyle = x.fillStyle = up ? '#22e39a' : '#ff5c7a';
      x.beginPath(); x.moveTo(cx, Y(I.h[i])); x.lineTo(cx, Y(I.l[i])); x.stroke();
      const y1 = Y(Math.max(I.o[i], I.c[i])), y2 = Y(Math.min(I.o[i], I.c[i]));
      x.fillRect(cx - cw * 0.32, y1, cw * 0.64, Math.max(1, y2 - y1));
    }
    const line = (arr, col) => { x.beginPath(); let st = false; for (let i = s; i < I.c.length; i++) { if (!isFinite(arr[i])) continue; const px = (i - s) * cw + cw / 2; st ? x.lineTo(px, Y(arr[i])) : x.moveTo(px, Y(arr[i])); st = true; } x.strokeStyle = col; x.lineWidth = 1.6; x.stroke(); };
    line(I.e21, dark ? 'rgba(255,255,255,.85)' : 'rgba(10,15,40,.8)'); line(I.e50, '#b8a9ff');
    const hl = (v, col, lbl) => { x.setLineDash([5, 4]); x.strokeStyle = col; x.lineWidth = 1.2; x.beginPath(); x.moveTo(0, Y(v)); x.lineTo(w, Y(v)); x.stroke(); x.setLineDash([]);
      x.font = '600 10px -apple-system,sans-serif'; x.fillStyle = col; x.textAlign = 'left'; x.fillText(lbl, 4, Y(v) < 14 ? Y(v) + 11 : Y(v) - 3); };
    hl(g.target, '#22e39a', 'Ziel'); hl(g.stop, '#ff5c7a', 'Stop'); hl(g.entry, '#00e0c6', 'Einstieg');
    // RSI-Panel
    x.fillStyle = dark ? 'rgba(255,255,255,.04)' : 'rgba(0,0,0,.04)'; x.fillRect(0, rTop, w, rh);
    const RY = v => rTop + rh - v / 100 * rh;
    x.strokeStyle = 'rgba(255,92,122,.35)'; x.beginPath(); x.moveTo(0, RY(70)); x.lineTo(w, RY(70)); x.stroke();
    x.strokeStyle = 'rgba(34,227,154,.35)'; x.beginPath(); x.moveTo(0, RY(30)); x.lineTo(w, RY(30)); x.stroke();
    x.beginPath(); let st = false; for (let i = s; i < I.c.length; i++) { if (!isFinite(I.rsi[i])) continue; const px = (i - s) * cw + cw / 2; st ? x.lineTo(px, RY(I.rsi[i])) : x.moveTo(px, RY(I.rsi[i])); st = true; }
    x.strokeStyle = '#ffc35c'; x.lineWidth = 1.4; x.stroke();
    x.fillStyle = dark ? '#8b90a8' : '#626883'; x.font = '600 10px -apple-system,sans-serif'; x.fillText('RSI ' + (I.rsi[I.c.length - 1] || 0).toFixed(0), 4, rTop + 11);
  }

  // ---------- Paper-Trading ----------
  function equity() { return P.cash + P.pos.reduce((a, p) => a + p.qty * ((results[p.sym] && results[p.sym].live) || p.entry), 0); }
  function sizeFor(g) {
    if (!g || !g.ready || !(g.entry > g.stop)) return null;
    const eq = equity(), riskEur = Number(S.cap) * Number(S.risk) / 100;
    let value = riskEur / (g.entry - g.stop) * g.entry;
    value = Math.min(value, eq * 0.25, P.cash / (1 + Number(S.fee) / 100));
    return value >= 1 ? { value, qty: value / g.entry } : null;
  }
  function paperBuy(sym, auto) {
    const r = results[sym]; if (!r || r.err) return;
    if (P.pos.some(p => p.sym === sym)) { toast('Für ' + sym + ' ist bereits eine Position offen'); return; }
    const g = r.res.sig, price = r.live;
    if (!(price > g.stop && price < g.target)) { toast('Setup überholt: Kurs liegt außerhalb Stop/Ziel'); return; }
    const sz = sizeFor(Object.assign({}, g, { entry: price }));
    if (!sz) { toast('Nicht genug Paper-Cash'); return; }
    const cost = sz.value * (1 + Number(S.fee) / 100);
    P.cash -= cost;
    P.pos.push({ sym, qty: sz.qty, entry: price, stop: g.stop, target: g.target, t: Date.now(), cost, auto: !!auto, tf: S.tf });
    save(LS.p, P); toast((auto ? '🤖 Autopilot: ' : '') + 'Paper-Kauf ' + sym + ' für ' + eur(sz.value));
    renderDepot(); if (current === sym) renderDetail(sym);
  }
  function paperClose(i, price, why) {
    const p = P.pos[i]; if (!p) return;
    const proceeds = p.qty * price * (1 - Number(S.fee) / 100);
    P.cash += proceeds;
    P.hist.unshift({ sym: p.sym, entry: p.entry, exit: price, pnl: proceeds - p.cost, pct: (proceeds / p.cost - 1) * 100, why, t0: p.t, t1: Date.now() });
    P.hist = P.hist.slice(0, 100); P.pos.splice(i, 1); save(LS.p, P);
  }
  function paperUpdate() {
    for (let i = P.pos.length - 1; i >= 0; i--) {
      const p = P.pos[i], r = results[p.sym]; if (!r || r.err) continue;
      let exit = null, why = '';
      for (const k of r.raw) {                       // nur Kerzen, die NACH dem Einstieg begonnen haben
        if (k.t < p.t) continue;
        if (k.l <= p.stop) { exit = p.stop; why = 'Stop-Loss'; break; }
        if (k.h >= p.target) { exit = p.target; why = 'Kursziel'; break; }
      }
      if (exit === null && r.live <= p.stop) { exit = r.live; why = 'Stop-Loss'; }
      else if (exit === null && r.live >= p.target) { exit = r.live; why = 'Kursziel'; }
      const bars = Math.floor((Date.now() - p.t) / (E.TF_MS[p.tf] || 3600000));
      if (exit === null && bars >= 48) { exit = r.live; why = 'Zeit-Stop'; }
      if (exit === null && r.res.sig.signal === 'MEIDEN' && p.auto) { exit = r.live; why = 'Signal-Exit'; }
      if (exit !== null) { paperClose(i, exit, why); toast(p.sym + ': ' + why + ' – Position geschlossen'); }
    }
  }
  function autopilot() {
    Object.keys(results).forEach(s => {
      const r = results[s];
      if (r.err || r.res.sig.signal !== 'KAUF-SETUP' || !r.res.sig.feeOk) return;
      if (P.pos.length >= 3 || P.pos.some(p => p.sym === s)) return;
      paperBuy(s, true);
    });
  }
  function renderDepot() {
    const eq = equity(), ch = (eq / P.start - 1) * 100;
    $('eq').textContent = eur(eq); $('eqChg').textContent = pct(ch, true) + ' seit Start (' + eur(P.start) + ')'; $('eqChg').className = 'chg ' + (ch >= 0 ? 'up' : 'dn');
    $('pCash').textContent = eur(P.cash); $('pN').textContent = P.hist.length;
    $('openPos').innerHTML = P.pos.length ? P.pos.map((p, i) => {
      const live = (results[p.sym] && results[p.sym].live) || p.entry, pl = (live / p.entry - 1) * 100;
      return '<div class="pos"><div class="row between"><div><b>' + esc(p.sym) + '</b> ' + (p.auto ? '<span class="badge b-neu">AUTO</span>' : '') + '<div class="sub">Einstieg ' + eur(p.entry) + ' · Stop ' + eur(p.stop) + ' · Ziel ' + eur(p.target) + '</div></div>' +
        '<div style="text-align:right"><b class="' + (pl >= 0 ? 'up' : 'dn') + '">' + pct(pl, true) + '</b><br><button class="btn bad sm" type="button" data-close="' + i + '" style="margin-top:4px">Schließen</button></div></div></div>';
    }).join('') : '<div class="empty">Keine offenen Positionen</div>';
    $('histPos').innerHTML = P.hist.length ? P.hist.slice(0, 30).map(h => '<div class="pos row between"><div><b>' + esc(h.sym) + '</b><div class="sub">' + esc(h.why) + ' · ' + new Date(h.t1).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + '</div></div><div style="text-align:right"><b class="' + (h.pnl >= 0 ? 'up' : 'dn') + '">' + eur(h.pnl) + '</b><div class="sub">' + pct(h.pct, true) + '</div></div></div>').join('') : '<div class="empty">Noch keine abgeschlossenen Trades</div>';
    $('bpCard').hidden = !(S.bp && S.key);
  }

  // ---------- Bitpanda (optional, nur lesend) ----------
  function bpBase() { return (S.base || DEF.base).replace(/\/+$/, ''); }
  async function bpGet(path) { return getJSON(bpBase() + path, { 'x-api-key': S.key, 'Accept': 'application/json' }, 15000); }
  function bpErr(e) {
    const m = e && e.message || String(e);
    if (/HTTP 401|HTTP 403/.test(m)) return 'Zugriff verweigert (' + m + '): Schlüssel/Scope prüfen (z. B. „balance“).';
    if (e && e.name === 'AbortError') return 'Zeitüberschreitung.';
    return 'Verbindung fehlgeschlagen (' + m + '). Häufigste Ursache im Browser: CORS – dann Proxy-URL eintragen (README).';
  }
  function pick(o, keys) { for (const k of keys) if (o[k] !== undefined && o[k] !== null && typeof o[k] !== 'object') return o[k]; return undefined; }
  function flat(o) { const f = Object.assign({}, o); ['attributes', 'asset', 'data'].forEach(k => { if (o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) Object.assign(f, o[k]); }); return f; }
  async function bpLoad() {
    $('bpHold').textContent = 'Lade …';
    try {
      const j = await bpGet('/portfolio/holdings');
      const arr = Array.isArray(j) ? j : (j.data || j.holdings || j.items || j.results || []);
      const rows = Array.isArray(arr) ? arr.map(flat).map(o => ({
        name: pick(o, ['asset_symbol', 'symbol', 'asset_name', 'name', 'currency', 'asset_id']),
        amount: pick(o, ['amount', 'balance', 'quantity', 'available', 'units']),
        value: pick(o, ['value', 'eur_value', 'fiat_value', 'value_eur', 'valuation', 'market_value'])
      })).filter(x => x.name !== undefined) : [];
      if (rows.length) {
        $('bpHold').innerHTML = rows.map(x => '<div class="pos row between"><b>' + esc(x.name) + '</b><div style="text-align:right">' + esc(x.amount !== undefined ? x.amount : '') + (x.value !== undefined ? '<div class="sub">' + esc(x.value) + '</div>' : '') + '</div></div>').join('') +
          '<p class="note">Feldzuordnung automatisch erkannt – bei Abweichungen Rohdaten prüfen.</p><details><summary class="note">Rohdaten</summary><pre>' + esc(JSON.stringify(j, null, 1).slice(0, 4000)) + '</pre></details>';
      } else {
        $('bpHold').innerHTML = 'Antwort erhalten, Format nicht automatisch erkannt:<pre>' + esc(JSON.stringify(j, null, 1).slice(0, 4000)) + '</pre>';
      }
    } catch (e) { $('bpHold').textContent = bpErr(e); }
  }
  async function bpTest() {
    readForm(); save(LS.s, S);
    if (!S.key) { $('bpMsg').textContent = 'Bitte zuerst einen API-Schlüssel eintragen.'; return; }
    $('bpMsg').textContent = 'Teste …';
    try { await bpGet('/portfolio/holdings'); $('bpMsg').innerHTML = '<span class="up">✓ Verbindung erfolgreich.</span> Bestände im Depot-Tab.'; renderDepot(); }
    catch (e) { $('bpMsg').textContent = bpErr(e); }
  }

  // ---------- Einstellungen ----------
  function fillForm() {
    $('sTf').value = S.tf; $('sCoins').value = S.coins; $('sFeeP').value = S.feeP; $('sFee').value = S.fee;
    $('sCap').value = S.cap; $('sRisk').value = S.risk; $('sInt').value = S.int; $('sAuto').checked = S.auto; $('sWake').checked = S.wake;
    $('sBp').checked = S.bp; $('sKey').value = S.key; $('sBase').value = S.base; $('bpFields').hidden = !S.bp;
  }
  function readForm() {
    S.tf = ['5m', '15m', '1h', '4h'].includes($('sTf').value) ? $('sTf').value : '1h';
    const coins = $('sCoins').value.toUpperCase().split(/[,;\s]+/).filter(x => /^[A-Z0-9]{2,10}$/.test(x));
    S.coins = (coins.length ? coins : DEF.coins.split(',')).slice(0, 25).join(',');
    S.feeP = $('sFeeP').value; S.fee = clamp($('sFee').value, 0, 10, 0.25);
    const capNew = clamp($('sCap').value, 10, 1e7, 1000);
    if (capNew !== Number(S.cap) && !P.pos.length && !P.hist.length) { P = { cash: capNew, start: capNew, pos: [], hist: [] }; save(LS.p, P); }
    S.cap = capNew; S.risk = clamp($('sRisk').value, 0.1, 5, 1); S.int = Math.round(clamp($('sInt').value, 0, 240, 5));
    S.auto = $('sAuto').checked; S.wake = $('sWake').checked; S.bp = $('sBp').checked;
    S.key = $('sKey').value.trim(); S.base = ($('sBase').value.trim() || DEF.base);
    if (!/^https:\/\//i.test(S.base)) S.base = DEF.base;
  }

  // ---------- Wake-Lock & Timer ----------
  async function applyWake() {
    try {
      if (S.wake && 'wakeLock' in navigator && document.visibilityState === 'visible') wakeLock = await navigator.wakeLock.request('screen');
      else if (!S.wake && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (e) { /* nicht unterstützt */ }
  }
  function applyTimer() { clearInterval(timer); if (S.int > 0) timer = setInterval(() => { if (document.visibilityState === 'visible') scan(); }, S.int * 60000); }

  // ---------- Navigation ----------
  function show(v) {
    if (v === 'detail' && !current) { const ok = Object.keys(results).filter(s => !results[s].err); if (ok.length) { current = ok.sort((a, b) => results[b].res.sig.score - results[a].res.sig.score)[0]; renderDetail(current); } }
    document.querySelectorAll('.view').forEach(x => x.classList.toggle('on', x.id === 'v-' + v));
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    if (v === 'detail' && current && results[current] && !results[current].err) requestAnimationFrame(() => renderDetail(current));
    if (v === 'detail' && !current) $('dReasons').innerHTML = '<div class="empty">Bitte zuerst scannen.</div>';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function disclaimer() {
    if (load(LS.ack, false)) return;
    const m = document.createElement('div'); m.className = 'modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
    m.innerHTML = '<div class="card"><div class="sym" style="font-size:19px;margin-bottom:8px">Bevor es losgeht</div><p class="note" style="font-size:14px">CryptoPulse ist ein technisches Analyse-Werkzeug. Signale beruhen auf Indikatoren und können falsch sein. Kryptowährungen sind hoch volatil – Totalverlust ist möglich. Die App führt <b>keine echten Orders</b> aus; Paper-Trading ist simuliert. Keine Anlageberatung.</p><button class="btn" type="button" id="ackBtn" style="width:100%;margin-top:8px">Verstanden</button></div>';
    document.body.appendChild(m);
    m.querySelector('#ackBtn').addEventListener('click', () => { save(LS.ack, true); m.remove(); scan(); });
  }

  // ---------- Events ----------
  document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.v)));
  $('scanBtn').addEventListener('click', scan);
  $('backBtn').addEventListener('click', () => show('radar'));
  $('list').addEventListener('click', e => { const c = e.target.closest('[data-s]'); if (c && c.classList.contains('coin')) openDetail(c.dataset.s); });
  $('list').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { const c = e.target.closest('.coin[data-s]'); if (c) { e.preventDefault(); openDetail(c.dataset.s); } } });
  $('filterSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.f; document.querySelectorAll('#filterSeg button').forEach(x => x.classList.toggle('on', x === b)); renderList(); });
  $('paperBuy').addEventListener('click', () => current && paperBuy(current, false));
  $('openPos').addEventListener('click', e => { const b = e.target.closest('[data-close]'); if (!b) return; const i = +b.dataset.close, p = P.pos[i]; if (!p) return; const px = (results[p.sym] && results[p.sym].live) || p.entry; paperClose(i, px, 'Manuell'); renderDepot(); toast(p.sym + ' manuell geschlossen'); });
  $('resetPaper').addEventListener('click', () => { if (confirm('Paper-Depot wirklich zurücksetzen?')) { P = freshPaper(); save(LS.p, P); renderDepot(); toast('Depot zurückgesetzt'); } });
  $('sFeeP').addEventListener('change', () => { if ($('sFeeP').value !== 'custom') $('sFee').value = $('sFeeP').value; });
  $('sFee').addEventListener('input', () => { $('sFeeP').value = ['0.1', '0.25', '1.5'].includes(String(parseFloat($('sFee').value))) ? String(parseFloat($('sFee').value)) : 'custom'; });
  $('sBp').addEventListener('change', () => { $('bpFields').hidden = !$('sBp').checked; });
  $('bpTest').addEventListener('click', bpTest);
  $('bpForget').addEventListener('click', () => { $('sKey').value = ''; S.key = ''; save(LS.s, S); $('bpMsg').textContent = 'Schlüssel gelöscht.'; renderDepot(); });
  $('bpLoad').addEventListener('click', bpLoad);
  $('saveBtn').addEventListener('click', () => { readForm(); save(LS.s, S); fillForm(); applyTimer(); applyWake(); renderDepot(); $('saveMsg').textContent = 'Gespeichert.'; show('radar'); scan(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { applyWake(); if (S.int > 0 && Date.now() - lastScanTs > S.int * 60000) scan(); }
  });
  window.addEventListener('resize', () => { if (Object.keys(results).length) renderList(); });

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  fillForm(); renderDepot(); applyTimer(); applyWake();
  if (load(LS.ack, false)) scan(); else disclaimer();
})();
