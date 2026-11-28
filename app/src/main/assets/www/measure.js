// Capy EQ - 量測工具：測試音、低頻粉紅噪音、麥克風低頻曲線量測
(function () {
  const A = () => window.CapyApp;
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const M = {
    stream: null, micSrc: null, an: null, buf: null, td: null,
    tone: null, noise: null,

    // ----- 測試音 -----
    playTone(freq, levelDb = -14) {
      this.stopAll();
      const ctx = A().ctx();
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = freq; g.gain.value = 0;
      o.connect(g).connect(ctx.destination); o.start();
      g.gain.setTargetAtTime(Math.pow(10, levelDb / 20), ctx.currentTime, 0.02);
      this.tone = { o, g };
    },
    // 只有低頻的粉紅噪音（擺位爬地法用）
    playBassNoise(levelDb = -16, cutoff = 120) {
      this.stopAll();
      const ctx = A().ctx(), sr = ctx.sampleRate, n = sr * 4;
      const buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0; // Paul Kellet pink filter
      for (let i = 0; i < n; i++) {
        const w = Math.random() * 2 - 1;
        b0 = .99886 * b0 + w * .0555179; b1 = .99332 * b1 + w * .0750759; b2 = .969 * b2 + w * .153852;
        b3 = .8665 * b3 + w * .3104856; b4 = .55 * b4 + w * .5329522; b5 = -.7616 * b5 - w * .016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * .5362) * 0.11; b6 = w * .115926;
      }
      const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cutoff; lp.Q.value = 0.7;
      const lp2 = ctx.createBiquadFilter(); lp2.type = 'lowpass'; lp2.frequency.value = cutoff; lp2.Q.value = 0.7;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 25;
      const g = ctx.createGain(); g.gain.value = Math.pow(10, (levelDb + 12) / 20);
      s.connect(hp).connect(lp).connect(lp2).connect(g).connect(ctx.destination); s.start();
      this.noise = { s, g };
    },
    stopAll() {
      const ctx = A().ctx();
      for (const k of ['tone', 'noise']) {
        const t = this[k]; if (!t) continue;
        t.g.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
        const src = t.o || t.s; setTimeout(() => { try { src.stop(); } catch {} }, 150);
        this[k] = null;
      }
    },

    // ----- 麥克風 -----
    async listMics() {
      try { const d = await navigator.mediaDevices.enumerateDevices(); return d.filter(x => x.kind === 'audioinput'); } catch { return []; }
    },
    async openMic(deviceId) {
      this.closeMic();
      const ctx = A().ctx();
      // 關掉回音消除、降噪、自動增益，否則量到的數值會被電腦「修飾」過
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1,
      } });
      this.micSrc = ctx.createMediaStreamSource(this.stream);
      this.an = ctx.createAnalyser(); this.an.fftSize = 32768; this.an.smoothingTimeConstant = 0;
      this.buf = new Float32Array(this.an.frequencyBinCount); this.td = new Float32Array(2048);
      this.micSrc.connect(this.an);
      return this.stream.getAudioTracks()[0].label || '麥克風';
    },
    closeMic() {
      if (this.stream) this.stream.getTracks().forEach(t => t.stop());
      if (this.micSrc) this.micSrc.disconnect();
      this.stream = this.micSrc = this.an = null;
    },
    micLevel() { // 目前輸入音量 dBFS（RMS）
      if (!this.an) return -Infinity;
      this.an.getFloatTimeDomainData(this.td);
      let s = 0; for (const v of this.td) s += v * v;
      return 10 * Math.log10(s / this.td.length + 1e-12);
    },
    levelAt(freq) { // 某頻率的能量（dB）
      this.an.getFloatFrequencyData(this.buf);
      const bin = A().ctx().sampleRate / this.an.fftSize, i = Math.round(freq / bin);
      let p = 0; for (let k = i - 2; k <= i + 2; k++) if (k > 0 && k < this.buf.length) p += Math.pow(10, this.buf[k] / 10);
      return 10 * Math.log10(p + 1e-20);
    },
    // 步進正弦波量測低頻曲線（30–250 Hz，每 1/4 八度一點）
    freqs(lo = 30, hi = 250, perOct = 4) {
      const out = []; for (let f = lo; f <= hi * 1.001; f *= Math.pow(2, 1 / perOct)) out.push(Math.round(f * 10) / 10); return out;
    },
    async sweep(onProgress, levelDb = -14, freqs = this.freqs()) {
      if (!this.an) throw new Error('請先開啟麥克風');
      const ctx = A().ctx(), res = [];
      this.stopAll();
      for (let i = 0; i < freqs.length; i++) {
        const f = freqs[i];
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.value = f; g.gain.value = 0; o.connect(g).connect(ctx.destination); o.start();
        g.gain.setTargetAtTime(Math.pow(10, levelDb / 20), ctx.currentTime, 0.015);
        await sleep(800); // 等房間共振穩定、分析視窗裝滿
        let p = 0; for (let k = 0; k < 4; k++) { p += Math.pow(10, this.levelAt(f) / 10); await sleep(70); }
        g.gain.setTargetAtTime(0, ctx.currentTime, 0.015); setTimeout(() => { try { o.stop(); } catch {} }, 120);
        res.push({ f, db: 10 * Math.log10(p / 4) });
        onProgress && onProgress((i + 1) / freqs.length, res);
        await sleep(160);
      }
      return res;
    },
    // 評分：分頻點附近的平均音量、40–200 Hz 的平順度（標準差）、最深凹陷
    score(res, xo = 80) {
      const near = res.filter(r => r.f >= xo / 1.5 && r.f <= xo * 1.5).map(r => r.db);
      const band = res.filter(r => r.f >= 40 && r.f <= 200).map(r => r.db);
      const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
      const avgP = (a) => 10 * Math.log10(mean(a.map(v => Math.pow(10, v / 10))));
      const m = mean(band), sd = Math.sqrt(mean(band.map(v => (v - m) * (v - m))));
      const sorted = band.slice().sort((a, b) => a - b), med = sorted[Math.floor(sorted.length / 2)];
      return { near: avgP(near), sd, dip: (sorted[0] ?? 0) - med };
    },
  };
  window.CapyMeasure = M;
})();
