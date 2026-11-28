// Capy EQ - 車用 DSP 一鍵診斷
// 從頭到尾只要照畫面按：自動測試 → （第一次）安裝錄製元件 → 自動錄製原廠軟體的操作 → 自動解析 → 報告自動存到桌面
// 錄製使用內附的 USBPcap（開源、官方簽章），由 Capy EQ 在背景啟動與停止，不需要另外開 Wireshark
(function () {
  const A = () => window.CapyApp, C = () => window.CapyCarDsp;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (n, d = 1) => (Math.round(n * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d);
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const hex = (u8) => Array.from(u8, x => x.toString(16).padStart(2, '0')).join(' ');
  const cap = () => (window.capy && window.capy.cap) || null;
  const store = {
    get() { try { return JSON.parse(localStorage.getItem('capyeq.diag')) || {}; } catch { return {}; } },
    set(v) { try { localStorage.setItem('capyeq.diag', JSON.stringify(v)); } catch {} },
  };

  // 原廠軟體要做的操作
  const REC_STEPS = [
    { id: 'connect', title: '開啟原廠軟體並按「連線」', hint: '等左上角顯示已連線' },
    { id: 'delay1', title: 'CH1 的延遲改成 1.000 毫秒', hint: '下方車子圖示旁的延遲數字，單位先選「毫秒」' },
    { id: 'delay0', title: 'CH1 的延遲改回 0' },
    { id: 'vol1', title: 'CH1 的音量改成 -3.0 dB', hint: 'CH1 下方的音量數字或推桿' },
    { id: 'vol0', title: 'CH1 的音量改回 0.0 dB' },
    { id: 'phase1', title: 'CH1 按「正相」切換成反相' },
    { id: 'phase0', title: 'CH1 切回正相' },
    { id: 'mute', title: 'CH1 按靜音（喇叭圖示），再按一次取消' },
    { id: 'solo', title: 'CH1 按「獨奏」，再按一次取消' },
    { id: 'master', title: '總音量改成 -10 dB，再改回 0 dB', hint: '最上方「總音量」' },
    { id: 'chname', title: 'CH1 的輸出位置選單改成別的再改回來', hint: 'CH1 下方「前左高頻」的下拉選單' },
    { id: 'input', title: '音源輸入切到 AUX，再切回原本的', hint: '最上方「音源輸入」' },
    { id: 'gate', title: '噪聲門開啟，再關閉', hint: '最上方「噪聲門」' },
    { id: 'mix', title: '按「混音」，把 CH1 的任一個混音數值改一下再改回來' },
    { id: 'link', title: '按「聯調」開啟，再關閉' },
    { id: 'save', title: '按「文件」，把目前設定儲存到 DSP', hint: '請在備註寫下存到哪一個位置（例如音效 1）' },
    { id: 'preset2', title: '切換到音效 2，再切回原本的音效', hint: '如果電腦版沒有，用 DSP 的遙控或顯示屏切換也可以' },
    { id: 'savefile', title: '按「文件」，把設定另存成電腦上的檔案（.dsps / .dspa）', hint: '這個檔案也請一起傳給我' },
  ];
  const fresh = () => ({ stage: 'home', step: 0, marks: {}, auto: {}, devInfo: null, pcap: null, notes: '', rec: false, recNote: '', counts: {}, report: null });
  let D = Object.assign(fresh(), store.get());
  const persist = () => store.set(D);
  let root, pollTimer = null, lastTotal = 0;

  function open() {
    if (!root) {
      root = document.createElement('div'); root.className = 'wiz diag'; root.hidden = true;
      root.innerHTML = `<div class="wbox"><div class="whead"><b>🧪 DSP 一鍵診斷</b><span class="wsub">照著畫面按就好，最後會在桌面產生一個報告檔</span><div class="spacer"></div>
        <span class="note" id="dgRecTag"></span><button class="btn sm ghost" id="dgClose">關閉 ✕</button></div>
        <div class="wmain"><nav id="dgNav"></nav><section id="dgBody"></section></div></div>`;
      document.body.appendChild(root);
      $('dgClose').onclick = () => { root.hidden = true; };
    }
    root.hidden = false; show();
  }
  const STAGES = [['home', '開始'], ['prep', '準備'], ['auto', '自動測試'], ['record', '開始錄製'], ['steps', '操作原廠軟體'], ['finish', '完成']];
  function go(stage) { D.stage = stage; persist(); show(); }
  function show() {
    const cur = STAGES.findIndex(s => s[0] === (D.stage === 'install' || D.stage === 'reboot' ? 'record' : D.stage));
    $('dgNav').innerHTML = STAGES.map(([k, t], i) => `<div class="wn ${i === cur ? 'on' : ''} ${i < cur ? 'done' : ''}"><span>${i < cur ? '✓' : i + 1}</span>${t}</div>`).join('')
      + `<div class="wn adv" id="dgAdv"><span>⋯</span>進階：手動匯入</div>`;
    $('dgAdv').onclick = () => go('import');
    $('dgRecTag').innerHTML = D.rec ? '<span class="recdot"></span> 錄製中' : '';
    const b = $('dgBody'); b.scrollTop = 0;
    ({ home: vHome, prep: vPrep, auto: vAuto, install: vInstall, reboot: vReboot, record: vRecord, steps: vSteps, finish: vFinish, import: vImport })[D.stage](b);
  }
  const big = (label, id, cls = 'primary') => `<button class="btn big ${cls}" id="${id}">${label}</button>`;

  // ---------- 開始 ----------
  function vHome(b) {
    const resume = D.step > 0 || Object.keys(D.auto).length;
    b.innerHTML = `<div class="hero"><div class="heroicon">🧪</div><h2>DSP 一鍵診斷</h2>
      <p>大約 15 分鐘。Capy EQ 會自動測試 DSP、自動錄下原廠軟體的操作，最後在<b>桌面</b>產生一個報告檔。<br>你只要把報告檔傳給 Claude，就能補上延遲、音量、相位、儲存到 DSP 等功能。</p>
      ${big(resume ? '從頭開始' : '開始', 'dgGo')}${resume ? ' ' + big('接著上次繼續', 'dgResume', '') : ''}</div>`;
    $('dgGo').onclick = () => { D = fresh(); D.stage = 'prep'; persist(); show(); };
    if (resume) $('dgResume').onclick = () => go(D.step > 0 ? (D.rec ? 'steps' : 'record') : 'auto');
  }
  // ---------- 準備 ----------
  function vPrep(b) {
    b.innerHTML = `<h2>先做這 4 件事</h2>
      <div class="bigchk">
        <div><span>1</span>用<b>原廠軟體</b>按「文件」，把目前的設定<b>存成檔案</b>（備份，最後要還原用）</div>
        <div><span>2</span>車子發動或 ACC 通電，<b>音量轉小</b></div>
        <div><span>3</span>用車機或手機<b>播放一首音樂</b>，一直播著</div>
        <div><span>4</span>筆電用 USB 線接上 DSP 的「<b>PC</b>」孔，<b>先關掉原廠軟體</b></div>
      </div>${big('都好了，下一步', 'dgNext')}`;
    $('dgNext').onclick = () => go('auto');
  }
  // ---------- 自動測試 ----------
  function vAuto(b) {
    b.innerHTML = `<h2>自動測試</h2><p>Capy EQ 會連上 DSP，送幾個安全的指令，問你有沒有聽到變化。</p>
      <div class="tlist" id="dgTl"></div><div id="dgAsk"></div><div id="dgAutoBtns"></div>`;
    runAuto();
  }
  const tl = (id, text, st) => { const el = $('dgTl'); if (!el) return; let r = $('tl_' + id); if (!r) { r = document.createElement('div'); r.id = 'tl_' + id; r.className = 'tl'; el.appendChild(r); } r.className = 'tl ' + st; r.innerHTML = `<i></i>${text}`; };
  function askCard(q) {
    return new Promise(res => {
      const el = $('dgAsk'); if (!el) return res('未回答');
      el.innerHTML = `<div class="askcard"><b>${q}</b><div class="mrow">${['有', '沒有', '不確定'].map(a => `<button class="btn big ${a === '有' ? 'primary' : ''}" data-a="${a}">${a}</button>`).join('')}</div></div>`;
      el.querySelectorAll('button').forEach(bt => bt.onclick = () => { el.innerHTML = ''; res(bt.dataset.a); });
    });
  }
  async function sendWatch(msg, note) {
    const got = [], t0 = performance.now();
    const fn = (u8, id) => got.push({ ms: Math.round(performance.now() - t0), id, hex: hex(u8) });
    C()._dev.onIn.push(fn);
    const ok = await C().send(msg, note);
    await sleep(600);
    C()._dev.onIn.splice(C()._dev.onIn.indexOf(fn), 1);
    return { ok, got, sent: hex(msg) };
  }
  async function runAuto() {
    const Cx = C();
    tl('conn', '連線 DSP…', 'run');
    if (!Cx.connected()) await Cx.connect();
    if (!Cx.connected()) {
      tl('conn', '找不到 DSP：確認 USB 線有接好、DSP 有電、原廠軟體已關閉', 'bad');
      $('dgAutoBtns').innerHTML = big('再試一次', 'dgRetry') + ' ' + big('跳過自動測試', 'dgSkip', 'ghost');
      $('dgRetry').onclick = () => show(); $('dgSkip').onclick = () => { D.auto.skipped = true; go('record'); };
      return;
    }
    tl('conn', 'DSP 已連線', 'ok');
    // 裝置資訊
    const d = Cx.device();
    const sum = (r) => (r.items || []).reduce((s, i) => s + i.reportSize * i.reportCount, 0);
    D.devInfo = { productName: d.productName, vendorId: d.vendorId, productId: d.productId,
      collections: (d.collections || []).map(c => ({ usagePage: c.usagePage, usage: c.usage,
        in: (c.inputReports || []).map(x => ({ id: x.reportId, bits: sum(x) })), out: (c.outputReports || []).map(x => ({ id: x.reportId, bits: sum(x) })), feature: (c.featureReports || []).map(x => ({ id: x.reportId, bits: sum(x) })) })) };
    tl('info', `裝置資訊：${esc(d.productName || 'DSP')}`, 'ok');
    // 監聽
    tl('listen', 'DSP 會不會主動回傳資料（5 秒）…', 'run');
    const heard = [], fn = (u8, id) => heard.push(hex(u8));
    Cx._dev.onIn.push(fn); await sleep(5000); Cx._dev.onIn.splice(Cx._dev.onIn.indexOf(fn), 1);
    D.auto.listen = { count: heard.length, sample: heard.slice(0, 20) };
    tl('listen', `主動回傳：${heard.length} 筆`, 'ok');
    // EQ 測試：前左中音 1 kHz
    const ch = 2;
    tl('eq', `EQ 測試：CH${ch + 1} ${esc(Cx.names()[ch])} 的 1 kHz 拉高 6 dB`, 'run');
    const w1 = await sendWatch(Cx.frame(3, ch, 17, Cx.eqPayload({ f: 1000, g: 6, qi: 28, t: 0 })), `CH${ch + 1} 1 kHz +6 dB`);
    const a1 = await askCard('聲音有沒有變得比較「鼻音、往前」？（左前方的中音喇叭）');
    const w2 = await sendWatch(Cx.frame(3, ch, 17, Cx.eqPayload({ f: 1000, g: 0, qi: 14, t: 0 })), `CH${ch + 1} 1 kHz 0 dB`);
    const a2 = await askCard('已改回原狀，聲音有沒有恢復？');
    D.auto.eq = { w1, w2, heardChange: a1, restored: a2 };
    tl('eq', `EQ 測試：聽得到變化「${a1}」、恢復「${a2}」，DSP 回應 ${w1.got.length + w2.got.length} 筆`, a1 === '有' ? 'ok' : 'warn');
    // 連續寫入：把同一聲道 31 段寫回原廠預設，測速度
    tl('burst', '連續寫入測試…', 'run');
    const t0 = performance.now(); let okN = 0, inN = 0; const fn2 = () => inN++;
    Cx._dev.onIn.push(fn2);
    for (let i = 0; i < 31; i++) if (await Cx.send(Cx.frame(3, ch, i, Cx.eqPayload({ f: Cx.FREQS[i], g: 0, qi: 14, t: 0 })), `CH${ch + 1} EQ${i + 1} 預設`)) okN++;
    await sleep(500); Cx._dev.onIn.splice(Cx._dev.onIn.indexOf(fn2), 1);
    D.auto.burst = { ok: okN, ms: Math.round(performance.now() - t0), responses: inN };
    tl('burst', `連續寫入 31 筆：成功 ${okN} 筆，${Math.round(performance.now() - t0)} ms，回應 ${inN} 筆`, okN === 31 ? 'ok' : 'warn');
    persist();
    $('dgAutoBtns').innerHTML = `<p class="note">（CH${ch + 1} 的 EQ 已回到原廠預設，最後還原備份時會一起恢復。）</p>` + big('下一步', 'dgNext');
    $('dgNext').onclick = () => go('record');
  }

  // ---------- 錄製元件 / 開始錄製 ----------
  async function vRecord(b) {
    const c = cap();
    if (!c) { // 瀏覽器預覽或非 Windows
      b.innerHTML = `<h2>開始錄製</h2><p>自動錄製只能在 Windows 版的 Capy EQ 使用。</p>${big('不錄製，直接繼續', 'dgNoRec', '')}`;
      $('dgNoRec').onclick = () => { D.rec = false; D.recNote = '無法錄製（非 Windows）'; go('steps'); }; return;
    }
    const st = await c.status();
    if (!st.installed) return go('install');
    b.innerHTML = `<h2>開始錄製</h2>
      <div class="bigchk"><div><span>1</span>按下面的按鈕後，Windows 會跳出「是否允許變更」的視窗，請按「<b>是</b>」</div>
      <div><span>2</span>錄製會在背景進行，畫面右上角會顯示「● 錄製中」</div></div>
      ${big('開始錄製', 'dgRec')}<div id="dgRecMsg"></div>`;
    $('dgRec').onclick = async () => {
      $('dgRec').disabled = true; $('dgRec').textContent = '等待 Windows 確認…';
      await window.CapyDspProto.disconnect(); // 放開 DSP 給原廠軟體
      const r = await c.start();
      if (r.ok) { D.rec = true; D.recNote = ''; D.step = 0; D.marks = {}; persist(); startPoll(); go('steps'); return; }
      $('dgRecMsg').innerHTML = `<div class="askcard bad"><b>錄製沒有啟動</b><p>${esc(r.error)}</p>${big('再試一次', 'dgRetry')} ${big('不錄製，直接繼續', 'dgNoRec', 'ghost')}</div>`;
      $('dgRetry').onclick = () => show();
      $('dgNoRec').onclick = () => { D.rec = false; D.recNote = '錄製失敗：' + r.error; go('steps'); };
    };
  }
  function vInstall(b) {
    b.innerHTML = `<h2>第一次使用：安裝錄製元件</h2>
      <p>要錄下原廠軟體和 DSP 之間的通訊，需要安裝一個小元件（USBPcap，開源軟體，有官方數位簽章）。只要裝一次。</p>
      <div class="bigchk"><div><span>1</span>按下面的按鈕，Windows 會跳出確認視窗，按「<b>是</b>」</div>
      <div><span>2</span>如果出現「要安裝這個裝置軟體嗎？」也按「<b>安裝</b>」</div>
      <div><span>3</span>裝好後要<b>重新開機一次</b>，開機後打開 Capy EQ 會自動接著做</div></div>
      ${big('安裝錄製元件', 'dgInst')}<div id="dgInstMsg"></div>`;
    $('dgInst').onclick = async () => {
      $('dgInst').disabled = true; $('dgInst').textContent = '安裝中…（約 1 分鐘）';
      const r = await cap().install();
      if (r.ok) { D.stage = 'reboot'; persist(); show(); return; }
      $('dgInstMsg').innerHTML = `<div class="askcard bad"><b>沒有裝好</b><p>${esc(r.error)}</p>${big('再試一次', 'dgRetry')} ${big('不錄製，直接繼續', 'dgNoRec', 'ghost')}</div>`;
      $('dgRetry').onclick = () => show();
      $('dgNoRec').onclick = () => { D.rec = false; D.recNote = '未安裝錄製元件：' + r.error; go('steps'); };
    };
  }
  function vReboot(b) {
    b.innerHTML = `<div class="hero"><div class="heroicon">✅</div><h2>安裝完成，請重新開機</h2>
      <p>重新開機後，打開 Capy EQ，會自動回到這裡繼續（開始錄製）。</p>
      ${big('立即重新開機', 'dgBoot')} ${big('我等一下自己重開', 'dgLater', 'ghost')}</div>`;
    D.stage = 'record'; D.resumeAfterBoot = true; persist();
    $('dgBoot').onclick = () => window.capy.reboot();
    $('dgLater').onclick = () => { root.hidden = true; };
  }
  function startPoll() {
    clearInterval(pollTimer);
    if (!cap()) return;
    pollTimer = setInterval(async () => {
      const r = await cap().poll();
      if (!r.recording) { clearInterval(pollTimer); return; }
      lastTotal = r.total; const el = $('dgLive'); if (el) el.textContent = `已錄到 ${r.total} 筆 DSP 通訊`;
      const sd = $('dgStepLive'); if (sd && D.marks[REC_STEPS[D.step]?.id]) sd.textContent = `這一步：+${Math.max(0, r.total - (D.marks[REC_STEPS[D.step].id].count0 || 0))} 筆`;
    }, 1500);
  }

  // ---------- 一步一步操作原廠軟體 ----------
  function vSteps(b) {
    if (D.step >= REC_STEPS.length) return finish();
    const s = REC_STEPS[D.step], m = D.marks[s.id] = D.marks[s.id] || {};
    if (!m.start) { m.start = Date.now(); m.count0 = lastTotal; persist(); }
    b.innerHTML = `<div class="stephead"><span>第 ${D.step + 1} / ${REC_STEPS.length} 步</span><div class="prog"><div style="width:${D.step / REC_STEPS.length * 100}%"></div></div>
        <span class="note" id="dgLive">${D.rec ? `已錄到 ${lastTotal} 筆 DSP 通訊` : esc(D.recNote || '沒有錄製')}</span></div>
      <div class="bigstep"><div class="bignum">${D.step + 1}</div><div><h2>${s.title}</h2>${s.hint ? `<p class="note">${s.hint}</p>` : ''}
        ${D.step === 0 ? '<p class="note">（Capy EQ 已經放開 DSP 了，原廠軟體可以直接連線）</p>' : ''}<span class="note" id="dgStepLive"></span></div></div>
      <input type="text" class="snote big" id="dgNote" placeholder="有特別狀況可以寫在這裡（可不填）" value="${esc(m.note || '')}">
      <div class="mrow stepbtns">${D.step > 0 ? big('← 上一步', 'dgPrev', 'ghost') : ''}<div class="spacer"></div>${big('這步做不到，跳過', 'dgSkip', 'ghost')} ${big('做好了，下一步 →', 'dgDone')}</div>`;
    const save = () => { m.note = $('dgNote').value; };
    $('dgDone').onclick = () => { save(); m.end = Date.now(); m.skip = false; D.step++; persist(); show(); };
    $('dgSkip').onclick = () => { save(); m.skip = true; m.end = null; D.step++; persist(); show(); };
    if ($('dgPrev')) $('dgPrev').onclick = () => { save(); D.step--; const p = D.marks[REC_STEPS[D.step].id]; if (p) { p.start = Date.now(); p.end = null; p.count0 = lastTotal; } persist(); show(); };
    if (D.rec && !pollTimer) startPoll();
  }

  // ---------- 完成：停止錄製、解析、存到桌面 ----------
  async function finish() {
    D.stage = 'finish'; persist();
    const b = $('dgBody');
    b.innerHTML = `<div class="hero"><div class="heroicon spin">⏳</div><h2>整理資料中…</h2><p id="dgFinMsg">停止錄製</p></div>`;
    clearInterval(pollTimer); pollTimer = null;
    let capNote = D.recNote || '';
    if (D.rec && cap()) {
      const r = await cap().stop(); D.rec = false;
      if (r.ok && r.found) {
        $('dgFinMsg').textContent = '解析錄製內容';
        try { importBuffer(r.data, r.name); capNote = `已錄製並解析（${r.name}）`; }
        catch (e) { capNote = '解析失敗：' + e.message; }
      } else capNote = r.ok ? `錄製檔裡找不到 DSP 的通訊（${(r.files || []).map(f => `${f.name} ${f.size}B`).join('、')}）` : '停止錄製失敗：' + r.error;
    }
    D.capNote = capNote;
    $('dgFinMsg').textContent = '儲存報告';
    const t = new Date(), p2 = (n) => String(n).padStart(2, '0');
    const name = `CapyEQ-DSP診斷-${t.getFullYear()}${p2(t.getMonth() + 1)}${p2(t.getDate())}-${p2(t.getHours())}${p2(t.getMinutes())}.json`;
    const text = JSON.stringify(buildReport(), null, 1);
    let where = '';
    try { where = window.capy ? await window.capy.saveDesktop(name, text) : (download(name, text), '下載資料夾'); } catch (e) { where = '儲存失敗：' + e.message; }
    D.report = where; persist(); show();
  }
  function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' })); a.download = name; a.click(); }
  function buildReport() {
    return {
      format: 'capyeq-dsp-diag-2', created: new Date().toISOString(), app: 'Capy EQ ' + ($('ver') ? $('ver').textContent : ''),
      userAgent: navigator.userAgent, device: D.devInfo, autoTests: D.auto, capture: D.pcap, captureNote: D.capNote,
      steps: REC_STEPS.map(s => ({ id: s.id, title: s.title, ...(D.marks[s.id] || {}) })), capyLog: C()._dev.rec, notes: D.notes,
    };
  }
  function vFinish(b) {
    if (!D.report) return finish();
    const P = D.pcap, n = P ? P.frames.length : 0;
    b.innerHTML = `<div class="hero"><div class="heroicon">🎉</div><h2>完成！</h2>
      <p>報告已經存好：<br><b class="path">${esc(D.report)}</b></p>
      <p class="note">${esc(D.capNote || '')}${P ? `，共 ${n} 筆 DSP 指令` : ''}</p>
      ${window.capy && D.report.includes('\\') ? big('打開報告所在的資料夾', 'dgShow') : ''}</div>
      <div class="bigchk"><div><span>1</span>把<b>報告檔</b>和第一步備份的<b>原廠設定檔</b>一起傳給 Claude</div>
      <div><span>2</span>用原廠軟體載入備份的設定檔，按「文件」儲存到 DSP，把 DSP 還原</div></div>
      <div class="wcard"><b>補充說明（可不填）</b><textarea id="dgNotes" rows="3" placeholder="例如：哪一步做不到、測試時聽到的狀況">${esc(D.notes)}</textarea>
      <button class="btn sm" id="dgResave">加上說明後重新存檔</button></div>
      ${P ? `<details><summary>查看解析結果</summary>${pcapSummary(P)}</details>` : ''}
      ${big('再做一次', 'dgAgain', 'ghost')}`;
    if ($('dgShow')) $('dgShow').onclick = () => window.capy.showFile(D.report);
    $('dgResave').onclick = async () => { D.notes = $('dgNotes').value; persist(); D.report = null; await finish(); };
    $('dgAgain').onclick = () => { D = fresh(); D.stage = 'prep'; persist(); show(); };
  }

  // ---------- 進階：手動匯入 Wireshark 錄製檔 ----------
  function importBuffer(ab, fname) {
    const capd = parseCapture(ab);
    const byDev = {};
    capd.usb.forEach(u => { const k = u.bus + ':' + u.dev; (byDev[k] = byDev[k] || []).push(u); });
    let key = null, best = 0;
    for (const [k, list] of Object.entries(byDev)) { const n = findFrames(list.filter(u => u.dir === 'out')).length; if (n > best) { best = n; key = k; } }
    if (!key) throw new Error(`找不到 DSP 的通訊（${capd.total} 個封包、${Object.keys(byDev).length} 個 USB 裝置）`);
    const list = byDev[key], outs = findFrames(list.filter(u => u.dir === 'out')), ins = list.filter(u => u.dir === 'in');
    const stepOf = (ts) => { const s = REC_STEPS.find(s => { const m = D.marks[s.id]; return m && m.start && m.end && ts >= m.start - 300 && ts <= m.end + 800; }); return s ? s.id : null; };
    D.pcap = {
      file: fname, device: key, total: capd.total, inCount: ins.length,
      frames: outs.map(x => ({ ts: Math.round(x.ts), step: stepOf(x.ts), hex: hex(x.bytes), ...decode(x.bytes) })),
      inFrames: findFrames(ins).map(x => ({ ts: Math.round(x.ts), step: stepOf(x.ts), hex: hex(x.bytes), ...decode(x.bytes) })),
      inRaw: ins.slice(0, 3000).map(u => ({ ts: Math.round(u.ts), ep: u.ep, step: stepOf(u.ts), hex: hex(u.data) })),
      outRaw: list.filter(u => u.dir === 'out').slice(0, 3000).map(u => ({ ts: Math.round(u.ts), ep: u.ep, tr: u.tr, step: stepOf(u.ts), hex: hex(u.data) })),
    };
    persist();
  }
  function vImport(b) {
    b.innerHTML = `<h2>進階：手動匯入 Wireshark 錄製檔</h2>
      <p class="note">只有自動錄製不能用時才需要：自己用 Wireshark 錄好存成 .pcapng，在這裡匯入，再按「存成報告」。</p>
      <div class="wcard"><button class="btn primary" id="dgPick">選擇錄製檔…</button> <input type="file" id="dgFile" accept=".pcapng,.pcap,.cap" hidden>
        <span class="note" id="dgPInfo">${D.pcap ? `已匯入：${esc(D.pcap.file)}（${D.pcap.frames.length} 筆 DSP 指令）` : ''}</span></div>
      <div id="dgPRes">${D.pcap ? pcapSummary(D.pcap) : ''}</div>
      ${D.pcap ? big('存成報告', 'dgSaveRep') : ''} ${big('回到一鍵診斷', 'dgBack', 'ghost')}`;
    $('dgPick').onclick = () => $('dgFile').click();
    $('dgFile').onchange = async () => {
      const f = $('dgFile').files[0]; if (!f) return;
      try { importBuffer(await f.arrayBuffer(), f.name); D.capNote = '手動匯入：' + f.name; persist(); show(); }
      catch (e) { $('dgPInfo').textContent = '匯入失敗：' + e.message; }
      $('dgFile').value = '';
    };
    if ($('dgSaveRep')) $('dgSaveRep').onclick = async () => { D.report = null; await finish(); };
    $('dgBack').onclick = () => go(D.step > 0 ? 'steps' : 'home');
  }
  // ---------- C. 匯入 Wireshark 檔 ----------
  function parseCapture(buf) {
    const dv = new DataView(buf), out = [];
    const m0 = dv.getUint32(0, true);
    if (m0 === 0x0a0d0d0a) { // pcapng
      let off = 0, le = true; const ifs = [];
      while (off + 12 <= buf.byteLength) {
        let type = dv.getUint32(off, le), len = dv.getUint32(off + 4, le);
        if (type === 0x0a0d0d0a) { le = dv.getUint32(off + 8, true) === 0x1a2b3c4d; len = dv.getUint32(off + 4, le); }
        else if (type === 1) {
          const ifc = { link: dv.getUint16(off + 8, le), res: 1e-6 }; ifs.push(ifc);
          let o = off + 16;
          while (o + 4 <= off + len - 4) { const code = dv.getUint16(o, le), l = dv.getUint16(o + 2, le); if (code === 0) break; if (code === 9) { const v = dv.getUint8(o + 4); ifc.res = v & 0x80 ? Math.pow(2, -(v & 0x7f)) : Math.pow(10, -v); } o += 4 + ((l + 3) & ~3); }
        } else if (type === 6) {
          const ifid = dv.getUint32(off + 8, le), th = dv.getUint32(off + 12, le), tl = dv.getUint32(off + 16, le), cap = dv.getUint32(off + 20, le);
          const ifc = ifs[ifid] || { link: 249, res: 1e-6 };
          out.push({ ts: (th * 4294967296 + tl) * ifc.res * 1000, link: ifc.link, data: new Uint8Array(buf, off + 28, cap) });
        }
        if (len < 12) break; off += len;
      }
    } else if ([0xa1b2c3d4, 0xd4c3b2a1, 0xa1b23c4d, 0x4d3cb2a1].includes(m0)) { // 舊版 pcap
      const le = m0 === 0xa1b2c3d4 || m0 === 0xa1b23c4d, nano = m0 === 0xa1b23c4d || m0 === 0x4d3cb2a1;
      const link = dv.getUint32(20, le); let off = 24;
      while (off + 16 <= buf.byteLength) {
        const s = dv.getUint32(off, le), us = dv.getUint32(off + 4, le), cap = dv.getUint32(off + 8, le);
        out.push({ ts: s * 1000 + (nano ? us / 1e6 : us / 1e3), link, data: new Uint8Array(buf, off + 16, cap) }); off += 16 + cap;
      }
    } else throw new Error('不是 Wireshark 的 .pcapng / .pcap 檔');
    // USBPcap 封包（link type 249）
    const usb = [];
    for (const p of out) {
      if (p.link !== 249 || p.data.length < 27) continue;
      const v = new DataView(p.data.buffer, p.data.byteOffset, p.data.byteLength);
      const hl = v.getUint16(0, true), info = v.getUint8(16), bus = v.getUint16(17, true), dev = v.getUint16(19, true), ep = v.getUint8(21), tr = v.getUint8(22), dl = v.getUint32(23, true);
      if (!dl || hl >= p.data.length) continue;
      const dir = ep & 0x80 ? 'in' : 'out';
      if ((dir === 'out' && (info & 1)) || (dir === 'in' && !(info & 1))) continue; // 只留有資料的那一半
      usb.push({ ts: p.ts, bus, dev, ep, tr, dir, data: p.data.subarray(hl, hl + dl) });
    }
    return { total: out.length, usb };
  }
  function findFrames(chunks) { // 把連續的報告接起來，找出 A2 A2 A2 A3 開頭的完整訊息
    const fr = [];
    let buf = [], times = [];
    for (const c of chunks) { for (const b of c.data) { buf.push(b); times.push(c.ts); } }
    for (let i = 0; i + 16 <= buf.length; i++) {
      if (buf[i] === 0xA2 && buf[i + 1] === 0xA2 && buf[i + 2] === 0xA2 && buf[i + 3] === 0xA3) {
        const len = buf[i + 12] | (buf[i + 13] << 8), end = i + 16 + len;
        if (len > 4096 || end > buf.length) continue;
        fr.push({ ts: times[i], bytes: Uint8Array.from(buf.slice(i, end)) }); i = end - 1;
      }
    }
    return fr;
  }
  const ET = ['峰值', '低架', '高架'], XT = ['寧克', '貝塞爾', '巴特沃斯'];
  function decode(f) {
    const cmd = f[4], type = f[7], ch = f[8], idx = f[9], flag = f[10], len = f[12] | (f[13] << 8), d = f.slice(14, 14 + len);
    let x = 0; for (let i = 4; i < f.length - 2; i++) x ^= f[i];
    const ok = x === f[f.length - 2] && f[f.length - 1] === 0xAA;
    const u16 = (o) => d[o] | (d[o + 1] << 8);
    let what = `指令 ${cmd.toString(16)} 類型 ${type} 聲道 ${ch} 序號 ${idx} 旗標 ${flag} 長度 ${len}`;
    if (cmd === 0xB3 && type === 3 && len === 8) {
      if (idx <= 30) what = `CH${ch + 1} EQ 第 ${idx + 1} 段：${u16(0)} Hz、${fmt((u16(2) - 600) / 10)} dB、頻寬序號 ${u16(4)}、${ET[d[7]] || d[7]}`;
      else if (idx === 31) what = `CH${ch + 1} 聲道參數（未確認）：${hex(d)}`;
      else if (idx === 32) what = `CH${ch + 1} 分頻：高通 ${u16(0)} Hz ${XT[d[2]] || d[2]} 斜率${d[3]}、低通 ${u16(4)} Hz ${XT[d[6]] || d[6]} 斜率${d[7]}`;
      else what = `CH${ch + 1} 參數表第 ${idx} 筆：${hex(d)}`;
    }
    return { cmd, type, ch, idx, flag, len, ok, what };
  }
  function pcapSummary(P) {
    const rows = REC_STEPS.map((s, i) => {
      const fs = P.frames.filter(f => f.step === s.id), ins = P.inRaw.filter(f => f.step === s.id);
      return `<tr><td>${i + 1}</td><td>${esc(s.title)}</td><td>${fs.length}</td><td>${ins.length}</td><td class="mono">${fs.slice(0, 3).map(f => esc(f.what)).join('<br>')}${fs.length > 3 ? '<br>…' : ''}</td></tr>`;
    }).join('');
    const other = P.frames.filter(f => !f.step).length;
    return `<table class="wt full"><tr><th>#</th><th>步驟</th><th>送出</th><th>回傳</th><th>內容（前 3 筆）</th></tr>${rows}
      <tr><td></td><td>不在任何步驟時間內</td><td>${other}</td><td>${P.inRaw.filter(f => !f.step).length}</td><td></td></tr></table>
      <p class="note">${P.frames.some(f => !f.ok) ? '⚠ 有部分訊息校驗碼不符，報告裡會一併標示。' : '所有訊息的校驗碼都正確。'}</p>`;
  }


  // 開機後自動接著做
  if (D.resumeAfterBoot && D.stage === 'record') { setTimeout(() => { D.resumeAfterBoot = false; persist(); if (document.getElementById('dspBtn')) { C().open(); open(); } }, 1500); }
  window.CapyDiag = { open, go, parseCapture, findFrames, decode, importBuffer, _D: () => D };
})();
