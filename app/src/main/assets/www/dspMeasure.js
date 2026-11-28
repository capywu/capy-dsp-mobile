// Capy EQ - 車用 DSP 自動量測引擎
// 掃頻（ESS）→ 麥克風錄音 → 反摺積得到脈衝響應（IR）→ 到達時間、極性、音量、頻率響應
// 播放和錄音用同一個 AudioContext 時鐘排程，系統延遲固定不變，所以各聲道之間的「相對」時間是準的。
(function (root) {
  // ---------- FFT（radix-2，原地） ----------
  function fft(re, im, inv) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = 2 * Math.PI / len * (inv ? 1 : -1), wr = Math.cos(ang), wi = Math.sin(ang);
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < len / 2; k++) {
          const a = i + k, b = a + len / 2, xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
          const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
        }
      }
    }
    if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
  }
  const pow2 = (n) => { let p = 1; while (p < n) p <<= 1; return p; };

  // ---------- 掃頻訊號 ----------
  function makeSweep(sr, T = 1.5, f1 = 20, f2 = 20000) {
    const n = Math.round(T * sr), out = new Float32Array(n), L = T / Math.log(f2 / f1), K = 2 * Math.PI * f1 * L, fade = Math.round(0.02 * sr);
    for (let i = 0; i < n; i++) {
      const t = i / sr; let v = Math.sin(K * (Math.exp(t / L) - 1));
      if (i < fade) v *= 0.5 - 0.5 * Math.cos(Math.PI * i / fade);
      if (i > n - fade) v *= 0.5 - 0.5 * Math.cos(Math.PI * (n - i) / fade);
      out[i] = v;
    }
    return out;
  }

  // ---------- 反摺積：IR = IFFT( R · conj(S) / (|S|² + ε) ) ----------
  function deconv(rec, sweep, sr, irLen) {
    const N = pow2(rec.length + sweep.length);
    const sr_ = new Float64Array(N), si = new Float64Array(N), rr = new Float64Array(N), ri = new Float64Array(N);
    sr_.set(sweep); rr.set(rec); fft(sr_, si); fft(rr, ri);
    let mx = 0; for (let k = 0; k < N; k++) mx = Math.max(mx, sr_[k] * sr_[k] + si[k] * si[k]);
    const eps = mx * 1e-4;
    for (let k = 0; k < N; k++) {
      const f = Math.min(k, N - k) * sr / N, inBand = f >= 18 && f <= 21000;
      const d = sr_[k] * sr_[k] + si[k] * si[k] + eps;
      const a = inBand ? (rr[k] * sr_[k] + ri[k] * si[k]) / d : 0, b = inBand ? (ri[k] * sr_[k] - rr[k] * si[k]) / d : 0;
      rr[k] = a; ri[k] = b;
    }
    fft(rr, ri, true);
    return Float32Array.from(rr.subarray(0, irLen || Math.round(sr * 0.5)));
  }

  // ---------- 分析 ----------
  // 頻帶限制後的 IR（用來找某個頻段的到達時間和極性）
  function bandLimit(ir, sr, lo, hi) {
    const N = pow2(ir.length * 2), re = new Float64Array(N), im = new Float64Array(N); re.set(ir); fft(re, im);
    for (let k = 0; k < N; k++) {
      const f = Math.min(k, N - k) * sr / N;
      // 平滑的帶通（避免振鈴）：高斯形狀的 log 頻率窗
      const x = Math.log2(f / Math.sqrt(lo * hi)) / Math.max(0.5, Math.log2(hi / lo) / 2);
      const w = f <= 0 ? 0 : Math.exp(-0.5 * Math.pow(x, 4));
      re[k] *= w; im[k] *= w;
    }
    fft(re, im, true);
    return Float32Array.from(re.subarray(0, ir.length));
  }
  function peak(h, from = 0, to = h.length) {
    let mi = from, mv = 0;
    for (let i = from; i < to; i++) { const v = Math.abs(h[i]); if (v > mv) { mv = v; mi = i; } }
    // 拋物線內插，得到次取樣精度
    let frac = 0; if (mi > 0 && mi < h.length - 1) { const a = Math.abs(h[mi - 1]), b = Math.abs(h[mi]), c = Math.abs(h[mi + 1]), d = a - 2 * b + c; if (d) frac = 0.5 * (a - c) / d; }
    return { i: mi + frac, v: h[mi], abs: mv };
  }
  // 頻率響應：從到達點前 1 ms 開始，取 winMs 的窗，1/3 倍頻程平均
  function freqResp(ir, sr, t0, winMs, freqs) {
    const s0 = Math.max(0, Math.round(t0 - 0.001 * sr)), wn = Math.round(winMs / 1000 * sr), N = pow2(Math.max(wn, sr / 4));
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < wn && s0 + i < ir.length; i++) { const x = i / wn, w = x < 0.7 ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * (x - 0.7) / 0.3); re[i] = ir[s0 + i] * w; }
    fft(re, im);
    const p = (k) => re[k] * re[k] + im[k] * im[k];
    return freqs.map(f => {
      const lo = Math.max(1, Math.floor(f / Math.pow(2, 1 / 6) * N / sr)), hi = Math.max(lo, Math.ceil(f * Math.pow(2, 1 / 6) * N / sr));
      let s = 0; for (let k = lo; k <= hi; k++) s += p(k); return 10 * Math.log10(s / (hi - lo + 1) + 1e-20);
    });
  }
  // 複數頻率響應（給模擬「兩個聲道一起響」用）
  function complexResp(ir, sr, s0, winMs, freqs) {
    const wn = Math.round(winMs / 1000 * sr);
    return freqs.map(f => {
      let a = 0, b = 0; const w = 2 * Math.PI * f / sr;
      for (let i = 0; i < wn && s0 + i < ir.length; i++) { const x = i / wn, win = x < 0.7 ? 1 : 0.5 + 0.5 * Math.cos(Math.PI * (x - 0.7) / 0.3), v = ir[s0 + i] * win; a += v * Math.cos(w * (s0 + i)); b -= v * Math.sin(w * (s0 + i)); }
      return [a, b];
    });
  }
  const BANDS = { tw: [3000, 12000], mid: [500, 4000], woof: [150, 1000], pass: [400, 3000], full: [400, 3000], sub: [35, 90] };
  // 一個聲道的完整分析
  function analyze(ir, sr, type, freqs) {
    const [lo, hi] = BANDS[type] || [400, 3000];
    const bl = bandLimit(ir, sr, lo, hi), pk = peak(bl);
    const env = peak(ir); // 寬頻峰值（只用來判斷訊號是否夠強）
    let noise = 0, nn = 0; for (let i = Math.round(ir.length * 0.8); i < ir.length; i++) { noise += ir[i] * ir[i]; nn++; }
    const snr = 20 * Math.log10(env.abs / Math.sqrt(noise / Math.max(1, nn) + 1e-30));
    // 極性：在主峰附近找最大的正峰和負峰，比較大的那個決定極性
    const fr = freqResp(ir, sr, pk.i, type === 'sub' ? 250 : 60, freqs);
    let e = 0, n = 0; freqs.forEach((f, k) => { if (f >= lo && f <= hi) { e += Math.pow(10, fr[k] / 10); n++; } });
    return { tMs: pk.i / sr * 1000, idx: pk.i, pol: pk.v >= 0 ? 1 : -1, polConf: pk.abs, snr, levelDb: 10 * Math.log10(e / Math.max(1, n) + 1e-20), fr };
  }

  // 模擬兩個（以上）聲道一起播放，各自加上延遲變化 dSmp 和極性 s → 回傳每個頻率的 dB
  function sumResp(parts, sr, freqs) {
    return freqs.map((f, k) => {
      let a = 0, b = 0;
      for (const p of parts) { const [x, y] = p.H[k], w = 2 * Math.PI * f * p.dSmp / sr, c = Math.cos(w), s = Math.sin(w), g = p.s * Math.pow(10, (p.gDb || 0) / 20); a += g * (x * c + y * s); b += g * (y * c - x * s); }
      return 10 * Math.log10(a * a + b * b + 1e-30);
    });
  }
  // 在 dRange（取樣數）和正/反相之間找最好的組合：交越區平均最大、而且最平
  function bestAlign(fixed, mov, sr, freqs, dRange, step = 1) {
    let best = null;
    for (const s of [1, -1]) for (let d = dRange[0]; d <= dRange[1]; d += step) {
      const r = sumResp([...fixed, { ...mov, s: mov.s * s, dSmp: mov.dSmp + d }], sr, freqs);
      const m = r.reduce((x, y) => x + y, 0) / r.length, dip = Math.min(...r) - m;
      const score = m + 0.5 * dip;
      if (!best || score > best.score) best = { score, d, flip: s < 0, mean: m, dip, resp: r };
    }
    return best;
  }

  const api = { fft, makeSweep, deconv, bandLimit, peak, freqResp, complexResp, analyze, sumResp, bestAlign, BANDS, pow2 };

  // ---------- 瀏覽器：用 AudioContext 播放＋錄音 ----------
  if (typeof window !== 'undefined') {
    api.capture = async function (sweep, opts = {}) {
      const A = window.CapyApp, M = window.CapyMeasure, ctx = A.ctx(), sr = ctx.sampleRate;
      if (!M.micSrc) await M.openMic();
      const tail = Math.round((opts.tail || 0.6) * sr), total = sweep.length + tail;
      const rec = new Float32Array(total), bufSz = 2048;
      const sp = ctx.createScriptProcessor(bufSz, 1, 1), mute = ctx.createGain(); mute.gain.value = 0;
      M.micSrc.connect(sp); sp.connect(mute); mute.connect(ctx.destination);
      const t0 = ctx.currentTime + 0.3;
      let done;
      const fin = new Promise(r => { done = r; });
      sp.onaudioprocess = (e) => {
        // playbackTime 是這塊緩衝在時鐘上的時間；輸入比輸出早一個緩衝，這個差是固定的，不影響聲道之間的比較
        const tb = e.playbackTime - bufSz / sr, d = e.inputBuffer.getChannelData(0), i0 = Math.round((tb - t0) * sr);
        for (let i = 0; i < d.length; i++) { const k = i0 + i; if (k >= 0 && k < total) rec[k] = d[i]; }
        if (i0 + d.length >= total) done();
      };
      const b = ctx.createBuffer(1, sweep.length, sr); b.copyToChannel(sweep, 0);
      const src = ctx.createBufferSource(); src.buffer = b;
      const g = ctx.createGain(); g.gain.value = Math.pow(10, (opts.levelDb ?? -12) / 20);
      src.connect(g); g.connect(ctx.destination); src.start(t0);
      await Promise.race([fin, new Promise(r => setTimeout(r, (sweep.length / sr + 3) * 1000))]);
      sp.onaudioprocess = null; try { M.micSrc.disconnect(sp); } catch {} sp.disconnect(); mute.disconnect(); g.disconnect();
      let pk = 0; for (let i = 0; i < rec.length; i++) pk = Math.max(pk, Math.abs(rec[i]));
      return { rec, sr, peakDb: 20 * Math.log10(pk + 1e-9) };
    };
    // 測試時可以換成模擬的錄音
    api.measure = async function (sweep, opts) {
      const r = await (api.simulate || api.capture)(sweep, opts);
      return { ...r, ir: deconv(r.rec, sweep, r.sr, Math.round(r.sr * ((opts && opts.irLen) || 0.5))) };
    };
    window.CapyDspMeasure = api;
  }
  if (typeof module !== 'undefined') module.exports = api;
})(this);
