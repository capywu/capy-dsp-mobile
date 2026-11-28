// Capy EQ - 藍牙（BLE）探測
// 目的：確認 DSP 的藍牙「DSP PLAY」能不能調音、用的指令是不是跟 USB 一樣。
// 只送「讀取」指令（裝置名稱、系統狀態、CH1 設定），不會改動 DSP 的任何設定。
(function () {
  const A = () => window.CapyApp, P = () => window.CapyDspProto;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const hex = (u8) => Array.from(u8).map(b => b.toString(16).padStart(2, '0')).join(' ');
  const txt = (u8) => Array.from(u8).map(b => b >= 32 && b < 127 ? String.fromCharCode(b) : '.').join('');

  // 常見藍牙模組的服務 UUID（Web Bluetooth 只能存取事先列出的服務）
  function candidates() {
    const out = [];
    for (let u = 0xFE00; u <= 0xFFFF; u++) if (u !== 0xFFFD) out.push(u);      // 0xFFE0、0xFFF0、0xFEE7（微信）…
    for (let u = 0xAE00; u <= 0xAE3F; u++) out.push(u);                         // 傑理（JieLi）晶片
    for (let u = 0xAF00; u <= 0xAF0F; u++) out.push(u);
    for (let u = 0xA000; u <= 0xA00F; u++) out.push(u);
    out.push(0x1800, 0x1801, 0x180A, 0x180F, 0x18F0, 0x1910);
    out.push('6e400001-b5a3-f393-e0a9-e50e24dcca9e');                           // Nordic UART
    out.push('49535343-fe7d-4ae5-8fa9-9fafd205e455');                           // Microchip / ISSC
    out.push('0000fff0-0000-1000-8000-00805f9b34fb');
    out.push('00010203-0405-0607-0809-0a0b0c0d1910');                           // Telink
    out.push('0000180a-0000-1000-8000-00805f9b34fb');
    return out;
  }

  let root, R = null, devList = [], dev = null;
  const log = (t) => { R.log.push(`${new Date().toLocaleTimeString('zh-TW', { hour12: false })}  ${t}`); const el = $('bpLog'); if (el) { el.textContent = R.log.join('\n'); el.scrollTop = 1e9; } };

  function open() {
    if (!root) { root = document.createElement('div'); root.className = 'wiz'; root.hidden = true; document.body.appendChild(root); }
    root.hidden = false; view('start');
  }
  function close() { try { if (dev && dev.gatt.connected) dev.gatt.disconnect(); } catch {} if (window.capy && window.capy.bt) window.capy.bt.cancel(); root.hidden = true; }
  function frame(inner) {
    return `<div class="wbox bprobe"><div class="whead"><b>📶 藍牙探測</b><span class="wsub">確認 DSP 的藍牙能不能調音，為手機版做準備</span><div class="spacer"></div><button class="btn sm ghost" id="bpX">關閉 ✕</button></div><div class="bpbody">${inner}</div></div>`;
  }
  function view(v) {
    if (v === 'start') {
      root.innerHTML = frame(`<h2>開始前</h2>
        <div class="bigchk">
          <div><span>1</span>車子發動或 ACC 通電，DSP 有電</div>
          <div><span>2</span><b>手機的微信小程式先關掉</b>，最好把手機藍牙也暫時關閉（DSP 的調音藍牙通常一次只能連一台）</div>
          <div><span>3</span>筆電的藍牙打開。USB 線可以拔掉，也可以插著</div>
        </div>
        <p class="note">探測只會送出「讀取」指令（讀裝置名稱、系統狀態、CH1 設定），不會改動 DSP 的任何設定。全程約 1 分鐘，結果會自動存到桌面。</p>
        <button class="btn primary big" id="bpGo">▶ 開始搜尋藍牙</button>`);
      $('bpGo').onclick = start;
    } else if (v === 'pick') {
      root.innerHTML = frame(`<h2>選擇 DSP 的藍牙</h2><p class="note">正在搜尋附近的低功耗藍牙裝置…請點選 DSP（名稱可能是「DSP PLAY」或其他，名稱含 DSP 的會排在最前面）。找不到的話，等 10–20 秒讓清單更新。</p>
        <div class="bplist" id="bpList"><div class="note">搜尋中…</div></div>
        <div class="mrow"><button class="btn ghost" id="bpCancel">取消</button></div>`);
      $('bpCancel').onclick = () => { window.capy.bt.cancel(); };
      renderList();
    } else if (v === 'run') {
      root.innerHTML = frame(`<h2>探測中…</h2><div class="prog"><div id="bpProg" style="width:5%"></div></div><pre class="out" id="bpLog"></pre>`);
      $('bpLog').textContent = R.log.join('\n');
    } else if (v === 'done') {
      const ok = R.verdict === 'same', part = R.verdict === 'reply';
      root.innerHTML = frame(`<h2>${ok ? '✅ 藍牙可以調音，而且指令跟 USB 一樣' : part ? '🟡 藍牙有回應，但格式不一樣' : R.verdict === 'nochar' ? '⚪ 連上了，但沒有找到可以送指令的通道' : '⚪ 藍牙沒有回應調音指令'}</h2>
        <div class="askcard ${ok ? '' : 'bad'}"><p>${ok ? `DSP 透過藍牙回覆了「${esc(R.devName || '')}」。手機版可以直接沿用電腦版的所有功能。` : part ? '藍牙有傳回資料，需要我分析報告檔裡的內容。' : R.verdict === 'nochar' ? '可能是選錯裝置，或服務不在常見清單裡。報告檔裡有完整的服務清單，傳給 Claude 看看。' : '可能是選錯裝置、手機還連著 DSP，或藍牙用不同的格式。請確認微信小程式已關閉後再試一次；仍然不行就把報告檔傳給 Claude。'}</p></div>
        <table class="wt full"><tr><th>項目</th><th>結果</th></tr>
          <tr><td>裝置</td><td>${esc(R.device.name || '（沒有名稱）')}</td></tr>
          <tr><td>找到的服務</td><td>${R.services.length} 個：${esc(R.services.map(s => s.uuid.replace(/^0000(....)-0000-1000-8000-00805f9b34fb$/, '0x$1')).join('、'))}</td></tr>
          <tr><td>可寫入的通道</td><td>${R.services.reduce((n, s) => n + s.chars.filter(c => c.props.write || c.props.writeWithoutResponse).length, 0)} 個</td></tr>
          <tr><td>收到的回應</td><td>${R.rx.length} 筆${R.big ? `，CH1 設定 ${R.big} bytes` : ''}</td></tr>
          ${R.mtuNote ? `<tr><td>備註</td><td>${esc(R.mtuNote)}</td></tr>` : ''}</table>
        <p class="note">報告檔：${esc(R.file || '')}</p>
        <div class="mrow"><button class="btn primary" id="bpShow">打開報告所在的資料夾</button><button class="btn ghost" id="bpAgain">再試一次</button></div>
        <details class="adv"><summary>詳細紀錄</summary><pre class="out" id="bpLog">${esc(R.log.join('\n'))}</pre></details>`);
      $('bpShow').onclick = () => R.file && window.capy.showFile(R.file);
      $('bpAgain').onclick = () => view('start');
    }
    $('bpX').onclick = close;
  }
  function renderList() {
    const el = $('bpList'); if (!el) return;
    const list = devList.slice().sort((a, b) => (/dsp/i.test(b.name) ? 1 : 0) - (/dsp/i.test(a.name) ? 1 : 0) || (b.name ? 1 : 0) - (a.name ? 1 : 0));
    el.innerHTML = list.length ? list.map(d => `<button class="bpdev ${/dsp/i.test(d.name) ? 'hot' : ''}" data-id="${esc(d.id)}"><b>${esc(d.name || '（沒有名稱）')}</b><span>${esc(d.id)}</span></button>`).join('') : '<div class="note">搜尋中…</div>';
    el.querySelectorAll('.bpdev').forEach(b => b.onclick = () => { R.device = devList.find(d => d.id === b.dataset.id) || { id: b.dataset.id }; window.capy.bt.pick(b.dataset.id); });
  }

  async function start() {
    if (!navigator.bluetooth) return A().toast('這台電腦不支援藍牙（或藍牙沒開）', true);
    R = { format: 'capyeq-bt-probe-1', created: new Date().toISOString(), app: 'Capy EQ ' + (window.capy ? window.capy.version : ''), device: {}, services: [], rx: [], attempts: [], log: [], verdict: 'none' };
    devList = [];
    if (window.capy && window.capy.bt) window.capy.bt.onList((list) => { list.forEach(d => { const o = devList.find(x => x.id === d.id); if (o) { if (d.name) o.name = d.name; } else devList.push(d); }); renderList(); });
    view('pick');
    let device;
    try {
      device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: candidates() });
    } catch (e) {
      if (/cancel|chosen|NotFound/i.test(e.name + e.message)) return view('start');
      return A().toast('藍牙搜尋失敗：' + e.message, true), view('start');
    }
    dev = device; R.device = { ...R.device, name: device.name || R.device.name || '', id: device.id };
    view('run'); await run(device);
  }
  const prog = (p) => { const el = $('bpProg'); if (el) el.style.width = p + '%'; };

  async function run(device) {
    log(`裝置：${device.name || '（沒有名稱）'}  ${device.id}`);
    let server;
    try {
      log('連線中…');
      server = await Promise.race([device.gatt.connect(), sleep(20000).then(() => { throw new Error('連線逾時（20 秒）'); })]);
      log('已連線'); prog(15);
    } catch (e) { log('連線失敗：' + e.message); R.verdict = 'noconnect'; return finish(); }
    // 1. 列出服務和通道
    const chars = [];
    try {
      const svcs = await server.getPrimaryServices();
      for (const s of svcs) {
        const rec = { uuid: s.uuid, chars: [] }; R.services.push(rec);
        let cs = []; try { cs = await s.getCharacteristics(); } catch (e) { log(`服務 ${s.uuid} 讀通道失敗：${e.message}`); }
        for (const c of cs) {
          const pr = c.properties, props = { read: pr.read, write: pr.write, writeWithoutResponse: pr.writeWithoutResponse, notify: pr.notify, indicate: pr.indicate };
          const cr = { uuid: c.uuid, props }; rec.chars.push(cr); chars.push({ c, cr, svc: s.uuid });
          log(`  ${s.uuid} / ${c.uuid}  ${Object.entries(props).filter(([, v]) => v).map(([k]) => k).join(',')}`);
        }
      }
    } catch (e) { log('讀取服務失敗：' + e.message); }
    prog(30);
    // 2. 讀得到的先讀一次（裝置資訊等）
    for (const { c, cr } of chars) if (cr.props.read) { try { const v = new Uint8Array((await c.readValue()).buffer); cr.read = hex(v); cr.readText = txt(v); log(`  讀取 ${c.uuid}：${txt(v)}`); } catch (e) { cr.readErr = e.message; } }
    // 3. 訂閱所有通知
    let cur = null;
    for (const { c, cr } of chars) if (cr.props.notify || cr.props.indicate) {
      try {
        await c.startNotifications();
        c.addEventListener('characteristicvaluechanged', (ev) => { const v = new Uint8Array(ev.target.value.buffer); const r = { t: Date.now(), ch: c.uuid, hex: hex(v), txt: txt(v), attempt: cur }; R.rx.push(r); log(`  ← ${c.uuid.slice(4, 8)} ${v.length}B  ${hex(v).slice(0, 96)}`); });
        cr.subscribed = true;
      } catch (e) { cr.subErr = e.message; log(`  訂閱 ${c.uuid} 失敗：${e.message}`); }
    }
    const writable = chars.filter(x => x.cr.props.write || x.cr.props.writeWithoutResponse);
    if (!writable.length) { R.verdict = 'nochar'; log('沒有可以寫入的通道'); return finish(server); }
    // 4. 依序在每個可寫入的通道送「讀取裝置名稱」，看哪一個有回應
    const nameReq = P().frame(0xB4, 0, 4, 0x88, 0, new Uint8Array(8));
    const pad64 = (f) => { const b = new Uint8Array(Math.ceil(f.length / 64) * 64); b.set(f); return b; };
    const send = async (c, cr, data, chunk) => {
      for (let o = 0; o < data.length; o += chunk) {
        const part = data.slice(o, o + chunk);
        if (cr.props.writeWithoutResponse && c.writeValueWithoutResponse) await c.writeValueWithoutResponse(part); else await c.writeValue(part);
        await sleep(15);
      }
    };
    let hit = null, step = 0;
    const variants = [['原始封包，每次 20 bytes', (f) => f, 20], ['補滿 64 bytes，每次 20 bytes', pad64, 20], ['原始封包，一次送完', (f) => f, 244]];
    for (const { c, cr } of writable) {
      for (const [label, fx, chunk] of variants) {
        step++; prog(30 + Math.min(50, step * 6));
        const at = { ch: c.uuid, label, sent: hex(fx(nameReq)) }; R.attempts.push(at); cur = R.attempts.length - 1;
        const n0 = R.rx.length;
        log(`→ ${c.uuid.slice(4, 8)}：讀取裝置名稱（${label}）`);
        try { await send(c, cr, fx(nameReq), chunk); } catch (e) { at.err = e.message; log('  送出失敗：' + e.message); if (/244|length|size/i.test(e.message)) R.mtuNote = '一次送 244 bytes 失敗，手機版要分段送'; continue; }
        await sleep(1500);
        const got = R.rx.slice(n0); at.replies = got.length;
        const all = got.map(r => r.hex).join(' ');
        if (/a2 a2 a2 a3/.test(all) || got.some(r => /DSP/.test(r.txt))) { hit = { c, cr, fx, chunk, label }; at.match = true; break; }
        if (got.length) { at.other = true; R.verdict = 'reply'; }
      }
      if (hit) break;
    }
    // 5. 對上了：再讀系統狀態和 CH1 設定（296 bytes），確認大筆資料也收得到
    if (hit) {
      R.verdict = 'same'; R.hit = { ch: hit.c.uuid, label: hit.label };
      const nm = R.rx.filter(r => r.attempt === cur).map(r => r.txt).join('');
      R.devName = (nm.match(/DSP[\w.\-]*/) || [''])[0].replace(/\.+$/, '');
      log(`✅ 有回應！裝置名稱：${R.devName}`);
      const more = [['系統狀態（輸入源、總音量）', P().frame(0xB4, 0, 4, 0x90, 0, new Uint8Array(8))], ['CH1 的完整設定', P().frame(0xB4, 0, 3, 0, 0xAB, new Uint8Array(8))]];
      for (const [label, f] of more) {
        const at = { ch: hit.c.uuid, label, sent: hex(hit.fx(f)) }; R.attempts.push(at); cur = R.attempts.length - 1;
        const n0 = R.rx.length; log(`→ 讀取${label}`);
        try { await send(hit.c, hit.cr, hit.fx(f), hit.chunk); } catch (e) { at.err = e.message; }
        await sleep(2500);
        const got = R.rx.slice(n0); at.replies = got.length; at.bytes = got.reduce((n, r) => n + r.hex.split(' ').length, 0);
        if (/CH1/.test(label)) R.big = at.bytes;
        log(`  收到 ${got.length} 筆、共 ${at.bytes} bytes`);
      }
    }
    prog(95);
    finish(server);
  }
  async function finish(server) {
    try { if (server && server.connected) server.disconnect(); } catch {}
    const t = new Date(), p2 = (n) => String(n).padStart(2, '0');
    const name = `CapyEQ-BT-probe-${t.getFullYear()}${p2(t.getMonth() + 1)}${p2(t.getDate())}-${p2(t.getHours())}${p2(t.getMinutes())}.json`;
    try { R.file = window.capy ? await window.capy.saveDesktop(name, JSON.stringify(R, null, 1)) : name; } catch (e) { R.file = '儲存失敗：' + e.message; }
    view('done');
  }

  window.CapyBtProbe = { open, _R: () => R };
})();
