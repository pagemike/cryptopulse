/* CryptoPulse – Qualitätsanalyse der Bewertung
   1) Historische Auswertung: Für jede vergangene Kerze wird der Score (ohne Blick in die Zukunft) mit dem
      tatsächlichen Ergebnis nach H Kerzen verglichen (Vorwärtsrendite, Ziel/Stop zuerst).
   2) Live-Journal: Jede Bewertung eines Scans wird gespeichert und nach H Kerzen automatisch aufgelöst
      – das ist der echte Out-of-sample-Test.
   3) Lernen: Faktor-Gewichte aus der Rangkorrelation (IC) jedes Faktors mit der Vorwärtsrendite.
      Gelernt wird auf den ersten 70 % der Historie je Coin, geprüft auf den letzten 30 % (ungesehen).
      Gewichte werden nur übernommen, wenn sie auf den Prüfdaten besser abschneiden. */
(function (root) {
  'use strict';
  const E = root.CPEngine, ST = root.CPStats;
  const KEYS = E.FACTORS;
  const NAMES = { trend: 'Trend (EMA200)', mid: 'EMA21/50', cross: 'Golden-Cross', htf: 'Höherer Zeitrahmen', macd: 'MACD', rsi: 'RSI', vol: 'Volumen', adx: 'ADX', squeeze: 'Squeeze' };
  const BUCKETS = [[-100, -50], [-50, -25], [-25, 0], [0, 25], [25, 50], [50, 101]];
  const SIGS = ['KAUF-SETUP', 'BEOBACHTEN', 'NEUTRAL', 'MEIDEN'];
  const LSJ = 'cp_journal_v1', LSH = 'cp_qhist_v1';

  // ---------- Statistik-Kern (rein, ohne DOM) ----------
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN;
  const sdev = a => { if (a.length < 2) return NaN; const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); };
  const tStat = (r, nEff) => nEff > 3 && isFinite(r) && Math.abs(r) < 1 ? r * Math.sqrt((nEff - 2) / (1 - r * r)) : NaN;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function scoreOf(s, W, useStored) { return useStored && isFinite(s.score) ? s.score : E.rescore(s.raw, s.feeOk, W); }

  /* Kennzahlen einer Stichprobe. nEff = n / H, weil sich Vorwärtsrenditen benachbarter Kerzen überlappen. */
  function summarize(samples, W, H, fee, useStored) {
    const n = samples.length, nEff = n / Math.max(1, H);
    const sc = samples.map(s => scoreOf(s, W, useStored)), fw = samples.map(s => s.fwd);
    const ic = n >= 10 ? ST.spearman(sc, fw) : NaN;
    const buckets = BUCKETS.map(([lo, hi]) => {
      const idx = []; sc.forEach((v, i) => { if (v >= lo && v < hi) idx.push(i); });
      const r = idx.map(i => fw[i]), ne = Math.max(1, idx.length / Math.max(1, H));
      return { lo, hi, n: idx.length, mean: mean(r), se: sdev(r) / Math.sqrt(ne),
        hit: idx.length ? idx.filter(i => samples[i].res === 'ziel').length / idx.length : NaN,
        stop: idx.length ? idx.filter(i => samples[i].res === 'stop').length / idx.length : NaN };
    });
    const bySig = {};
    SIGS.forEach(g => {
      const idx = []; sc.forEach((v, i) => { if (E.signalOf(v) === g) idx.push(i); });
      const be = mean(idx.map(i => (samples[i].riskPct + 2 * fee) / (samples[i].targetPct + samples[i].riskPct) * 100).filter(isFinite));
      bySig[g] = { n: idx.length, mean: mean(idx.map(i => fw[i])), hit: idx.length ? idx.filter(i => samples[i].res === 'ziel').length / idx.length * 100 : NaN,
        stop: idx.length ? idx.filter(i => samples[i].res === 'stop').length / idx.length * 100 : NaN, be };
    });
    return { n, nEff, ic, t: tStat(ic, nEff), buckets, bySig, meanAll: mean(fw) };
  }

  function factorTable(samples, H) {
    const fw = samples.map(s => s.fwd), nEff = samples.length / Math.max(1, H), out = {};
    for (const k of KEYS) {
      const x = samples.map(s => s.raw[k] || 0), act = x.filter(v => v !== 0).length;
      const varies = new Set(x).size > 1;
      const ic = varies && samples.length >= 30 ? ST.spearman(x, fw) : NaN;
      out[k] = { active: samples.length ? act / samples.length * 100 : NaN, ic, t: tStat(ic, nEff),
        pos: mean(fw.filter((_, i) => x[i] > 0)), neg: mean(fw.filter((_, i) => x[i] < 0)) };
    }
    return out;
  }

  /* Gewicht nur bei statistisch auffälligem IC (|t| ≥ 2) verändern; Bereich 0,25–2,0. Negativer IC → abschwächen, nie umkehren. */
  function learn(samples, H) {
    const table = factorTable(samples, H), W = {};
    for (const k of KEYS) {
      const r = table[k];
      W[k] = isFinite(r.t) && Math.abs(r.t) >= 2 ? Math.round(clamp(1 + 5 * r.ic, 0.25, 2) * 20) / 20 : 1;
    }
    return { W, table };
  }

  function splitByTime(perSym, frac) {
    const train = [], test = [];
    for (const arr of Object.values(perSym)) { const cut = Math.floor(arr.length * frac); arr.forEach((s, i) => (i < cut ? train : test).push(s)); }
    return { train, test };
  }

  function validate(perSym, H, fee) {
    const { train, test } = splitByTime(perSym, 0.7);
    const L = learn(train, H);
    const sD = summarize(test, null, H, fee), sL = summarize(test, L.W, H, fee);
    const changed = KEYS.some(k => L.W[k] !== 1);
    return { W: L.W, trainTable: L.table, changed, nTrain: train.length, nTest: test.length, icD: sD.ic, icL: sL.ic, nEffTest: sD.nEff,
      hitD: sD.bySig['KAUF-SETUP'], hitL: sL.bySig['KAUF-SETUP'], better: changed && sD.nEff >= 30 && isFinite(sL.ic) && sL.ic > sD.ic + 0.01 };
  }

  const core = { summarize, factorTable, learn, splitByTime, validate, BUCKETS, NAMES };

  // ---------- Ab hier: UI (nur im Browser) ----------
  if (typeof document === 'undefined') { if (typeof module !== 'undefined') module.exports = core; return; }
  const $ = id => document.getElementById(id);
  const U = () => root.CPLab.util;
  let ctx = null;
  const st = { src: 'hist', perSym: {}, cache: {}, running: 0, last: null, live: null, val: null, calMeta: null, timer: 0 };

  function loadJ() { try { return JSON.parse(localStorage.getItem(LSJ)) || []; } catch (e) { return []; } }
  function saveJ(j) { try { localStorage.setItem(LSJ, JSON.stringify(j)); } catch (e) { /* Speicher voll */ } }
  let J = loadJ();
  function loadH() { try { return JSON.parse(localStorage.getItem(LSH)) || []; } catch (e) { return []; } }
  let QH = loadH();

  // Journal: jede Bewertung einmal je Coin/Zeitrahmen/Kerze speichern
  function record(results, tf, H) {
    const have = new Set(J.map(e => e.id)); let added = 0;
    for (const [sym, r] of Object.entries(results)) {
      if (r.err || r.src === 'DEMO') continue;
      const I = r.res.I, n = I.c.length - 1, t = r.raw[n].t, id = sym + '|' + tf + '|' + t, g = r.res.sig;
      if (have.has(id) || !g.ready) continue;
      J.push({ id, sym, tf, t, H, ts: Date.now(), score: g.score, sig: g.signal, raw: g.raw, feeOk: g.feeOk, entry: g.entry, stop: g.stop, target: g.target, riskPct: g.riskPct, targetPct: g.targetPct, w: !!E.CFG.weights });
      added++;
    }
    if (J.length > 4000) { const res = J.filter(e => e.res), pend = J.filter(e => !e.res); J = res.slice(-(4000 - pend.length)).concat(pend); }
    return added;
  }
  function resolve(results, tf) {
    let done = 0; const now = Date.now();
    for (const e of J) {
      if (e.res) continue;
      const tfMs = E.TF_MS[e.tf] || 3600000;
      if (now - e.t > (e.H + 200) * tfMs) { e.res = 'verfallen'; e.fwd = NaN; continue; }
      const r = results[e.sym];
      if (e.tf !== tf || !r || r.err || r.src === 'DEMO') continue;
      const I = r.res.I; let j = -1;
      for (let k = I.c.length - 1; k >= 0; k--) { if (r.raw[k].t === e.t) { j = k; break; } if (r.raw[k].t < e.t) break; }
      if (j < 0 || j + e.H >= I.c.length) continue;
      const o = E.outcomeAfter(I, j, e.H, e.stop, e.target);
      e.res = o.res; e.fwd = o.fwd; e.rts = now; done++;
    }
    return done;
  }

  async function compute() {
    const run = ++st.running, d = ctx.getData(), S = ctx.getS(), H = S.qH, fee = Number(S.fee);
    if (!d || d.demo) { setStatus(d && d.demo ? 'DEMO-Daten – Qualitätsanalyse nur mit Live-Kursen aussagekräftig.' : 'Noch kein Scan.'); return; }
    const syms = Object.keys(d.results).filter(s => !d.results[s].err);
    const perSym = {}, t0 = performance.now();
    for (let i = 0; i < syms.length; i++) {
      if (run !== st.running) return;
      const s = syms[i], r = d.results[s], I = r.res.I, key = s + '|' + r.raw[I.c.length - 1].t + '|' + H + '|' + fee + '|' + E.CFG.stopAtr + '|' + E.CFG.targetAtr + '|' + d.tf;
      if (!st.cache[s] || st.cache[s].key !== key) st.cache[s] = { key, samples: E.evaluateHistory(I, fee, H) };
      perSym[s] = st.cache[s].samples;
      setStatus('Werte Historie aus … ' + (i + 1) + '/' + syms.length + ' (' + s + ')', (i + 1) / syms.length);
      await new Promise(res => setTimeout(res, 0));
    }
    if (run !== st.running) return;
    st.perSym = perSym;
    const all = Object.values(perSym).flat();
    st.last = { sum: summarize(all, E.CFG.weights, H, fee), table: factorTable(all, H), n: all.length, coins: syms.length, ms: Math.round(performance.now() - t0) };
    st.val = validate(perSym, H, fee);
    const res = J.filter(e => e.res && e.res !== 'verfallen');
    st.live = { sum: summarize(res, null, H, fee, true), table: factorTable(res, H), n: res.length, pend: J.filter(e => !e.res).length };
    QH.push({ ts: Date.now(), ic: st.last.sum.ic, icD: st.val.icD, icL: st.val.icL, live: st.live.sum.ic, liveN: st.live.n, w: !!E.CFG.weights });
    if (QH.length > 300) QH = QH.slice(-300);
    try { localStorage.setItem(LSH, JSON.stringify(QH)); } catch (e) { /* voll */ }
    setStatus('Stand ' + new Date().toLocaleTimeString('de-DE') + ' · ' + st.last.coins + ' Coins · ' + st.last.n + ' historische Bewertungen · ' + st.last.ms + ' ms');
    adapt();
    render();
  }

  // Automatische Anpassung: nur übernehmen, wenn auf ungesehenen Daten besser; sonst zurück auf Standard
  function adapt() {
    const S = ctx.getS(), v = st.val; if (S.qMode !== 'auto' || !v) return;
    const cur = E.CFG.weights;
    if (v.better) {
      const diff = !cur || KEYS.some(k => Math.abs((cur[k] || 1) - v.W[k]) > 0.1);
      if (diff) ctx.setWeights(v.W, 'Automatik: Prüfdaten-IC ' + U().f(v.icD, 3) + ' → ' + U().f(v.icL, 3));
    } else if (cur) ctx.setWeights(null, 'Automatik: gelernte Gewichte nicht mehr besser – Standard wiederhergestellt');
  }

  function setStatus(txt, prog) {
    const el = $('qStatus'); if (el) el.textContent = txt;
    const b = $('qBar'); if (b) { b.parentNode.hidden = prog === undefined; b.style.width = Math.round((prog || 0) * 100) + '%'; }
  }

  function icTxt(ic, t) {
    if (!isFinite(ic)) return { txt: 'zu wenig Daten', cls: '' };
    const sig = isFinite(t) && Math.abs(t) >= 2;
    if (!sig) return { txt: 'nicht signifikant', cls: 'wn' };
    return ic > 0.05 ? { txt: 'Bewertung hat Vorhersagekraft', cls: 'up' } : ic > 0 ? { txt: 'schwach positiv', cls: 'wn' } : { txt: 'Bewertung zeigt in falsche Richtung', cls: 'dn' };
  }

  function render() {
    const u = U(), f = u.f, fp = u.fp, S = ctx.getS();
    const src = st.src === 'live' ? st.live : st.last;
    $('qSrc').querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.s === st.src));
    if (!src) return;
    const s = src.sum, buy = s.bySig['KAUF-SETUP'], it = icTxt(s.ic, s.t);
    const set = (id, v, cls) => { const e = $(id); if (e) { e.innerHTML = v; e.className = cls || ''; } };
    set('qN', s.n + ' <small>(n<sub>eff</sub> ≈ ' + Math.round(s.nEff) + ')</small>');
    set('qIC', f(s.ic, 3) + ' <small>t=' + f(s.t, 1) + '</small>', it.cls);
    $('qICtxt').textContent = it.txt;
    set('qHit', buy.n ? fp(buy.hit, 1) + ' <small>vs. BE ' + fp(buy.be, 1) + '</small>' : '–', buy.n ? (buy.hit >= buy.be ? 'up' : 'dn') : '');
    set('qEdge', buy.n ? fp(buy.mean - s.meanAll, 2, true) : '–', buy.n ? (buy.mean - s.meanAll >= 0 ? 'up' : 'dn') : '');
    set('qBuyN', String(buy.n));
    const v = st.val;
    set('qOOS', v ? f(v.icD, 3) + ' → ' + f(v.icL, 3) : '–', v ? (v.better ? 'up' : '') : '');
    set('qLive', st.live && st.live.n ? f(st.live.sum.ic, 3) + ' <small>n=' + st.live.n + '</small>' : 'n=0', '');
    $('qSigTbl').innerHTML = '<table class="kvt q"><tr><th>Signal</th><th>n</th><th>Ø Rendite nach ' + S.qH + ' K.</th><th>Ziel zuerst</th><th>Stop zuerst</th><th>Break-even</th></tr>' +
      SIGS.map(g => { const b = s.bySig[g]; return '<tr><th>' + g + '</th><td>' + b.n + '</td><td class="' + (b.mean >= 0 ? 'up' : 'dn') + '">' + fp(b.mean, 2, true) + '</td><td>' + fp(b.hit, 1) + '</td><td>' + fp(b.stop, 1) + '</td><td>' + fp(b.be, 1) + '</td></tr>'; }).join('') + '</table>';
    drawCal(s);
    const tb = src.table, curW = E.CFG.weights || {}, sugg = v ? v.W : {};
    $('qFactors').innerHTML = '<table class="mtx qf"><thead><tr><th>Faktor</th><th title="Anteil der Kerzen, in denen der Faktor ≠ 0 ist">aktiv</th><th title="Rangkorrelation Faktor ↔ Vorwärtsrendite">IC</th><th title="t-Wert mit effektiver Stichprobe; |t| ≥ 2 gilt als auffällig">t</th><th>Ø Rendite bei +</th><th>Ø Rendite bei −</th><th>Gewicht aktiv</th><th title="Gelernt auf 70 % der Historie">Vorschlag</th></tr></thead><tbody>' +
      KEYS.map(k => { const r = tb[k], sig = isFinite(r.t) && Math.abs(r.t) >= 2; const cw = isFinite(curW[k]) ? curW[k] : 1, sw = isFinite(sugg[k]) ? sugg[k] : 1;
        return '<tr><th>' + NAMES[k] + '</th><td>' + fp(r.active, 0) + '</td><td style="background:' + u.heat(sig ? r.ic : 0, 0.15) + '">' + f(r.ic, 3) + '</td><td class="' + (sig ? '' : 'sub') + '">' + f(r.t, 1) + '</td><td class="' + (r.pos >= 0 ? 'up' : 'dn') + '">' + fp(r.pos, 2, true) + '</td><td class="' + (r.neg >= 0 ? 'up' : 'dn') + '">' + fp(r.neg, 2, true) + '</td><td>×' + f(cw, 2) + '</td><td class="' + (sw > 1 ? 'up' : sw < 1 ? 'dn' : '') + '">×' + f(sw, 2) + '</td></tr>'; }).join('') + '</tbody></table>';
    $('qWstate').innerHTML = E.CFG.weights ? '<b class="up">Gelernte Gewichte aktiv</b>' + (S.qSince ? ' seit ' + new Date(S.qSince).toLocaleString('de-DE') : '') : 'Standard-Gewichte aktiv (alle ×1,00)';
    $('qVal').innerHTML = v ? 'Training ' + v.nTrain + ' / Prüfung ' + v.nTest + ' Bewertungen (n<sub>eff</sub> ≈ ' + Math.round(v.nEffTest) + '). ' +
      (!v.changed ? 'Kein Faktor ist auf den Trainingsdaten auffällig – Standard bleibt.' : v.better ? '<b class="up">Gelernte Gewichte sind auf den ungesehenen Prüfdaten besser.</b>' : '<b class="wn">Gelernte Gewichte sind auf den Prüfdaten nicht besser – Übernahme nicht empfohlen.</b>') : '';
    $('qApply').disabled = !v || !v.changed;
    drawTrend();
    renderJournal();
  }

  function drawCal(s) {
    const u = U(), c = u.canvas($('qCal')); if (!c) return;
    const { x, w, h } = c, L = 46, B = 34, T = 10, bw = (w - L - 8) / s.buckets.length;
    const vals = s.buckets.flatMap(b => b.n ? [b.mean + 1.96 * b.se, b.mean - 1.96 * b.se] : []).filter(isFinite);
    let mx = Math.max(0.1, ...vals.map(Math.abs)); mx *= 1.15;
    const Y = v => T + (1 - (v + mx) / (2 * mx)) * (h - T - B);
    u.grid(x, w, h - B, 4);
    x.font = u.MONO; x.fillStyle = u.css('--mut'); x.textAlign = 'right';
    for (const v of [mx, mx / 2, 0, -mx / 2, -mx]) x.fillText(u.f(v / 1.15 * 1.15, 2) + '%', L - 4, Y(v) + 3);
    x.strokeStyle = 'rgba(139,144,168,.6)'; x.beginPath(); x.moveTo(L, Y(0)); x.lineTo(w, Y(0)); x.stroke();
    st.calMeta = { L, bw, buckets: s.buckets };
    s.buckets.forEach((b, i) => {
      const cx = L + i * bw + bw / 2;
      x.fillStyle = u.css('--mut'); x.textAlign = 'center';
      x.fillText(b.lo + '…' + (b.hi > 100 ? 100 : b.hi), cx, h - B + 13); x.fillText('n=' + b.n, cx, h - B + 25);
      if (!b.n) return;
      x.fillStyle = b.mean >= 0 ? 'rgba(34,227,154,.55)' : 'rgba(255,92,122,.55)';
      x.fillRect(cx - bw * 0.3, Math.min(Y(0), Y(b.mean)), bw * 0.6, Math.abs(Y(b.mean) - Y(0)));
      if (isFinite(b.se)) { x.strokeStyle = u.css('--tx'); x.lineWidth = 1.2; x.beginPath(); x.moveTo(cx, Y(b.mean + 1.96 * b.se)); x.lineTo(cx, Y(b.mean - 1.96 * b.se)); x.moveTo(cx - 5, Y(b.mean + 1.96 * b.se)); x.lineTo(cx + 5, Y(b.mean + 1.96 * b.se)); x.moveTo(cx - 5, Y(b.mean - 1.96 * b.se)); x.lineTo(cx + 5, Y(b.mean - 1.96 * b.se)); x.stroke(); }
    });
    x.textAlign = 'left'; x.fillStyle = u.css('--mut'); x.fillText('Ø Rendite nach ' + ctx.getS().qH + ' Kerzen je Score-Bereich (±95 %-KI)', L + 4, T + 8);
  }

  function drawTrend() {
    const u = U(), c = u.canvas($('qTrend')); if (!c) return;
    const { x, w, h } = c, pts = QH.slice(-120);
    if (pts.length < 2) { x.font = '600 11px "Segoe UI",sans-serif'; x.fillStyle = u.css('--mut'); x.textAlign = 'center'; x.fillText('Verlauf entsteht mit jedem Scan', w / 2, h / 2); return; }
    const all = pts.flatMap(p => [p.ic, p.icD, p.icL, p.live]).filter(isFinite);
    let mn = Math.min(-0.05, ...all), mx = Math.max(0.05, ...all); const pad = (mx - mn) * 0.1; mn -= pad; mx += pad;
    const X = i => i / (pts.length - 1) * (w - 40), Y = v => h - 6 - (v - mn) / (mx - mn) * (h - 12);
    u.grid(x, w - 40, h, 4);
    x.strokeStyle = 'rgba(139,144,168,.6)'; x.setLineDash([2, 3]); x.beginPath(); x.moveTo(0, Y(0)); x.lineTo(w - 40, Y(0)); x.stroke(); x.setLineDash([]);
    const ln = (k, col) => { x.beginPath(); let s0 = false; pts.forEach((p, i) => { if (!isFinite(p[k])) return; s0 ? x.lineTo(X(i), Y(p[k])) : x.moveTo(X(i), Y(p[k])); s0 = true; }); x.strokeStyle = col; x.lineWidth = 1.8; x.stroke(); };
    ln('ic', '#7c5cff'); ln('icD', 'rgba(139,144,168,.9)'); ln('icL', '#00e0c6'); ln('live', '#ffc35c');
    x.font = u.MONO; x.fillStyle = u.css('--mut'); x.textAlign = 'left'; x.fillText(u.f(mx - pad, 2), w - 36, 10); x.fillText(u.f(mn + pad, 2), w - 36, h - 4);
  }

  function renderJournal() {
    const u = U(), res = J.filter(e => e.res).slice(-15).reverse(), pend = J.filter(e => !e.res).length;
    $('qJmeta').textContent = J.length + ' Bewertungen gespeichert · ' + pend + ' warten auf Ergebnis · ' + J.filter(e => e.res && e.res !== 'verfallen').length + ' aufgelöst';
    $('qJournal').innerHTML = res.length ? '<table class="kvt q"><tr><th>Zeit</th><th>Coin</th><th>Score</th><th>Signal</th><th>Ergebnis</th><th>Rendite</th></tr>' + res.map(e =>
      '<tr><td>' + new Date(e.t).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + '</td><th>' + u.esc(e.sym) + '</th><td>' + e.score + (e.w ? '*' : '') + '</td><td>' + e.sig + '</td><td class="' + (e.res === 'ziel' ? 'up' : e.res === 'stop' ? 'dn' : '') + '">' + e.res + '</td><td class="' + (e.fwd >= 0 ? 'up' : 'dn') + '">' + u.fp(e.fwd, 2, true) + '</td></tr>').join('') + '</table><p class="note">* bewertet mit gelernten Gewichten</p>'
      : '<p class="note">Noch keine aufgelösten Bewertungen. Ergebnisse liegen jeweils nach ' + ctx.getS().qH + ' abgeschlossenen Kerzen vor – die App muss dafür zwischendurch scannen.</p>';
  }

  function exportCsv() {
    const head = ['zeit_kerze', 'coin', 'zeitrahmen', 'horizont', 'score', 'signal', 'gelernte_gewichte', 'einstieg', 'stop', 'ziel', 'ergebnis', 'rendite_pct'].concat(KEYS);
    const rows = J.map(e => [new Date(e.t).toISOString(), e.sym, e.tf, e.H, e.score, e.sig, e.w ? 1 : 0, e.entry, e.stop, e.target, e.res || 'offen', isFinite(e.fwd) ? e.fwd.toFixed(4) : ''].concat(KEYS.map(k => e.raw ? e.raw[k] || 0 : 0)));
    const csv = '\ufeff' + [head].concat(rows).map(r => r.join(';')).join('\r\n');
    const name = 'CryptoPulse_Bewertungsjournal_' + new Date().toISOString().slice(0, 10) + '.csv', blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    try { const file = new File([blob], name, { type: 'text/csv' });   // iPhone: Teilen-Menü (Dateien, Mail, …)
      if (navigator.canShare && navigator.canShare({ files: [file] })) { navigator.share({ files: [file], title: name }).catch(() => {}); return; } } catch (e) { /* Fallback */ }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  function bind() {
    $('qSrc').addEventListener('click', ev => { const b = ev.target.closest('button[data-s]'); if (!b) return; st.src = b.dataset.s; render(); });
    $('qH').addEventListener('change', () => { ctx.setSetting('qH', +$('qH').value); st.cache = {}; schedule(0); });
    $('qMode').addEventListener('change', () => { ctx.setSetting('qMode', $('qMode').value); if ($('qMode').value === 'auto') adapt(); if ($('qMode').value === 'off' && E.CFG.weights) ctx.setWeights(null, 'Lernen ausgeschaltet – Standard-Gewichte'); render(); });
    $('qRun').addEventListener('click', () => schedule(0));
    $('qApply').addEventListener('click', () => { if (!st.val) return; if (!st.val.better && !confirm('Die gelernten Gewichte sind auf den Prüfdaten NICHT besser als der Standard. Trotzdem übernehmen?')) return; ctx.setWeights(st.val.W, 'Manuell übernommen'); });
    $('qReset').addEventListener('click', () => ctx.setWeights(null, 'Standard-Gewichte wiederhergestellt'));
    $('qExport').addEventListener('click', exportCsv);
    $('qClear').addEventListener('click', () => { if (confirm('Bewertungsjournal und Verlauf wirklich löschen?')) { J = []; saveJ(J); QH = []; localStorage.removeItem(LSH); schedule(0); } });
    $('qCal').addEventListener('mousemove', ev => {
      const m = st.calMeta; if (!m) return; const r = $('qCal').getBoundingClientRect(), i = Math.floor((ev.clientX - r.left - m.L) / m.bw), b = m.buckets[i];
      if (!b) return U().untip(); const u = U();
      U().tip('<b>Score ' + b.lo + ' … ' + Math.min(100, b.hi) + '</b><br>n = ' + b.n + '<br>Ø Rendite ' + u.fp(b.mean, 3, true) + ' (±' + u.f(1.96 * b.se, 3) + ')<br>Ziel zuerst ' + u.fp(b.hit * 100, 1) + ' · Stop zuerst ' + u.fp(b.stop * 100, 1), ev);
    });
    $('qCal').addEventListener('mouseleave', () => U().untip());
    let rz; window.addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (st.last && U().visible($('qCal'))) { drawCal((st.src === 'live' ? st.live : st.last).sum); drawTrend(); } }, 180); });
  }

  function schedule(ms) { clearTimeout(st.timer); st.timer = setTimeout(compute, ms === undefined ? 400 : ms); }

  function afterScan(results, tf, demo) {
    if (!demo) {
      const S = ctx.getS(), a = record(results, tf, S.qH), r = resolve(results, tf);
      saveJ(J);
      if (a || r) ctx.log('Bewertungsjournal: ' + a + ' neu, ' + r + ' aufgelöst (' + J.filter(e => !e.res).length + ' offen)', 'info');
    }
    schedule();
  }

  function init(c) {
    ctx = c; const S = ctx.getS();
    $('qH').value = String(S.qH); $('qMode').value = S.qMode;
    bind(); renderJournal(); drawTrend();
  }

  root.CPQuality = Object.assign({ init, afterScan, recompute: () => schedule(0) }, core);
})(typeof window !== 'undefined' ? window : globalThis);
