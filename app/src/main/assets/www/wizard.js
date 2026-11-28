// Capy EQ - 調音精靈
(function () {
  const A = () => window.CapyApp, M = window.CapyMeasure;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (n, d = 1) => (Math.round(n * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d);
  const store = {
    get() { try { return JSON.parse(localStorage.getItem('capyeq.wiz')) || {}; } catch { return {}; } },
    set(v) { try { localStorage.setItem('capyeq.wiz', JSON.stringify(v)); } catch {} },
  };

  const STEPS = [
    { id: 'prep', title: '開始前準備', mode: 'normal' },
    { id: 'place', title: '擺位檢查', mode: 'measure' },
    { id: 'time', title: '時間校正', mode: 'normal' },
    { id: 'xover', title: '分頻點', mode: 'measure' },
    { id: 'phase', title: '相位與延遲', mode: 'measure' },
    { id: 'roomfit', title: 'RoomFit', mode: 'normal' },
    { id: 'blind', title: '盲聽找喜好', mode: 'blind' },
    { id: 'done', title: '完成', mode: 'normal' },
  ];
  const CHECKS = {
    prep: [
      '關閉 EVERSOLO 和 WiiM 的 PEQ、RoomFit（第 6 步會重新做 RoomFit）',
      'Windows 音效格式：32 位元（或 24 位元）、44100 Hz，並關閉「音訊增強」',
      '播放軟體使用一般的共用模式（不要用 WASAPI 獨佔或 ASIO）',
      'EVERSOLO 輸出音量固定在比最大低約 2 dB，平常只用 WiiM 調音量',
      'WiiM 的輸入切到 Line In',
      '準備麥克風：USB 量測麥克風最好；筆電內建也可以，只用來比較前後差異',
    ],
    place: [
      'EVO 5.2 放在穩固的腳架上（不要放在會共振的桌子或層板）',
      '高音和坐著時的耳朵差不多高',
      '離後牆從 50 cm 開始，每次靠近 5–10 cm，找「厚但不轟」的位置',
      '內傾：兩支喇叭的軸線交叉在頭部前方，不直接對準耳朵',
      '左右喇叭到座位的距離盡量相等（下一步可以用時間校正補償）',
      '超低音位置用爬地法找：超低音先放在座位上，播下方的低頻噪音，蹲低在房間前方移動，最飽滿平均的位置就是超低音要放的地方',
    ],
    roomfit: [
      'WiiM Home App → Sub Pro 設定 → Subwoofer RoomFit，目標曲線選 Harman 或 B&K（不要選 Flat）',
      '再對主喇叭做一次 RoomFit',
      '有外接麥克風就用外接的，比手機麥克風準',
      '做完後可以回到「相位與延遲」再量一次，確認低頻曲線變平順',
    ],
  };
  const DIMS = [
    { key: 'body', label: '中低頻厚度' }, { key: 'warm', label: '溫暖度' }, { key: 'presence', label: '人聲存在感' },
    { key: 'treble', label: '高頻亮度' }, { key: 'air', label: '空氣感' },
  ];
  const STEPS_DB = [3, 1.5, 0.75];

  let W = Object.assign({ step: 0, checks: {}, dist: { L: 250, R: 250, S: 280 }, comp: true, xo: 80, runs: { xover: [], phase: [] } }, store.get());
  const persist = () => store.set(W);
  let root, blind = null, meterTimer = null, measuring = false;

  // ---------- shell ----------
  function open() {
    if (!root) {
      root = document.createElement('div'); root.className = 'wiz'; root.hidden = true;
      root.innerHTML = `<div class="wbox"><div class="whead"><b>🧭 調音精靈</b><span class="wsub">一步一步找出最適合你房間和耳朵的聲音</span><div class="spacer"></div><button class="btn sm ghost" id="wzClose">關閉 ✕</button></div>
        <div class="wmain"><nav id="wzNav"></nav><section id="wzBody"></section></div>
        <div class="wfoot"><button class="btn ghost" id="wzPrev">← 上一步</button><div class="spacer"></div><span class="wprog" id="wzProg"></span><button class="btn primary" id="wzNext">下一步 →</button></div></div>`;
      document.body.appendChild(root);
      $('wzClose').onclick = close;
      $('wzPrev').onclick = () => go(W.step - 1);
      $('wzNext').onclick = () => W.step === STEPS.length - 1 ? close() : go(W.step + 1);
      window.addEventListener('keydown', (e) => {
        if (root.hidden || !blind || /INPUT|SELECT/.test(document.activeElement.tagName)) return;
        if (e.key === '1') listen('A'); if (e.key === '2') listen('B');
      });
    }
    root.hidden = false; go(W.step);
  }
  function close() {
    M.stopAll(); M.closeMic(); clearInterval(meterTimer);
    if (blind) { A().pause(); blind = null; }
    A().setMode('normal'); root.hidden = true;
  }
  function go(i) {
    i = Math.max(0, Math.min(STEPS.length - 1, i));
    M.stopAll(); clearInterval(meterTimer);
    if (W.step !== i && STEPS[W.step].id === 'blind') { A().pause(); blind = null; }
    W.step = i; persist();
    const st = STEPS[i];
    if (A().getMode() !== st.mode && st.mode !== 'blind') A().setMode(st.mode);
    $('wzNav').innerHTML = STEPS.map((s, k) => `<div class="wn ${k === i ? 'on' : ''} ${k < i ? 'done' : ''}" data-k="${k}"><span>${k < i ? '✓' : k + 1}</span>${s.title}</div>`).join('');
    $('wzNav').querySelectorAll('.wn').forEach(el => el.onclick = () => go(+el.dataset.k));
    $('wzPrev').disabled = i === 0;
    $('wzNext').textContent = i === STEPS.length - 1 ? '完成並關閉' : '下一步 →';
    $('wzProg').textContent = `${i + 1} / ${STEPS.length}`;
    const body = $('wzBody'); body.scrollTop = 0;
    ({ prep: viewChecks, place: viewPlace, time: viewTime, xover: viewXover, phase: viewPhase, roomfit: viewChecks, blind: viewBlind, done: viewDone })[st.id](body, st);
  }

  // ---------- checklists ----------
  function checklist(id) {
    const c = W.checks[id] = W.checks[id] || [];
    return `<div class="wchk">${CHECKS[id].map((t, k) => `<label><input type="checkbox" data-id="${id}" data-k="${k}" ${c[k] ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div>`;
  }
  function bindChecks(body) {
    body.querySelectorAll('.wchk input').forEach(el => el.onchange = () => { W.checks[el.dataset.id][+el.dataset.k] = el.checked; persist(); });
  }
  function viewChecks(body, st) {
    const intro = {
      prep: '<p>先把會影響聲音的其他處理關掉，確保接下來的量測和比較都是「乾淨」的。每完成一項就打勾。</p>',
      roomfit: '<p>擺位、分頻和相位都調好後，再讓 WiiM 的 RoomFit 修正房間的低頻峰值。順序很重要：RoomFit 擅長削掉轟聲，但補不了相位造成的凹陷。</p>',
    }[st.id];
    body.innerHTML = `<h2>${st.title}</h2>${intro}${checklist(st.id)}`;
    bindChecks(body);
  }
  function viewPlace(body, st) {
    body.innerHTML = `<h2>${st.title}</h2><p>擺位對低頻的影響比任何設定都大。系統 EQ 在這一步會暫時變平直。</p>${checklist('place')}
      <div class="wcard"><b>爬地法用的低頻噪音</b><p class="note">只有 120 Hz 以下的粉紅噪音。音量先用 WiiM 調小，再慢慢開到平常聽的音量。</p>
      <button class="btn sm" id="wzNoise">▶ 播放低頻噪音</button> <button class="btn sm ghost" id="wzStop">■ 停止</button></div>`;
    bindChecks(body);
    $('wzNoise').onclick = () => M.playBassNoise(); $('wzStop').onclick = () => M.stopAll();
  }

  // ---------- 時間校正 ----------
  function viewTime(body, st) {
    body.innerHTML = `<h2>${st.title}</h2>
      <p>汽車音響調音的核心手法：量出每支喇叭到耳朵的距離，讓比較近的喇叭稍微延後發聲，聲音就會同時到達，人聲會準確地定在正中間。</p>
      <div class="wcard"><b>從座位（耳朵位置）量到每支喇叭的距離</b>
        <div class="wgrid3">
          <label>左喇叭（高音）<input type="number" id="dL" value="${W.dist.L}" min="30" max="1000"> cm</label>
          <label>右喇叭（高音）<input type="number" id="dR" value="${W.dist.R}" min="30" max="1000"> cm</label>
          <label>超低音（中心）<input type="number" id="dS" value="${W.dist.S}" min="30" max="1500"> cm</label>
        </div>
        <label class="chk" style="margin-top:8px"><input type="checkbox" id="dComp" ${W.comp ? 'checked' : ''}> 同時補償音量差（比較近的喇叭稍微調小聲）</label>
      </div>
      <div class="wcard" id="tRes"></div>
      <button class="btn primary" id="tApply">套用到左右聲道</button> <button class="btn ghost" id="tClear">清除時間校正</button>`;
    const calc = () => {
      W.dist = { L: +$('dL').value || 0, R: +$('dR').value || 0, S: +$('dS').value || 0 }; W.comp = $('dComp').checked; persist();
      const { L, R, S } = W.dist, mx = Math.max(L, R);
      const r = {
        delayL: (mx - L) / 34.3, delayR: (mx - R) / 34.3,
        gainL: W.comp && L > 0 ? 20 * Math.log10(L / mx) : 0, gainR: W.comp && R > 0 ? 20 * Math.log10(R / mx) : 0,
      };
      const subD = S - (L + R) / 2;
      $('tRes').innerHTML = `<b>計算結果</b>
        <table class="wt"><tr><th></th><th>延遲</th><th>音量</th></tr>
        <tr><td>左</td><td>${fmt(r.delayL, 2)} ms</td><td>${fmt(r.gainL)} dB</td></tr>
        <tr><td>右</td><td>${fmt(r.delayR, 2)} ms</td><td>${fmt(r.gainR)} dB</td></tr></table>
        <p class="note">${Math.abs(L - R) < 3 ? '左右距離幾乎一樣，不需要時間校正。' : `${L < R ? '左' : '右'}喇叭比較近 ${fmt(Math.abs(L - R), 0)} cm，延後 ${fmt(Math.abs(L - R) / 34.3, 2)} ms 讓聲音同時到達。`}</p>
        <p class="note">超低音${subD >= 0 ? '比主喇叭遠' : '比主喇叭近'} ${fmt(Math.abs(subD), 0)} cm（約 ${fmt(Math.abs(subD) / 34.3, 2)} ms）。超低音的延遲要在 WiiM Home App 的 Sub Out 設定，建議先用 Subwoofer Calibration，下一步再用麥克風確認。</p>`;
      return r;
    };
    ['dL', 'dR', 'dS', 'dComp'].forEach(id => $(id).oninput = calc);
    calc();
    $('tApply').onclick = () => { const r = calc(); A().setChan({ delayL: +fmt(r.delayL, 2), delayR: +fmt(r.delayR, 2), gainL: +fmt(r.gainL), gainR: +fmt(r.gainR) }); A().toast('已套用時間校正'); };
    $('tClear').onclick = () => { A().setChan({ delayL: 0, delayR: 0, gainL: 0, gainR: 0 }); A().toast('已清除時間校正'); };
  }

  // ---------- 量測面板（分頻點、相位共用） ----------
  function measurePanel(body, key, chips, intro, judge) {
    body.innerHTML = `${intro}
      <div class="wcard"><div class="mrow">
        <select id="micSel"><option value="">預設麥克風</option></select>
        <button class="btn sm" id="micOpen">開啟麥克風</button>
        <div class="meter"><div id="micBar"></div></div><span class="note" id="micTxt">尚未開啟</span></div></div>
      <div class="wcard"><div class="mrow">
        <span>這次的設定：</span><input type="text" id="runLabel" placeholder="例如 80 Hz、0°、延遲 2 ms">
        ${chips.map(c => `<button class="chip" data-v="${esc(c)}">${esc(c)}</button>`).join('')}
        <div class="spacer"></div><button class="btn primary" id="runBtn">開始量測（約 20 秒）</button></div>
        <div class="prog"><div id="runProg"></div></div>
        <canvas id="runCv"></canvas>
        <div id="runTable"></div></div>`;
    M.listMics().then(ms => { const s = $('micSel'); if (!s) return; ms.forEach(m => { const o = document.createElement('option'); o.value = m.deviceId; o.textContent = m.label || '麥克風'; s.appendChild(o); }); });
    $('micOpen').onclick = async () => {
      try {
        const name = await M.openMic($('micSel').value);
        $('micTxt').textContent = name;
        clearInterval(meterTimer);
        meterTimer = setInterval(() => { const l = M.micLevel(), b = $('micBar'); if (b) b.style.width = Math.max(0, Math.min(100, (l + 70) / 60 * 100)) + '%'; }, 80);
      } catch (e) { $('micTxt').textContent = '無法開啟：' + (e.message || e.name); }
    };
    body.querySelectorAll('.chip').forEach(c => c.onclick = () => { $('runLabel').value = c.dataset.v; });
    $('runBtn').onclick = async () => {
      if (measuring) return;
      if (!M.an) { A().toast('請先開啟麥克風', true); return; }
      const label = $('runLabel').value.trim() || `第 ${W.runs[key].length + 1} 次`;
      measuring = true; $('runBtn').disabled = true; $('runBtn').textContent = '量測中…請保持安靜';
      try {
        const res = await M.sweep((p, partial) => { $('runProg').style.width = p * 100 + '%'; drawRuns(key, partial); });
        W.runs[key].push({ label, res }); persist(); $('runLabel').value = '';
      } catch (e) { A().toast('量測失敗：' + e.message, true); }
      measuring = false; $('runBtn').disabled = false; $('runBtn').textContent = '開始量測（約 20 秒）'; $('runProg').style.width = '0';
      drawRuns(key); table(key, judge);
    };
    requestAnimationFrame(() => { drawRuns(key); table(key, judge); });
  }
  const RC = ['#f3c57f', '#7cc0f0', '#5bc489', '#d878d0', '#e8645a', '#8fd3d8', '#c9b458', '#9c8cf0'];
  function drawRuns(key, live) {
    const cv = $('runCv'); if (!cv) return;
    const r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1; cv.width = r.width * dpr; cv.height = r.height * dpr;
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const Wd = r.width, Hd = r.height, L = 40, Rr = 10, T = 10, B = 22;
    const runs = W.runs[key].slice(); if (live) runs.push({ label: '量測中', res: live, live: true });
    const all = runs.flatMap(x => x.res.map(p => p.db));
    const top = all.length ? Math.ceil(Math.max(...all) / 5) * 5 + 5 : 0, bot = top - 40;
    const fx = (f) => L + Math.log(f / 25) / Math.log(300 / 25) * (Wd - L - Rr), dy = (d) => T + (top - d) / (top - bot) * (Hd - T - B);
    g.fillStyle = '#5d636d'; g.strokeStyle = '#20252d'; g.font = '10px sans-serif';
    [30, 40, 50, 60, 80, 100, 150, 200, 250].forEach(f => { const x = fx(f); g.beginPath(); g.moveTo(x, T); g.lineTo(x, Hd - B); g.stroke(); g.textAlign = 'center'; g.fillText(f, x, Hd - 7); });
    for (let d = bot; d <= top; d += 10) { const y = dy(d); g.beginPath(); g.moveTo(L, y); g.lineTo(Wd - Rr, y); g.stroke(); g.textAlign = 'right'; g.fillText(d, L - 5, y + 3); }
    if (W.xo) { g.fillStyle = 'rgba(232,165,75,.08)'; g.fillRect(fx(W.xo / 1.5), T, fx(W.xo * 1.5) - fx(W.xo / 1.5), Hd - T - B); }
    if (!runs.length) { g.fillStyle = '#5d636d'; g.textAlign = 'center'; g.font = '13px sans-serif'; g.fillText('量測結果會畫在這裡（相對音量 dB）', Wd / 2, Hd / 2); return; }
    runs.forEach((run, k) => {
      g.beginPath(); run.res.forEach((p, i) => { const x = fx(p.f), y = dy(p.db); i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.strokeStyle = run.live ? '#fff' : RC[k % RC.length]; g.lineWidth = 2; g.setLineDash(run.live ? [4, 3] : []); g.stroke(); g.setLineDash([]);
    });
  }
  function table(key, judge) {
    const el = $('runTable'); if (!el) return;
    const runs = W.runs[key];
    if (!runs.length) { el.innerHTML = '<p class="note">還沒有量測。每改一次設定（例如切換相位）就量一次，最後比較。</p>'; return; }
    const sc = runs.map(r => M.score(r.res, W.xo));
    const best = judge(sc);
    el.innerHTML = `<table class="wt"><tr><th></th><th>設定</th><th>分頻點附近音量</th><th>平順度（越小越好）</th><th>最深凹陷</th><th></th></tr>
      ${runs.map((r, k) => `<tr class="${k === best.idx ? 'best' : ''}"><td><span class="sw" style="background:${RC[k % RC.length]}"></span></td><td>${esc(r.label)}${k === best.idx ? ' ★' : ''}</td>
        <td>${fmt(sc[k].near)} dB</td><td>±${fmt(sc[k].sd)} dB</td><td>${fmt(sc[k].dip)} dB</td><td><button class="del" data-k="${k}">✕</button></td></tr>`).join('')}</table>
      <div class="advice">${best.text}</div>`;
    el.querySelectorAll('.del').forEach(b => b.onclick = () => { W.runs[key].splice(+b.dataset.k, 1); persist(); drawRuns(key); table(key, judge); });
  }
  function viewXover(body, st) {
    measurePanel(body, 'xover', ['60 Hz', '70 Hz', '80 Hz', '90 Hz'], `<h2>${st.title}</h2>
      <p>在 WiiM Home App 的 Sub Out 改分頻點，每改一次就在這裡量一次。系統 EQ 會暫時變平直，量到的就是喇叭加房間的真實狀況。</p>
      <div class="wcard"><b>先確認</b><p class="note">WiiM 有「主喇叭濾掉低頻（低音管理）」的選項 → 建議試 70–90 Hz；主喇叭跑全頻 → 建議試 50–70 Hz。</p>
      <div class="mrow">目前要比較的分頻點中心：<input type="number" id="xoIn" value="${W.xo}" min="40" max="150" style="width:70px"> Hz</div></div>`,
      (sc) => {
        let idx = 0; sc.forEach((s, k) => { if (s.sd < sc[idx].sd) idx = k; });
        const t = sc.length < 2 ? '再量一種設定就能比較。' : `「${esc(W.runs.xover[idx].label)}」最平順（±${fmt(sc[idx].sd)} dB），低頻起伏最小，建議用這個分頻點。`;
        return { idx, text: t };
      });
    $('xoIn').oninput = () => { W.xo = +$('xoIn').value || 80; persist(); drawRuns('xover'); };
  }
  function viewPhase(body, st) {
    measurePanel(body, 'phase', ['0°', '180°', '延遲 +1 ms', '延遲 +2 ms', '延遲 +3 ms'], `<h2>${st.title}</h2>
      <p>先在 WiiM 跑一次 Subwoofer Calibration，然後：</p>
      <ol class="wol"><li>相位設 0°，量一次；改成 180°，再量一次。</li><li>保留分頻點附近音量比較大的那個相位。</li><li>再試幾個延遲值，每次都量，找音量最大、凹陷最淺的。</li></ol>
      <p class="note">耳朵聽不出 0° 和 180° 的差別很正常，交給麥克風判斷就好。量測時請保持安靜、麥克風固定在座位耳朵的高度。</p>`,
      (sc) => {
        let idx = 0; sc.forEach((s, k) => { if (s.near > sc[idx].near) idx = k; });
        if (sc.length < 2) return { idx, text: '再量一種設定就能比較。' };
        const sorted = sc.map(s => s.near).sort((a, b) => b - a), diff = sorted[0] - sorted[1];
        const t = diff < 1
          ? `前兩名只差 ${fmt(diff)} dB，在你的座位上差異很小，選哪個都可以。建議保留 0° 和 Subwoofer Calibration 設的延遲。`
          : `「${esc(W.runs.phase[idx].label)}」在分頻點附近最大聲，比第二名多 ${fmt(diff)} dB，代表主喇叭和超低音在這裡互相加強，建議用這個設定。`;
        return { idx, text: t };
      });
  }

  // ---------- 盲聽 A/B ----------
  function loudness(eff) { // 粉紅噪音下的平均增益（dB），用來讓兩個候選聽起來一樣大聲
    let s = 0, n = 0;
    for (let f = 50; f <= 12000; f *= 1.06) { s += Math.pow(10, A().D.response(eff, f) / 10); n++; }
    return 10 * Math.log10(s / n);
  }
  function makePair() {
    const d = DIMS[blind.dim], v = blind.values[d.key] || 0, s = STEPS_DB[blind.round];
    const lo = Math.max(-6, v - s), hi = Math.min(6, v + s);
    const mk = (x) => ({ ...blind.values, [d.key]: x });
    const cand = { lo: mk(lo), hi: mk(hi) };
    const effL = A().effective(cand.lo), effH = A().effective(cand.hi);
    let gL = -loudness(effL), gH = -loudness(effH);
    const off = Math.max(A().D.maxBoost(effL) + gL, A().D.maxBoost(effH) + gH, 0);
    gL -= off; gH -= off;
    const aIsLo = Math.random() < 0.5;
    blind.pair = { lo, hi, A: aIsLo ? 'lo' : 'hi', cand, gain: { lo: gL, hi: gH } };
    listen('A');
  }
  function listen(which) {
    if (!blind || !blind.pair) return;
    const p = blind.pair, side = which === 'A' ? p.A : (p.A === 'lo' ? 'hi' : 'lo');
    blind.now = which; A().setBlind(p.cand[side], p.gain[side]);
    document.querySelectorAll('.abBig').forEach(b => b.classList.toggle('on', b.dataset.w === which));
  }
  function choose(c) {
    const p = blind.pair, d = DIMS[blind.dim];
    if (c !== 'same') { const side = c === 'A' ? p.A : (p.A === 'lo' ? 'hi' : 'lo'); blind.values[d.key] = side === 'lo' ? p.lo : p.hi; }
    blind.answered++;
    if (++blind.round >= STEPS_DB.length) { blind.round = 0; blind.dim++; }
    if (blind.dim >= DIMS.length) { blind.finished = true; A().pause(); renderBlind(); return; }
    makePair(); renderBlind();
  }
  function viewBlind(body, st) {
    body.innerHTML = `<h2>${st.title}</h2>
      <p>每一題播兩種聲音（A 和 B），你只要選比較喜歡的。程式會自動讓兩者音量一樣，也不告訴你哪個是哪個，避免「比較大聲就覺得比較好」或先入為主。</p>
      <p class="note">共 ${DIMS.length * STEPS_DB.length} 題，依序調整：${DIMS.map(d => d.label).join('、')}。每個項目從大範圍逐步縮小，最後收斂到你最喜歡的值。</p>
      <div id="blindArea"></div>`;
    if (!blind) blind = { dim: 0, round: 0, answered: 0, values: { ...A().state.macro }, start: { ...A().state.macro }, finished: false };
    renderBlind();
  }
  function renderBlind() {
    const el = $('blindArea'); if (!el) return;
    if (!A().hasMusic()) {
      el.innerHTML = `<div class="wcard"><b>先載入一首你熟悉、平常最常聽的音樂</b><p class="note">建議選有人聲、有低音的曲子。也可以直接把音樂檔拖進視窗。</p><button class="btn primary" id="bMusic">♪ 開啟音樂檔</button></div>`;
      $('bMusic').onclick = () => { A().openMusic(); const t = setInterval(() => { if (A().hasMusic()) { clearInterval(t); renderBlind(); } }, 400); };
      return;
    }
    if (A().getMode() !== 'blind') A().setMode('blind');
    if (blind.finished) {
      const rows = DIMS.map(d => `<tr><td>${d.label}</td><td>${fmt(blind.start[d.key] || 0)} dB</td><td><b>${fmt(blind.values[d.key] || 0)} dB</b></td></tr>`).join('');
      el.innerHTML = `<div class="wcard"><b>你的喜好結果</b><table class="wt"><tr><th>項目</th><th>原本</th><th>盲聽結果</th></tr>${rows}</table>
        <p class="note">結果會套用到右側的快速調音滑桿，原本的聲音風格頻段保留不動。</p>
        <button class="btn primary" id="bApply">套用這組設定</button> <button class="btn ghost" id="bRedo">重新測一次</button></div>`;
      $('bApply').onclick = () => { A().setMode('normal'); A().setMacro(blind.values); A().toast('已套用盲聽結果'); go(W.step + 1); };
      $('bRedo').onclick = () => { blind = null; viewBlind($('wzBody'), STEPS[W.step]); };
      return;
    }
    if (!blind.pair) makePair();
    const d = DIMS[blind.dim], total = DIMS.length * STEPS_DB.length;
    el.innerHTML = `<div class="wcard blind">
      <div class="bhead"><span>第 ${blind.answered + 1} / ${total} 題</span><span class="note">目前調整：<b>${d.label}</b>（第 ${blind.round + 1} 輪，差異 ${STEPS_DB[blind.round] * 2} dB）</span></div>
      <div class="prog"><div style="width:${blind.answered / total * 100}%"></div></div>
      <div class="abrow"><button class="abBig" data-w="A">A<small>鍵盤 1</small></button><button class="abBig" data-w="B">B<small>鍵盤 2</small></button></div>
      <div class="abplay"><button class="btn sm" id="bPlay">${A().audioEl().paused ? '▶ 播放' : '❚❚ 暫停'}</button><span class="note">播放中隨時切換 A / B 比較，聽同一段比較準</span></div>
      <div class="abchoose"><button class="btn" id="cA">A 比較好</button><button class="btn ghost" id="cS">聽不出差別</button><button class="btn" id="cB">B 比較好</button></div></div>`;
    el.querySelectorAll('.abBig').forEach(b => b.onclick = () => listen(b.dataset.w));
    listen(blind.now || 'A');
    $('bPlay').onclick = () => { const a = A().audioEl(); a.paused ? A().play() : A().pause(); setTimeout(renderBlind, 50); };
    $('cA').onclick = () => choose('A'); $('cB').onclick = () => choose('B'); $('cS').onclick = () => choose('same');
  }

  // ---------- 完成 ----------
  function viewDone(body, st) {
    const c = A().state.chan, mac = A().state.macro;
    const best = (key, pick) => { const r = W.runs[key]; if (!r.length) return '未量測'; const sc = r.map(x => M.score(x.res, W.xo)); let i = 0; sc.forEach((s, k) => { if (pick(s, sc[i])) i = k; }); return r[i].label; };
    body.innerHTML = `<h2>${st.title}</h2><p>調音完成！以下是這次的結果：</p>
      <table class="wt"><tr><td>時間校正</td><td>左 ${fmt(c.delayL, 2)} ms / ${fmt(c.gainL)} dB，右 ${fmt(c.delayR, 2)} ms / ${fmt(c.gainR)} dB</td></tr>
      <tr><td>建議分頻點</td><td>${esc(best('xover', (a, b) => a.sd < b.sd))}</td></tr>
      <tr><td>建議相位 / 延遲</td><td>${esc(best('phase', (a, b) => a.near > b.near))}</td></tr>
      <tr><td>快速調音</td><td>${DIMS.map(d => `${d.label} ${fmt(mac[d.key] || 0)}`).join('、')}</td></tr></table>
      <div class="wcard"><b>把這組聲音存起來</b><div class="mrow"><input type="text" id="dName" value="我的房間調音"><button class="btn primary" id="dSave">儲存為我的設定</button></div></div>
      <p class="note">之後換了擺位或設備，可以隨時從標題列的「調音精靈」重新開始；勾選和量測紀錄都會保留。</p>`;
    $('dSave').onclick = () => { const n = $('dName').value.trim(); if (n) { A().savePresetAs(n); A().toast('已儲存「' + n + '」'); } };
  }

  document.getElementById('wizBtn').onclick = open;
  window.CapyWizard = { open, go, _W: () => W, _setRuns: (k, r) => { W.runs[k] = r; } };
})();
