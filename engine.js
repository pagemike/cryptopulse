/* CryptoPulse – Analyse-Engine (Indikatoren, Signal-Scoring, Backtest, historische Signal-Auswertung)
   Reines JavaScript ohne Abhängigkeiten. Long-only (Spot). */
(function (root) {
  'use strict';

  function sma(src, p) {
    const n = src.length, out = new Array(n).fill(NaN);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += src[i];
      if (i >= p) sum -= src[i - p];
      if (i >= p - 1) out[i] = sum / p;
    }
    return out;
  }

  function ema(src, p) {
    const n = src.length, out = new Array(n).fill(NaN), k = 2 / (p + 1);
    let s = 0;
    while (s < n && !isFinite(src[s])) s++;
    if (n - s < p) return out;
    let sum = 0;
    for (let i = s; i < s + p; i++) sum += src[i];
    out[s + p - 1] = sum / p;
    for (let i = s + p; i < n; i++) out[i] = src[i] * k + out[i - 1] * (1 - k);
    return out;
  }

  function rsi(c, p) {
    p = p || 14;
    const n = c.length, out = new Array(n).fill(NaN);
    if (n <= p) return out;
    let g = 0, l = 0;
    for (let i = 1; i <= p; i++) { const d = c[i] - c[i - 1]; if (d >= 0) g += d; else l -= d; }
    g /= p; l /= p;
    out[p] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    for (let i = p + 1; i < n; i++) {
      const d = c[i] - c[i - 1];
      g = (g * (p - 1) + Math.max(d, 0)) / p;
      l = (l * (p - 1) + Math.max(-d, 0)) / p;
      out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
    return out;
  }

  function trueRange(h, l, c) {
    return h.map((_, i) => i === 0 ? h[0] - l[0]
      : Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1])));
  }

  function wilder(src, p, startIdx) {
    const n = src.length, out = new Array(n).fill(NaN);
    if (n < startIdx + p) return out;
    let sum = 0;
    for (let i = startIdx; i < startIdx + p; i++) sum += src[i];
    out[startIdx + p - 1] = sum / p;
    for (let i = startIdx + p; i < n; i++) out[i] = (out[i - 1] * (p - 1) + src[i]) / p;
    return out;
  }

  function atr(h, l, c, p) { return wilder(trueRange(h, l, c), p || 14, 1); }

  function adx(h, l, c, p) {
    p = p || 14;
    const n = c.length, pdm = new Array(n).fill(0), mdm = new Array(n).fill(0);
    for (let i = 1; i < n; i++) {
      const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
      pdm[i] = up > dn && up > 0 ? up : 0;
      mdm[i] = dn > up && dn > 0 ? dn : 0;
    }
    const tr = wilder(trueRange(h, l, c), p, 1);
    const sp = wilder(pdm, p, 1), sm = wilder(mdm, p, 1);
    const dx = new Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      if (!isFinite(tr[i]) || tr[i] === 0) continue;
      const pdi = 100 * sp[i] / tr[i], mdi = 100 * sm[i] / tr[i];
      dx[i] = pdi + mdi === 0 ? 0 : 100 * Math.abs(pdi - mdi) / (pdi + mdi);
    }
    let s = 0;
    while (s < n && !isFinite(dx[s])) s++;
    return wilder(dx, p, s);
  }

  function bollinger(c, p, k) {
    p = p || 20; k = k || 2;
    const mid = sma(c, p), n = c.length;
    const up = new Array(n).fill(NaN), lo = new Array(n).fill(NaN), bw = new Array(n).fill(NaN);
    for (let i = p - 1; i < n; i++) {
      let v = 0;
      for (let j = i - p + 1; j <= i; j++) v += (c[j] - mid[i]) ** 2;
      const sd = Math.sqrt(v / p);
      up[i] = mid[i] + k * sd; lo[i] = mid[i] - k * sd;
      bw[i] = mid[i] ? (up[i] - lo[i]) / mid[i] : NaN;
    }
    return { mid, up, lo, bw };
  }

  function zscore(src, p) {
    const n = src.length, out = new Array(n).fill(NaN);
    for (let i = p; i < n; i++) {
      let m = 0;
      for (let j = i - p; j < i; j++) m += src[j];
      m /= p;
      let v = 0;
      for (let j = i - p; j < i; j++) v += (src[j] - m) ** 2;
      const sd = Math.sqrt(v / p);
      out[i] = sd > 0 ? (src[i] - m) / sd : 0;
    }
    return out;
  }

  // Höherer Zeitrahmen ohne Look-ahead: jede Kerze sieht nur die zuletzt ABGESCHLOSSENE HTF-Kerze
  function higherTimeframe(candles, htfMs) {
    const groups = [];
    let cur = null;
    const map = new Array(candles.length).fill(-1);
    candles.forEach((k, i) => {
      const g = Math.floor(k.t / htfMs);
      if (!cur || cur.g !== g) { cur = { g, c: k.c }; groups.push(cur); }
      cur.c = k.c;
      map[i] = groups.length - 2;
    });
    const hc = groups.map(x => x.c);
    return { close: hc, ema50: ema(hc, 50), ema20: ema(hc, 20), map };
  }

  const TF_MS = { '5m': 300000, '15m': 900000, '1h': 3600000, '4h': 14400000 };
  const HTF_OF = { '5m': 3600000, '15m': 3600000, '1h': 14400000, '4h': 86400000 };
  const FACTORS = ['trend', 'mid', 'cross', 'htf', 'macd', 'rsi', 'vol', 'adx', 'squeeze'];

  function computeIndicators(candles, tf) {
    const o = candles.map(k => k.o), h = candles.map(k => k.h), l = candles.map(k => k.l);
    const c = candles.map(k => k.c), v = candles.map(k => k.v);
    const ema12 = ema(c, 12), ema26 = ema(c, 26);
    const ml = ema12.map((x, i) => x - ema26[i]);
    const sig = ema(ml, 9);
    return {
      o, h, l, c, v,
      e9: ema(c, 9), e21: ema(c, 21), e50: ema(c, 50), e200: ema(c, 200),
      rsi: rsi(c, 14), atr: atr(h, l, c, 14), adx: adx(h, l, c, 14),
      macd: ml, macdSig: sig, macdHist: ml.map((x, i) => x - sig[i]),
      bb: bollinger(c, 20, 2), volZ: zscore(v, 20),
      htf: higherTimeframe(candles, HTF_OF[tf] || 3600000)
    };
  }

  /* weights: optionale Faktor-Gewichte aus der Qualitätsanalyse (null = Standard, alle 1) */
  const CFG = { stopAtr: 1.5, targetAtr: 3.0, buy: 50, watch: 25, avoid: -25, minCrv: 1.2, weights: null };

  function scoreAt(I, i, feePct, withReasons) {
    const R = [];
    let score = 0;
    const F = { trend: 0, mid: 0, cross: 0, htf: 0, macd: 0, rsi: 0, vol: 0, adx: 0, squeeze: 0, cost: 0 };
    const RF = { trend: 0, mid: 0, cross: 0, htf: 0, macd: 0, rsi: 0, vol: 0, adx: 0, squeeze: 0 };   // ungewichtete Rohbeiträge
    const add = (k, pts, txt) => {
      const w = CFG.weights && isFinite(CFG.weights[k]) ? CFG.weights[k] : 1;
      const p = Math.round(pts * w);
      score += p; F[k] += p; RF[k] += pts;
      if (withReasons) R.push({ k, pts: p, txt: w !== 1 ? txt + ' (Gewicht ×' + w.toFixed(2).replace('.', ',') + ')' : txt });
    };
    const c = I.c[i];
    if (!isFinite(I.e200[i]) || !isFinite(I.adx[i]) || !isFinite(I.macdHist[i - 1])) {
      return { score: 0, signal: 'NEUTRAL', reasons: [{ k: 'cost', pts: 0, txt: 'Zu wenig Historie für Analyse' }], factors: F, raw: RF, ready: false };
    }
    if (c > I.e200[i]) add('trend', 15, 'Kurs über EMA200 – übergeordneter Aufwärtstrend');
    else add('trend', -20, 'Kurs unter EMA200 – Abwärtstrend, Long-Setups riskant');
    if (I.e21[i] > I.e50[i]) add('mid', 10, 'EMA21 über EMA50 – mittelfristiges Momentum positiv');
    else add('mid', -10, 'EMA21 unter EMA50 – mittelfristiges Momentum negativ');
    let cross = false;
    for (let j = i - 2; j <= i; j++) if (I.e9[j] > I.e21[j] && I.e9[j - 1] <= I.e21[j - 1]) cross = true;
    if (cross) add('cross', 15, 'Frisches Golden-Cross EMA9/21 (letzte 3 Kerzen)');
    const hi = I.htf.map[i];
    if (hi >= 0 && isFinite(I.htf.ema50[hi])) {
      const up = I.htf.close[hi] > I.htf.ema50[hi] && I.htf.ema20[hi] > I.htf.ema50[hi];
      if (up) add('htf', 15, 'Höherer Zeitrahmen bestätigt Aufwärtstrend');
      else add('htf', -15, 'Höherer Zeitrahmen nicht bullisch – Gegentrend');
    }
    const mh = I.macdHist[i], mhp = I.macdHist[i - 1];
    if (mh > 0 && mhp <= 0) add('macd', 12, 'MACD-Histogramm dreht positiv');
    else if (mh > 0 && mh > mhp) add('macd', 8, 'MACD-Momentum steigt');
    else if (mh < 0 && mh < mhp) add('macd', -8, 'MACD-Momentum fällt');
    const r = I.rsi[i];
    if (r >= 50 && r <= 68) add('rsi', 10, 'RSI ' + r.toFixed(0) + ' – gesunde Stärke');
    else if (r > 75) add('rsi', -15, 'RSI ' + r.toFixed(0) + ' – überkauft, Rücksetzer-Gefahr');
    else if (r < 32 && c > I.e200[i] && c <= I.bb.lo[i] * 1.005) add('rsi', 15, 'RSI ' + r.toFixed(0) + ' am unteren Bollinger-Band im Aufwärtstrend – Pullback-Chance');
    else if (r < 40) add('rsi', -5, 'RSI ' + r.toFixed(0) + ' – schwach');
    if (I.volZ[i] > 1.5 && c > I.o[i]) add('vol', 10, 'Volumenausbruch auf grüner Kerze (z=' + I.volZ[i].toFixed(1) + ')');
    else if (I.volZ[i] > 1.5 && c < I.o[i]) add('vol', -10, 'Hohes Verkaufsvolumen (z=' + I.volZ[i].toFixed(1) + ')');
    if (I.adx[i] > 22) add('adx', 5, 'ADX ' + I.adx[i].toFixed(0) + ' – Trend vorhanden');
    else if (I.adx[i] < 15) add('adx', -5, 'ADX ' + I.adx[i].toFixed(0) + ' – Seitwärtsmarkt, Fehlsignale wahrscheinlich');
    const bwWin = I.bb.bw.slice(Math.max(0, i - 120), i).filter(isFinite).sort((a, b) => a - b);
    if (bwWin.length > 30) {
      const p20 = bwWin[Math.floor(bwWin.length * 0.2)];
      if (I.bb.bw[i - 1] <= p20 && c > I.bb.up[i]) add('squeeze', 10, 'Ausbruch aus Bollinger-Squeeze');
    }

    score = Math.max(-100, Math.min(100, score));
    const a = I.atr[i];
    const entry = c, stop = c - CFG.stopAtr * a, target = c + CFG.targetAtr * a;
    const targetPct = (target / entry - 1) * 100;
    const riskPct = (1 - stop / entry) * 100;
    const roundTrip = 2 * feePct;
    const crv = (targetPct - roundTrip) / (riskPct + roundTrip);   // Chance/Risiko NACH Kosten
    const feeOk = crv >= CFG.minCrv;
    if (!feeOk) {
      F.cost = -1;
      if (withReasons) R.push({ k: 'cost', pts: 0, txt: 'Kostenfilter: CRV nach Kosten nur ' + (isFinite(crv) ? crv.toFixed(2) : '–') + ' (min. ' + CFG.minCrv + '). Bewegung ' + targetPct.toFixed(2) + ' % vs. Kosten ' + roundTrip.toFixed(2) + ' % – höheren Zeitrahmen oder günstigeren Handelsplatz wählen.' });
      if (score > CFG.watch - 1) score = CFG.watch - 1;
    }
    return { score, signal: signalOf(score), reasons: R, factors: F, raw: RF, entry, stop, target, targetPct, riskPct, crv, feeOk, ready: true };
  }

  function signalOf(score) { return score >= CFG.buy ? 'KAUF-SETUP' : score >= CFG.watch ? 'BEOBACHTEN' : score <= CFG.avoid ? 'MEIDEN' : 'NEUTRAL'; }

  /* Score aus Rohbeiträgen mit beliebigen Gewichten neu berechnen (identisch zur Logik in scoreAt) */
  function rescore(raw, feeOk, W) {
    let s = 0;
    for (const k of FACTORS) { const w = W && isFinite(W[k]) ? W[k] : 1; s += Math.round((raw[k] || 0) * w); }
    s = Math.max(-100, Math.min(100, s));
    if (!feeOk && s > CFG.watch - 1) s = CFG.watch - 1;
    return s;
  }

  function backtest(I, candles, feePct, maxBars) {
    maxBars = maxBars || 48;
    const trades = [];
    let pos = null, eq = 100, peak = 100, maxDD = 0;
    for (let i = 210; i < candles.length; i++) {
      if (pos) {
        pos.bars++;
        let exit = null, why = '';
        if (I.l[i] <= pos.stop) { exit = Math.min(pos.stop, I.o[i]); why = 'Stop'; }
        else if (I.h[i] >= pos.target) { exit = Math.max(pos.target, I.o[i]); why = 'Ziel'; }
        else if (pos.bars >= maxBars) { exit = I.c[i]; why = 'Zeit'; }
        else if (scoreAt(I, i, feePct, false).score <= CFG.avoid) { exit = I.c[i]; why = 'Signal'; }
        if (exit !== null) {
          const ret = (exit / pos.entry - 1) * 100 - 2 * feePct;
          eq *= 1 + ret / 100; peak = Math.max(peak, eq); maxDD = Math.max(maxDD, (1 - eq / peak) * 100);
          trades.push({ ret, why, t: candles[i].t, i0: pos.i0, i1: i, eq });
          pos = null;
        }
        continue;
      }
      if (i >= candles.length - 1) break;
      const s = scoreAt(I, i, feePct, false);
      if (s.ready && s.signal === 'KAUF-SETUP') pos = { entry: s.entry, stop: s.stop, target: s.target, bars: 0, i0: i };
    }
    const wins = trades.filter(t => t.ret > 0);
    const gw = wins.reduce((a, t) => a + t.ret, 0);
    const gl = -trades.filter(t => t.ret <= 0).reduce((a, t) => a + t.ret, 0);
    return { n: trades.length, winRate: trades.length ? wins.length / trades.length * 100 : 0, net: eq - 100,
      pf: gl > 0 ? gw / gl : (gw > 0 ? Infinity : 0), maxDD, trades };
  }

  /* Ergebnis eines Signals nach H Kerzen: Vorwärtsrendite und ob Ziel oder Stop zuerst erreicht wurde.
     Gleiche Kerze mit Stop UND Ziel zählt pessimistisch als Stop. */
  function outcomeAfter(I, i, H, stop, target) {
    let res = 'offen';
    for (let j = i + 1; j <= i + H; j++) {
      if (I.l[j] <= stop) { res = 'stop'; break; }
      if (I.h[j] >= target) { res = 'ziel'; break; }
    }
    return { fwd: (I.c[i + H] / I.c[i] - 1) * 100, res };
  }

  /* Historische Signal-Auswertung: für jede Kerze Score-Rohbeiträge + Ergebnis nach H Kerzen (kein Look-ahead im Score) */
  function evaluateHistory(I, feePct, H) {
    const out = [], N = I.c.length;
    for (let i = 210; i + H < N; i++) {
      const s = scoreAt(I, i, feePct, false);
      if (!s.ready) continue;
      const o = outcomeAfter(I, i, H, s.stop, s.target);
      out.push({ i, raw: s.raw, feeOk: s.feeOk, crv: s.crv, riskPct: s.riskPct, targetPct: s.targetPct, fwd: o.fwd, res: o.res });
    }
    return out;
  }

  function analyze(candles, tf, feePct) {
    const I = computeIndicators(candles, tf);
    const n = candles.length - 1;
    const sig = scoreAt(I, n, feePct, true);
    const bt = backtest(I, candles, feePct);
    const barsPerDay = Math.round(86400000 / (TF_MS[tf] || 3600000));
    const prev = I.c[Math.max(0, n - barsPerDay)];
    return { I, sig, bt, price: I.c[n], chg24: (I.c[n] / prev - 1) * 100, atrPct: I.atr[n] / I.c[n] * 100 };
  }

  // Parameter temporär überschreiben (What-if-Analyse), danach garantiert zurücksetzen
  function withCfg(over, fn) {
    const old = Object.assign({}, CFG);
    Object.assign(CFG, over || {});
    try { return fn(); } finally { Object.assign(CFG, old); }
  }

  const api = { withCfg, sma, ema, rsi, atr, adx, bollinger, zscore, computeIndicators, scoreAt, signalOf, rescore, backtest,
    outcomeAfter, evaluateHistory, analyze, CFG, TF_MS, FACTORS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CPEngine = api;
})(this);
