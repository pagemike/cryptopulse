/* CryptoPulse – Auto-Universum: findet laufend die chancenreichsten EUR-Paare.
   Stufe 1 (Vorfilter, alle EUR-Paare, 24h-Marktdaten): handelbar? liquide? enger Spread? kein Pump/Crash?
            genug Bewegung, um Kosten zu decken? -> Vor-Score 0..100
   Stufe 2 (Tiefenanalyse der Top-Kandidaten mit derselben Signal-Engine wie im Radar)
            -> Rang = Signal-Score + Kostenfilter + Vor-Score-Anteil + Halte-Bonus – Abschlag bei BTC-Abwärtstrend. */
(function (root) {
  'use strict';
  const NON_TRADE = new Set(['USDT', 'USDC', 'FDUSD', 'BUSD', 'TUSD', 'DAI', 'USDP', 'PAX', 'EURI', 'EURC', 'AEUR', 'EUR',
    'PYUSD', 'USDE', 'USD1', 'XUSD', 'BFUSD', 'UST', 'USTC', 'GBP', 'TRY', 'BRL', 'PAXG', 'XAUT', 'WBTC', 'WBETH', 'BETH', 'STETH']);
  const LEVERAGED = /(UP|DOWN|BULL|BEAR)$/;
  const DEFAULTS = { minLiqUsd: 5e6, minEurVol: 2e4, maxSpread: 0.5, maxPre: 24, n: 12, core: ['BTC', 'ETH'], exclude: [] };
  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }

  function prescreen(tickers, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const ex = new Set((o.exclude || []).map(s => String(s).toUpperCase()));
    const bySym = new Map();
    for (const t of tickers || []) if (t && typeof t.symbol === 'string') bySym.set(t.symbol, t);
    const excluded = {};
    const drop = r => { excluded[r] = (excluded[r] || 0) + 1; };
    const cands = [];
    let pool = 0;
    for (const t of bySym.values()) {
      if (!/EUR$/.test(t.symbol) || t.symbol.length < 5) continue;
      const base = t.symbol.slice(0, -3);
      if (!/^[A-Z0-9]{2,10}$/.test(base)) continue;
      pool++;
      if (NON_TRADE.has(base)) { drop('Stablecoin/Fiat/Wrapped'); continue; }
      if (LEVERAGED.test(base) && base.length > 4) { drop('Hebel-Token'); continue; }
      if (ex.has(base)) { drop('Ausschlussliste'); continue; }
      const last = +t.lastPrice, hi = +t.highPrice, lo = +t.lowPrice, eurVol = +t.quoteVolume;
      if (!(last > 0) || !(hi >= lo) || !(+t.count > 0)) { drop('Inaktiv/keine Kurse'); continue; }
      const usdt = bySym.get(base + 'USDT');
      const liqUsd = usdt && +usdt.quoteVolume > 0 ? +usdt.quoteVolume + eurVol : eurVol;
      if (liqUsd < o.minLiqUsd) { drop('Liquidität zu gering'); continue; }
      if (!(eurVol >= o.minEurVol)) { drop('EUR-Handel zu dünn'); continue; }
      const bid = +t.bidPrice, ask = +t.askPrice;
      const spread = bid > 0 && ask > 0 && ask >= bid ? (ask - bid) / ((ask + bid) / 2) * 100 : NaN;
      if (isFinite(spread) && spread > o.maxSpread) { drop('Spread zu hoch'); continue; }
      const chg = +t.priceChangePercent;
      if (chg > 40) { drop('Pump-Risiko (>+40 %/24h)'); continue; }
      if (chg < -25) { drop('Crash (<−25 %/24h)'); continue; }
      const rangePct = (hi - lo) / last * 100;
      if (rangePct < 1.5) { drop('Zu wenig Bewegung'); continue; }
      const posInRange = hi > lo ? (last - lo) / (hi - lo) : 0.5;
      let pre = 0;
      const parts = [];
      const mom = chg >= 1 && chg <= 15 ? 30 : (chg >= 0 && chg < 1) || (chg > 15 && chg <= 25) ? 15 : chg > -3 && chg < 0 ? 5 : 0;
      pre += mom; parts.push('Momentum ' + mom);
      const rp = Math.round(posInRange * 25); pre += rp; parts.push('Lage in Tagesspanne ' + rp);
      const vol = rangePct >= 3 && rangePct <= 15 ? 20 : rangePct <= 25 ? 10 : 0; pre += vol; parts.push('Bewegung ' + vol);
      const lq = Math.round(15 * clamp(Math.log10(liqUsd / o.minLiqUsd) / 2, 0, 1)); pre += lq; parts.push('Liquidität ' + lq);
      const sp = isFinite(spread) ? Math.round(10 * clamp(1 - spread / o.maxSpread, 0, 1)) : 3; pre += sp; parts.push('Spread ' + sp);
      cands.push({ sym: base, pre, parts, liqUsd, eurVol, spread, chg, rangePct, posInRange, last });
    }
    cands.sort((a, b) => b.pre - a.pre || b.liqUsd - a.liqUsd);
    return { pool, excluded, passed: cands.length, candidates: cands.slice(0, o.maxPre) };
  }

  function select(analyzed, prev, pinned, opts) {
    const o = Object.assign({}, DEFAULTS, opts || {});
    const prevSet = new Set(prev || []), pinSet = new Set(pinned || []);
    const btc = analyzed.find(a => a.sym === 'BTC');
    const riskOff = !!(btc && btc.score <= -25);
    const rows = analyzed.map(a => {
      let rank = a.score + (a.feeOk ? 0 : -15) + 0.15 * (a.pre || 0);
      const notes = [];
      if (prevSet.has(a.sym)) { rank += 8; notes.push('Halte-Bonus +8'); }
      if (!a.feeOk) notes.push('Kostenfilter −15');
      if (riskOff && a.sym !== 'BTC') { rank -= 10; notes.push('BTC-Abwärtstrend −10'); }
      return Object.assign({}, a, { rank: Math.round(rank), notes });
    }).sort((x, y) => y.rank - x.rank);
    const out = [], reason = {};
    const push = (s, why) => { if (!out.includes(s)) { out.push(s); reason[s] = why; } };
    if (o.core && o.core.length) o.core.forEach(s => { if (analyzed.some(a => a.sym === s)) push(s, 'Kern (Marktbarometer)'); });
    pinSet.forEach(s => push(s, 'offene Position'));
    for (const r of rows) { if (out.length >= o.n) break; push(r.sym, prevSet.has(r.sym) ? 'gehalten' : 'neu'); }
    const added = out.filter(s => !prevSet.has(s) && reason[s] === 'neu');
    const removed = [...prevSet].filter(s => !out.includes(s));
    return { list: out, reason, ranking: rows, riskOff, added, removed };
  }

  const api = { prescreen, select, DEFAULTS, NON_TRADE };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CPUniverse = api;
})(this);
