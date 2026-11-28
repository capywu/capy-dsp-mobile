// Capy EQ - 車用 DSP 控制面板（全音素 T5 / DSP-410 / DSP-480-31EQ 系列）
// 通訊格式見 dspProto.js；連線後會先讀回 DSP 目前的設定，再讓你調整
(function () {
  const A = () => window.CapyApp, P = window.CapyDspProto;
  const $ = (id) => document.getElementById(id);
  const fmt = (n, d = 1) => (Math.round(n * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d);
  const FREQS = [20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000];
  const NAMES = Array.from({ length: P.CH || 10 }, (_, i) => 'CH' + (i + 1));
  const BR = window.CapyBrand || { id: 'qys', isJbl: false, key: (k) => k, info: { name: '全音素' } };
  const XTYPE = ['寧克', '貝塞爾', '巴特沃斯'];
  const SLOPE = ['6', '12', '18', '24', '30', '36', '42', '48'];
  const ETYPE = ['峰值', '低架', '高架'];
  const INPUTS = ['高電平（原車主機）', 'AUX'];
  const bw = (qi) => 0.05 + 0.01 * qi;
  const qOf = (qi) => 1 / (2 * Math.sinh(Math.LN2 / 2 * bw(qi)));
  const qiOf = (q) => Math.max(0, Math.min(295, Math.round((2 / Math.LN2 * Math.asinh(1 / (2 * q)) - 0.05) / 0.01)));
  const msOf = (smp) => smp / 48, smpOf = (ms) => Math.round(ms * 48);

  const store = {
    get() { try { return JSON.parse(localStorage.getItem(BR.key('capyeq.cardsp2'))); } catch { return null; } },
    set(v) { try { localStorage.setItem(BR.key('capyeq.cardsp2'), JSON.stringify(v)); } catch {} },
  };
  const freshCh = (i) => ({
    name: NAMES[i], eq: FREQS.map(f => ({ f, g: 0, qi: 14, t: 0 })),
    xo: { hf: 20, ht: 1, hs: 3, lf: 20000, lt: 1, ls: 3 }, on: true, pol: false, vol: 0, delay: 0, raw: null,
    role: { pos: '', type: '' },
  });
  let S = Object.assign({ ch: NAMES.map((_, i) => freshCh(i)), sel: 0, band: 17, link: false, live: true, slot: 1, sys: null, devName: '', readAt: 0, header: null, groups: [[0, 1], [2, 3], [4, 5]], linkWhat: { eq: true, xo: true, vol: true, pol: false, on: false }, groupsCustom: false }, store.get() || {});
  const save = () => store.set(S);
  let solo = null; // 獨奏中的聲道
  const st = { reading: false, msg: '' };

  // ---------- 通訊包裝 ----------
  // 手機畫面窄：每筆只顯示前 12 bytes，警告標成 ⚠
  const logLine = (e) => { const mob = document.body.classList.contains('mobile'), hx = mob && e.hex.length > 36 ? e.hex.slice(0, 36) + '…' : e.hex; return `${new Date(e.t).toLocaleTimeString('zh-TW', { hour12: false })}  ${e.dir === 'warn' ? '⚠' : e.dir}  ${e.note}  ${hx}`; };
  P.onLog = (e) => { const el = $('cdLog'); if (el && !el.hidden) { el.textContent += '\n' + logLine(e); el.scrollTop = 1e9; } };
  // 連線：手機 APK 用藍牙；電腦預設 USB，找不到時可以改用藍牙
  const isAndroid = () => !!window.AndroidBle;
  P.onDrop = () => { updStatus(); A().toast('DSP 連線中斷了，請重新連線', true); };
  async function connect(kind) {
    try {
      if (isAndroid()) await connectAndroid();
      else if (kind === 'ble' || !P.caps.usb) await connectDesktopBle();
      else {
        try { await P.connect(); }
        catch (e) { if (navigator.bluetooth) return A().modal('找不到 USB 的 DSP', `<p>${A().esc(e.message)}</p><p>要改用<b>藍牙</b>連線嗎？（DSP 的藍牙名稱是「DSP_Play(BLE)」，手機的微信小程式要先關掉）</p>`, [['改用藍牙連線', () => connect('ble')], ['取消']]); throw e; }
      }
      if (!P.connected()) return updStatus();
      const n = await readAll(); A().toast(n ? `DSP 已${P.via === 'ble' ? '用藍牙' : ''}連線，已讀取目前設定` : '已連線，但讀不到設定（可以按「紀錄」看原因）', !n);
    } catch (e) { A().toast(e.message, true); }
    updStatus();
  }
  // 電腦藍牙：Chromium 找到的裝置列出來讓你選（名稱有 DSP / JBL 的排前面）
  function connectDesktopBle() {
    const B = window.capy && window.capy.bt, list = new Map(); let active = true;
    const hot = (n) => BR.isJbl ? /jbl|dsp/i.test(n || '') : /dsp/i.test(n || '');
    const draw = () => { const el = $('bleList'); if (!el) return; const a = [...list.values()].sort((x, y) => (hot(y.name) ? 1 : 0) - (hot(x.name) ? 1 : 0));
      el.innerHTML = a.length ? a.map(d => `<button class="bpdev ${hot(d.name) ? 'hot' : ''}" data-id="${A().esc(d.id)}"><b>${A().esc(d.name || '（沒有名稱）')}</b><span>${A().esc(d.id.slice(0, 17))}</span></button>`).join('') : '<p class="note">搜尋中…</p>';
      el.querySelectorAll('.bpdev').forEach(b => b.onclick = () => { active = false; B.pick(b.dataset.id); $('modal').hidden = true; }); };
    if (B && !connectDesktopBle._hooked) { connectDesktopBle._hooked = true; B.onList((a) => { const f = connectDesktopBle._on; if (f) f(a); }); }
    connectDesktopBle._on = (a) => { if (!active) return; a.forEach(d => list.set(d.id, d)); draw(); };
    if (B) A().modal(`📶 搜尋 ${A().esc(BR.info.name)} 的藍牙`, `<p class="note">${BR.isJbl ? '找名稱有 JBL 或 DSP 的裝置。手機的 JBL App 要先關掉。' : '要找的是「DSP_Play(BLE)」。手機的微信小程式要先關掉。'}</p><div class="bplist" id="bleList"><p class="note">搜尋中…</p></div>`,
      [['取消', () => { active = false; B.cancel(); }]]);
    return P.connectWebBle().finally(() => { active = false; connectDesktopBle._on = null; });
  }
  // 手機：先試上次連過的 DSP；沒有的話搜尋附近名稱有 DSP 的裝置
  async function connectAndroid() {
    const B = window.AndroidBle;
    if (!B.ready()) { B.requestPermissions(); throw new Error('請允許「附近的裝置」和「位置」權限，再按一次連線'); }
    if (S.bleAddr) { st.msg = '連線上次的 DSP…'; updStatus(); try { return await P.connectAndroid(S.bleAddr); } catch { st.msg = ''; } }
    const addr = await pickBle(); if (!addr) return;
    st.msg = '藍牙連線中…'; updStatus();
    await P.connectAndroid(addr); S.bleAddr = addr; save();
  }
  function pickBle() {
    return new Promise((resolve) => {
      const B = window.AndroidBle, ev = window.__ble = window.__ble || {}, found = new Map();
      const hot = (n) => (BR.isJbl ? /jbl|dsp/i : /dsp/i).test(n || '');
      let done = false, timer = null, auto = null;
      const finish = (v) => { if (done) return; done = true; clearInterval(auto); clearTimeout(timer); try { B.stopScan(); } catch {} $('modal').hidden = true; resolve(v); };
      const tips = BR.isJbl ? `<div class="bletips"><div class="bt-h">找不到 JBL DSP 的話</div><ul>
          <li><b>JBL 官方 App 要完全關掉</b>：DSP 被連著的時候不會被搜尋到</li>
          <li>手機的<b>定位（GPS）要打開</b></li><li>車子要通電（ACC），DSP 的藍牙才會開</li>
          <li>名稱不一定有 JBL：可以用「重新搜尋」比較 DSP 開關前後多出來的那一台</li></ul></div>` : `<div class="bletips"><div class="bt-h">找不到 DSP 的話</div><ul>
          <li><b>微信小程式要完全關掉</b>：從「最近使用的 App」把微信滑掉。DSP 被連著的時候不會被搜尋到</li>
          <li>手機的<b>定位（GPS）要打開</b>，很多手機沒開定位就搜尋不到藍牙</li>
          <li>車子要通電（ACC），DSP 的藍牙才會開</li>
          <li>手機「設定 → 藍牙」看到的「DSP PLAY」是放音樂用的，不用在那裡連；這裡要找的是「DSP_Play(BLE)」</li></ul></div>`;
      const draw = (msg) => {
        const el = $('bleList'); if (!el) return;
        const list = [...found.values()].sort((a, b) => (hot(b.name) ? 1 : 0) - (hot(a.name) ? 1 : 0) || (b.connected ? 1 : 0) - (a.connected ? 1 : 0) || b.rssi - a.rssi);
        el.innerHTML = (list.length ? list.map(d => `<button class="bpdev ${hot(d.name) ? 'hot' : ''}" data-a="${A().esc(d.address)}"><b>${A().esc(d.name || '（沒有名稱）')}</b><span>${d.connected ? '已跟手機連著' : d.rssi ? d.rssi + ' dBm' : '配對過'}</span></button>`).join('') : `<div class="note">${msg || '搜尋中…'}</div>`) + (msg && !list.some(d => hot(d.name)) ? tips : '');
        el.querySelectorAll('.bpdev').forEach(b => b.onclick = () => finish(b.dataset.a));
      };
      ev.onScan = (json) => { try { JSON.parse(json).forEach(d => found.set(d.address, d)); } catch {} draw(); };
      ev.onScanError = (code) => draw(`搜尋失敗（代碼 ${code}）：請關掉再打開手機藍牙後重試`);
      const start = () => {
        clearInterval(auto); clearTimeout(timer); found.clear(); draw();
        const issue = B.scanIssue ? B.scanIssue() : '';
        if (issue === 'bt') { draw('手機的藍牙沒有打開'); B.startScan(); return; }
        if (issue === 'perm') { draw('還沒允許「附近的裝置」權限，請在跳出的視窗按允許，再按「重新搜尋」'); B.requestPermissions(); return; }
        if (issue === 'location') draw('手機的定位（GPS）沒有打開，可能會搜尋不到。建議先按「打開定位設定」');
        else if (issue) { draw(issue); return; }
        B.startScan();
        // 搜尋 2.5 秒後，如果剛好只有一台名稱是 DSP 開頭的，就自動連線
        auto = setInterval(() => { if (done) return clearInterval(auto); const dsp = [...found.values()].filter(d => hot(d.name)); if (dsp.length === 1) finish(dsp[0].address); }, 2500);
        timer = setTimeout(() => { if (!done && ![...found.values()].some(d => hot(d.name))) draw(found.size ? (BR.isJbl ? '附近有藍牙裝置，但沒有名稱含 JBL / DSP 的：可以直接點選看看' : '附近有藍牙裝置，但沒有名稱含 DSP 的') : '找不到藍牙裝置'); }, 12000);
      };
      A().modal(`📶 搜尋 ${A().esc(BR.info.name)} 的藍牙`, `<p class="note">${BR.isJbl ? '找名稱有 JBL 或 DSP 的裝置' : '要找的是「DSP_Play(BLE)」'}，找到一台就會自動連線。</p><div class="bplist" id="bleList"></div>`,
        [['重新搜尋', () => { start(); return true; }], ['打開定位設定', () => { B.openLocationSettings && B.openLocationSettings(); return true; }], ['取消', () => finish(null)]]);
      start();
    });
  }
  async function readAll() {
    st.reading = true; updStatus();
    const info = await P.readInfo();
    S.devName = info.name || S.devName;
    if (info.sys) { const b = info.sys.split(' ').map(h => parseInt(h, 16)); S.sys = { hex: info.sys, input: b[0], master: b[2] - 60 }; }
    if (info.preset && P.curSlot) S.slot = P.curSlot;
    let n = 0;
    for (let i = 0; i < S.ch.length; i++) {
      st.msg = `讀取 CH${i + 1}…`; updStatus();
      const t = await P.readChannel(i);
      if (t) { Object.assign(S.ch[i], { eq: t.eq, xo: t.xo, on: t.on, pol: t.pol, vol: t.vol, delay: t.delay, raw: t.raw }); n++; }
    }
    if (P.readGate) { try { const g = await P.readGate(); if (g != null) S.gate = g; } catch {} }
    if (P.masterVol && P.masterVol() != null) S.sys = Object.assign(S.sys || { hex: null, input: 0 }, { master: P.masterVol() });
    S.readAt = Date.now(); st.reading = false; st.msg = n === S.ch.length ? '' : `只讀到 ${n} / ${S.ch.length} 個聲道`;
    save(); if (root && !root.hidden) render();
    return n;
  }
  // 聯調：同一組的聲道一起調整（跟原廠軟體一樣，只在電腦這邊同步，DSP 不會記住）
  const LINKWHAT = [['eq', 'EQ'], ['xo', '分頻'], ['vol', '音量'], ['pol', '相位'], ['on', '開／靜音']];
  const groupOf = (i) => (S.groups || []).find(g => g.includes(i)) || null;
  const targets = (kind = 'eq') => { const g = groupOf(S.sel); return S.link && g && S.linkWhat[kind] ? [S.sel, ...g.filter(i => i !== S.sel)] : [S.sel]; };
  const GCOL = ['#e8a33d', '#5fa8e8', '#6fd39a', '#c88be8', '#e87d7d'];
  const gColor = (i) => { const k = (S.groups || []).findIndex(g => g.includes(i)); return k < 0 ? null : GCOL[k % GCOL.length]; };
  function linkDialog(onDone) {
    const sel = new Set();
    const draw = () => {
      $('mBody').innerHTML = `<p class="note">同一組的聲道會一起調整：在 CH1 調 EQ，CH2 也會跟著改。跟原廠的「聯調」一樣，只在電腦端同步，DSP 本身不會記住哪些聲道是一組。</p>
        <div class="lkgroups">${(S.groups || []).length ? S.groups.map((g, k) => `<div class="lkg" style="border-color:${GCOL[k % GCOL.length]}"><b style="color:${GCOL[k % GCOL.length]}">🔗 第 ${k + 1} 組</b> ${g.map(i => `CH${i + 1} ${A().esc(S.ch[i].name)}`).join(' ＋ ')}<div class="spacer"></div><button class="sbtn" data-del="${k}">✕ 解除</button></div>`).join('') : '<p class="note">還沒有任何聯調組。</p>'}</div>
        <div class="wcard"><b>新增一組</b><p class="note">勾選要一起調整的聲道（2 個以上），按「建立」。</p>
          <div class="lkpick">${S.ch.map((c, i) => `<label class="${groupOf(i) ? 'dim' : ''}"><input type="checkbox" data-i="${i}" ${sel.has(i) ? 'checked' : ''} ${groupOf(i) ? 'disabled' : ''}> CH${i + 1}</label>`).join('')}</div>
          <button class="btn sm" id="lkAdd" ${sel.size >= 2 ? '' : 'disabled'}>建立</button></div>
        <div class="wcard"><b>快速設定</b><div class="mrow"><button class="btn sm ghost" id="lkPairs">1＋2、3＋4、5＋6…</button><button class="btn sm ghost" id="lkRoles">依喇叭設定自動配對</button><button class="btn sm ghost" id="lkNone">全部解除</button></div></div>
        <div class="wcard"><b>聯調時要同步的項目</b><div class="mrow">${LINKWHAT.map(([k, t]) => `<label class="chk"><input type="checkbox" data-w="${k}" ${S.linkWhat[k] ? 'checked' : ''}> ${t}</label>`).join('')}</div>
          <p class="note">延遲<b>不會</b>同步：左右喇叭離你的距離不同，延遲本來就要不一樣。相位和靜音預設也不同步，方便單獨檢查某一邊。</p></div>`;
      $('mBody').querySelectorAll('[data-del]').forEach(b => b.onclick = () => { S.groups.splice(+b.dataset.del, 1); S.groupsCustom = true; save(); draw(); });
      $('mBody').querySelectorAll('.lkpick input').forEach(x => x.onchange = () => { x.checked ? sel.add(+x.dataset.i) : sel.delete(+x.dataset.i); draw(); });
      $('mBody').querySelectorAll('[data-w]').forEach(x => x.onchange = () => { S.linkWhat[x.dataset.w] = x.checked; save(); });
      $('lkAdd').onclick = () => { const g = [...sel].sort((a, b) => a - b); sel.clear(); addGroup(g, draw); };
      $('lkPairs').onclick = () => { S.groups = [[0, 1], [2, 3], [4, 5], [6, 7], [8, 9]]; S.groupsCustom = true; save(); draw(); };
      $('lkRoles').onclick = () => { const g = groupsFromRoles(); if (!g.length) return A().toast('請先在「DSP 調音精靈」設定每個聲道的喇叭', true); S.groups = g; S.groupsCustom = true; save(); draw(); A().toast(`已建立 ${g.length} 組`); };
      $('lkNone').onclick = () => { S.groups = []; S.groupsCustom = true; save(); draw(); };
    };
    A().modal('🔗 聯調設定', '', [['完成', () => { S.link = (S.groups || []).length > 0 && S.link; save(); render(); if (typeof onDone === 'function') onDone(); }]]);
    draw();
  }
  // 依喇叭設定配對：同類型、同前後的左右聲道一組；超低音全部一組
  function groupsFromRoles() {
    const by = {};
    S.ch.forEach((c, i) => { const r = c.role || {}; if (!r.type || r.type === 'none') return; const k = r.type === 'sub' ? 'sub' : r.type + (/後/.test(r.pos) ? 'R' : 'F'); (by[k] = by[k] || []).push(i); });
    return Object.values(by).filter(g => g.length >= 2);
  }
  function differs(a, b) {
    const A1 = S.ch[a], B1 = S.ch[b];
    return (S.linkWhat.eq && JSON.stringify(A1.eq) !== JSON.stringify(B1.eq)) || (S.linkWhat.xo && JSON.stringify(A1.xo) !== JSON.stringify(B1.xo)) || (S.linkWhat.vol && A1.vol !== B1.vol) || (S.linkWhat.pol && A1.pol !== B1.pol);
  }
  async function copyLinked(from, to) {
    const a = S.ch[from];
    for (const i of to) {
      const c = S.ch[i];
      if (S.linkWhat.eq) c.eq = JSON.parse(JSON.stringify(a.eq));
      if (S.linkWhat.xo) c.xo = { ...a.xo };
      if (S.linkWhat.vol) c.vol = a.vol;
      if (S.linkWhat.pol) c.pol = a.pol;
      if (P.connected()) { st.msg = `複製到 CH${i + 1}…`; updStatus(); await sendChannelAll(i); }
    }
    st.msg = ''; save(); render();
  }
  function addGroup(g, after) {
    if (g.length < 2) return;
    S.groups = (S.groups || []).filter(x => !x.some(i => g.includes(i))); S.groups.push(g); S.groups.sort((a, b) => a[0] - b[0]); S.groupsCustom = true; S.link = true; save();
    const diff = g.slice(1).some(i => differs(g[0], i));
    if (!diff) { if (after) after(); return; }
    // 設定不一樣：問要以哪一個為準（用另一個對話框，完成後回到聯調設定）
    const body = $('mBody').innerHTML;
    $('mBody').innerHTML = `<div class="askcard"><b>${g.map(i => 'CH' + (i + 1)).join('、')} 目前的設定不一樣</b><p class="note">聯調之後一起調整，要先把哪一個聲道的設定（${LINKWHAT.filter(([k]) => S.linkWhat[k]).map(x => x[1]).join('、')}）複製給其他聲道？</p>
      <div class="mrow">${g.map(i => `<button class="btn sm" data-from="${i}">以 CH${i + 1} 為準</button>`).join('')}<button class="btn sm ghost" id="lkKeep">保持各自的設定</button></div>
      <p class="note">選「保持各自的設定」的話，之後調整某一段時，才會把那一段改成一樣。</p></div>`;
    $('mBody').querySelectorAll('[data-from]').forEach(b => b.onclick = async () => { const f = +b.dataset.from; $('mBody').innerHTML = '<p>複製中…</p>'; await copyLinked(f, g.filter(i => i !== f)); after ? after() : ($('mBody').innerHTML = body); });
    $('lkKeep').onclick = () => after ? after() : ($('mBody').innerHTML = body);
  }
  const sendBand = (ci, bi) => P.writeBand(ci, bi, S.ch[ci].eq[bi]);
  const sendXo = (ci) => { if (P.normXo) S.ch[ci].xo = P.normXo(S.ch[ci].xo); return P.writeXo(ci, S.ch[ci].xo); };
  const sendChan = (ci) => P.writeChan(ci, solo != null && solo !== ci ? { ...S.ch[ci], on: false } : S.ch[ci]);
  async function sendChannelAll(ci) { for (let b = 0; b < 31; b++) await sendBand(ci, b); await sendXo(ci); await sendChan(ci); }
  async function setSolo(ci) { // 獨奏＝其他聲道暫時靜音（DSP 裡記住的開關不會被改掉）
    const prev = solo; solo = ci;
    for (let j = 0; j < S.ch.length; j++) if (j !== ci || prev != null) await sendChan(j);
    renderChList(); updStatus();
  }
  async function clearSolo() { if (solo == null) return; solo = null; for (let j = 0; j < S.ch.length; j++) await sendChan(j); renderChList(); updStatus(); }

  // ---------- 曲線 ----------
  function bandResp(e, f) { const type = ['PK', 'LSC', 'HSC'][e.t] || 'PK'; return A().D.response([{ type, freq: e.f, gain: e.g, q: e.t ? 0.707 : qOf(e.qi) }], f); }
  function xoResp(x, f) {
    const lp = (fc, n, t, fr) => { const r = fr / fc; if (t === 0) return 2 * (-10 * Math.log10(1 + Math.pow(r, n))); if (t === 1) return -10 * Math.log10(1 + Math.pow(r * 0.78, 2 * n)); return -10 * Math.log10(1 + Math.pow(r, 2 * n)); };
    let db = 0; if (x.hf > 20) db += lp(1 / x.hf, x.hs + 1, x.ht, 1 / f); if (x.lf < 20000) db += lp(x.lf, x.ls + 1, x.lt, f); return db;
  }
  const chResp = (c, f) => c.eq.reduce((s, e) => s + bandResp(e, f), 0) + xoResp(c.xo, f) + c.vol;
  function fitFrom(list, qi = 28) {
    const D = A().D, tv = FREQS.map(f => D.response(list, f)), q = qOf(qi);
    let g = tv.slice();
    const model = (gs, f) => D.response(FREQS.map((fc, j) => ({ type: 'PK', freq: fc, gain: gs[j], q })), f);
    for (let it = 0; it < 40; it++) for (let i = 0; i < 31; i++) g[i] = Math.max(-20, Math.min(20, g[i] + 0.6 * (tv[i] - model(g, FREQS[i]))));
    return g.map(v => Math.round(v * 10) / 10);
  }

  // ---------- 介面 ----------
  let root;
  function open() {
    if (!root) {
      root = document.createElement('div'); root.className = 'wiz'; root.hidden = true;
      root.innerHTML = `<div class="wbox cdsp"><div class="whead"><b>🔌 車用 DSP</b><button class="brandchip" id="cdBrand" title="切換 DSP 品牌">${A().esc(BR.info.name)} ▾</button><span class="wsub" id="cdDev"></span>
          <span class="status" id="cdStat"><span class="dot"></span><span class="txt">未連線</span></span>
          <button class="btn sm primary" id="cdConn">連線 DSP</button><button class="btn sm ghost" id="cdRead" title="重新讀取 DSP 目前的設定">↻ 讀取</button>
          <div class="spacer"></div>
          <button class="btn sm primary" id="cdWiz">🧭 DSP 調音精靈</button>
          <button class="btn sm" id="cdSave">💾 儲存到 DSP</button>
          <button class="btn sm ghost" id="cdOther" title="讓 Capy 支援其他品牌的 DSP（例如 JBL）">🔍 其他品牌 DSP</button><button class="btn sm ghost" id="cdBt" title="確認 DSP 的藍牙能不能調音（手機版準備）">📶 藍牙探測</button><button class="btn sm ghost" id="cdDiag">🧪 診斷</button>
          <button class="btn sm ghost" id="cdLogBtn">紀錄</button>
          <button class="btn sm ghost" id="cdClose">關閉 ✕</button></div>
        <div class="solobar" id="cdSolo" hidden></div>
        <div class="cdmain">
          <nav id="cdCh"></nav>
          <section class="cdcenter">
            <div class="cdbar"><b id="cdTitle"></b><button class="btn sm ghost" id="cdLink" title="同一組的聲道一起調整">🔗 聯調</button><button class="sbtn" id="cdLinkSet" title="設定哪些聲道一組">⚙</button>
              <label class="chk"><input type="checkbox" id="cdLive"> 調整時即時送出</label><div class="spacer"></div><span class="note" id="cdMsg"></span></div>
            <canvas id="cdCv"></canvas>
            <div class="geq" id="cdGeq"></div>
            <div class="cdband" id="cdBand"></div>
          </section>
          <aside class="cdside">
            <h3>聲道</h3><div id="cdChan"></div>
            <h3 class="mt">分頻（高通 / 低通）</h3><div id="cdXo"></div>
            <h3 class="mt">系統</h3><div id="cdSys"></div>
            <h3 class="mt">🎨 聲音風格</h3><div id="cdStyle"></div>
            <h3 class="mt">音效</h3><div class="slots" id="cdSlots"></div>

            <button class="btn sm ghost wide" id="cdZero">這個聲道 EQ 歸零</button>
            <h3 class="mt">手動送出</h3>
            <button class="btn sm wide" id="cdSendCh">送出這個聲道全部設定</button>
            <button class="btn sm wide" id="cdSendAll">送出全部聲道</button>
            <h3 class="mt">檔案</h3>
            <button class="btn sm ghost wide" id="cdImp">匯入原廠設定檔（.dsps）</button>
            <button class="btn sm ghost wide" id="cdExp">匯出原廠設定檔（.dsps）</button>
            <input type="file" id="cdFile" accept=".dsps" hidden>
          </aside>
        </div>
        <pre class="out cdlog" id="cdLog" hidden></pre></div>`;
      document.body.appendChild(root);
      $('cdClose').onclick = async () => { await clearSolo(); root.hidden = true; };
      $('cdBrand').onclick = brandDialog;
      if (!P.caps.diag) ['cdOther', 'cdBt', 'cdDiag'].forEach(id => { $(id).hidden = true; });
      if (!P.caps.files) ['cdImp', 'cdExp'].forEach(id => { $(id).hidden = true; }), $('cdImp').previousElementSibling.hidden = true;
      $('cdConn').onclick = async () => { if (P.connected()) { await clearSolo(); await P.disconnect(); updStatus(); } else safety(() => connect()); };
      $('cdRead').onclick = async () => { if (!P.connected()) return A().toast('請先連線', true); await readAll(); A().toast('已重新讀取'); };
      $('cdWiz').onclick = () => window.CapyDspWizard && window.CapyDspWizard.open();
      $('cdDiag').onclick = () => window.CapyDiag && window.CapyDiag.open();
      $('cdOther').onclick = () => window.CapyOtherDsp && window.CapyOtherDsp.open();
      $('cdBt').onclick = async () => { if (P.connected()) { await clearSolo(); await P.disconnect(); updStatus(); } window.CapyBtProbe && window.CapyBtProbe.open(); };
      $('cdSave').onclick = () => saveDialog();
      $('cdLive').onchange = () => { S.live = $('cdLive').checked; save(); };
      $('cdLink').onclick = () => { if (!(S.groups || []).length) return linkDialog(); S.link = !S.link; save(); render(); };
      $('cdLinkSet').onclick = () => linkDialog();
      $('cdLogBtn').onclick = () => { const el = $('cdLog'); el.hidden = !el.hidden; el.textContent = P.log.slice(-300).map(logLine).join('\n'); el.scrollTop = 1e9; $('cdLogBtn').classList.toggle('on', !el.hidden); $('cdLogBtn').textContent = el.hidden ? '紀錄' : '關閉紀錄'; };

      $('cdZero').onclick = async () => { for (const ci of targets()) { S.ch[ci].eq.forEach((e, i) => { e.f = FREQS[i]; e.g = 0; e.qi = 14; e.t = 0; }); if (S.live) for (let b = 0; b < 31; b++) await sendBand(ci, b); } save(); render(); };
      $('cdSendCh').onclick = () => safety(async () => { await sendChannelAll(S.sel); A().toast('已送出'); });
      $('cdSendAll').onclick = () => safety(async () => { for (let i = 0; i < S.ch.length; i++) { st.msg = `送出 CH${i + 1}…`; updStatus(); await sendChannelAll(i); } st.msg = ''; updStatus(); A().toast('全部送出完成'); });
      $('cdImp').onclick = () => $('cdFile').click();
      $('cdFile').onchange = importDsps;
      $('cdExp').onclick = exportDsps;
      const cv = $('cdCv'); let drag = false;
      const pick = (e) => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, r }; };
      cv.onmousedown = (e) => { const p = pick(e); const fx = (f) => 40 + Math.log10(f / 20) / 3 * (p.r.width - 50); let best = 0, bd = 1e9; S.ch[S.sel].eq.forEach((b, i) => { const d = Math.abs(fx(b.f) - p.x); if (d < bd) { bd = d; best = i; } }); S.band = best; drag = true; render(); };
      window.addEventListener('mousemove', (e) => { if (!drag || root.hidden) return; const p = pick(e); const g = Math.round(((1 - (p.y - 10) / (p.r.height - 30)) * 40 - 20) * 2) / 2; setGain(S.band, Math.max(-P.EQMAX, Math.min(P.EQMAX, g))); });
      window.addEventListener('mouseup', async () => { if (drag) { drag = false; if (S.live) for (const ci of targets()) await sendBand(ci, S.band); } });
    }
    root.hidden = false; render();
  }
  function safety(fn) {
    if (S.ackSafety) return fn();
    A().modal('第一次連線之前', `<ol style="line-height:1.9;padding-left:20px">
      <li><b>車上音量先轉小。</b></li>
      <li>先關掉原廠調音軟體（同一時間只能一個程式連線）。</li>
      <li>連線後 Capy EQ 會先<b>讀取 DSP 目前的設定</b>，不會覆蓋任何東西。</li>
      <li>建議連線後先按「匯出原廠設定檔」備份一份。</li></ol>`,
      [['我知道了，繼續', () => { S.ackSafety = true; save(); fn(); }], ['取消']]);
  }
  async function applyFit(list, msg) {
    const g = fitFrom(list);
    for (const ci of targets()) { S.ch[ci].eq.forEach((e, i) => { e.g = g[i]; e.qi = 28; e.t = 0; e.f = FREQS[i]; }); if (S.live) for (let b = 0; b < 31; b++) await sendBand(ci, b); }
    save(); render(); A().toast(msg + (S.live ? '，已送出' : '（還沒送出）'));
  }
  function setGain(bi, g) { targets().forEach(ci => { S.ch[ci].eq[bi].g = g; }); save(); drawCurve(); renderGeq(); renderBand(); }
  async function changedEq(bi) { save(); render(); if (S.live && bi != null) for (const ci of targets()) await sendBand(ci, bi); }
  let chanTimer;
  function changedChan(kind) { save(); renderChList(); drawCurve(); clearTimeout(chanTimer); if (S.live) chanTimer = setTimeout(async () => { for (const ci of targets(kind)) await sendChan(ci); }, 150); }

  function updStatus() {
    const s = $('cdStat'); if (!s) return;
    const c = P.connected();
    s.className = 'status ' + (c ? 'ok' : 'bad'); s.querySelector('.txt').textContent = c ? (st.reading ? '讀取中…' : P.via === 'ble' ? 'DSP 已連線（藍牙）' : 'DSP 已連線') : '未連線';
    $('cdConn').textContent = c ? '中斷連線' : '連線 DSP';
    $('cdDev').textContent = S.devName ? `${S.devName}` + (S.readAt ? ` · 上次讀取 ${new Date(S.readAt).toLocaleTimeString('zh-TW', { hour12: false })}` : '') : (`${BR.info.name} · ${isAndroid() || !P.caps.usb ? '藍牙' : 'USB'}`);
    $('cdMsg').textContent = st.msg;
    const sb = $('cdSolo');
    if (solo != null) { sb.hidden = false; sb.innerHTML = `🔊 獨奏中：CH${solo + 1} ${S.ch[solo].name}（其他聲道暫時靜音） <button class="btn sm" id="cdUnsolo">全部恢復</button>`; $('cdUnsolo').onclick = clearSolo; }
    else sb.hidden = true;
  }
  function render() {
    $('cdLive').checked = S.live; const lg = groupOf(S.sel); $('cdLink').className = 'btn sm ' + (S.link ? 'primary' : 'ghost'); $('cdLink').textContent = S.link ? (lg ? `🔗 聯調中：${lg.map(i => 'CH' + (i + 1)).join('＋')}` : '🔗 聯調（這個聲道沒有分組）') : '🔗 聯調';
    renderChList();
    const pair = targets();
    $('cdTitle').textContent = pair.map(i => `CH${i + 1} ${S.ch[i].name}`).join('　＋　') + (pair.length > 1 ? '　🔗' : '');
    drawCurve(); renderGeq(); renderBand(); renderChan(); renderXo(); renderSys(); renderSlots(); renderStyle(); updStatus();
  }
  function renderChList() {
    const el = $('cdCh'); if (!el) return;
    const pair = targets();
    el.innerHTML = S.ch.map((c, i) => `<div class="wn ${i === S.sel ? 'on' : ''} ${pair.includes(i) && i !== S.sel ? 'pair' : ''} ${solo === i ? 'solo' : ''}" data-i="${i}" style="${gColor(i) ? `box-shadow:inset 3px 0 0 ${gColor(i)}` : ''}">
      <span>${i + 1}</span><div class="cn"><input value="${A().esc(c.name)}" data-i="${i}"><small>${c.on ? '' : '🔇 '}${c.pol ? '反相 ' : ''}${c.vol ? fmt(c.vol, 0) + 'dB ' : ''}${c.delay ? fmt(msOf(c.delay), 2) + 'ms' : ''}</small></div>
      <button class="sbtn" data-s="${i}" title="只聽這個聲道">${solo === i ? '■' : '🔊'}</button></div>`).join('');
    el.querySelectorAll('.wn').forEach(w => w.onclick = (e) => { if (e.target.tagName === 'INPUT' && +w.dataset.i === S.sel) return; if (e.target.classList.contains('sbtn')) return; S.sel = +w.dataset.i; save(); render(); });
    el.querySelectorAll('input').forEach(inp => inp.onchange = () => { S.ch[+inp.dataset.i].name = inp.value; save(); render(); });
    el.querySelectorAll('.sbtn').forEach(b => b.onclick = async (e) => { e.stopPropagation(); if (!P.connected()) return A().toast('請先連線', true); const i = +b.dataset.s; if (solo === i) await clearSolo(); else await setSolo(i); });
  }
  function renderGeq() {
    const c = S.ch[S.sel];
    $('cdGeq').innerHTML = c.eq.map((e, i) => `<div class="gb ${i === S.band ? 'on' : ''}" data-i="${i}"><span class="gv">${e.g > 0 ? '+' : ''}${fmt(e.g)}</span><input type="range" min="-20" max="20" step="0.5" value="${e.g}" data-i="${i}"><span class="gf">${e.f >= 1000 ? fmt(e.f / 1000, e.f % 1000 ? 1 : 0) + 'k' : e.f}</span></div>`).join('');
    $('cdGeq').querySelectorAll('input').forEach(el => {
      el.oninput = () => { S.band = +el.dataset.i; setGain(S.band, +el.value); };
      el.onchange = async () => { if (S.live) for (const ci of targets()) await sendBand(ci, +el.dataset.i); };
    });
    $('cdGeq').querySelectorAll('.gb').forEach(el => el.onmousedown = () => { if (S.band !== +el.dataset.i) { S.band = +el.dataset.i; renderBand(); drawCurve(); el.parentNode.querySelectorAll('.gb').forEach(x => x.classList.toggle('on', x === el)); } });
  }
  function renderBand() {
    const e = S.ch[S.sel].eq[S.band];
    $('cdBand').innerHTML = `<b>第 ${S.band + 1} 段</b>
      <label>頻率 <input type="number" id="bf" min="20" max="20000" value="${e.f}"> Hz</label>
      <label>增益 <input type="number" id="bg" min="-20" max="20" step="0.1" value="${fmt(e.g)}"> dB</label>
      <label>Q 值 <input type="number" id="bq" min="0.4" max="28" step="0.1" value="${fmt(qOf(e.qi), 2)}"></label>
      <label>類型 <select id="bt">${ETYPE.map((t, i) => `<option value="${i}" ${i === e.t ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
    const upd = (fn) => () => { targets().forEach(ci => fn(S.ch[ci].eq[S.band])); changedEq(S.band); };
    $('bf').onchange = upd(x => { x.f = Math.max(20, Math.min(20000, Math.round(+$('bf').value || x.f))); });
    $('bg').onchange = upd(x => { x.g = Math.max(-P.EQMAX, Math.min(P.EQMAX, Math.round((+$('bg').value || 0) * 10) / 10)); });
    $('bq').onchange = upd(x => { x.qi = qiOf(+$('bq').value || 4); });
    $('bt').onchange = upd(x => { x.t = +$('bt').value; });
  }
  function renderChan() {
    const c = S.ch[S.sel];
    $('cdChan').innerHTML = `<div class="chg">
      <span>聲音</span><div class="seg sm"><button id="chOn" class="${c.on ? 'on' : ''}">開</button><button id="chOff" class="${c.on ? '' : 'on'}">靜音</button></div>
      <span>相位</span><div class="seg sm"><button id="chP0" class="${c.pol ? '' : 'on'}">正相</button><button id="chP1" class="${c.pol ? 'on' : ''}">反相</button></div>
      <span>音量</span><div class="mrow"><input type="range" id="chVol" min="-30" max="0" step="1" value="${c.vol}"><b id="chVolV">${fmt(c.vol, 0)} dB</b></div>
      <span>延遲</span><div class="mrow"><input type="number" id="chDl" min="0" max="9.9" step="0.021" value="${fmt(msOf(c.delay), 3)}"><span class="note">ms ≈ ${fmt(msOf(c.delay) * 34.3, 1)} cm</span></div></div>`;
    const set = (fn, kind) => () => { targets(kind).forEach(ci => fn(S.ch[ci])); renderChan(); changedChan(kind); };
    $('chOn').onclick = set(x => { x.on = true; }, 'on'); $('chOff').onclick = set(x => { x.on = false; }, 'on');
    $('chP0').onclick = set(x => { x.pol = false; }, 'pol'); $('chP1').onclick = set(x => { x.pol = true; }, 'pol');
    $('chVol').oninput = () => { $('chVolV').textContent = $('chVol').value + ' dB'; };
    $('chVol').onchange = set(x => { x.vol = +$('chVol').value; }, 'vol');
    $('chDl').onchange = () => { const v = smpOf(Math.max(0, Math.min(9.9, +$('chDl').value || 0))); S.ch[S.sel].delay = v; renderChan(); changedChan('delay'); };
  }
  function renderXo() {
    const x = S.ch[S.sel].xo;
    const sel = (id, list, v, suf = '') => `<select id="${id}">${list.map((t, i) => `<option value="${i}" ${i === v ? 'selected' : ''}>${t}${suf}</option>`).join('')}</select>`;
    $('cdXo').innerHTML = `<div class="xog"><span>高通</span><input type="number" id="xhf" min="20" max="20000" value="${x.hf}"><span>Hz</span>${sel('xht', XTYPE, x.ht)}${sel('xhs', SLOPE, x.hs, ' dB')}</div>
      <div class="xog"><span>低通</span><input type="number" id="xlf" min="20" max="20000" value="${x.lf}"><span>Hz</span>${sel('xlt', XTYPE, x.lt)}${sel('xls', SLOPE, x.ls, ' dB')}</div>
      <button class="btn sm wide" id="xoSend">送出分頻</button>`;
    const upd = () => {
      targets('xo').forEach(ci => Object.assign(S.ch[ci].xo, { hf: Math.max(20, Math.min(20000, +$('xhf').value || 20)), ht: +$('xht').value, hs: +$('xhs').value, lf: Math.max(20, Math.min(20000, +$('xlf').value || 20000)), lt: +$('xlt').value, ls: +$('xls').value }));
      save(); drawCurve();
    };
    ['xhf', 'xht', 'xhs', 'xlf', 'xlt', 'xls'].forEach(id => $(id).onchange = upd);
    $('xoSend').onclick = () => {
      const c = S.ch[S.sel], tw = /高音/.test(c.role.type || '') && c.xo.hf < 2000;
      A().modal('送出分頻', `<p>${targets('xo').map(i => 'CH' + (i + 1)).join('、')}：高通 ${c.xo.hf} Hz（${XTYPE[c.xo.ht]} ${SLOPE[c.xo.hs]} dB）、低通 ${c.xo.lf} Hz（${XTYPE[c.xo.lt]} ${SLOPE[c.xo.ls]} dB）</p>${tw ? '<p class="note warn">⚠ 這是高音聲道，高通低於 2 kHz 很容易燒高音！</p>' : ''}`,
        [['確定送出', async () => { for (const ci of targets('xo')) await sendXo(ci); A().toast('分頻已送出'); }], ['取消']]);
    };
  }
  // 噪聲門：沒放音樂時把輸出關掉，消除嘶嘶聲；預設照 DSP 目前的設定（不會自動打開）
  function renderSys() {
    renderSys0();
    const L = P.GATE; if (!L || !$('cdSys')) return;
    const v = S.gate, known = L.some(x => x.v === v);
    $('cdSys').insertAdjacentHTML('beforeend', `<div class="gaterow"><span>噪聲門</span><div class="seg sm" id="syGate">${L.map(x => `<button data-v="${x.v}" class="${x.v === v ? 'on' : ''}">${x.n}</button>`).join('')}${v != null && !known ? `<button class="on" disabled>其他（${v}）</button>` : ''}</div></div>
      <p class="note gnote">沒放音樂時喇叭有「嘶——」聲才需要開。數字越大擋得越多：先從 1 開始，還聽得到再往上加。開太高的話，歌曲最後很小聲的尾音可能會被切掉。${v == null ? '（連線後會顯示 DSP 目前的設定）' : ''}</p>`);
    $('syGate').querySelectorAll('button[data-v]').forEach(b => b.onclick = async () => {
      if (!P.connected()) return A().toast('請先連線', true);
      const nv = +b.dataset.v; const ok = await P.writeGate(nv);
      if (ok) { S.gate = nv; save(); renderSys(); A().toast(`噪聲門：${nv === L[0].v ? '關閉' : '第 ' + L.find(x => x.v === nv).n + ' 級'}`); } else A().toast('噪聲門沒有送成功（可以按「紀錄」看原因）', true);
    });
  }
  function renderSys0() {
    const s = S.sys || { input: 0, master: -10 };
    if (!P.caps.input) {
      $('cdSys').innerHTML = `<div class="chg"><span>總音量</span><div class="mrow"><input type="range" id="syVol" min="-40" max="0" step="1" value="${s.master}"><b id="syVolV">${s.master} dB</b></div></div>`;
      $('syVol').oninput = () => { $('syVolV').textContent = $('syVol').value + ' dB'; };
      $('syVol').onchange = async () => { S.sys = Object.assign(S.sys || { hex: null, input: 0 }, { master: +$('syVol').value }); save(); if (P.connected()) await P.writeSys(null, null, S.sys.master); };
      return;
    }
    $('cdSys').innerHTML = `<div class="chg"><span>輸入源</span><select id="syIn">${INPUTS.map((t, i) => `<option value="${i}" ${i === s.input ? 'selected' : ''}>${t}</option>`).join('')}${s.input > 1 ? `<option value="${s.input}" selected>其他（${s.input}）</option>` : ''}</select>
      <span>總音量</span><div class="mrow"><input type="range" id="syVol" min="-40" max="0" step="1" value="${s.master}"><b id="syVolV">${s.master} dB</b></div></div>`;
    $('syVol').oninput = () => { $('syVolV').textContent = $('syVol').value + ' dB'; };
    const send = async () => { S.sys = Object.assign(S.sys || { hex: null }, { input: +$('syIn').value, master: +$('syVol').value }); save(); if (P.connected()) await P.writeSys(S.sys.hex, S.sys.input, S.sys.master); };
    $('syIn').onchange = send; $('syVol').onchange = send;
  }
  // 聲音風格：隨時切換，校正結果不會被蓋掉
  let styleBusy = false;
  function renderStyle() {
    const WZ = window.CapyDspWizard; if (!WZ || !$('cdStyle')) return;
    const W = WZ._W(), cur = (W.style && W.styleOn) ? W.style : null, sel = W._pick || (cur ? cur.id : 'ref'), amt = W._amt ?? (cur ? cur.amt : 100);
    const base = WZ.baseInfo();
    $('cdStyle').innerHTML = `<div class="stylechips">${Object.entries(WZ.STYLES).map(([k, st]) => `<button class="chip ${k === sel ? 'on' : ''} ${cur && cur.id === k ? 'cur' : ''}" data-k="${k}" title="${A().esc(st.d || '')}">${A().esc(({ ref: '車用參考', dynaudio: 'Dynaudio', bw: 'B&W', kef: 'KEF', gothenburg: '哥德堡音樂廳', soft: '柔鬆蓬', vocal: '人聲飽滿', custom: 'Capy EQ 曲線' })[k] || st.n)}</button>`).join('')}</div>
      ${sel === 'soft' ? `<label class="chk softxo"><input type="checkbox" id="cdSoftXo" ${W.softXo !== false ? 'checked' : ''}> 分頻也改柔（超低音、門板改 12 dB 貝塞爾，低頻更蓬；換別的風格自動恢復）</label>` : ''}
      <div class="mrow"><span class="note">強度</span><input type="range" id="cdAmt" min="0" max="150" step="10" value="${amt}" style="flex:1"><b id="cdAmtV">${amt}%</b></div>
      <button class="btn sm primary wide" id="cdStyGo" ${styleBusy ? 'disabled' : ''}>${styleBusy ? '送出中…' : '套用風格'}</button>
      <p class="note" id="cdStyMsg">${cur ? `目前：${A().esc(WZ.STYLES[cur.id].n)} ${cur.amt}%${W.xoSoftOn ? '（分頻已改柔）' : ''}` : '還沒套用風格'}<br>${base === 'calib' ? '✅ 基底：精靈的校正結果（換風格不會蓋掉校正）' : base === 'snapshot' ? '基底：套風格前的 EQ（換風格、再套一次都不會疊加）' : '第一次套用時，會保留目前的 EQ 當基底'}</p>
      <button class="btn sm ghost wide" id="cdStySave">把這個聲音存到一組音效…</button>
      <button class="btn sm ghost wide" id="cdQuickEq" title="延遲、極性、音量不動，用麥克風重新量測並修正 EQ">🎯 只重修 EQ（目標：${A().esc((WZ.TARGETS[W.tgt] || WZ.TARGETS.car).n)}）</button>
      <button class="btn sm danger wide" id="cdEqZero">⟲ 全聲道 EQ 歸零</button>
      <details class="adv"><summary>進階</summary>
        <button class="btn sm ghost wide" id="cdBaseNow">把目前的 EQ 設為新的基底</button>
        <button class="btn sm ghost wide" id="cdFitHome">只把 Capy EQ 曲線直接寫入這個聲道（會覆蓋）</button></details>`;
    $('cdStyle').querySelectorAll('[data-k]').forEach(b => b.onclick = () => { W._pick = b.dataset.k; renderStyle(); });
    if ($('cdSoftXo')) $('cdSoftXo').onchange = () => { W.softXo = $('cdSoftXo').checked; WZ.persist(); };
    $('cdAmt').oninput = () => { $('cdAmtV').textContent = $('cdAmt').value + '%'; W._amt = +$('cdAmt').value; };
    $('cdStyGo').onclick = async () => {
      if (!P.connected()) return A().toast('請先連線', true);
      await clearSolo(); styleBusy = true; renderStyle();
      try { const id = W._pick || sel, a = W._amt ?? amt; const n = await WZ.applyStyle(id, a, (t) => { const el = $('cdStyMsg'); if (el) el.textContent = t; }); if (n < 0) return; delete W._pick; delete W._amt; A().toast(`已套用「${WZ.STYLES[id].n}」${a}%（${n} 段 EQ）${W.xoSoftOn ? '，分頻已改柔。建議跑一次精靈的「驗證」確認超低音銜接' : ''}`); }
      finally { styleBusy = false; render(); }
    };
    $('cdQuickEq').onclick = async () => {
      if (!P.connected()) return A().toast('請先連線', true);
      await clearSolo(); styleBusy = true; renderStyle();
      try { await WZ.quickEq((t) => { const el = $('cdStyMsg'); if (el) el.textContent = t; }); } finally { styleBusy = false; render(); }
    };
    $('cdStySave').onclick = () => { if (!P.connected()) return A().toast('請先連線', true); window.CapyDspPresets.open({ pick: true, default: S.slot, onPick: (n) => { const m = window.CapyDspPresets._meta(); if (cur && !(m[n] && m[n].name && !/^音效 \d$/.test(m[n].name))) m[n] = Object.assign(m[n] || {}, { name: WZ.STYLES[cur.id].n.split('・').pop().replace(/（.*?）/, '').slice(0, 12) }); return window.CapyDspPresets.saveTo(n, cur ? `風格：${WZ.STYLES[cur.id].n} ${cur.amt}%` : ''); } }); };
    $('cdBaseNow').onclick = () => A().modal('設為新的基底', '<p>把每個聲道現在的 EQ 記下來當基底（Capy 加上去的風格會先扣掉），之後換風格都以這個為準。</p><p class="note">跑過精靈的自動校正也會改用這個基底；再跑一次精靈套用就會換回校正結果。</p>', [['確定', () => { WZ.setBaseFromCurrent(); renderStyle(); A().toast('已設為基底'); }], ['取消']]);
    $('cdEqZero').onclick = () => { if (!P.connected()) return A().toast('請先連線', true); A().modal('全聲道 EQ 歸零', `<p>把 ${S.ch.length} 個聲道的 31 段 EQ 全部改成 0 dB，並取消目前的風格（哥德堡的後門延遲、柔鬆蓬的分頻會恢復）。</p><p class="note">延遲、音量、相位、一般的分頻不會動。只改 DSP 目前的聲音，要保留請再按「儲存到 DSP」。</p>`, [['歸零', async () => { await clearSolo(); styleBusy = true; renderStyle(); try { const n = await WZ.resetAllEq((t) => { const el = $('cdStyMsg'); if (el) el.textContent = t; }); A().toast(`已歸零（送出 ${n} 段）`); } finally { styleBusy = false; render(); } }], ['取消']]); };
    $('cdFitHome').onclick = () => applyFit(A().effective().filter(b => !b.ch || b.ch === 'A'), '已把 Capy EQ 的曲線寫入');
  }
  function renderSlots() {
    const PR = window.CapyDspPresets, nm = (n) => PR ? PR.nameOf(n) : `音效 ${n}`;
    $('cdSlots').innerHTML = P.SLOTS.map(n => `<button class="btn sm ${S.slot === n ? 'primary' : 'ghost'}" data-n="${n}" title="${A().esc(nm(n))}">${n}. ${A().esc(nm(n)).slice(0, 6)}</button>`).join('')
      + `<button class="btn sm wide" id="cdPm" style="grid-column:1/-1">🎚 管理 ${P.SLOTS.length} 組音效（切換・存入${P.caps.peek ? '・複製・比較' : ''}）</button>`;
    $('cdSlots').querySelectorAll('button[data-n]').forEach(b => b.onclick = () => PR ? PR.use(+b.dataset.n) : null);
    $('cdPm').onclick = () => PR && PR.open();
  }
  // 品牌切換：每個品牌的設定分開存，切換時重新載入
  function brandDialog() {
    const cur = BR.id;
    A().modal('選擇 DSP 品牌', `<p class="note">兩台不同品牌的 DSP 各自保存設定（聲道名稱、喇叭角色、風格、音效組名稱），切換不會互相影響。</p>
      <div class="brandpick">${(BR.LIST || []).map(b => `<button class="bpdev ${b.id === cur ? 'hot' : ''}" data-b="${b.id}"><b>${A().esc(b.name)}${b.id === cur ? '　✓ 使用中' : ''}</b><span>${A().esc(b.sub)}</span></button>`).join('')}</div>`, [['取消']]);
    document.querySelectorAll('.brandpick [data-b]').forEach(b => b.onclick = async () => {
      if (b.dataset.b === cur) { $('modal').hidden = true; return; }
      try { await clearSolo(); if (P.connected()) await P.disconnect(); } catch {}
      BR.set(b.dataset.b);
    });
  }
  function saveDialog() {
    if (!P.connected()) return A().toast('請先連線', true);
    window.CapyDspPresets.open({ pick: true, default: S.slot, onPick: (n) => window.CapyDspPresets.saveTo(n) });
  }
  async function doSave(slot) {
    await clearSolo();
    const n = S.ch.length;
    st.msg = `儲存到音效 ${slot}…`; updStatus();
    let ok = await P.saveSlot(S.ch, slot);
    st.msg = `確認音效 ${slot} 有存進去…`; updStatus();
    let same = ok ? await P.verifySlot(S.ch, slot) : 0;
    // 有聲道沒存進去：只把那幾個聲道再存一次（第一次存到沒用過的音效組常常需要多一點時間）
    if (same < n) {
      st.msg = `重新儲存沒成功的聲道…`; updStatus();
      const only = P.lastBad && P.lastBad.length && P.lastBad.length < n ? P.lastBad.slice() : null;
      await P.saveSlot(S.ch, slot, only);
      same = await P.verifySlot(S.ch, slot);
      ok = Math.max(ok, same);
    }
    st.msg = ''; if (same === n) S.slot = slot; save(); render();
    const bad = (P.lastBad || []).map(i => 'CH' + (i + 1)).join('、');
    A().modal(same === n ? '儲存完成 ✅' : '儲存結果', `<p>送出 ${ok} / ${n} 個聲道，讀回比對一致 ${same} / ${n}。</p>${same === n ? '<p>熄火再發動後，打開這裡按「↻ 讀取」，確認設定還在。</p>'
      : `<p class="note warn">${bad || '部分聲道'} 沒有確認存進音效 ${slot}。可以按「再存一次」；還是不行的話按「匯出紀錄」把檔案傳給 Claude。</p>`}`,
      same === n ? [['好']] : [['再存一次', () => { doSave(slot); }], ['匯出紀錄', () => { exportLog(`save-slot${slot}`); return true; }], ['關閉']]);
    return same;
  }
  // 通訊紀錄存成檔案（手機：下載／CapyDSP；電腦：桌面）
  async function exportLog(tag) {
    const t = new Date(), p2 = (x) => String(x).padStart(2, '0');
    const name = `CapyEQ-log-${tag || 'dsp'}-${t.getFullYear()}${p2(t.getMonth() + 1)}${p2(t.getDate())}-${p2(t.getHours())}${p2(t.getMinutes())}.txt`;
    const text = `${BR.info.name} ${S.devName || ''} via=${P.via}\n` + P.log.slice(-1500).map(e => `${new Date(e.t).toISOString()} ${e.dir} ${e.note} ${e.hex}`).join('\n');
    try { const where = window.capy && window.capy.saveDesktop ? await window.capy.saveDesktop(name, text) : name; A().toast('已存：' + where); } catch (e) { A().toast('存檔失敗：' + e.message, true); }
  }
  async function importDsps() {
    const f = $('cdFile').files[0]; $('cdFile').value = ''; if (!f) return;
    try {
      const d = P.parseDsps(await f.arrayBuffer());
      d.chs.forEach((t, i) => Object.assign(S.ch[i], { eq: t.eq, xo: t.xo, on: t.on, pol: t.pol, vol: t.vol, delay: t.delay, raw: t.raw }));
      S.header = d.header; save(); render();
      A().modal('已匯入設定檔', `<p>${A().esc(f.name)}（${A().esc(d.name)}）已載入畫面。</p><p>要現在寫入 DSP 嗎？（約 20 秒）</p>`, [['寫入 DSP', async () => {
        if (!P.connected()) return A().toast('請先連線', true);
        for (let i = 0; i < S.ch.length; i++) { st.msg = `寫入 CH${i + 1}…`; updStatus(); await sendChannelAll(i); }
        st.msg = ''; updStatus(); A().toast('已寫入 DSP，記得按「儲存到 DSP」');
      }], ['先不要']]);
    } catch (e) { A().toast('匯入失敗：' + e.message, true); }
  }
  async function exportDsps() {
    const data = P.buildDsps(S.ch, S.header);
    const t = new Date(), p2 = (n) => String(n).padStart(2, '0');
    const name = `CapyEQ-${t.getFullYear()}${p2(t.getMonth() + 1)}${p2(t.getDate())}-${p2(t.getHours())}${p2(t.getMinutes())}.dsps`;
    if (window.capy && window.capy.saveBinary) { const p = await window.capy.saveBinary(name, data.buffer); if (p) A().toast('已匯出'); }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = name; a.click(); }
  }
  function drawCurve() {
    const cv = $('cdCv'), r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    if (!r.width) return;
    cv.width = r.width * dpr; cv.height = r.height * dpr;
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = r.width, H = r.height, L = 40, R = 10, T = 10, B = 20;
    const fx = (f) => L + Math.log10(f / 20) / 3 * (W - L - R), dy = (d) => T + (1 - (d + 20) / 40) * (H - T - B);
    g.font = '10px sans-serif'; g.fillStyle = '#5d636d';
    [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].forEach(f => { const x = fx(f); g.strokeStyle = '#20252d'; g.beginPath(); g.moveTo(x, T); g.lineTo(x, H - B); g.stroke(); g.textAlign = 'center'; g.fillText(f >= 1000 ? f / 1000 + 'k' : f, x, H - 6); });
    for (let d = -20; d <= 20; d += 5) { const y = dy(d); g.strokeStyle = d ? '#20252d' : '#3a414c'; g.beginPath(); g.moveTo(L, y); g.lineTo(W - R, y); g.stroke(); g.textAlign = 'right'; g.fillText(d, L - 5, y + 3); }
    const line = (fn, c, w, dash) => { g.beginPath(); for (let x = L; x <= W - R; x += 2) { const f = 20 * Math.pow(1000, (x - L) / (W - L - R)); const y = dy(Math.max(-20, Math.min(20, fn(f)))); x === L ? g.moveTo(x, y) : g.lineTo(x, y); } g.strokeStyle = c; g.lineWidth = w; g.setLineDash(dash || []); g.stroke(); g.setLineDash([]); };
    const c = S.ch[S.sel];
    line((f) => xoResp(c.xo, f), 'rgba(124,192,240,.5)', 1.5, [4, 4]);
    line((f) => chResp(c, f), c.on ? '#f3c57f' : '#666', 2.5);
    c.eq.forEach((e, i) => { const x = fx(e.f), y = dy(e.g); g.beginPath(); g.arc(x, y, i === S.band ? 6 : 3.5, 0, 7); g.fillStyle = i === S.band ? '#fff' : (e.g ? '#e8a54b' : '#4a5058'); g.fill(); });
    g.fillStyle = '#9fd0f5'; g.textAlign = 'left'; g.font = '11px sans-serif'; g.fillText('┅ 分頻', W - 60, T + 12);
    if (!c.on) { g.fillStyle = '#8a919c'; g.textAlign = 'center'; g.font = '14px sans-serif'; g.fillText('這個聲道目前靜音', W / 2, T + 30); }
  }

  document.getElementById('dspBtn').onclick = open;
  // 給一鍵診斷 / 調音精靈使用
  const _dev = { rec: P.log, onIn: [] };
  const origOn = P._onReport.bind(P);
  P._onReport = (u8) => { _dev.onIn.forEach(fn => { try { fn(u8, 0); } catch {} }); origOn(u8); };
  window.CapyCarDsp = { groupsFromRoles, linkDialog, groupOf,
    open, render, FREQS, NAMES, XTYPE, SLOPE, qOf, qiOf, msOf, smpOf, fitFrom, chResp,
    frame: (type, ch, idx, payload) => P.frame(0xB3, 0, type, ch, idx, payload), eqPayload: (e) => P.eqPayload(e), xoPayload: (x) => P.xoPayload(x),
    connect, readAll, connected: () => P.connected(), device: () => P.h,
    send: async (msg) => { if (!P.h) return false; return P._q(async () => { try { await P._send(msg); return true; } catch { return false; } }); },
    names: () => S.ch.map(c => c.name), state: () => S, save, sendChan, sendXo, sendBand, sendChannelAll, setSolo, clearSolo, doSave, exportDsps,
    soloOf: () => solo, _S: () => S, _dev,
  };
})();
