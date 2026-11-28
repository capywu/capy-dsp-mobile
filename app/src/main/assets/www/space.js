// Capy EQ - 空間模式：合成音樂廳脈衝響應（早期反射 + 溫暖殘響）
// 參考 Volvo × B&W「Gothenburg Concert Hall」模式的概念：在原音後面加上大型木質音樂廳的空間感。
(function (global) {
  const RATES = [44100, 48000, 88200, 96000, 176400, 192000];

  function rng(seed) { // mulberry32, 固定種子讓每次產生的殘響一致
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // amount 0-100（殘響強度）, decay 秒（RT60）
  function generateIR(fs, amount, decay) {
    const len = Math.round(fs * (decay * 1.2 + 0.08));
    const L = new Float32Array(len), R = new Float32Array(len);
    const rand = rng(1935); // 音樂廳落成年份當種子
    // 早期反射：側牆、天花板、舞台反射板（ms, 增益, 偏左/偏右）
    const taps = [
      [19, .62, -1], [23, .58, 1], [28, .5, -.6], [33, .48, .7], [39, .42, -1], [44, .4, 1],
      [52, .35, -.3], [58, .33, .4], [66, .3, -.8], [73, .27, .9], [84, .24, -.5], [95, .21, .6],
    ];
    for (const [ms, gn, pan] of taps) {
      const i = Math.round(ms / 1000 * fs), gl = gn * Math.sqrt((1 - pan) / 2), gr = gn * Math.sqrt((1 + pan) / 2);
      const smear = Math.max(1, Math.round(fs * 0.0004)); // 讓反射稍微散開，比較自然
      for (let k = 0; k < smear; k++) {
        const w = 1 - k / smear;
        if (i + k < len) { L[i + k] += gl * w * (rand() * .6 + .7); R[i + k] += gr * w * (rand() * .6 + .7); }
      }
    }
    // 後期殘響：去相關的雜訊 × 指數衰減；高頻衰減得比低頻快（木質大廳的溫暖感）
    const t0 = 0.04, k60 = 6.9078 / decay;
    let yl = 0, yr = 0, zl = 0, zr = 0;
    const start = Math.round(t0 * fs);
    for (let i = start; i < len; i++) {
      const t = i / fs;
      const env = Math.exp(-k60 * t) * Math.min(1, (t - t0) / 0.07);
      const fc = 9000 * Math.exp(-t / (decay * 0.42)) + 1200;
      const a = 1 - Math.exp(-2 * Math.PI * fc / fs);
      // 兩級低通：模擬空氣與座椅對高頻的吸收
      yl += a * ((rand() * 2 - 1) - yl); zl += a * (yl - zl);
      yr += a * ((rand() * 2 - 1) - yr); zr += a * (yr - zr);
      L[i] += zl * env; R[i] += zr * env;
    }
    // 結尾淡出，避免截斷
    const fade = Math.round(fs * 0.05);
    for (let i = 0; i < fade; i++) { const w = i / fade; L[len - 1 - i] *= w; R[len - 1 - i] *= w; }
    // 依強度設定殘響能量（相對直達音）：0% ≈ -24 dB，100% ≈ -7 dB
    let e = 0;
    for (let i = 1; i < len; i++) e += L[i] * L[i] + R[i] * R[i];
    e /= 2;
    const wetDb = -24 + Math.max(0, Math.min(100, amount)) / 100 * 17;
    const s = Math.sqrt(Math.pow(10, wetDb / 10) / (e || 1));
    for (let i = 1; i < len; i++) { L[i] *= s; R[i] *= s; }
    L[0] = 1; R[0] = 1; // 直達音（原音）
    return [L, R];
  }

  // 殘響會增加一點總能量，前級多預留的空間
  const headroom = (amount) => -(1 + amount / 100 * 2);

  // 32-bit float 立體聲 WAV
  function toWav(ch, fs) {
    const n = ch[0].length, data = n * 2 * 4, buf = new ArrayBuffer(44 + data), v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, 'RIFF'); v.setUint32(4, 36 + data, true); str(8, 'WAVE'); str(12, 'fmt ');
    v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, 2, true); v.setUint32(24, fs, true);
    v.setUint32(28, fs * 8, true); v.setUint16(32, 8, true); v.setUint16(34, 32, true); str(36, 'data'); v.setUint32(40, data, true);
    let o = 44;
    for (let i = 0; i < n; i++) { v.setFloat32(o, ch[0][i], true); v.setFloat32(o + 4, ch[1][i], true); o += 8; }
    return buf;
  }

  const fileName = (fs) => `CapyEQ-hall-${fs}.wav`;

  // Equalizer APO：依目前取樣率選對應的脈衝響應檔
  function apoLines() {
    const out = [];
    RATES.forEach((fs, i) => { out.push(`${i === 0 ? 'If' : 'ElseIf'}: sampleRate == ${fs}`, `Convolution: ${fileName(fs)}`); });
    out.push('EndIf:');
    return out;
  }

  global.CapySpace = { RATES, generateIR, headroom, toWav, fileName, apoLines };
})(typeof window !== 'undefined' ? window : globalThis);
if (typeof module !== 'undefined') module.exports = globalThis.CapySpace;
