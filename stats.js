/* CryptoPulse – Statistik: Renditeverteilung, Risikokennzahlen, Korrelation, Rangkorrelation, Monte-Carlo (Bootstrap) */
(function (root) {
  'use strict';
  function logReturns(c) { const out = []; for (let i = 1; i < c.length; i++) if (c[i] > 0 && c[i - 1] > 0) out.push(Math.log(c[i] / c[i - 1])); return out; }

  function moments(x) {
    const n = x.length; if (n < 4) return null;
    let m = 0; for (const v of x) m += v; m /= n;
    let m2 = 0, m3 = 0, m4 = 0;
    for (const v of x) { const d = v - m; m2 += d * d; m3 += d * d * d; m4 += d * d * d * d; }
    m2 /= n; m3 /= n; m4 /= n;
    const sd = Math.sqrt(m2), skew = sd > 0 ? m3 / (sd * sd * sd) : 0, exKurt = m2 > 0 ? m4 / (m2 * m2) - 3 : 0;
    const jb = n / 6 * (skew * skew + exKurt * exKurt / 4);
    return { n, mean: m, sd, skew, exKurt, jb, jbP: Math.exp(-jb / 2) };
  }

  function quantile(sorted, q) {
    if (!sorted.length) return NaN;
    const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  function autocorr(x, lag) {
    const n = x.length; if (n <= lag + 2) return NaN;
    let m = 0; for (const v of x) m += v; m /= n;
    let num = 0, den = 0;
    for (let i = 0; i < n; i++) { const d = x[i] - m; den += d * d; if (i >= lag) num += d * (x[i - lag] - m); }
    return den > 0 ? num / den : NaN;
  }

  function hurst(x) {
    const sizes = [8, 16, 32, 64, 128].filter(s => s * 2 <= x.length);
    if (sizes.length < 3) return NaN;
    const pts = [];
    for (const s of sizes) {
      let acc = 0, cnt = 0;
      for (let st = 0; st + s <= x.length; st += s) {
        const seg = x.slice(st, st + s), m = seg.reduce((a, b) => a + b, 0) / s;
        let cum = 0, mn = Infinity, mx = -Infinity, v = 0;
        for (const r of seg) { cum += r - m; mn = Math.min(mn, cum); mx = Math.max(mx, cum); v += (r - m) ** 2; }
        const sd = Math.sqrt(v / s);
        if (sd > 0) { acc += (mx - mn) / sd; cnt++; }
      }
      if (cnt) pts.push([Math.log(s), Math.log(acc / cnt)]);
    }
    if (pts.length < 3) return NaN;
    const mx = pts.reduce((a, p) => a + p[0], 0) / pts.length, my = pts.reduce((a, p) => a + p[1], 0) / pts.length;
    let num = 0, den = 0; for (const [a, b] of pts) { num += (a - mx) * (b - my); den += (a - mx) ** 2; }
    return den > 0 ? num / den : NaN;
  }

  function riskStats(c, barsPerYear) {
    const r = logReturns(c).slice(-500), mo = moments(r);
    if (!mo) return null;
    const s = r.slice().sort((a, b) => a - b), var95 = -quantile(s, 0.05);
    const tail = s.filter(v => v <= -var95);
    const cvar95 = tail.length ? -tail.reduce((a, b) => a + b, 0) / tail.length : var95;
    const dn = r.filter(v => v < 0), dsd = dn.length ? Math.sqrt(dn.reduce((a, v) => a + v * v, 0) / r.length) : 0;
    return Object.assign(mo, { r, var95, cvar95, annVol: mo.sd * Math.sqrt(barsPerYear),
      sharpe: mo.sd > 0 ? mo.mean / mo.sd * Math.sqrt(barsPerYear) : 0, sortino: dsd > 0 ? mo.mean / dsd * Math.sqrt(barsPerYear) : 0,
      ac1: autocorr(r, 1), hurst: hurst(r) });
  }

  function pearson(a, b) {
    const n = Math.min(a.length, b.length); if (n < 10) return NaN;
    const x = a.slice(-n), y = b.slice(-n);
    let mx = 0, my = 0; for (let i = 0; i < n; i++) { mx += x[i]; my += y[i]; } mx /= n; my /= n;
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; sxy += dx * dy; sxx += dx * dx; syy += dy * dy; }
    return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : NaN;
  }

  // Ränge mit Durchschnittsrang bei Gleichständen
  function ranks(x) {
    const idx = x.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]), r = new Array(x.length);
    for (let i = 0; i < idx.length;) {
      let j = i; while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
      const avg = (i + j) / 2 + 1; for (let k = i; k <= j; k++) r[idx[k][1]] = avg; i = j + 1;
    }
    return r;
  }
  function spearman(a, b) { return a.length < 10 ? NaN : pearson(ranks(a), ranks(b)); }

  function corrMatrix(series, maxBars) {
    const syms = Object.keys(series), maps = {};
    syms.forEach(s => { const m = new Map(), k = series[s]; for (let i = 1; i < k.length; i++) if (k[i - 1].c > 0) m.set(k[i].t, Math.log(k[i].c / k[i - 1].c)); maps[s] = m; });
    const M = syms.map(() => syms.map(() => NaN));
    for (let i = 0; i < syms.length; i++) for (let j = i; j < syms.length; j++) {
      if (i === j) { M[i][j] = 1; continue; }
      const a = [], b = [], keys = [...maps[syms[i]].keys()].slice(-(maxBars || 300));
      for (const t of keys) if (maps[syms[j]].has(t)) { a.push(maps[syms[i]].get(t)); b.push(maps[syms[j]].get(t)); }
      M[i][j] = M[j][i] = pearson(a, b);
    }
    return { syms, M };
  }

  function rng(seed) { let s = (seed >>> 0) || 1; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }

  function monteCarlo(r, opt) {
    const N = opt.paths, H = opt.horizon, rnd = rng(opt.seed || 7);
    const up = Math.log(opt.target / opt.entry), dn = Math.log(opt.stop / opt.entry);
    const lv = Array.from({ length: H + 1 }, () => new Float64Array(N));
    let hitT = 0, hitS = 0;
    const finals = new Float64Array(N), samples = [];
    for (let p = 0; p < N; p++) {
      let x = 0, done = 0; const keep = p < 40 ? [0] : null;
      for (let h = 1; h <= H; h++) {
        x += r[Math.floor(rnd() * r.length)]; lv[h][p] = x; if (keep) keep.push(x);
        if (!done) { if (x <= dn) { done = -1; hitS++; } else if (x >= up) { done = 1; hitT++; } }
      }
      finals[p] = x; if (keep) samples.push(keep);
    }
    const qs = [0.05, 0.25, 0.5, 0.75, 0.95], bands = qs.map(() => new Array(H + 1).fill(0));
    for (let h = 1; h <= H; h++) { const s = Array.from(lv[h]).sort((a, b) => a - b); qs.forEach((q, i) => { bands[i][h] = quantile(s, q); }); }
    const fs = Array.from(finals).sort((a, b) => a - b);
    return { bands, qs, samples, pTarget: hitT / N, pStop: hitS / N, pNone: 1 - (hitT + hitS) / N,
      medEnd: Math.exp(quantile(fs, 0.5)) - 1, q05End: Math.exp(quantile(fs, 0.05)) - 1, q95End: Math.exp(quantile(fs, 0.95)) - 1, up, dn };
  }

  function histogram(x, bins) {
    if (!x.length) return null;
    const s = x.slice().sort((a, b) => a - b), lo = quantile(s, 0.005), hi = quantile(s, 0.995), w = (hi - lo) / bins || 1e-9;
    const cnt = new Array(bins).fill(0);
    for (const v of x) { const i = Math.floor((v - lo) / w); if (i >= 0 && i < bins) cnt[i]++; }
    return { lo, hi, w, cnt, n: x.length };
  }

  const api = { logReturns, moments, quantile, autocorr, hurst, riskStats, pearson, ranks, spearman, corrMatrix, monteCarlo, histogram, rng };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CPStats = api;
})(this);
