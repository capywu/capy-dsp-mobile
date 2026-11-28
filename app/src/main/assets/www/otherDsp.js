// Capy EQ - 其他品牌 DSP：識別＋通用錄製
// 1. 拔插比對，找出 DSP 是哪一個 USB 裝置（廠商/產品代碼、HID 或序列埠 COM）
// 2. 錄下原廠軟體的 USB 通訊，每一步標記時間 → 報告檔給 Claude 分析指令格式
// 只讀取、只錄製，不會送任何指令給對方的 DSP。
(function () {
  const A = () => window.CapyApp;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const KEY = 'capyeq.otherdsp';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  let D = Object.assign({ stage: 'home', brand: '', model: '', before: null, after: null, picked: null, steps: {}, cur: 0, notes: '' }, load());
  const persist = () => { try { localStorage.setItem(KEY, JSON.stringify(D)); } catch {} };

  // 原廠軟體裡要做的操作：每一種 DSP 都有的基本功能，一次只改一個地方、改完再改回來
  const STEPS = [
    ['connect', '打開原廠調音軟體，按「連線」（或讓它讀取 DSP 的設定）', '等它讀完、畫面顯示目前設定再按下一步'],
    ['delay1', '第一個輸出聲道（CH1）的延遲改成 1 ms（或最接近的值）', '請在下面寫實際設定的數值，例如「1.02 ms」或「35 cm」'],
    ['delay0', 'CH1 的延遲改回原本的值', ''],
    ['vol1', 'CH1 的音量（增益）改成 −3 dB（或往下調 3 格）', '寫下實際數值'],
    ['vol0', 'CH1 的音量改回原本的值', ''],
    ['phase', 'CH1 的相位（Phase / Polarity）切換成反相，再切回正相', ''],
    ['mute', 'CH1 按靜音（Mute），再取消', ''],
    ['eq1', 'CH1 的 EQ：1 kHz 附近那一段增益改成 +6 dB', '寫下是第幾段、實際頻率，例如「第 18 段 1000 Hz」'],
    ['eq0', '同一段增益改回 0 dB', ''],
    ['eqf', '同一段的頻率改成 2000 Hz，再改回原本的頻率（沒有頻率可改就跳過）', ''],
    ['eqq', '同一段的 Q 值改成 2，再改回原本的值（沒有 Q 可改就跳過）', ''],
    ['hpf1', 'CH1 的高通（HPF / High Pass）改成 100 Hz', '寫下原本的值'],
    ['hpf0', 'CH1 的高通改回原本的值', ''],
    ['slope', 'CH1 高通的斜率（Slope）改成別的再改回來，例如 24 dB → 12 dB → 24 dB', ''],
    ['master', '總音量（Master Volume）往下調一格，再調回來（沒有就跳過）', ''],
    ['preset_save', '把目前設定存到 DSP 裡的某一組預設（例如 Preset 2 / 音效 2）', '寫下存到哪一組'],
    ['preset_load', '切換到別的預設，再切回原本的', ''],
    ['file', '用原廠軟體把設定「另存成檔案」到桌面（沒有這功能就跳過）', '這個檔案也一起傳給 Claude'],
  ];
  const STAGES = [['home', '開始'], ['id', '找出 DSP'], ['record', '開始錄製'], ['steps', '操作原廠軟體'], ['finish', '完成']];

  let root;
  function open() {
    if (!root) {
      root = document.createElement('div'); root.className = 'wiz'; root.hidden = true;
      root.innerHTML = `<div class="wbox"><div class="whead"><b>🔍 其他品牌 DSP</b><span class="wsub">找出你的 DSP、錄下原廠軟體的通訊，讓 Capy 也能控制它</span><div class="spacer"></div><button class="btn sm ghost" id="odX">關閉 ✕</button></div>
        <div class="wmain"><nav id="odNav"></nav><section id="odBody"></section></div></div>`;
      document.body.appendChild(root);
      $('odX').onclick = () => { root.hidden = true; };
    }
    root.hidden = false; show();
  }
  function show() {
    const cur = STAGES.findIndex(s => s[0] === D.stage);
    $('odNav').innerHTML = STAGES.map(([k, t], i) => `<div class="wn ${i === cur ? 'on' : ''} ${i < cur ? 'done' : ''}"><span>${i < cur ? '✓' : i + 1}</span>${t}</div>`).join('');
    const b = $('odBody'); b.scrollTop = 0;
    ({ home: vHome, id: vId, record: vRecord, steps: vSteps, finish: vFinish })[D.stage](b);
  }
  const go = (s) => { D.stage = s; persist(); show(); };

  function vHome(b) {
    b.innerHTML = `<h2>其他品牌 DSP</h2>
      <p>Capy 目前可以直接控制<b>全音素 DSP</b>。其他品牌（例如 JBL DSP3544）的指令格式不一樣，要先「錄下原廠軟體怎麼跟 DSP 溝通」，Claude 分析後才能加進來。</p>
      <div class="bigchk">
        <div><span>1</span>這台電腦已經安裝好<b>原廠的調音軟體</b>，而且可以正常連上 DSP</div>
        <div><span>2</span>DSP 有電，USB 線準備好（先<b>不要插</b>）</div>
        <div><span>3</span>大約需要 10 分鐘。全程只會「看」和「錄」，<b>不會送任何指令</b>給 DSP，也不會改它的設定</div>
      </div>
      <div class="wcard"><b>DSP 的品牌和型號</b><div class="mrow">
        <input id="odBrand" placeholder="品牌，例如 JBL" value="${esc(D.brand)}" class="odin"> <input id="odModel" placeholder="型號，例如 DSP3544" value="${esc(D.model)}" class="odin"></div></div>
      <button class="btn primary big" id="odGo">開始</button>
      ${D.picked ? '<button class="btn ghost" id="odReset">重新開始（清除上次的進度）</button>' : ''}`;
    $('odGo').onclick = () => { D.brand = $('odBrand').value.trim(); D.model = $('odModel').value.trim(); if (!D.model) return A().toast('請填型號', true); go('id'); };
    if ($('odReset')) $('odReset').onclick = () => { D = { stage: 'home', brand: D.brand, model: D.model, before: null, after: null, picked: null, steps: {}, cur: 0, notes: '' }; persist(); show(); };
  }

  // ---------- 找出 DSP：拔掉時記一次、插上時記一次，多出來的就是 DSP ----------
  const vidpid = (id) => { const m = /VID_([0-9A-F]{4}).*?PID_([0-9A-F]{4})/i.exec(id || ''); return m ? `${m[1].toUpperCase()}:${m[2].toUpperCase()}` : ''; };
  const kind = (d) => d.Class === 'Ports' ? '序列埠（COM）' : d.Class === 'HIDClass' ? 'HID' : d.Class === 'USB' ? 'USB 裝置' : (d.Class || '其他');
  function vId(b) {
    const diff = D.before && D.after ? D.after.filter(a => !D.before.some(x => x.InstanceId === a.InstanceId)) : null;
    b.innerHTML = `<h2>找出 DSP</h2>
      <div class="wcard"><b>步驟 1：DSP 的 USB 先拔掉</b><p class="note">拔掉後按下面的按鈕，Capy 會記下目前電腦上有哪些 USB 裝置。</p>
        <button class="btn ${D.before ? 'ghost' : 'primary'}" id="odB">${D.before ? '✓ 已記錄（' + D.before.length + ' 個裝置），重記一次' : '記錄目前的裝置'}</button></div>
      <div class="wcard"><b>步驟 2：把 DSP 的 USB 插上</b><p class="note">插上後等 5 秒（讓 Windows 裝好驅動），再按下面的按鈕。</p>
        <button class="btn ${D.after ? 'ghost' : 'primary'}" id="odA" ${D.before ? '' : 'disabled'}>${D.after ? '✓ 已比對，重新比對' : '找出 DSP'}</button></div>
      <div id="odRes">${diff ? resTable(diff) : ''}</div>`;
    $('odB').onclick = async () => { $('odB').disabled = true; const r = await window.capy.pnp(); if (!r.ok) { A().toast('讀取失敗：' + r.error, true); $('odB').disabled = false; return; } D.before = r.list; D.after = null; persist(); vId(b); };
    $('odA').onclick = async () => { $('odA').disabled = true; await sleep(800); const r = await window.capy.pnp(); if (!r.ok) { A().toast('讀取失敗：' + r.error, true); $('odA').disabled = false; return; } D.after = r.list; persist(); vId(b); };
    bindRes(b);
  }
  function resTable(diff) {
    if (!diff.length) return `<div class="askcard bad"><b>沒有找到新的裝置</b><p class="note">可能是 DSP 沒有電、USB 線只能充電（沒有資料線）、或需要先安裝原廠的 USB 驅動。確認後按「重新比對」。</p></div>`;
    return `<div class="wcard"><b>插上 DSP 後多出來的裝置</b>
      <table class="wt full"><tr><th>名稱</th><th>類型</th><th>廠商:產品代碼</th><th>製造商</th></tr>
      ${diff.map(d => `<tr><td>${esc(d.FriendlyName)}</td><td>${kind(d)}</td><td><b>${vidpid(d.InstanceId) || '—'}</b></td><td class="note">${esc(d.Manufacturer || '')}</td></tr>`).join('')}</table>
      <p class="note">${diff.some(d => d.Class === 'Ports') ? '這台 DSP 是用<b>序列埠（COM）</b>通訊。' : diff.some(d => d.Class === 'HIDClass') ? '這台 DSP 是用 <b>HID</b> 通訊（跟全音素一樣）。' : ''}</p>
      <button class="btn primary" id="odNext">就是它，下一步：錄製</button></div>`;
  }
  function bindRes() {
    if (!$('odNext')) return;
    $('odNext').onclick = () => { D.picked = D.after.filter(a => !D.before.some(x => x.InstanceId === a.InstanceId)); persist(); go('record'); };
  }

  // ---------- 錄製 ----------
  let st = null;
  async function vRecord(b) {
    b.innerHTML = `<h2>開始錄製</h2><p class="note">檢查錄製元件…</p>`;
    st = await window.capy.cap.status();
    if (st.recording) return go('steps');
    if (!st.installed) {
      b.innerHTML = `<h2>開始錄製</h2><div class="wcard"><b>第一次要安裝錄製元件（USBPcap）</b><p class="note">Capy 內附官方簽章的 USBPcap。按下面的按鈕，Windows 會問是否允許，按「是」。安裝完要<b>重新開機一次</b>，開機後打開 Capy → 車用 DSP → 🔍 其他品牌 DSP，會從這一步繼續。</p>
        <button class="btn primary" id="odInst">安裝錄製元件</button> <span class="note" id="odMsg"></span></div>`;
      $('odInst').onclick = async () => {
        $('odInst').disabled = true; $('odMsg').textContent = '安裝中…';
        const r = await window.capy.cap.install();
        if (r.ok) { $('odMsg').innerHTML = '安裝完成，請重新開機。<button class="btn sm" id="odBoot">現在重新開機</button>'; $('odBoot').onclick = () => window.capy.reboot(); }
        else { $('odMsg').textContent = r.error || '安裝失敗'; $('odInst').disabled = false; }
      };
      return;
    }
    b.innerHTML = `<h2>開始錄製</h2>
      <div class="bigchk"><div><span>1</span>DSP 的 USB 插著、原廠軟體<b>先不要開</b></div><div><span>2</span>按「開始錄製」，Windows 問是否允許時按「是」</div></div>
      <button class="btn primary big" id="odRec">● 開始錄製</button> <span class="note" id="odMsg"></span>`;
    $('odRec').onclick = async () => {
      $('odRec').disabled = true; $('odMsg').textContent = '啟動中…（請在 Windows 的確認視窗按「是」）';
      const r = await window.capy.cap.start();
      if (!r.ok) { $('odMsg').textContent = r.error; $('odRec').disabled = false; return; }
      D.recStart = Date.now(); D.cur = 0; D.steps = {}; persist(); go('steps');
    };
  }
  function vSteps(b) {
    const i = Math.min(D.cur, STEPS.length - 1), [id, title, hint] = STEPS[i];
    if (!D.steps[id]) { D.steps[id] = { start: Date.now() }; persist(); }
    b.innerHTML = `<h2>操作原廠軟體 <span class="note">${i + 1} / ${STEPS.length}</span></h2>
      <div class="prog"><div style="width:${i / STEPS.length * 100}%"></div></div>
      <div class="odstep"><div class="odnum">${i + 1}</div><div><b>${esc(title)}</b>${hint ? `<p class="note">${esc(hint)}</p>` : ''}</div></div>
      <div class="mrow"><input id="odNote" class="odin wide" placeholder="備註（可不填）：實際數值、做不到的原因…" value="${esc(D.steps[id].note || '')}"></div>
      <p class="note">● 錄製中。每一步做完、等 2 秒再按「做好了」，讓通訊完整錄下來。</p>
      <div class="mrow"><button class="btn primary big" id="odDone">做好了，下一步</button><button class="btn ghost" id="odSkip">這步做不到，跳過</button>${i ? '<button class="btn ghost" id="odBack">← 上一步</button>' : ''}<div class="spacer"></div><button class="btn ghost" id="odEnd">提早結束</button></div>`;
    const finishStep = (skip) => { const s = D.steps[id]; s.end = Date.now(); s.note = $('odNote').value.trim(); s.skip = !!skip; D.cur = i + 1; persist(); if (D.cur >= STEPS.length) go('finish'); else vSteps(b); };
    $('odDone').onclick = () => finishStep(false);
    $('odSkip').onclick = () => finishStep(true);
    if ($('odBack')) $('odBack').onclick = () => { D.cur = i - 1; delete D.steps[STEPS[i - 1][0]]; persist(); vSteps(b); };
    $('odEnd').onclick = () => { D.steps[id].end = Date.now(); D.steps[id].note = $('odNote').value.trim(); persist(); go('finish'); };
  }
  async function vFinish(b) {
    b.innerHTML = `<h2>完成</h2><p>停止錄製、整理報告中…</p><div class="prog"><div style="width:60%"></div></div>`;
    let cap = null;
    try { cap = await window.capy.cap.stopRaw(); } catch (e) { cap = { ok: false, error: e.message }; }
    const report = {
      format: 'capyeq-otherdsp-1', created: new Date().toISOString(), app: 'Capy EQ ' + (window.capy ? window.capy.version : ''),
      dsp: { brand: D.brand, model: D.model }, device: D.picked, devicesBefore: (D.before || []).length,
      steps: STEPS.map(([id, title]) => ({ id, title, ...(D.steps[id] || { skip: true }) })),
      capture: cap && cap.ok ? { groups: cap.groups, packets: cap.packets } : { error: cap ? cap.error : '沒有錄到' },
    };
    const t = new Date(), p2 = (n) => String(n).padStart(2, '0');
    const name = `CapyEQ-OtherDSP-${(D.model || 'DSP').replace(/[^\w.-]/g, '_')}-${t.getFullYear()}${p2(t.getMonth() + 1)}${p2(t.getDate())}-${p2(t.getHours())}${p2(t.getMinutes())}.json`;
    let file = '';
    try { file = await window.capy.saveDesktop(name, JSON.stringify(report)); } catch (e) { file = '儲存失敗：' + e.message; }
    const n = cap && cap.ok ? cap.packets.length : 0, done = report.steps.filter(s => s.end && !s.skip).length;
    D.stage = 'home'; D.lastFile = file; persist();
    b.innerHTML = `<h2>${n ? '✅ 錄製完成' : '⚠ 沒有錄到通訊'}</h2>
      <table class="wt"><tr><td>DSP</td><td>${esc(D.brand)} ${esc(D.model)}</td></tr><tr><td>裝置</td><td>${(D.picked || []).map(d => esc(d.FriendlyName) + '（' + vidpid(d.InstanceId) + '）').join('、') || '—'}</td></tr>
      <tr><td>完成的步驟</td><td>${done} / ${STEPS.length}</td></tr><tr><td>錄到的封包</td><td>${n}</td></tr></table>
      <div class="askcard"><b>報告檔已存到桌面</b><p class="note">${esc(file)}</p><p>把這個檔案傳給 Claude${report.steps.find(s => s.id === 'file' && !s.skip) ? '，連同原廠軟體另存的設定檔' : ''}。</p></div>
      ${n ? '' : `<p class="note warn">${esc(cap && cap.error || '')} 可能是原廠軟體沒有真的連上 DSP，或防毒軟體擋住了錄製。可以再試一次。</p>`}
      <div class="mrow"><button class="btn primary" id="odShow">打開報告所在的資料夾</button></div>`;
    $('odShow').onclick = () => window.capy.showFile(file);
  }

  window.CapyOtherDsp = { open, STEPS, _D: () => D };
})();
