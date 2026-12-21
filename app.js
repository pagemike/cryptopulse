/* CryptoPulse – App-Logik (UI, Marktdaten, Auto-Auswahl, Paper-Trading mit variablem Kaufbetrag,
   Faktor-Gewichte aus der Qualitätsanalyse, optionale Bitpanda-Anbindung).
   iPhone-Version: statische Web-App (z. B. GitHub Pages), ohne lokalen Server. */
(function () {
  'use strict';
  const E = window.CPEngine, CU = window.CPUniverse;
  const call = (mod, fn, ...a) => { try { const m = window[mod]; if (m && m[fn]) return m[fn](...a); } catch (e) { console.error(mod + '.' + fn, e); } };
  const lab = (fn, ...a) => call('CPLab', fn, ...a);
  const $ = id => document.getElementById(id);
  const LOCAL = false;   // iPhone: kein lokaler Server
  const LS = { s: 'cp_settings_v1', p: 'cp_paper_v1', ack: 'cp_ack_v1', u: 'cp_universe_v1' };
  const BP_DIRECT = 'https://api.public.bitpanda.com';
  const BINANCE = ['https://data-api.binance.vision', 'https://api.binance.com'];
  const DEF = { tf: '1h', coins: 'BTC,ETH,SOL,XRP,ADA,DOGE,LINK,AVAX,DOT,LTC', feeP: '0.25', fee: 0.25, cap: 1000, risk: 1, int: 5,
    auto: false, wake: false, notify: false, bp: false, key: '', base: LOCAL ? '/bpapi' : BP_DIRECT,
    mode: 'manual', autoN: 12, autoRef: 60, autoLiq: 5, autoSpr: 0.5, autoEx: '', autoCore: true,
    amtMode: 'risk', amtVal: 100, qH: 12, qMode: 'manual', weights: null, qSince: 0 };
  const EMPTY_U = { list: [], ts: 0, tf: null, pool: 0, passed: 0, excluded: {}, riskOff: false, btcKnown: false, reason: {}, added: [], removed: [], table: [] };

  let S = Object.assign({}, DEF, load(LS.s, {}));
  let P = load(LS.p, null) || freshPaper();
  let U = Object.assign({}, EMPTY_U, load(LS.u, {}));
  E.CFG.weights = S.weights && typeof S.weights === 'object' ? S.weights : null;
  let results = {};
  const cache = new Map();
  let current = null, filter = 'all', scanning = false, timer = null, wakeLock = null, lastScanTs = 0, lastDemo = false;
  let prevBuys = new Set(), uniFailTs = 0, forceUni = false, amtSym = null;

  function load(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* Speicher gesperrt */ } }
  function freshPaper() { return { cash: Number(S.cap) || 1000, start: Number(S.cap) || 1000, pos: [], hist: [] }; }
  function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function clamp(v, lo, hi, d) { v = parseFloat(String(v).replace(',', '.')); return isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d; }
  function parseList(s) { return String(s || '').toUpperCase().split(/[,;\s]+/).filter(x => /^[A-Z0-9]{2,10}$/.test(x)); }
  function hhmm(ts) { return new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }); }
  function eur(x) {
    if (!isFinite(x)) return '–';
    const a = Math.abs(x), d = a >= 1000 ? 0 : a >= 1 ? 2 : a >= 0.01 ? 4 : a >= 0.0001 ? 6 : 8;
    return new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', minimumFractionDigits: d, maximumFractionDigits: d }).format(x);
  }
  function eur2(x) { return isFinite(x) ? new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR' }).format(x) : '–'; }
  function qty(x) { return isFinite(x) ? new Intl.NumberFormat('de-DE', { maximumSignificantDigits: 6 }).format(x) : '–'; }
  function pct(x, sign) { return isFinite(x) ? (sign && x > 0 ? '+' : '') + x.toFixed(2).replace('.', ',') + ' %' : '–'; }
  function num(x, d) { return isFinite(x) ? x.toFixed(d).replace('.', ',') : '–'; }
  function hue(sym) { let h = 0; for (const ch of sym) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; }
  function icStyle(sym) { const h = hue(sym); return 'background:linear-gradient(135deg,hsl(' + h + ',80%,55%),hsl(' + ((h + 50) % 360) + ',80%,42%))'; }
  function sigClass(s) { return s === 'KAUF-SETUP' ? 'b-buy' : s === 'BEOBACHTEN' ? 'b-watch' : s === 'MEIDEN' ? 'b-avoid' : 'b-neu'; }
  function ringColor(sc) { return sc >= 50 ? 'var(--up)' : sc >= 25 ? 'var(--warn)' : sc <= -25 ? 'var(--dn)' : 'var(--mut)'; }

  let toastT;
  function toast(msg) { lab('log', msg, /nicht möglich|fehl|DEMO|Keine|Nicht genug|überholt/i.test(msg) ? 'warn' : 'info'); const t = $('toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), 3600); }
  function notify(title, body) {
    if (!S.notify || !('Notification' in window) || Notification.permission !== 'granted') return;
    const opt = { body, icon: 'icon-192.png', tag: 'cp-' + title };
    // iOS kennt Benachrichtigungen nur über den Service Worker
    const direct = () => { try { new Notification(title, opt); } catch (e) { /* nicht unterstützt */ } };
    if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.ready.then(r => r.showNotification(title, opt)).catch(direct); else direct();
  }

  // ---------- Marktdaten ----------
  async function getJSON(url, headers, ms) {
    const ac = new AbortController(); const to = setTimeout(() => ac.abort(), ms || 12000);
    const t = performance.now(); let ok = false, st = '';
    try {
      const r = await fetch(url, { headers: headers || {}, signal: ac.signal, cache: 'no-store' });
      st = 'HTTP ' + r.status;
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json(); ok = true; return j;
    } catch (e) { if (!st) st = e && e.name === 'AbortError' ? 'Timeout' : 'Netzwerk'; throw e; }
    finally { clearTimeout(to); lab('net', url, performance.now() - t, ok, st); }
  }
  async function fromBinance(sym, tf) {
    let last;
    for (const h of BINANCE) {
      try {
        const d = await getJSON(h + '/api/v3/klines?symbol=' + sym + 'EUR&interval=' + tf + '&limit=1000');
        if (!Array.isArray(d) || d.length < 50) throw new Error('zu wenig Daten');
        return { raw: d.map(k => ({ t: k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], ct: k[6] })), src: 'Binance' };
      } catch (e) { last = e; }
    }
    throw last;
  }
  async function fromCoinbase(sym, tf) {
    const g = { '5m': 300, '15m': 900, '1h': 3600 }[tf];
    if (!g) throw new Error('Zeitrahmen nicht unterstützt');
    const d = await getJSON('https://api.exchange.coinbase.com/products/' + sym + '-EUR/candles?granularity=' + g);
    if (!Array.isArray(d) || d.length < 50) throw new Error('zu wenig Daten');
    return { raw: d.map(k => ({ t: k[0] * 1000, l: +k[1], h: +k[2], o: +k[3], c: +k[4], v: +k[5], ct: k[0] * 1000 + g * 1000 - 1 })).reverse(), src: 'Coinbase' };
  }
  async function getTickers() {
    let last;
    for (const h of BINANCE) {
      try { const d = await getJSON(h + '/api/v3/ticker/24hr', null, 25000); if (!Array.isArray(d) || !d.length) throw new Error('leere Antwort'); return d; }
      catch (e) { last = e; }
    }
    throw last;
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
  const wKey = () => JSON.stringify(E.CFG.weights || null);
  async function analyzeSym(sym, tf, fee, demo) {
    const c = cache.get(sym);
    if (!demo && c && c.tf === tf && c.fee === fee && c.w === wKey() && Date.now() - c.ts < 90000) return c.entry;
    let entry;
    try {
      const d = await loadCoin(sym, tf, demo);
      const live = d.raw[d.raw.length - 1].c;
      const closed = d.raw.filter(k => k.ct < Date.now());
      if (closed.length < 220) throw new Error('Zu wenig Historie (' + closed.length + ' Kerzen)');
      entry = { res: E.analyze(closed, tf, fee), raw: d.raw, src: d.src, live };
    } catch (e) { entry = { err: e.message || String(e) }; }
    if (!demo && !entry.err) cache.set(sym, { ts: Date.now(), tf, fee, w: wKey(), entry });
    return entry;
  }
  async function runPool(items, k, fn, onProgress) {
    let i = 0, done = 0;
    const worker = async () => { while (i < items.length) { const it = items[i++]; await fn(it); done++; if (onProgress) onProgress(done, items.length); } };
    await Promise.all(Array.from({ length: Math.min(k, items.length) }, worker));
  }

  // ---------- Auto-Auswahl ----------
  function showProg(f) { $('uniProg').hidden = f === null; $('uniBar').style.width = Math.round((f || 0) * 100) + '%'; }
  async function refreshUniverse() {
    const tf = S.tf, fee = Number(S.fee);
    $('uniMeta').textContent = 'Durchsuche alle EUR-Paare …'; showProg(0.02);
    try {
      const tickers = await getTickers();
      const pre = CU.prescreen(tickers, { minLiqUsd: S.autoLiq * 1e6, maxSpread: S.autoSpr, maxPre: Math.max(20, S.autoN * 2), exclude: parseList(S.autoEx) });
      const core = S.autoCore ? ['BTC', 'ETH'] : [];
      const pinned = [...new Set(P.pos.map(p => p.sym))];
      const all = [...new Set([...core, ...pinned, ...pre.candidates.map(c => c.sym)])];
      const fresh = {};
      $('uniMeta').textContent = 'Analysiere ' + all.length + ' Kandidaten …';
      await runPool(all, 6, async s => { fresh[s] = await analyzeSym(s, tf, fee, false); }, (d, n) => showProg(0.05 + 0.95 * d / n));
      const preMap = {}; pre.candidates.forEach(c => { preMap[c.sym] = c; });
      const analyzed = all.filter(s => !fresh[s].err).map(s => ({ sym: s, score: fresh[s].res.sig.score, feeOk: fresh[s].res.sig.feeOk, signal: fresh[s].res.sig.signal, pre: preMap[s] ? preMap[s].pre : 0 }));
      if (analyzed.length < 3) throw new Error('zu wenige auswertbare Kandidaten (' + analyzed.length + ')');
      const prevList = U.tf === tf ? U.list : [];
      const sel = CU.select(analyzed, prevList, pinned, { n: S.autoN, core });
      const listSet = new Set(sel.list);
      U = {
        list: sel.list, ts: Date.now(), tf, pool: pre.pool, passed: pre.passed, excluded: pre.excluded,
        riskOff: sel.riskOff, btcKnown: analyzed.some(a => a.sym === 'BTC'), reason: sel.reason,
        added: prevList.length ? sel.added : [], removed: prevList.length ? sel.removed : [], failed: all.filter(s => fresh[s].err).length,
        table: sel.ranking.slice(0, 40).map(r => { const p = preMap[r.sym] || {}; return { sym: r.sym, rank: r.rank, score: r.score, signal: r.signal, pre: r.pre, notes: r.notes, liq: p.liqUsd, spread: p.spread, chg: p.chg, inList: listSet.has(r.sym) }; })
      };
      save(LS.u, U); uniFailTs = 0;
      if (U.added.length) { toast('Auto-Auswahl: neu ' + U.added.join(', ')); notify('CryptoPulse: neue Kandidaten', U.added.join(', ')); }
    } catch (e) {
      uniFailTs = Date.now();
      const m = e && e.name === 'AbortError' ? 'Zeitüberschreitung' : (e && e.message) || String(e);
      toast('Auto-Auswahl nicht möglich (' + m + ') – ' + (U.list.length ? 'letzte Auswahl bleibt aktiv' : 'feste Watchlist wird genutzt'));
    } finally { showProg(null); }
  }
  function uniActive() { return S.mode === 'auto' && U.list.length && U.tf === S.tf; }
  function coinList() { const base = uniActive() ? U.list : parseList(S.coins); return [...new Set([...base, ...P.pos.map(p => p.sym)])].slice(0, 40); }

  async function scan(opts) {
    if (scanning) return;
    scanning = true; lab('scanState', true); $('scanIc').classList.add('spin'); setSrc('scan', 'scanne …');
    try {
      if (S.mode === 'auto') {
        const due = !U.list.length || U.tf !== S.tf || Date.now() - U.ts > S.autoRef * 60000;
        if ((opts && opts.uni) || forceUni || (due && Date.now() - uniFailTs > 5 * 60000)) { forceUni = false; await refreshUniverse(); }
      }
      const coins = coinList(), tf = S.tf, fee = Number(S.fee);
      const next = {};
      let demo = false;
      const work = async sym => { next[sym] = await analyzeSym(sym, tf, fee, demo); };
      await runPool(coins, 6, work);
      if (coins.length && coins.every(s => next[s].err)) { demo = true; await runPool(coins, 6, work); toast('Keine Live-Daten erreichbar – DEMO-Daten aktiv'); }
      results = next; lastScanTs = Date.now(); lastDemo = demo;
      const srcs = [...new Set(Object.values(results).filter(r => !r.err).map(r => r.src))];
      setSrc(demo ? 'demo' : 'live', demo ? 'DEMO-Daten' : 'Live · ' + (srcs.join('/') || '–') + (uniActive() ? ' · Auto' : '') + (E.CFG.weights ? ' · gelernt' : ''));
      paperUpdate();
      if (S.auto && !demo) autopilot();
      if (!demo) notifyNewBuys();
      renderUni(); renderList(); renderDepot();
      const d = { results, lastScanTs, demo, tf, fee };
      lab('afterScan', d); call('CPCompare', 'afterScan', d); call('CPQuality', 'afterScan', results, tf, demo);
      if (current && results[current] && !results[current].err && $('v-detail').classList.contains('on')) renderDetail(current);
    } finally {
      scanning = false; lab('scanState', false); $('scanIc').classList.remove('spin');
    }
  }
  function setSrc(kind, txt) { $('srcDot').className = 'dot ' + (kind === 'live' ? 'live' : kind === 'demo' ? 'demo' : ''); $('srcTxt').textContent = txt; }
  function notifyNewBuys() {
    const buys = new Set(Object.keys(results).filter(s => !results[s].err && results[s].res.sig.signal === 'KAUF-SETUP'));
    const fresh = [...buys].filter(s => !prevBuys.has(s)); prevBuys = buys;
    if (fresh.length) notify('CryptoPulse: neues Kauf-Setup', fresh.map(s => s + ' (Score ' + results[s].res.sig.score + ')').join(', '));
  }

  // ---------- Radar ----------
  function renderUni() {
    const on = S.mode === 'auto';
    $('uniCard').hidden = !on;
    if (!on) return;
    if (!U.list.length) { $('uniMeta').textContent = 'Noch keine Auswahl – wird beim nächsten Scan erstellt.'; ['uniRegime', 'uniChanges', 'uniTable', 'uniExcl'].forEach(id => { $(id).innerHTML = ''; }); return; }
    const stale = U.tf !== S.tf;
    $('uniMeta').textContent = U.list.length + ' Kandidaten aus ' + U.pool + ' EUR-Paaren (' + U.passed + ' bestanden den Vorfilter) · Stand ' + hhmm(U.ts) + ' Uhr · ' + (stale ? 'Zeitrahmen geändert – Neuauswahl ausstehend' : 'nächste Auswahl ca. ' + hhmm(U.ts + S.autoRef * 60000) + ' Uhr');
    $('uniRegime').innerHTML = !U.btcKnown ? '' : U.riskOff ? '<div class="regime off">⚠ Bitcoin im Abwärtstrend (Risk-off): Altcoins werden abgewertet, Long-Setups nur mit Vorsicht.</div>' : '<div class="regime on">✓ Bitcoin-Trend nicht negativ: Marktregime erlaubt Altcoin-Setups.</div>';
    $('uniChanges').innerHTML = U.added.map(s => '<span class="chip"><b class="up">+ ' + esc(s) + '</b> aufgenommen</span>').join('') + U.removed.map(s => '<span class="chip"><b class="dn">− ' + esc(s) + '</b> entfernt</span>').join('');
    const rows = U.table.map((r, i) => '<tr class="' + (r.inList ? 'in' : '') + '"><td>' + (i + 1) + '</td><td><b>' + esc(r.sym) + '</b></td><td><b>' + r.rank + '</b></td><td>' + r.score + '</td><td>' + (r.pre || '–') + '</td><td class="' + (r.chg >= 0 ? 'up' : 'dn') + '">' + pct(r.chg, true) + '</td><td>' + (isFinite(r.liq) ? num(r.liq / 1e6, 1) : '–') + '</td><td>' + (isFinite(r.spread) ? num(r.spread, 2) + ' %' : '–') + '</td><td style="text-align:left">' + esc(r.inList ? (U.reason[r.sym] || 'gewählt') : '–') + '</td><td style="text-align:left" class="sub">' + esc(r.notes.join(', ')) + '</td></tr>').join('');
    $('uniTable').innerHTML = '<thead><tr><th>#</th><th>Coin</th><th>Rang</th><th>Signal</th><th>Vor-Score</th><th>24h</th><th>Umsatz Mio $</th><th>Spread</th><th style="text-align:left">Status</th><th style="text-align:left">Anpassungen</th></tr></thead><tbody>' + rows + '</tbody>';
    const ex = Object.entries(U.excluded || {}).sort((a, b) => b[1] - a[1]);
    $('uniExcl').innerHTML = (ex.length ? '<span class="chip">Ausgeschlossen:</span>' : '') + ex.map(([k, v]) => '<span class="chip">' + esc(k) + ' <b>' + v + '</b></span>').join('') + (U.failed ? '<span class="chip">Ohne ausreichende Kurshistorie <b>' + U.failed + '</b></span>' : '');
  }
  function renderList() {
    const syms = Object.keys(results), ok = syms.filter(s => !results[s].err);
    if (ok.length) {
      const avg = ok.reduce((a, s) => a + results[s].res.sig.score, 0) / ok.length, buys = ok.filter(s => results[s].res.sig.signal === 'KAUF-SETUP').length;
      $('moodVal').textContent = Math.round(avg);
      $('moodRing').style.setProperty('--v', Math.abs(avg)); $('moodRing').style.setProperty('--c', ringColor(avg));
      $('moodTxt').textContent = avg >= 25 ? 'Bullisch' : avg >= 5 ? 'Leicht positiv' : avg <= -25 ? 'Bärisch' : avg <= -5 ? 'Leicht negativ' : 'Neutral';
      $('lastScan').textContent = buys + ' Kauf-Setup(s) · ' + ok.length + ' Paare · ' + S.tf + ' · ' + hhmm(lastScanTs) + ' Uhr' + (E.CFG.weights ? ' · gelernte Gewichte' : '');
    }
    const added = new Set(uniActive() ? U.added : []);
    const order = syms.slice().sort((a, b) => (results[b].err ? -999 : results[b].res.sig.score) - (results[a].err ? -999 : results[a].res.sig.score));
    const shown = order.filter(s => filter === 'all' || (!results[s].err && results[s].res.sig.signal === filter));
    if (!shown.length) { $('list').innerHTML = '<div class="empty">' + (syms.length ? 'Aktuell keine Treffer in diesem Filter.' : 'Klicke auf ↻, um den Markt zu scannen.') + '</div>'; return; }
    $('list').innerHTML = shown.map(s => {
      const r = results[s];
      if (r.err) return '<div class="card coin" style="cursor:default"><div class="ic" style="' + icStyle(s) + '">' + esc(s.slice(0, 4)) + '</div><div><div class="sym">' + esc(s) + '</div><div class="sub wn">' + esc(r.err) + '</div></div><div></div><div></div></div>';
      const g = r.res.sig, ch = (r.live / r.res.I.c[Math.max(0, r.res.I.c.length - Math.round(86400000 / E.TF_MS[S.tf]))] - 1) * 100;
      return '<div class="card coin" role="button" tabindex="0" data-s="' + esc(s) + '" aria-label="' + esc(s) + ' Details">' +
        '<div class="ic" style="' + icStyle(s) + '">' + esc(s.slice(0, 4)) + '</div>' +
        '<div style="min-width:0"><div class="sym">' + esc(s) + '<span class="sub">/EUR</span></div><span class="badge ' + sigClass(g.signal) + '">' + g.signal + '</span>' +
        (added.has(s) ? ' <span class="badge b-new">NEU</span>' : '') + (P.pos.some(p => p.sym === s) ? ' <span class="badge b-neu">POSITION</span>' : '') + '<canvas class="spark" data-s="' + esc(s) + '"></canvas></div>' +
        '<div class="px">' + eur(r.live) + '<div class="chg ' + (ch >= 0 ? 'up' : 'dn') + '">' + pct(ch, true) + ' 24h</div></div>' +
        '<div class="ring" style="--v:' + Math.abs(g.score) + ';--c:' + ringColor(g.score) + '"><span>' + g.score + '</span></div></div>';
    }).join('');
    document.querySelectorAll('canvas.spark').forEach(cv => spark(cv, results[cv.dataset.s]));
  }
  function spark(cv, r) {
    const dpr = window.devicePixelRatio || 1, w = cv.clientWidth, h = cv.clientHeight;
    if (!w) return;
    cv.width = w * dpr; cv.height = h * dpr; const x = cv.getContext('2d'); x.scale(dpr, dpr);
    const d = r.raw.slice(-60).map(k => k.c), mn = Math.min(...d), mx = Math.max(...d), rg = mx - mn || 1, up = d[d.length - 1] >= d[0];
    const gr = x.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, up ? 'rgba(34,227,154,.35)' : 'rgba(255,92,122,.35)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    x.beginPath(); d.forEach((v, i) => { const px = i / (d.length - 1) * w, py = h - 2 - (v - mn) / rg * (h - 4); i ? x.lineTo(px, py) : x.moveTo(px, py); });
    x.strokeStyle = up ? '#22e39a' : '#ff5c7a'; x.lineWidth = 1.6; x.stroke();
    x.lineTo(w, h); x.lineTo(0, h); x.closePath(); x.fillStyle = gr; x.fill();
  }

  // ---------- Detail ----------
  function openDetail(sym) { current = sym; show('detail'); }
  function renderDetail(sym) {
    const r = results[sym];
    if (!r || r.err) return;
    const g = r.res.sig, bt = r.res.bt, I = r.res.I;
    $('dIc').setAttribute('style', icStyle(sym)); $('dIc').textContent = sym.slice(0, 4);
    $('dSym').textContent = sym + ' / EUR'; $('dSrc').textContent = 'Quelle: ' + r.src + ' · Analyse auf abgeschlossenen Kerzen';
    $('dTf').textContent = 'Zeitrahmen ' + S.tf + (E.CFG.weights ? ' · gelernte Gewichte' : '');
    $('dPx').textContent = eur(r.live);
    $('dChg').textContent = pct(r.res.chg24, true) + ' 24h'; $('dChg').className = 'chg ' + (r.res.chg24 >= 0 ? 'up' : 'dn');
    $('dSig').innerHTML = '<span class="badge ' + sigClass(g.signal) + '" style="font-size:13px">' + g.signal + '</span>';
    $('dScore').textContent = g.score; $('dRing').style.setProperty('--v', Math.abs(g.score)); $('dRing').style.setProperty('--c', ringColor(g.score));
    const ti = uniActive() ? U.table.findIndex(t => t.sym === sym) : -1;
    $('dUni').textContent = uniActive() && U.list.includes(sym) ? 'Auto-Auswahl: ' + (U.reason[sym] || 'gewählt') + (ti >= 0 ? ' · Rang #' + (ti + 1) + ' (' + U.table[ti].rank + ' Pkt.)' : '') : '';
    $('kEntry').textContent = eur(g.entry); $('kStop').textContent = eur(g.stop) + ' (' + pct(-g.riskPct) + ')';
    $('kTarget').textContent = eur(g.target) + ' (' + pct(g.targetPct, true) + ')';
    $('kCrv').textContent = isFinite(g.crv) ? num(g.crv, 2) + ' : 1' : '–'; $('kCrv').className = g.crv >= 1.3 ? 'up' : g.crv >= 1 ? 'wn' : 'dn';
    const sz = riskAmount(g, r.live); $('kSize').textContent = sz ? eur2(sz) : '–';
    $('kAtr').textContent = pct(r.res.atrPct);
    $('dReasons').innerHTML = g.reasons.map(x => '<div class="reason"><div class="p ' + (x.pts > 0 ? 'up' : x.pts < 0 ? 'dn' : 'wn') + '">' + (x.pts > 0 ? '+' : '') + (x.pts || '!') + '</div><div>' + esc(x.txt) + '</div></div>').join('');
    $('bN').textContent = bt.n; $('bW').textContent = bt.n ? pct(bt.winRate) : '–';
    $('bNet').textContent = pct(bt.net, true); $('bNet').className = bt.net >= 0 ? 'up' : 'dn';
    $('bDD').textContent = pct(-bt.maxDD);
    $('btRange').textContent = (I.c.length - 210) + ' Kerzen getestet · Kosten ' + pct(Number(S.fee)) + ' je Ausführung · Profit-Faktor ' + (!bt.n ? '–' : isFinite(bt.pf) ? num(bt.pf, 2) : '∞');
    const hasPos = P.pos.some(p => p.sym === sym);
    $('paperBuy').dataset.pos = hasPos ? '1' : '';
    if (amtSym !== sym) { amtSym = sym; setAmount(defaultAmount(g, r.live)); } else updateAmount();
    lab('detail', sym, r);
  }

  // ---------- Kaufbetrag ----------
  function feeF() { return Number(S.fee) / 100; }
  function equity() { return P.cash + P.pos.reduce((a, p) => a + p.qty * ((results[p.sym] && results[p.sym].live) || p.entry), 0); }
  function maxAmount() { return Math.max(0, Math.floor(P.cash / (1 + feeF()) * 100) / 100); }
  // Betrag, bei dem ein Stop-Treffer inkl. Kosten genau „Risiko je Trade“ kostet (max. 25 % des Depots)
  function riskAmount(g, price) {
    if (!g || !g.ready || !(price > g.stop)) return null;
    const f = feeF(), lossPerEur = (price - g.stop) / price + f + (g.stop / price) * f;
    const v = Math.min(Number(S.cap) * Number(S.risk) / 100 / lossPerEur, equity() * 0.25, maxAmount());
    return v >= 1 ? Math.floor(v * 100) / 100 : null;
  }
  function defaultAmount(g, price) {
    const m = maxAmount();
    if (S.amtMode === 'fixed') return Math.min(Number(S.amtVal) || 0, m);
    if (S.amtMode === 'pct') return Math.min(equity() * (Number(S.amtVal) || 0) / 100, m);
    return riskAmount(g, price) || 0;
  }
  function amountMetrics(sym, A) {
    const r = results[sym]; if (!r || r.err) return null;
    const g = r.res.sig, price = r.live, f = feeF(), q = A / price;
    const fee = A * f, loss = q * (price - g.stop) + fee + q * g.stop * f, gain = q * (g.target - price) - fee - q * g.target * f;
    return { q, fee, loss, gain, share: equity() > 0 ? A / equity() * 100 : NaN, riskCap: loss / Number(S.cap) * 100, cost: A * (1 + f), price, g };
  }
  function setAmount(v) {
    const m = maxAmount(), a = Math.max(0, Math.min(Math.round((Number(v) || 0) * 100) / 100, m));
    $('amtRange').max = String(Math.max(1, Math.floor(m))); $('amtRange').value = String(Math.round(a));
    $('amtIn').max = String(m); $('amtIn').value = a ? String(a) : '';
    updateAmount();
  }
  function updateAmount() {
    const sym = current, A = parseFloat(String($('amtIn').value).replace(',', '.')) || 0, M = amountMetrics(sym, A), m = maxAmount();
    const set = (id, v, cls) => { const e = $(id); e.textContent = v; if (cls !== undefined) e.className = cls; };
    const btn = $('paperBuy'), hasPos = btn.dataset.pos === '1';
    if (!M) { ['aQty', 'aFee', 'aLoss', 'aGain', 'aShare', 'aRisk'].forEach(id => set(id, '–')); btn.disabled = true; return; }
    set('aQty', qty(M.q) + ' ' + sym); set('aFee', eur2(M.fee)); set('aLoss', '−' + eur2(M.loss), 'dn'); set('aGain', '+' + eur2(M.gain), 'up');
    set('aShare', pct(M.share)); 
    const lim = Number(S.risk), amp = M.riskCap <= lim * 1.0001 ? 'g' : M.riskCap <= lim * 2 ? 'y' : 'r';
    $('aRisk').innerHTML = '<span class="amp ' + amp + '"></span>' + pct(M.riskCap);
    let warn = '';
    if (hasPos) warn = 'Für ' + sym + ' ist bereits eine Paper-Position offen.';
    else if (A < 1) warn = 'Bitte einen Betrag ab 1 € wählen.';
    else if (A > m + 0.005) warn = 'Betrag übersteigt das verfügbare Paper-Cash (max. ' + eur2(m) + ' inkl. Gebühr).';
    else if (!(M.price > M.g.stop && M.price < M.g.target)) warn = 'Setup überholt: Kurs liegt außerhalb von Stop/Ziel.';
    else if (amp === 'r') warn = '⚠ Verlust bei Stop wäre ' + pct(M.riskCap) + ' des Kapitals – mehr als das Doppelte des eingestellten Limits (' + pct(lim) + ').';
    else if (amp === 'y') warn = 'Hinweis: Risiko über dem eingestellten Limit von ' + pct(lim) + ' je Trade.';
    else if (M.g.signal !== 'KAUF-SETUP') warn = 'Kein Kauf-Setup (' + M.g.signal + ') – Kauf nur zu Übungszwecken.';
    $('amtWarn').textContent = warn; $('amtWarn').className = 'note' + (amp === 'r' || A > m + 0.005 ? ' dn' : amp === 'y' ? ' wn' : '');
    btn.disabled = hasPos || A < 1 || A > m + 0.005 || !M.g.ready || !(M.price > M.g.stop && M.price < M.g.target);
    btn.textContent = hasPos ? 'Position offen' : 'Paper-Kauf ' + eur2(A);
  }

  // ---------- Paper-Trading ----------
  function paperBuy(sym, auto, amount) {
    const r = results[sym]; if (!r || r.err) return false;
    if (P.pos.some(p => p.sym === sym)) { if (!auto) toast('Für ' + sym + ' ist bereits eine Position offen'); return false; }
    const g = r.res.sig, price = r.live;
    if (!(price > g.stop && price < g.target)) { if (!auto) toast('Setup überholt: Kurs liegt außerhalb Stop/Ziel'); return false; }
    const A = Math.round((Number(amount) || 0) * 100) / 100;
    if (A < 1) { if (!auto) toast('Bitte einen Kaufbetrag ab 1 € wählen'); return false; }
    const cost = A * (1 + feeF());
    if (cost > P.cash + 0.005) { if (!auto) toast('Nicht genug Paper-Cash (verfügbar ' + eur2(maxAmount()) + ')'); return false; }
    P.cash -= cost;
    P.pos.push({ sym, qty: A / price, amount: A, entry: price, stop: g.stop, target: g.target, t: Date.now(), cost, auto: !!auto, tf: S.tf, score: g.score });
    save(LS.p, P); toast((auto ? '🤖 Autopilot: ' : '') + 'Paper-Kauf ' + sym + ' für ' + eur2(A));
    renderDepot(); if (current === sym) renderDetail(sym);
    return true;
  }
  function paperClose(i, price, why) {
    const p = P.pos[i]; if (!p) return;
    const proceeds = p.qty * price * (1 - feeF());
    P.cash += proceeds;
    P.hist.unshift({ sym: p.sym, entry: p.entry, exit: price, amount: p.amount, pnl: proceeds - p.cost, pct: (proceeds / p.cost - 1) * 100, why, t0: p.t, t1: Date.now() });
    P.hist = P.hist.slice(0, 100); P.pos.splice(i, 1); save(LS.p, P);
  }
  function paperUpdate() {
    for (let i = P.pos.length - 1; i >= 0; i--) {
      const p = P.pos[i], r = results[p.sym]; if (!r || r.err || r.src === 'DEMO') continue;
      let exit = null, why = '';
      for (const k of r.raw) { if (k.t < p.t) continue; if (k.l <= p.stop) { exit = p.stop; why = 'Stop-Loss'; break; } if (k.h >= p.target) { exit = p.target; why = 'Kursziel'; break; } }
      if (exit === null && r.live <= p.stop) { exit = r.live; why = 'Stop-Loss'; } else if (exit === null && r.live >= p.target) { exit = r.live; why = 'Kursziel'; }
      const bars = Math.floor((Date.now() - p.t) / (E.TF_MS[p.tf] || 3600000));
      if (exit === null && bars >= 48) { exit = r.live; why = 'Zeit-Stop'; }
      if (exit === null && r.res.sig.signal === 'MEIDEN' && p.auto) { exit = r.live; why = 'Signal-Exit'; }
      if (exit !== null) { paperClose(i, exit, why); toast(p.sym + ': ' + why + ' – Position geschlossen'); }
    }
  }
  function autopilot() {
    const block = uniActive() && U.riskOff;
    Object.keys(results).forEach(s => {
      const r = results[s];
      if (r.err || r.src === 'DEMO' || r.res.sig.signal !== 'KAUF-SETUP' || !r.res.sig.feeOk) return;
      if (block && s !== 'BTC') return;
      if (P.pos.length >= 3 || P.pos.some(p => p.sym === s)) return;
      paperBuy(s, true, defaultAmount(r.res.sig, r.live));
    });
  }
  function renderDepot() {
    const eq = equity(), ch = (eq / P.start - 1) * 100;
    $('eq').textContent = eur2(eq); $('eqChg').textContent = pct(ch, true) + ' seit Start (' + eur2(P.start) + ')'; $('eqChg').className = 'chg ' + (ch >= 0 ? 'up' : 'dn');
    $('pCash').textContent = eur2(P.cash); $('pN').textContent = P.hist.length;
    $('openPos').innerHTML = P.pos.length ? P.pos.map((p, i) => {
      const live = (results[p.sym] && results[p.sym].live) || p.entry, pl = (live / p.entry - 1) * 100, val = p.qty * live;
      return '<div class="pos"><div class="row between"><div><b>' + esc(p.sym) + '</b> ' + (p.auto ? '<span class="badge b-neu">AUTO</span>' : '') + '<div class="sub">Einsatz ' + eur2(p.amount || p.cost) + ' · Wert ' + eur2(val) + '</div><div class="sub">Einstieg ' + eur(p.entry) + ' · Stop ' + eur(p.stop) + ' · Ziel ' + eur(p.target) + '</div></div>' +
        '<div style="text-align:right"><b class="' + (pl >= 0 ? 'up' : 'dn') + '">' + pct(pl, true) + '</b><br><button class="btn bad sm" type="button" data-close="' + i + '" style="margin-top:4px">Schließen</button></div></div></div>';
    }).join('') : '<div class="empty">Keine offenen Positionen</div>';
    $('histPos').innerHTML = P.hist.length ? P.hist.slice(0, 30).map(h => '<div class="pos row between"><div><b>' + esc(h.sym) + '</b><div class="sub">' + esc(h.why) + (h.amount ? ' · Einsatz ' + eur2(h.amount) : '') + ' · ' + new Date(h.t1).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + '</div></div><div style="text-align:right"><b class="' + (h.pnl >= 0 ? 'up' : 'dn') + '">' + eur2(h.pnl) + '</b><div class="sub">' + pct(h.pct, true) + '</div></div></div>').join('') : '<div class="empty">Noch keine abgeschlossenen Trades</div>';
    $('bpCard').hidden = !(S.bp && S.key);
    lab('depot', P);
  }

  // ---------- Gewichte aus der Qualitätsanalyse ----------
  function setWeights(W, reason) {
    const nw = W && Object.values(W).some(v => v !== 1) ? Object.assign({}, W) : null;
    if (JSON.stringify(nw) === JSON.stringify(E.CFG.weights || null)) return;
    E.CFG.weights = nw; S.weights = nw; S.qSince = nw ? Date.now() : 0; save(LS.s, S);
    cache.clear();
    lab('log', 'Faktor-Gewichte ' + (nw ? 'aktualisiert' : 'auf Standard') + ': ' + reason + (nw ? ' [' + Object.entries(nw).filter(([, v]) => v !== 1).map(([k, v]) => k + '×' + v).join(', ') + ']' : ''), 'ok');
    toast(nw ? 'Gelernte Gewichte aktiv – neu bewertet' : 'Standard-Gewichte aktiv – neu bewertet');
    scan();
  }

  // ---------- Bitpanda (optional, nur lesend) ----------
  function bpBase() { return (S.base || DEF.base).replace(/\/+$/, ''); }
  async function bpGet(path) { return getJSON(bpBase() + path, { 'x-api-key': S.key, 'Accept': 'application/json' }, 15000); }
  function bpErr(e) {
    const m = e && e.message || String(e);
    if (/HTTP 401|HTTP 403/.test(m)) return 'Zugriff verweigert (' + m + '): Schlüssel/Scope prüfen (z. B. „balance“).';
    if (/HTTP 502/.test(m)) return 'Bitpanda nicht erreichbar (' + m + '). Internetverbindung/Firewall prüfen; Details im CryptoPulse-Konsolenfenster.';
    if (e && e.name === 'AbortError') return 'Zeitüberschreitung.';
    return 'Verbindung fehlgeschlagen (' + m + ').' + (LOCAL ? ' Läuft das CryptoPulse-Konsolenfenster noch?' : ' Mögliche Ursache: CORS.');
  }
  function pick(o, keys) { for (const k of keys) if (o[k] !== undefined && o[k] !== null && typeof o[k] !== 'object') return o[k]; return undefined; }
  function flat(o) { const f = Object.assign({}, o); ['attributes', 'asset', 'data'].forEach(k => { if (o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) Object.assign(f, o[k]); }); return f; }
  async function bpLoad() {
    $('bpHold').textContent = 'Lade …';
    try {
      const j = await bpGet('/portfolio/holdings');
      const arr = Array.isArray(j) ? j : (j.data || j.holdings || j.items || j.results || []);
      const rows = Array.isArray(arr) ? arr.map(flat).map(o => ({ name: pick(o, ['asset_symbol', 'symbol', 'asset_name', 'name', 'currency', 'asset_id']), amount: pick(o, ['amount', 'balance', 'quantity', 'available', 'units']), value: pick(o, ['value', 'eur_value', 'fiat_value', 'value_eur', 'valuation', 'market_value']) })).filter(x => x.name !== undefined) : [];
      $('bpHold').innerHTML = rows.length
        ? rows.map(x => '<div class="pos row between"><b>' + esc(x.name) + '</b><div style="text-align:right">' + esc(x.amount !== undefined ? x.amount : '') + (x.value !== undefined ? '<div class="sub">' + esc(x.value) + '</div>' : '') + '</div></div>').join('') + '<p class="note">Feldzuordnung automatisch erkannt – bei Abweichungen Rohdaten prüfen.</p><details><summary class="note">Rohdaten</summary><pre>' + esc(JSON.stringify(j, null, 1).slice(0, 4000)) + '</pre></details>'
        : 'Antwort erhalten, Format nicht automatisch erkannt:<pre>' + esc(JSON.stringify(j, null, 1).slice(0, 4000)) + '</pre>';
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
  const BP_NOTE = LOCAL ? 'Der Schlüssel wird nur lokal in diesem Windows-Profil gespeichert. Anfragen laufen über den lokalen CryptoPulse-Server direkt von deinem PC zu Bitpanda (nur lesende Abfragen). Die App sendet keine Kauf-/Verkaufsaufträge.' : 'Der Schlüssel wird nur auf diesem iPhone im Speicher der Web-App abgelegt und nur für lesende Abfragen direkt an Bitpanda gesendet. Die App sendet keine Kauf-/Verkaufsaufträge.';
  let formMode = S.mode;
  function setModeUI(m) {
    formMode = m === 'auto' ? 'auto' : 'manual';
    document.querySelectorAll('#modeSeg button').forEach(b => { const on = b.dataset.m === formMode; b.classList.toggle('on', on); b.setAttribute('aria-checked', String(on)); });
    $('manualFields').hidden = formMode !== 'manual'; $('autoFields').hidden = formMode !== 'auto';
  }
  function fillForm() {
    $('sTf').value = S.tf; $('sCoins').value = S.coins; $('sFeeP').value = S.feeP; $('sFee').value = S.fee;
    $('sCap').value = S.cap; $('sRisk').value = S.risk; $('sInt').value = S.int; $('sAuto').checked = S.auto; $('sWake').checked = S.wake; $('sNotify').checked = S.notify;
    $('sAmtMode').value = S.amtMode; $('sAmtVal').value = S.amtVal; $('sAmtVal').disabled = S.amtMode === 'risk';
    $('sAutoN').value = S.autoN; $('sAutoRef').value = S.autoRef; $('sAutoLiq').value = S.autoLiq; $('sAutoSpr').value = S.autoSpr; $('sAutoEx').value = S.autoEx; $('sAutoCore').checked = S.autoCore; setModeUI(S.mode);
    $('sBp').checked = S.bp; $('sKey').value = S.key; $('sBase').value = S.base; $('bpFields').hidden = !S.bp; $('bpMsg').textContent = BP_NOTE;
  }
  function validBase(b) { return (LOCAL && b === '/bpapi') || /^https:\/\/[^\s]+$/i.test(b); }
  function readForm() {
    S.tf = ['5m', '15m', '1h', '4h'].includes($('sTf').value) ? $('sTf').value : '1h';
    const coins = parseList($('sCoins').value); S.coins = (coins.length ? coins : DEF.coins.split(',')).slice(0, 25).join(',');
    S.feeP = $('sFeeP').value; S.fee = clamp($('sFee').value, 0, 10, 0.25);
    const capNew = clamp($('sCap').value, 10, 1e7, 1000);
    if (capNew !== Number(S.cap) && !P.pos.length && !P.hist.length) { P = { cash: capNew, start: capNew, pos: [], hist: [] }; save(LS.p, P); }
    S.cap = capNew; S.risk = clamp($('sRisk').value, 0.1, 5, 1); S.int = Math.round(clamp($('sInt').value, 0, 240, 5));
    S.amtMode = ['risk', 'fixed', 'pct'].includes($('sAmtMode').value) ? $('sAmtMode').value : 'risk';
    S.amtVal = S.amtMode === 'pct' ? clamp($('sAmtVal').value, 0.5, 100, 10) : clamp($('sAmtVal').value, 1, 1e7, 100);
    S.auto = $('sAuto').checked; S.wake = $('sWake').checked; S.notify = $('sNotify').checked; S.bp = $('sBp').checked;
    S.mode = formMode;
    S.autoN = Math.round(clamp($('sAutoN').value, 4, 25, 12)); S.autoRef = Math.round(clamp($('sAutoRef').value, 15, 1440, 60));
    S.autoLiq = clamp($('sAutoLiq').value, 0.5, 1000, 5); S.autoSpr = clamp($('sAutoSpr').value, 0.05, 3, 0.5);
    S.autoEx = parseList($('sAutoEx').value).join(','); S.autoCore = $('sAutoCore').checked;
    S.key = $('sKey').value.trim();
    const b = $('sBase').value.trim().replace(/\/+$/, ''); S.base = validBase(b) ? b : DEF.base;
  }
  async function applyWake() {
    try {
      if (S.wake && 'wakeLock' in navigator && document.visibilityState === 'visible') { if (!wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } }
      else if (!S.wake && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch (e) { /* nicht unterstützt */ }
  }
  function applyTimer() { clearInterval(timer); if (S.int > 0) timer = setInterval(() => { if (document.visibilityState === 'visible') scan(); }, S.int * 60000); }
  if (LOCAL) {
    const ping = () => { const t = performance.now(); fetch('/__ping', { cache: 'no-store' }).then(r => lab('ping', r.ok || r.status === 204, performance.now() - t)).catch(() => lab('ping', false, NaN)); };
    ping(); setInterval(ping, 15000);
  }

  // ---------- Navigation ----------
  function show(v) {
    if (v === 'detail' && !current) { const ok = Object.keys(results).filter(s => !results[s].err); if (ok.length) current = ok.sort((a, b) => results[b].res.sig.score - results[a].res.sig.score)[0]; }
    document.querySelectorAll('.view').forEach(x => x.classList.toggle('on', x.id === 'v-' + v));
    document.querySelectorAll('nav button').forEach(b => b.classList.toggle('on', b.dataset.v === v));
    if (v === 'detail') { if (current && results[current] && !results[current].err) requestAnimationFrame(() => renderDetail(current)); else $('dReasons').innerHTML = '<div class="empty">Bitte zuerst scannen.</div>'; }
    if (v === 'depot') requestAnimationFrame(() => lab('depot', P));
    if (v === 'radar') requestAnimationFrame(() => { renderList(); window.dispatchEvent(new Event('resize')); });
    call('CPLayout', 'renderMenu');
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function disclaimer() {
    if (load(LS.ack, false)) return;
    const m = document.createElement('div'); m.className = 'modal'; m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
    m.innerHTML = '<div class="card"><div class="sym" style="font-size:19px;margin-bottom:8px">Bevor es losgeht</div><p class="note" style="font-size:14px">CryptoPulse ist ein technisches Analyse-Werkzeug. Signale beruhen auf Indikatoren und können falsch sein. Kryptowährungen sind hoch volatil – Totalverlust ist möglich. Die App führt <b>keine echten Orders</b> aus; Paper-Trading ist simuliert. Keine Anlageberatung.</p><button class="btn" type="button" id="ackBtn" style="width:100%;margin-top:8px">Verstanden</button></div>';
    document.body.appendChild(m);
    const b = m.querySelector('#ackBtn'); b.focus();
    b.addEventListener('click', () => { save(LS.ack, true); m.remove(); scan(); });
  }

  // ---------- Events ----------
  document.querySelectorAll('nav button').forEach(b => b.addEventListener('click', () => show(b.dataset.v)));
  $('scanBtn').addEventListener('click', () => scan());
  $('uniNow').addEventListener('click', () => scan({ uni: true }));
  $('backBtn').addEventListener('click', () => show('radar'));
  $('list').addEventListener('click', e => { const c = e.target.closest('.coin[data-s]'); if (c) openDetail(c.dataset.s); });
  $('list').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { const c = e.target.closest('.coin[data-s]'); if (c) { e.preventDefault(); openDetail(c.dataset.s); } } });
  $('filterSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.f; document.querySelectorAll('#filterSeg button').forEach(x => x.classList.toggle('on', x === b)); renderList(); });
  $('modeSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setModeUI(b.dataset.m); });
  $('amtIn').addEventListener('input', () => { $('amtRange').value = String(Math.round(parseFloat($('amtIn').value) || 0)); updateAmount(); });
  $('amtIn').addEventListener('change', () => setAmount($('amtIn').value));
  $('amtRange').addEventListener('input', () => { $('amtIn').value = $('amtRange').value; updateAmount(); });
  $('amtQuick').addEventListener('click', e => {
    const b = e.target.closest('button[data-q]'); if (!b || !current || !results[current] || results[current].err) return;
    const q = b.dataset.q, r = results[current];
    setAmount(q === 'risk' ? (riskAmount(r.res.sig, r.live) || 0) : q === 'max' ? maxAmount() : equity() * (+q) / 100);
  });
  $('paperBuy').addEventListener('click', () => { if (current && paperBuy(current, false, parseFloat($('amtIn').value))) updateAmount(); });
  $('openPos').addEventListener('click', e => { const b = e.target.closest('[data-close]'); if (!b) return; const i = +b.dataset.close, p = P.pos[i]; if (!p) return; const px = (results[p.sym] && results[p.sym].live) || p.entry; paperClose(i, px, 'Manuell'); renderDepot(); toast(p.sym + ' manuell geschlossen'); });
  $('resetPaper').addEventListener('click', () => { if (confirm('Paper-Depot wirklich zurücksetzen?')) { P = freshPaper(); save(LS.p, P); renderDepot(); toast('Depot zurückgesetzt'); } });
  $('sFeeP').addEventListener('change', () => { if ($('sFeeP').value !== 'custom') $('sFee').value = $('sFeeP').value; });
  $('sFee').addEventListener('input', () => { const v = String(parseFloat($('sFee').value)); $('sFeeP').value = ['0.1', '0.25', '1.5'].includes(v) ? v : 'custom'; });
  $('sAmtMode').addEventListener('change', () => { const m = $('sAmtMode').value; $('sAmtVal').disabled = m === 'risk'; if (m === 'pct' && +$('sAmtVal').value > 100) $('sAmtVal').value = 10; });
  $('sBp').addEventListener('change', () => { $('bpFields').hidden = !$('sBp').checked; });
  $('sNotify').addEventListener('change', async () => {
    if (!$('sNotify').checked) return;
    if (!('Notification' in window)) { toast('Benachrichtigungen: App über „Zum Home-Bildschirm“ starten (iOS 16.4+)'); $('sNotify').checked = false; return; }
    const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (p !== 'granted') { toast('Benachrichtigungen wurden nicht erlaubt'); $('sNotify').checked = false; }
  });
  $('bpTest').addEventListener('click', bpTest);
  $('bpForget').addEventListener('click', () => { $('sKey').value = ''; S.key = ''; save(LS.s, S); $('bpMsg').textContent = 'Schlüssel gelöscht.'; renderDepot(); });
  $('bpLoad').addEventListener('click', bpLoad);
  $('saveBtn').addEventListener('click', () => {
    const before = JSON.stringify([S.mode, S.tf, S.fee, S.autoN, S.autoLiq, S.autoSpr, S.autoEx, S.autoCore]);
    readForm(); save(LS.s, S); amtSym = null;
    if (S.mode === 'auto' && before !== JSON.stringify([S.mode, S.tf, S.fee, S.autoN, S.autoLiq, S.autoSpr, S.autoEx, S.autoCore])) forceUni = true;
    fillForm(); applyTimer(); applyWake(); renderDepot(); renderUni(); $('saveMsg').textContent = 'Gespeichert.'; show('radar'); scan();
  });
  document.addEventListener('keydown', e => {
    if (e.target.closest && e.target.closest('input,select,textarea')) return;
    if (e.key === 'F5' && !e.ctrlKey) { e.preventDefault(); scan(e.shiftKey ? { uni: true } : undefined); }
    if (e.altKey && ['1', '2', '3', '4'].includes(e.key)) { e.preventDefault(); show(['radar', 'detail', 'depot', 'setup'][+e.key - 1]); }
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { applyWake(); if (Date.now() - lastScanTs > Math.max(1, S.int) * 60000) scan(); } });
  let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (Object.keys(results).length && $('v-radar').classList.contains('on')) document.querySelectorAll('canvas.spark').forEach(cv => results[cv.dataset.s] && spark(cv, results[cv.dataset.s])); }, 150); });

  const ctx = { openDetail, toast, getS: () => S, local: LOCAL, log: (m, l) => lab('log', m, l),
    nextScanTs: () => (S.int > 0 && lastScanTs ? lastScanTs + S.int * 60000 : NaN),
    getData: () => (lastScanTs ? { results, demo: lastDemo, tf: S.tf, lastScanTs } : null),
    setWeights, setSetting: (k, v) => { S[k] = v; save(LS.s, S); } };
  lab('init', ctx); call('CPQuality', 'init', ctx); call('CPCompare', 'init', ctx); call('CPLayout', 'init', { log: m => lab('log', m, 'info') });
  if (E.CFG.weights) lab('log', 'Gelernte Faktor-Gewichte aus vorheriger Sitzung aktiv', 'info');
  fillForm(); renderDepot(); renderUni(); applyTimer(); applyWake();
  if (load(LS.ack, false)) scan(); else disclaimer();
})();
