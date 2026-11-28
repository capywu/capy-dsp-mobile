// Capy EQ - 車用調音：時間校正、音量、分頻建議、PEQ / 圖形等化器（GEQ）轉換表
(function () {
  const A = () => window.CapyApp;
  const $ = (id) => document.getElementById(id);
  const fmt = (n, d = 1) => (Math.round(n * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d);
  const store = {
    get() { try { return JSON.parse(localStorage.getItem('capyeq.car')) || {}; } catch { return {}; } },
    set(v) { try { localStorage.setItem('capyeq.car', JSON.stringify(v)); } catch {} },
  };
  const SPK = [
    { k: 'FTL', name: '前左高音', def: 95, opt: true }, { k: 'FTR', name: '前右高音', def: 125, opt: true },
    { k: 'FL', name: '前左中低音', def: 75 }, { k: 'FR', name: '前右中低音', def: 130 },
    { k: 'RL', name: '後左', def: 150 }, { k: 'RR', name: '後右', def: 175 }, { k: 'SW', name: '超低音', def: 190 },
  ];
  const GEQ = {
    '31': { name: '31 段（1/3 八度）', q: 4.32, f: [20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000] },
    '15': { name: '15 段（2/3 八度）', q: 2.15, f: [25, 40, 63, 100, 160, 250, 400, 630, 1000, 1600, 2500, 4000, 6300, 10000, 16000] },
    '13': { name: '13 段（常見於車用主機）', q: 1.9, f: [50, 80, 125, 200, 315, 500, 800, 1250, 2000, 3150, 5000, 8000, 12500] },
    '10': { name: '10 段（1 八度）', q: 1.41, f: [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] },
    '5': { name: '5 段', q: 0.7, f: [60, 250, 1000, 4000, 12000] },
  };
  let C = Object.assign({ seat: 'driver', tw: false, rear: true, sub: true, eq: '13', step: 1, cabin: true, dist: {} }, store.get());
  SPK.forEach(s => { if (C.dist[s.k] == null) C.dist[s.k] = s.def; });
  let root;

  function open() {
    if (!root) {
      root = document.createElement('div'); root.className = 'wiz'; root.hidden = true;
      root.innerHTML = `<div class="wbox"><div class="whead"><b>🚗 車用調音</b><span class="wsub">把 Capy EQ 調好的聲音，換算成車上 DSP / 音響主機可以輸入的設定</span><div class="spacer"></div><button class="btn sm ghost" id="carClose">關閉 ✕</button></div>
        <div class="wmain"><section id="carBody"></section></div></div>`;
      document.body.appendChild(root);
      $('carClose').onclick = () => { root.hidden = true; };
    }
    root.hidden = false; render();
  }
  const enabled = (s) => (s.opt ? C.tw : true) && (s.k[0] === 'R' ? C.rear : true) && (s.k === 'SW' ? C.sub : true);

  function render() {
    const body = $('carBody');
    body.innerHTML = `
      <div class="c2">
        <div class="wcard"><b>1. 聆聽位置</b>
          <div class="seg" id="seatSeg">
            <button data-v="driver">駕駛座</button><button data-v="pass">副駕駛座</button><button data-v="front">前座兩人</button><button data-v="all">全車</button>
          </div>
          <p class="note" id="seatNote"></p>
        </div>
        <div class="wcard"><b>2. 喇叭配置</b>
          <label class="chk"><input type="checkbox" id="cTw" ${C.tw ? 'checked' : ''}> 前座高音是獨立聲道（分音器之前就分開）</label>
          <label class="chk"><input type="checkbox" id="cRear" ${C.rear ? 'checked' : ''}> 有後座喇叭</label>
          <label class="chk"><input type="checkbox" id="cSub" ${C.sub ? 'checked' : ''}> 有超低音</label>
        </div>
      </div>
      <div class="wcard"><b>3. 從耳朵量到每支喇叭的距離（cm）</b><p class="note">坐在聆聽位置，用捲尺從耳朵量到每支喇叭的中心（超低音量到單體或出風口）。</p>
        <div class="cform">${SPK.map(s => `<label class="${enabled(s) ? '' : 'off'}">${s.name}<input type="number" data-k="${s.k}" value="${C.dist[s.k]}" min="20" max="500" ${enabled(s) ? '' : 'disabled'}></label>`).join('')}</div>
      </div>
      <div class="wcard"><b>4. 車上的等化器類型</b>
        <div class="mrow"><select id="cEq">${Object.entries(GEQ).map(([k, v]) => `<option value="${k}" ${C.eq === k ? 'selected' : ''}>圖形等化器 ${v.name}</option>`).join('')}<option value="peq" ${C.eq === 'peq' ? 'selected' : ''}>參數等化器（PEQ，可設頻率、增益、Q）</option></select>
        每格 <select id="cStep"><option value="0.5" ${C.step == 0.5 ? 'selected' : ''}>0.5 dB</option><option value="1" ${C.step == 1 ? 'selected' : ''}>1 dB</option><option value="2" ${C.step == 2 ? 'selected' : ''}>2 dB</option></select>
        <label class="chk"><input type="checkbox" id="cCab" ${C.cabin ? 'checked' : ''}> 扣除車室低頻增益（車內空間小，低頻本來就會多很多）</label></div>
        <canvas id="carCv"></canvas><p class="note" id="fitNote"></p>
      </div>
      <div class="wcard"><b>5. 車用調音表</b><pre class="out" id="carOut"></pre>
        <button class="btn primary" id="cCopy">複製</button> <button class="btn ghost" id="cSave">匯出文字檔</button></div>`;
    body.querySelectorAll('#seatSeg button').forEach(b => { b.classList.toggle('on', b.dataset.v === C.seat); b.onclick = () => { C.seat = b.dataset.v; save(); render(); }; });
    $('cTw').onchange = () => { C.tw = $('cTw').checked; save(); render(); };
    $('cRear').onchange = () => { C.rear = $('cRear').checked; save(); render(); };
    $('cSub').onchange = () => { C.sub = $('cSub').checked; save(); render(); };
    body.querySelectorAll('.cform input').forEach(i => i.oninput = () => { C.dist[i.dataset.k] = +i.value || 0; save(); update(); });
    $('cEq').onchange = () => { C.eq = $('cEq').value; save(); update(); };
    $('cStep').onchange = () => { C.step = +$('cStep').value; save(); update(); };
    $('cCab').onchange = () => { C.cabin = $('cCab').checked; save(); update(); };
    $('cCopy').onclick = () => navigator.clipboard.writeText($('carOut').textContent).then(() => A().toast('已複製'));
    $('cSave').onclick = () => {
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([$('carOut').textContent.replace(/\n/g, '\r\n')], { type: 'text/plain' }));
      a.download = 'CapyEQ-車用調音表.txt'; a.click();
    };
    update();
  }
  const save = () => store.set(C);

  // 車用目標曲線：家裡調好的曲線（可扣除車室增益）
  function target() {
    const eff = A().effective().filter(b => !b.ch || b.ch === 'A');
    if (C.cabin) eff.push({ on: true, type: 'LSC', freq: 70, gain: -4, q: 0.7 });
    return eff;
  }
  function fitGeq(spec, tgt) {
    const D = A().D, n = spec.f.length, tv = spec.f.map(f => D.response(tgt, f));
    let g = tv.slice();
    const model = (gs, f) => D.response(spec.f.map((fc, j) => ({ type: 'PK', freq: fc, gain: gs[j], q: spec.q })), f);
    for (let it = 0; it < 40; it++) for (let i = 0; i < n; i++) g[i] = Math.max(-12, Math.min(12, g[i] + 0.6 * (tv[i] - model(g, spec.f[i]))));
    g = g.map(v => Math.round(v / C.step) * C.step || 0);
    let err = 0; for (let f = 40; f <= 16000; f *= 1.1) err = Math.max(err, Math.abs(model(g, f) - D.response(tgt, f)));
    return { g, err, model: (f) => model(g, f) };
  }

  function update() {
    const D = A().D, tgt = target();
    const notes = {
      driver: '以駕駛座為準：越近的喇叭延遲越多，讓聲音同時到達駕駛的耳朵，人聲會定在儀表板正中央。',
      pass: '以副駕駛座為準，做法同駕駛座。距離請從副駕駛的耳朵量。',
      front: '前座兩人都要好聽：不做時間校正（否則另一人會很偏），只調整前後音量平衡。',
      all: '全車平均：不做時間校正，後座音量與前座相同。適合常載家人。',
    };
    $('seatNote').textContent = notes[C.seat];
    const align = C.seat === 'driver' || C.seat === 'pass';
    const spk = SPK.filter(enabled);
    const mx = Math.max(...spk.map(s => C.dist[s.k] || 0));
    // 音量只在同一組（左右一對）之間平衡：比較近的那一邊調小
    const pair = { FTL: 'FTR', FTR: 'FTL', FL: 'FR', FR: 'FL', RL: 'RR', RR: 'RL' };
    const rows = spk.map(s => {
      const d = C.dist[s.k] || 0, dl = align ? (mx - d) / 34.3 : 0;
      const other = pair[s.k] ? (C.dist[pair[s.k]] || d) : d;
      let lv = align ? Math.min(0, 20 * Math.log10(Math.max(d, 1) / Math.max(other, 1))) : 0;
      if (s.k[0] === 'R') lv += C.seat === 'all' ? 0 : -3; // 後座當作補空間，不搶前方聲場
      if (s.k === 'SW') lv = 0;
      return { s, d, dl, lv };
    });
    // GEQ / PEQ
    let eqTxt = '', fitTxt = '', drawFn = null;
    if (C.eq === 'peq') {
      const list = tgt.filter(b => b.on !== false);
      eqTxt = list.map((b, i) => `  #${i + 1}  ${D.TYPES[b.type]}  ${Math.round(b.freq)} Hz  ${b.type === 'LP' || b.type === 'HP' ? '' : fmt(b.gain) + ' dB  '}Q ${fmt(b.q, 2)}`).join('\n');
      fitTxt = `共 ${list.length} 個頻段。車上 DSP 的頻段數不夠時，優先輸入增益絕對值最大的幾個。`;
      drawFn = (f) => D.response(list, f);
    } else {
      const spec = GEQ[C.eq], r = fitGeq(spec, tgt);
      eqTxt = spec.f.map((f, i) => `  ${(f >= 1000 ? f / 1000 + 'k' : f + '').padStart(5)} Hz   ${(r.g[i] > 0 ? '+' : '') + fmt(r.g[i], C.step < 1 ? 1 : 0)} dB`).join('\n');
      fitTxt = `換算成 ${spec.name}後，和原本曲線的最大誤差約 ±${fmt(r.err)} dB${r.err > 1.5 ? '（段數較少，細節會比較粗）' : ''}。`;
      drawFn = r.model;
    }
    $('fitNote').textContent = fitTxt;
    drawCurve(tgt, drawFn);
    const xo = [];
    if (C.tw) xo.push('前高音：高通 3.5 kHz，24 dB/八度（依高音規格調整，絲膜高音不要低於 3 kHz）', '前中低音：低通 3.5 kHz，24 dB/八度');
    xo.push(C.sub ? '前中低音：高通 70 Hz，24 dB/八度（低頻交給超低音，門板喇叭失真更低）' : '前中低音：高通 40 Hz 或不濾（沒有超低音時由門板負責低頻）');
    if (C.rear) xo.push('後座：高通 90 Hz，24 dB/八度');
    if (C.sub) xo.push('超低音：低通 70 Hz，24 dB/八度；相位 0° 和 180° 都試，在駕駛座聽 60–80 Hz 比較飽滿的那個');
    const seatName = { driver: '駕駛座', pass: '副駕駛座', front: '前座兩人', all: '全車' }[C.seat];
    const lines = [
      `Capy EQ 車用調音表（聲音來源：${A().presetName()}）`,
      `聆聽位置：${seatName}`, '',
      '【時間校正與音量】', '  喇叭            距離     延遲(ms)  延遲(cm)  取樣@48k   音量',
      ...rows.map(r => `  ${r.s.name.padEnd(8, '　')}${String(r.d).padStart(5)} cm  ${fmt(r.dl, 2).padStart(7)}   ${fmt(r.dl * 34.3, 0).padStart(6)}   ${String(Math.round(r.dl * 48)).padStart(6)}   ${r.s.k === 'SW' ? '依耳朵' : fmt(r.lv) + ' dB'}`),
      align ? '  ※ 有些主機的時間校正填「距離」而不是延遲：填「延遲(cm)」欄，或直接填量到的距離（看主機說明）。' : '  ※ 此聆聽位置不做時間校正。',
      C.sub ? '  ※ 車內低頻增益很大，超低音音量通常要比家裡少 3–6 dB，先調小再慢慢加。' : false,
      '  ※ 音量是左右平衡的起始值（比較近的一邊調小），後座另外降 3 dB 當作補空間。', '',
      '【分頻建議（起始值）】', ...xo.map(x => '  ' + x), '',
      `【等化器】${C.eq === 'peq' ? '參數等化器' : GEQ[C.eq].name}${C.cabin ? '（已扣除車室低頻增益約 -4 dB）' : ''}`, eqTxt, '',
      '【調整順序】',
      '  1. 先把主機的音效、響度、環繞、低音加強全部關掉，EQ 歸零。',
      '  2. 輸入分頻 → 時間校正 → 音量。',
      '  3. 播放熟悉的人聲：聲音應該定在儀表板正中央；偏哪邊就把那邊的音量降 0.5–1 dB。',
      '  4. 最後輸入等化器數值，再用耳朵微調。',
    ].filter(l => l !== false);
    $('carOut').textContent = lines.join('\n');
  }
  function drawCurve(tgt, fn) {
    const cv = $('carCv'), r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    cv.width = r.width * dpr; cv.height = r.height * dpr;
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = r.width, H = r.height, L = 34, R = 10, T = 10, B = 20, D = A().D;
    const fx = (f) => L + Math.log10(f / 20) / 3 * (W - L - R), dy = (d) => T + (1 - (d + 12) / 24) * (H - T - B);
    g.font = '10px sans-serif'; g.fillStyle = '#5d636d'; g.strokeStyle = '#20252d';
    [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].forEach(f => { const x = fx(f); g.beginPath(); g.moveTo(x, T); g.lineTo(x, H - B); g.stroke(); g.textAlign = 'center'; g.fillText(f >= 1000 ? f / 1000 + 'k' : f, x, H - 6); });
    for (let d = -12; d <= 12; d += 6) { const y = dy(d); g.strokeStyle = d ? '#20252d' : '#3a414c'; g.beginPath(); g.moveTo(L, y); g.lineTo(W - R, y); g.stroke(); g.textAlign = 'right'; g.fillText(d, L - 4, y + 3); }
    const line = (f, c, w, dash) => { g.beginPath(); for (let x = L; x <= W - R; x += 2) { const y = dy(f(20 * Math.pow(1000, (x - L) / (W - L - R)))); x === L ? g.moveTo(x, y) : g.lineTo(x, y); } g.strokeStyle = c; g.lineWidth = w; g.setLineDash(dash || []); g.stroke(); g.setLineDash([]); };
    line((f) => D.response(tgt, f), 'rgba(243,197,127,.55)', 2, [5, 4]);
    line(fn, '#7cc0f0', 2.5);
    g.textAlign = 'left'; g.font = '11px sans-serif';
    g.fillStyle = '#f3c57f'; g.fillText('┅ 目標（家裡調好的曲線）', L + 8, T + 14);
    g.fillStyle = '#7cc0f0'; g.fillText('━ 車上等化器輸入後', L + 170, T + 14);
  }

  document.getElementById('carBtn').onclick = open;
  window.CapyCar = { open };
})();
