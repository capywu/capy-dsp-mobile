// Capy EQ - 車用 DSP 調音精靈
// 順序：備份 → 喇叭設定 → 分頻 → 時間校正 → 音量平衡 → 極性 → 自動 EQ → 盲聽微調 → 儲存
// 量測：筆電把測試音用 AUX 線（或藍牙）送進 DSP，筆電麥克風放在聆聽位置
(function () {
  const A = () => window.CapyApp, C = () => window.CapyCarDsp, P = () => window.CapyDspProto, M = () => window.CapyMeasure;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (n, d = 1) => (Math.round(n * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d);
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const TYPES = [
    { k: 'pass', n: '中音＋高音（被動分音）' }, { k: 'tw', n: '高音（獨立）' }, { k: 'mid', n: '中音' }, { k: 'woof', n: '中低音（門板）' },
    { k: 'full', n: '全頻（後門等）' }, { k: 'sub', n: '超低音' }, { k: 'none', n: '未使用' },
  ];
  const POS = ['前左', '前右', '後左', '後右', '中央', '超低音', '—'];
  const tName = (k) => (TYPES.find(t => t.k === k) || {}).n || '';
  const sideOf = (pos) => /左/.test(pos) ? 'L' : /右/.test(pos) ? 'R' : 'C';
  const STEPS = [['prep', '準備與備份'], ['roles', '喇叭設定'], ['xo', '分頻'], ['auto', '一鍵自動量測'], ['result', '校正結果'], ['stage', '音場定位'], ['style', '聲音風格'], ['tone', '盲聽微調'], ['done', '儲存完成']];
  const WKEY = window.CapyBrand ? window.CapyBrand.key('capyeq.dspwiz') : 'capyeq.dspwiz';
  const store = {
    get() { try { return JSON.parse(localStorage.getItem(WKEY)) || {}; } catch { return {}; } },
    set(v) { try { localStorage.setItem(WKEY, JSON.stringify(v)); } catch {} },
  };
  let W = Object.assign({ step: 0, src: 'bt', seat: 'driver', dist: {}, target: 'warm', levelRes: null, polRes: null, eqRes: null, tone: { bass: 0, voice: 0, treble: 0 }, backup: '' }, store.get());
  const persist = () => store.set(W);
  let root, origInput = null;
  const S = () => C().state();
  const used = () => S().ch.map((c, i) => ({ c, i })).filter(x => x.c.role.type && x.c.role.type !== 'none');

  function open() {
    if (!root) {
      root = document.createElement('div'); root.className = 'wiz dspwiz'; root.hidden = true;
      root.innerHTML = `<div class="wbox"><div class="whead"><b>🧭 DSP 調音精靈</b><span class="wsub">照順序做，每一步都可以回頭修改</span><div class="spacer"></div>
        <span class="note" id="dwSolo"></span><button class="btn sm ghost" id="dwClose">關閉 ✕</button></div>
        <div class="wmain"><nav id="dwNav"></nav><section id="dwBody"></section></div>
        <div class="wfoot"><button class="btn ghost" id="dwPrev">← 上一步</button><div class="spacer"></div><span class="wprog" id="dwProg"></span><button class="btn primary" id="dwNext">下一步 →</button></div></div>`;
      document.body.appendChild(root);
      $('dwClose').onclick = close;
      $('dwPrev').onclick = () => go(W.step - 1);
      $('dwNext').onclick = () => W.step === STEPS.length - 1 ? close() : go(W.step + 1);
    }
    root.hidden = false; go(W.step);
  }
  async function close() { await stopMeasure(); await C().clearSolo(); A().setMode('normal'); root.hidden = true; C().render(); }
  async function go(i) {
    i = Math.max(0, Math.min(STEPS.length - 1, i));
    await stopMeasure(); await C().clearSolo();
    W.step = i; persist();
    $('dwNav').innerHTML = STEPS.map(([k, t], n) => `<div class="wn ${n === i ? 'on' : ''} ${n < i ? 'done' : ''}" data-n="${n}"><span>${n < i ? '✓' : n + 1}</span>${t}</div>`).join('');
    $('dwNav').querySelectorAll('.wn').forEach(el => el.onclick = () => go(+el.dataset.n));
    $('dwPrev').disabled = i === 0;
    $('dwNext').textContent = i === STEPS.length - 1 ? '完成並關閉' : '下一步 →';
    $('dwProg').textContent = `${i + 1} / ${STEPS.length}`;
    const b = $('dwBody'); b.scrollTop = 0;
    ({ prep: vPrep, roles: vRoles, xo: vXo, auto: vAuto, result: vResult, stage: vStage, style: vStyle, tone: vTone, done: vDone })[STEPS[i][0]](b);
  }
  const needConn = (b) => { if (C().connected()) return false; b.innerHTML = `<h2>${STEPS[W.step][1]}</h2><div class="askcard bad"><b>DSP 還沒連線</b><p>這一步需要連上 DSP。</p><button class="btn primary" id="dwConn">連線 DSP</button></div>`; $('dwConn').onclick = async () => { await C().connect(); go(W.step); }; return true; };

  // ---------- 0. 準備與備份 ----------
  function vPrep(b) {
    b.innerHTML = `<h2>準備與備份</h2>
      <div class="bigchk">
        <div><span>1</span>車子發動或 ACC 通電，<b>音量先轉小</b>，關掉原廠調音軟體</div>
        <div><span>2</span>筆電用 USB 接 DSP 的「PC」孔</div>
        <div><span>3</span>量測用：筆電用<b>藍牙連到車機</b>（跟平常放音樂一樣），車機切到藍牙音源</div>
        <div><span>4</span>筆電放在<b>駕駛座頭部的位置</b>（麥克風朝前），量測時車內保持安靜、關冷氣風扇</div>
      </div>
      <div class="wcard"><b>測試音怎麼送進 DSP</b><div class="seg" id="dwSrc"><button data-v="bt">藍牙連車機（推薦）</button>${P().caps.input ? '<button data-v="aux">AUX 線接 DSP</button>' : ''}<button data-v="none">不量測</button></div>
        <p class="note" id="dwSrcNote"></p></div>
      <div class="wcard"><b>連線並備份目前的設定</b><p class="note">${P().caps.files ? '精靈開始前，先把 DSP 裡的 <b>6 組音效</b>全部讀出來，各存一份原廠格式（.dsps）到桌面。萬一調壞了，可以用「匯入原廠設定檔」還原。' : '精靈開始前，先把 DSP <b>目前這組音效</b>讀出來存一份備份。建議精靈的結果存到<b>另一組</b>音效，原本的就不會被蓋掉。'}</p>
        <button class="btn primary" id="dwBk">${C().connected() ? '讀取並備份' : '連線、讀取並備份'}</button> <span class="note" id="dwBkMsg">${W.backup ? '已備份：' + esc(W.backup) : ''}</span></div>`;
    const notes = { aux: '量測時精靈會自動把 DSP 的輸入切到 AUX，結束後切回原本的。筆電的音訊輸出請選「耳機」。', bt: '筆電用藍牙連到車機（跟平常放音樂一樣），車機切到藍牙音源。測試聲會走「車機 → DSP → 喇叭」，就是你平常聽音樂的路徑。量測時：①車機音量開到平常聽的大小 ②車機自己的 EQ／重低音／響度先關掉或歸零（讓 DSP 來調） ③筆電的音訊輸出要選車機的藍牙。精靈會在量測期間持續送出聽不到的訊號，讓藍牙不斷線。', none: '跳過所有麥克風量測：音量平衡、極性、EQ 會改用估算和耳朵調整。' };
    const segs = () => { $('dwSrc').querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.v === W.src)); $('dwSrcNote').textContent = notes[W.src]; };
    $('dwSrc').querySelectorAll('button').forEach(x => x.onclick = () => { W.src = x.dataset.v; persist(); segs(); }); segs();
    $('dwBk').onclick = async () => {
      $('dwBk').disabled = true; $('dwBkMsg').textContent = '讀取中…';
      if (!C().connected()) await C().connect(); else await C().readAll();
      if (!C().connected()) { $('dwBk').disabled = false; $('dwBkMsg').textContent = '連線失敗'; return; }
      $('dwBkMsg').textContent = P().caps.files ? '備份 6 組音效中…（約 10 秒）' : '備份中…';
      try { const files = await window.CapyDspPresets.backupAll('DSP備份'); W.backup = !files.length ? '備份失敗' : files.length === 1 ? `${window.AndroidBle ? '下載／CapyDSP' : '桌面'}：${files[0].split(/[\\/]/).pop()}` : `${files.length} 個檔案在桌面（${files[0].split(/[\\/]/).pop().replace(/-音效\d\.dsps$/, '')}-音效1~6）`; }
      catch (e) { W.backup = '備份失敗：' + e.message; }
      W.origSlot = S().slot; W.origCur = window.CapyDspPresets.current();
      persist(); $('dwBkMsg').textContent = '已備份：' + W.backup; $('dwBk').disabled = false;
    };
  }
  
  // ---------- 1. 喇叭設定 ----------
  function guessRoles() { // 依目前的分頻和混音猜測，使用者再試聽確認（只在讀過 DSP 之後；使用者確認過的不再更動）
    if (!S().readAt) return;
    S().ch.forEach((c, i) => {
      if (c.role.type && !c.role.guess) return;
      const x = c.xo;
      const untouched = x.hf === 20 && x.lf === 20000 && !c.delay && c.eq.every(e => !e.g);
      let type = x.lf <= 250 ? 'sub' : x.hf >= 1500 ? 'tw' : untouched && i >= 4 ? 'none' : i < 2 ? 'pass' : 'full';
      let pos = type === 'sub' ? '超低音' : ['前左', '前右', '後左', '後右'][i % 4];
      if (type === 'none') pos = '—';
      c.role = { type, pos, guess: true };
    });
    C().save();
  }
  function syncGroups(force) { // 沒有自己設定過的話，聯調配對跟著喇叭設定走
    if (S().groupsCustom && !force) return;
    S().groups = C().groupsFromRoles(); S().link = S().groups.length > 0; C().save();
  }
  function vRoles(b) {
    guessRoles(); syncGroups();
    b.innerHTML = `<h2>喇叭設定</h2><p>告訴精靈每個聲道接的是什麼喇叭。不確定就按 🔊 試聽：只有那個聲道會發聲，聽聲音從哪裡出來。</p>
      <div class="mrow presets">常見配置：<button class="chip" data-p="a">前門被動分音＋後門＋超低音</button><button class="chip" data-p="b">前門高音獨立＋中低音＋後門＋超低音</button><button class="chip" data-p="c">只有前門＋後門（沒有超低音）</button></div>
      <table class="wt full roles"><tr><th>聲道</th><th>位置</th><th>喇叭類型</th><th>目前分頻</th><th></th></tr>
      ${S().ch.map((c, i) => `<tr class="${c.role.type === 'none' ? 'dim' : ''}"><td><b>CH${i + 1}</b> <span class="note">${esc(c.name)}</span></td>
        <td><select data-i="${i}" data-k="pos">${POS.map(p => `<option ${p === c.role.pos ? 'selected' : ''}>${p}</option>`).join('')}</select></td>
        <td><select data-i="${i}" data-k="type">${TYPES.map(t => `<option value="${t.k}" ${t.k === c.role.type ? 'selected' : ''}>${t.n}</option>`).join('')}</select>${c.role.guess ? ' <span class="note">（猜的）</span>' : ''}</td>
        <td class="note">${c.xo.hf > 20 ? '高通 ' + c.xo.hf : ''} ${c.xo.lf < 20000 ? '低通 ' + c.xo.lf : ''}</td>
        <td><button class="btn sm ${C().soloOf() === i ? 'primary' : ''}" data-solo="${i}">${C().soloOf() === i ? '■ 停止' : '🔊 試聽'}</button></td></tr>`).join('')}</table>
      <p class="note">試聽時車上要有聲音（車機播音樂）。被動分音＝高音和中音共用一個聲道、喇叭附分音器。</p>
      <div class="wcard"><b>🔗 聯調配對</b> <span class="note">${S().groupsCustom ? '（你自己設定的）' : '（依上面的喇叭設定自動配對）'}</span>
        <p>${(S().groups || []).length ? S().groups.map(g => g.map(i => 'CH' + (i + 1)).join('＋')).join('、') : '沒有'}</p>
        <p class="note">在 DSP 面板開「聯調」後，同一組的左右聲道 EQ、分頻、音量會一起調整（延遲不會）。</p>
        <button class="btn sm ghost" id="dwLinkSet">自己設定配對</button>${S().groupsCustom ? ' <button class="btn sm ghost" id="dwLinkAuto">改回自動配對</button>' : ''}</div>`;
    syncGroups();
    $('dwLinkSet').onclick = () => C().linkDialog(() => vRoles(b));
    if ($('dwLinkAuto')) $('dwLinkAuto').onclick = () => { S().groupsCustom = false; syncGroups(true); vRoles(b); };
    b.querySelectorAll('select').forEach(s => s.onchange = () => { const c = S().ch[+s.dataset.i]; c.role[s.dataset.k] = s.value; c.role.guess = false; if (s.dataset.k === 'type' && s.value === 'none') c.role.pos = '—'; C().save(); vRoles(b); });
    b.querySelectorAll('[data-solo]').forEach(x => x.onclick = async () => {
      if (!C().connected()) return A().toast('請先連線', true);
      const i = +x.dataset.solo; if (C().soloOf() === i) await C().clearSolo(); else await C().setSolo(i); vRoles(b);
    });
    b.querySelectorAll('[data-p]').forEach(x => x.onclick = () => {
      const presets = {
        a: [['前左', 'pass'], ['前右', 'pass'], ['後左', 'full'], ['後右', 'full'], ['超低音', 'sub'], ['超低音', 'sub'], ['—', 'none'], ['—', 'none'], ['—', 'none'], ['—', 'none']],
        b: [['前左', 'tw'], ['前右', 'tw'], ['前左', 'woof'], ['前右', 'woof'], ['後左', 'full'], ['後右', 'full'], ['超低音', 'sub'], ['超低音', 'sub'], ['—', 'none'], ['—', 'none']],
        c: [['前左', 'pass'], ['前右', 'pass'], ['後左', 'full'], ['後右', 'full'], ['—', 'none'], ['—', 'none'], ['—', 'none'], ['—', 'none'], ['—', 'none'], ['—', 'none']],
      }[x.dataset.p];
      presets.forEach(([pos, type], i) => { S().ch[i].role = { pos, type, guess: false }; });
      C().save(); vRoles(b); A().toast('已帶入，記得按試聽確認每個聲道');
    });
  }

  // ---------- 2. 分頻 ----------
  function suggestXo(c) {
    const hasSub = used().some(u => u.c.role.type === 'sub'), hasTw = used().some(u => u.c.role.type === 'tw');
    const LR = 0, S24 = 3, S12 = 1;
    switch (c.role.type) {
      case 'tw': return { hf: 3500, ht: LR, hs: S24, lf: 20000, lt: 1, ls: S24 };
      case 'mid': return { hf: 300, ht: LR, hs: S24, lf: 3500, lt: LR, ls: S24 };
      case 'woof': return { hf: hasSub ? 70 : 40, ht: LR, hs: S24, lf: hasTw ? 3500 : 20000, lt: LR, ls: S24 };
      case 'pass': return { hf: hasSub ? 80 : 40, ht: LR, hs: S24, lf: 20000, lt: 1, ls: S24 };
      case 'full': return { hf: /後/.test(c.role.pos) ? 100 : (hasSub ? 80 : 40), ht: LR, hs: S24, lf: 20000, lt: 1, ls: S24 };
      case 'sub': return { hf: 25, ht: 2, hs: S12, lf: 80, lt: LR, ls: S24 };
      default: return null;
    }
  }
  function vXo(b) {
    if (needConn(b)) return;
    const XT = C().XTYPE, SL = C().SLOPE, f = (x) => `${x.hf > 20 ? '高通 ' + x.hf + ' Hz' : '不濾低頻'}、${x.lf < 20000 ? '低通 ' + x.lf + ' Hz' : '不濾高頻'}（${XT[x.ht]} ${SL[x.hs]}dB）`;
    const rows = used().map(({ c, i }) => ({ c, i, s: suggestXo(c) })).filter(r => r.s);
    b.innerHTML = `<h2>分頻</h2><p>依喇叭類型建議的起始值。勾選要套用的聲道，按「套用並送出」。</p>
      <table class="wt full"><tr><th></th><th>聲道</th><th>類型</th><th>目前</th><th>建議</th></tr>
      ${rows.map(r => `<tr><td><input type="checkbox" data-i="${r.i}" ${r.c.role.type === 'tw' || JSON.stringify(r.c.xo) !== JSON.stringify(r.s) ? 'checked' : ''}></td><td>CH${r.i + 1} ${esc(r.c.role.pos)}</td><td>${tName(r.c.role.type)}</td><td class="note">${f(r.c.xo)}</td><td>${f(r.s)}</td></tr>`).join('')}</table>
      <div class="wcard"><b>說明</b><ul class="wol">
        <li>被動分音的聲道只設高通，高頻交給喇叭附的分音器。</li>
        <li>高音（獨立）一律高通 3.5 kHz 保護，送出前會再確認一次。</li>
        <li>超低音 25 Hz 以下濾掉（保護單體），80 Hz 以上交給門板。</li></ul></div>
      <button class="btn primary" id="dwXoGo">套用並送出</button> <span class="note" id="dwXoMsg"></span>`;
    $('dwXoGo').onclick = async () => {
      const sel = [...b.querySelectorAll('input[type=checkbox]:checked')].map(x => +x.dataset.i);
      const tw = sel.filter(i => S().ch[i].role.type === 'tw');
      const go2 = async () => { for (const i of sel) { S().ch[i].xo = { ...suggestXo(S().ch[i]) }; $('dwXoMsg').textContent = `送出 CH${i + 1}…`; await C().sendXo(i); } C().save(); $('dwXoMsg').textContent = `已送出 ${sel.length} 個聲道`; vXo(b); };
      if (tw.length) A().modal('確認高音分頻', `<p>${tw.map(i => 'CH' + (i + 1)).join('、')} 是獨立高音，將設定高通 3.5 kHz。確認這些聲道真的是高音？</p>`, [['確認送出', go2], ['取消']]);
      else go2();
    };
  }

  // ---------- 3. 時間校正 ----------
  function vTime(b) {
    if (needConn(b)) return;
    const seats = { driver: '駕駛座', pass: '副駕駛座', front: '前座兩人', all: '全車' };
    const list = used();
    b.innerHTML = `<h2>時間校正</h2><p>用捲尺從<b>聆聽者耳朵</b>量到每支喇叭的距離（被動分音量到中音，超低音量到單體）。精靈會讓比較近的喇叭延後發聲，聲音同時到達。</p>
      <div class="seg" id="dwSeat">${Object.entries(seats).map(([k, v]) => `<button data-v="${k}">${v}</button>`).join('')}</div>
      <p class="note">${W.seat === 'driver' || W.seat === 'pass' ? '距離請從這個座位的耳朵量。' : '前座兩人／全車不做時間校正（延遲全部歸零），避免某個座位很偏。'}</p>
      <table class="wt full"><tr><th>聲道</th><th>喇叭</th><th>距離（cm）</th><th>延遲</th></tr>
      ${list.map(({ c, i }) => `<tr><td>CH${i + 1} ${esc(c.role.pos)}</td><td>${tName(c.role.type)}</td><td><input type="number" class="dist" data-i="${i}" value="${W.dist[i] ?? ''}" placeholder="例如 95" min="20" max="400"></td><td id="dl${i}" class="note"></td></tr>`).join('')}</table>
      <button class="btn primary" id="dwTimeGo">套用並送出</button> <span class="note" id="dwTimeMsg"></span>`;
    b.querySelectorAll('#dwSeat button').forEach(x => { x.classList.toggle('on', x.dataset.v === W.seat); x.onclick = () => { W.seat = x.dataset.v; persist(); vTime(b); }; });
    const calc = () => {
      const align = W.seat === 'driver' || W.seat === 'pass';
      const ds = list.map(({ i }) => W.dist[i]).filter(v => v > 0), mx = Math.max(0, ...ds);
      const out = {};
      list.forEach(({ i }) => { const d = W.dist[i]; out[i] = align && d > 0 ? Math.min(476, Math.round((mx - d) / 34.3 * 48)) : 0; const el = $('dl' + i); if (el) el.textContent = d > 0 || !align ? `${fmt(out[i] / 48, 3)} ms` : '請填距離'; });
      return out;
    };
    b.querySelectorAll('.dist').forEach(x => x.oninput = () => { W.dist[+x.dataset.i] = +x.value || null; persist(); calc(); });
    calc();
    $('dwTimeGo').onclick = async () => {
      const out = calc();
      for (const [i, smp] of Object.entries(out)) { S().ch[i].delay = smp; $('dwTimeMsg').textContent = `送出 CH${+i + 1}…`; await C().sendChan(+i); }
      C().save(); $('dwTimeMsg').textContent = '時間校正已送出。播放人聲時，聲音應該定在正前方中間。';
    };
  }

  // ---------- 量測工具 ----------
  let noiseNode = null;
  // 藍牙：量測期間一直送出極小的聲音（聽不到），藍牙就不會斷開重連，延遲才會固定
  let keepAlive = null;
  function startKeepAlive() {
    if (keepAlive || W.src !== 'bt') return;
    const ctx = A().ctx(), sr = ctx.sampleRate, b = ctx.createBuffer(1, sr, sr), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 3e-5; // 約 −90 dB
    const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; s.connect(ctx.destination); s.start();
    keepAlive = s;
  }
  function stopKeepAlive() { if (keepAlive) { try { keepAlive.stop(); } catch {} keepAlive = null; } }
  async function startMeasure() {
    if (W.src === 'none') return false;
    A().setMode('measure');
    if (W.src === 'bt' && !keepAlive) { startKeepAlive(); await sleep(1500); } // 等藍牙串流穩定
    if (W.src === 'aux' && S().sys) { origInput = S().sys.input; if (origInput !== 1) await P().writeSys(S().sys.hex, 1, S().sys.master); }
    if (!M().an) await M().openMic();
    return true;
  }
  async function stopMeasure() {
    stopNoise(); stopKeepAlive();
    if (origInput != null && S().sys) { await P().writeSys(S().sys.hex, origInput, S().sys.master); origInput = null; }
  }
  function playNoise(lo, hi, levelDb = -18) {
    stopNoise();
    const ctx = A().ctx(), sr = ctx.sampleRate, n = sr * 4, buf = ctx.createBuffer(1, n, sr), d = buf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; b0 = .99886 * b0 + w * .0555179; b1 = .99332 * b1 + w * .0750759; b2 = .969 * b2 + w * .153852; b3 = .8665 * b3 + w * .3104856; b4 = .55 * b4 + w * .5329522; b5 = -.7616 * b5 - w * .016898; d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * .5362) * 0.11; b6 = w * .115926; }
    const s = ctx.createBufferSource(); s.buffer = buf; s.loop = true;
    let last = s; const chain = (type, f) => { for (let k = 0; k < 2; k++) { const q = ctx.createBiquadFilter(); q.type = type; q.frequency.value = f; q.Q.value = 0.707; last.connect(q); last = q; } };
    if (lo > 20) chain('highpass', lo); if (hi < 20000) chain('lowpass', hi);
    const g = ctx.createGain(); g.gain.value = Math.pow(10, (levelDb + 10) / 20); last.connect(g); g.connect(ctx.destination); s.start();
    noiseNode = { s, g };
  }
  function stopNoise() { if (noiseNode) { try { noiseNode.s.stop(); } catch {} noiseNode = null; } }
  async function bandLevel(lo, hi, ms = 1500) { // 麥克風在這個頻段的平均能量（dB）
    const an = M().an, buf = new Float32Array(an.frequencyBinCount), bin = A().ctx().sampleRate / an.fftSize;
    const i0 = Math.max(1, Math.floor(lo / bin)), i1 = Math.min(buf.length - 1, Math.ceil(hi / bin));
    await sleep(500); let acc = 0, n = 0; const t0 = performance.now();
    while (performance.now() - t0 < ms) { an.getFloatFrequencyData(buf); let p = 0; for (let i = i0; i <= i1; i++) p += Math.pow(10, buf[i] / 10); acc += p; n++; await sleep(100); }
    return 10 * Math.log10(acc / Math.max(1, n) + 1e-20);
  }
  const bandOf = (t) => ({ tw: [4000, 10000], mid: [800, 3000], woof: [100, 500], pass: [500, 4000], full: [500, 4000], sub: [35, 70] })[t] || [500, 4000];
  // 只讓指定的聲道發聲（其他暫時靜音），不改 DSP 裡記住的開關
  async function only(list) {
    const S0 = S().ch;
    for (let j = 0; j < S0.length; j++) { const on = list.includes(j) && S0[j].on; await P().writeChan(j, { ...S0[j], on }); }
  }
  async function restoreAll() { for (let j = 0; j < S().ch.length; j++) await C().sendChan(j); }
  function meterCard() {
    return `<div class="wcard"><div class="mrow"><b>麥克風</b><div class="meter big"><div id="dwMeter"></div></div><span class="note" id="dwMeterTxt"></span>
      <div class="spacer"></div><span class="note">測試音大小</span><input type="range" id="dwLvl" min="-40" max="-6" step="1" value="${W.lvl ?? -18}" style="width:140px"><button class="btn sm" id="dwTest">▶ 試播</button></div>
      <p class="note">按「試播」，調整筆電音量或測試音大小，讓量表落在<b>綠色到黃色之間</b>，聽起來像一般說話音量就好。</p></div>`;
  }
  let meterTimer;
  function bindMeter() {
    clearInterval(meterTimer);
    meterTimer = setInterval(() => { const el = $('dwMeter'); if (!el) return clearInterval(meterTimer); const l = M().micLevel(); el.style.width = Math.max(0, Math.min(100, (l + 70) / 60 * 100)) + '%'; $('dwMeterTxt').textContent = isFinite(l) ? `${fmt(l, 0)} dB` : ''; }, 100);
    $('dwLvl').onchange = () => { W.lvl = +$('dwLvl').value; persist(); };
    $('dwTest').onclick = async () => { if (noiseNode) { stopNoise(); $('dwTest').textContent = '▶ 試播'; return; } if (!(await startMeasure())) return; playNoise(200, 8000, W.lvl ?? -18); $('dwTest').textContent = '■ 停止'; };
  }
  const noMeasure = (b, txt) => { b.insertAdjacentHTML('beforeend', `<div class="askcard"><b>已選擇「不量測」</b><p>${txt}</p></div>`); };

  // ---------- 4. 音量平衡 ----------
  function vLevel(b) {
    if (needConn(b)) return;
    const list = used();
    b.innerHTML = `<h2>音量平衡</h2><p>讓左右聲音一樣大、前後比例合適。精靈會讓每個聲道輪流單獨發出測試音，用麥克風量音量，再自動算出每個聲道的音量。</p>
      ${W.src !== 'none' ? meterCard() + `<button class="btn primary" id="dwLvGo">開始量測（約 ${list.length * 3} 秒）</button>` : ''}
      <div id="dwLvRes">${W.levelRes ? levelTable(W.levelRes) : ''}</div>
      <div class="wcard"><b>手動微調</b><p class="note">也可以直接在這裡調，按 🔊 只聽那個聲道。</p>
      <table class="wt full">${list.map(({ c, i }) => `<tr><td>CH${i + 1} ${esc(c.role.pos)} ${tName(c.role.type)}</td><td><input type="range" min="-20" max="0" step="1" value="${c.vol}" data-i="${i}" class="lvs"> <b id="lv${i}">${c.vol} dB</b></td><td><button class="btn sm" data-solo="${i}">🔊</button></td></tr>`).join('')}</table></div>`;
    if (W.src === 'none') noMeasure(b, '請用手動微調：先讓左右一樣大，後門比前門小 3 dB 左右，超低音依喜好。');
    else { bindMeter(); $('dwLvGo').onclick = runLevel; }
    b.querySelectorAll('.lvs').forEach(x => { x.oninput = () => { $('lv' + x.dataset.i).textContent = x.value + ' dB'; }; x.onchange = async () => { S().ch[+x.dataset.i].vol = +x.value; C().save(); await C().sendChan(+x.dataset.i); }; });
    b.querySelectorAll('[data-solo]').forEach(x => x.onclick = async () => { const i = +x.dataset.solo; if (C().soloOf() === i) { await C().clearSolo(); x.textContent = '🔊'; } else { await C().setSolo(i); x.textContent = '■'; } });
  }
  function levelTable(r) {
    return `<div class="wcard"><b>量測結果</b><table class="wt full"><tr><th>聲道</th><th>量到的音量</th><th>建議音量</th></tr>
      ${r.rows.map(x => `<tr><td>CH${x.i + 1} ${esc(x.pos)} ${tName(x.type)}</td><td>${fmt(x.db)} dB</td><td><b>${x.set} dB</b></td></tr>`).join('')}</table>
      <button class="btn primary" id="dwLvApply">套用建議音量</button></div>`;
  }
  async function runLevel() {
    if (!(await startMeasure())) return;
    const btn = $('dwLvGo'); btn.disabled = true;
    const rows = [];
    try {
      for (const { c, i } of used()) {
        btn.textContent = `量測 CH${i + 1}…`;
        const [lo, hi] = bandOf(c.role.type);
        await only([i]); playNoise(lo, hi, W.lvl ?? -18);
        const db = await bandLevel(lo, hi) - c.vol; stopNoise();
        rows.push({ i, pos: c.role.pos, type: c.role.type, db });
      }
    } finally { stopNoise(); await restoreAll(); btn.disabled = false; btn.textContent = '重新量測'; }
    // 同類型左右對齊到比較小聲的那邊；後門比前門低 3 dB；超低音另外依耳朵
    const groups = {};
    rows.forEach(r => { const k = r.type + (/後/.test(r.pos) ? 'R' : 'F'); (groups[k] = groups[k] || []).push(r); });
    Object.values(groups).forEach(g => { const m = Math.min(...g.map(r => r.db)); g.forEach(r => { r.set = Math.max(-20, Math.min(0, Math.round(m - r.db))); }); });
    const front = rows.filter(r => !/後/.test(r.pos) && r.type !== 'sub'), rear = rows.filter(r => /後/.test(r.pos));
    if (front.length && rear.length) {
      const f = Math.max(...front.map(r => r.db + r.set)), rr = Math.max(...rear.map(r => r.db + r.set));
      const extra = Math.round(f - 3 - rr); if (extra < 0) rear.forEach(r => { r.set = Math.max(-20, r.set + extra); });
    }
    rows.filter(r => r.type === 'sub').forEach(r => { r.set = S().ch[r.i].vol; });
    W.levelRes = { rows }; persist();
    $('dwLvRes').innerHTML = levelTable(W.levelRes); bindLvApply();
  }
  function bindLvApply() {
    const b = $('dwLvApply'); if (!b) return;
    b.onclick = async () => { for (const r of W.levelRes.rows) { S().ch[r.i].vol = r.set; await C().sendChan(r.i); } C().save(); A().toast('已套用音量'); go(W.step); };
  }

  // ---------- 3. 一鍵自動量測 ----------
  // 每個聲道單獨播一次掃頻，麥克風錄下來 → 到達時間、極性、音量、頻率響應
  const MS = () => window.CapyDspMeasure;
  let sweepCache = null;
  const getSweep = () => { const sr = A().ctx().sampleRate; if (!sweepCache || sweepCache.sr !== sr) sweepCache = { sr, s: MS().makeSweep(sr, 1.5) }; return sweepCache.s; };
  const MEAS = {}; // i -> { ir, a, sr }（IR 太大，不存 localStorage）
  // 車用參考曲線：60 Hz 以下 +6 dB 的低頻（車室本身也會加），1 kHz 以上每倍頻程 −1 dB
  const BASE = (f) => 6 / (1 + Math.pow(f / 70, 2)) - 1.0 * Math.max(0, Math.log2(f / 1000));
  // ---------- 目標曲線（跟 WiiM RoomFit 一樣可以選）：數值取自 REW 的曲線圖，1 kHz ＝ 0 dB ----------
  const pts = (P0) => (f) => {
    const x = Math.log10(Math.max(P0[0][0], Math.min(P0[P0.length - 1][0], f)));
    for (let i = 1; i < P0.length; i++) { const a = Math.log10(P0[i - 1][0]), b = Math.log10(P0[i][0]); if (x <= b) return P0[i - 1][1] + (P0[i][1] - P0[i - 1][1]) * (x - a) / (b - a); }
    return P0[P0.length - 1][1];
  };
  const TARGETS = {
    bk: { n: 'B&K', c: '#e8675a', d: '低頻比中頻多約 2.5 dB，1 kHz 以上平緩往下（20 kHz −4 dB）。自然、耐聽，最多人用', fn: pts([[20, 1.8], [30, 2.3], [60, 2.5], [120, 2.2], [250, 1.4], [500, 0.7], [1000, 0], [2000, -0.7], [4000, -1.7], [10000, -3], [20000, -4]]) },
    harman: { n: 'Harman', c: '#5bc489', d: '100 Hz 以下多 7 dB 的厚實低頻，中高頻幾乎平直。低音最飽滿，適合流行、電子', fn: pts([[20, 7], [30, 7.2], [40, 7.2], [50, 7], [60, 6.7], [70, 6.2], [80, 5.6], [100, 4.1], [125, 2.8], [150, 1.7], [200, 0.8], [300, 0.5], [500, 0.3], [1000, 0], [2000, -0.4], [3000, -0.7], [5000, -1.2], [10000, -1.6], [15000, -1.8], [20000, -2.2]]) },
    zero: { n: '平直（Zero）', c: '#5fa8e8', d: '整條 0 dB，最接近錄音原貌。車內聽起來會比較薄、比較亮', fn: () => 0 },
    warm: { n: '暖聲', c: '#e8a33d', d: '40–100 Hz 多 2.5 dB，30 Hz 以下收掉（不浪費功率），2 kHz 以上慢慢柔和（20 kHz −6.5 dB）。溫暖不刺耳', fn: pts([[20, -1], [25, 0.6], [30, 1.5], [40, 2.3], [50, 2.45], [60, 2.5], [70, 2.6], [80, 2.55], [100, 2.1], [125, 1.3], [150, 0.5], [200, 0.05], [300, 0], [1000, 0], [1500, 0.05], [2000, -0.1], [3000, -0.5], [4000, -0.9], [5000, -1.3], [7000, -2.1], [10000, -3.2], [15000, -4.5], [20000, -6.5]]) },
    car: { n: 'Capy 車用', c: '#c88be8', d: '之前版本的預設：60 Hz 以下多 6 dB，1 kHz 以上每倍頻程 −1 dB', fn: BASE },
  };
  const T = (f) => (TARGETS[W.tgt] || TARGETS.car).fn(f);
  function tgtSvg(fn, col, w = 150, h = 70) {
    const x = (f) => 4 + (w - 8) * Math.log10(f / 20) / 3, y = (v) => (h - 12) / 2 - v * ((h - 12) / 2 - 4) / 8;
    let d = ''; for (let i = 0; i <= 60; i++) { const f = 20 * Math.pow(1000, i / 60); d += (i ? 'L' : 'M') + x(f).toFixed(1) + ' ' + y(fn(f)).toFixed(1); }
    const grid = [100, 1000, 10000].map(f => `<line x1="${x(f)}" x2="${x(f)}" y1="2" y2="${h - 12}" stroke="#2a313b" stroke-width="1"/>`).join('')
      + [[20, '20'], [100, '100'], [1000, '1k'], [10000, '10k']].map(([f, t]) => `<text x="${x(f) + (f === 20 ? 0 : -6)}" y="${h - 1}" font-size="9" fill="#7d8794">${t}</text>`).join('');
    return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none">${grid}<line x1="4" x2="${w - 4}" y1="${y(0)}" y2="${y(0)}" stroke="#3a424e" stroke-dasharray="3 3"/><path d="${d}" fill="none" stroke="${col}" stroke-width="2"/></svg>`;
  }
  // ---------- 多點量測：頭部附近量幾個位置再平均（只用在 EQ 和音量；延遲、極性用正中央那一次） ----------
  const MPOS = ['頭部正中央', '往左（靠車門）約 15 公分', '往右（靠中控台）約 15 公分', '往前約 10 公分', '往上約 10 公分'];
  const ptsN = () => [1, 3, 5].includes(W.pts) ? W.pts : 3;
  function ptsCard() {
    const n = ptsN();
    return `<div class="wcard"><b>量測位置</b><div class="seg" id="dwPts">${[[1, '1 個（最快）'], [3, '3 個（推薦）'], [5, '5 個（最準）']].map(([v, t]) => `<button data-v="${v}" class="${v === n ? 'on' : ''}">${t}</button>`).join('')}</div>
      <p class="note">${n === 1 ? '只量頭部正中央。' : `先在頭部正中央量完全部聲道，再依序移到：${MPOS.slice(1, n).join('、')}，每個位置重量一次後平均。`}只量一點容易被某個位置的反射騙到；平均後修出來的聲音比較自然，頭稍微動也不會差很多。延遲和極性只用正中央那一次。</p></div>`;
  }
  function bindPts(b, rerender) { b.querySelectorAll('#dwPts button').forEach(x => x.onclick = () => { W.pts = +x.dataset.v; persist(); rerender(); }); }
  const askMove = (k, tot) => new Promise(res => A().modal(`移動筆電（第 ${k + 1} / ${tot} 個位置）`,
    `<p>把筆電（麥克風）移到 <b>${MPOS[k]}</b>，放穩、車內保持安靜後按「量測」。</p><p class="note">位置是以駕駛的頭為中心。</p>`,
    [['量測', () => res(true)], ['不量了，用目前的結果', () => res(false)]]));
  // 多個位置的頻率響應平均（用能量平均，不是直接平均 dB）
  const avgDb = (arrs) => arrs[0].map((_, k) => 10 * Math.log10(arrs.reduce((s2, a) => s2 + Math.pow(10, a[k] / 10), 0) / arrs.length));
  async function measureMore(list, lvl, prog, frs, lvs) {
    const sweep = getSweep(), FQ = C().FREQS, n = ptsN();
    for (let p0 = 1; p0 < n; p0++) {
      stopNoise();
      if (!(await askMove(p0, n))) break;
      await startMeasure();
      for (const { c, i } of list) {
        await only([i]); prog(`位置 ${p0 + 1}/${n}：量測 CH${i + 1} ${c.role.pos} ${tName(c.role.type)}`);
        const m = await MS().measure(sweep, mopt(lvl)), a = MS().analyze(m.ir, m.sr, c.role.type, FQ);
        (frs[i] = frs[i] || []).push(a.fr); (lvs[i] = lvs[i] || []).push(a.levelDb);
      }
    }
  }
  function tgtCard() {
    const cur = TARGETS[W.tgt] ? W.tgt : 'car';
    return `<div class="wcard"><b>目標曲線</b><span class="note">　精靈會把每個聲道修到這條曲線（跟 WiiM RoomFit 的目標一樣意思）。換了不用重量，按「一鍵套用」就好</span>
      <div class="tgtgrid">${Object.entries(TARGETS).map(([k, t]) => `<button class="tgtc ${k === cur ? 'on' : ''}" data-t="${k}">${tgtSvg(t.fn, t.c)}<b>${esc(t.n)}${k === cur ? ' ✓' : ''}</b><span class="note">${esc(t.d)}</span></button>`).join('')}</div>
      <p class="note">縱軸 ±8 dB，虛線是 0 dB。風格（B&W、柔鬆蓬…）會再疊在目標曲線上面。</p></div>`;
  }
  function bindTgt(b, rerender) {
    b.querySelectorAll('.tgtc').forEach(x => x.onclick = () => { W.tgt = x.dataset.t; if (W.auto) W.plan = null; persist(); rerender(); A().toast(`目標曲線：${TARGETS[W.tgt].n}${W.auto ? '，請按「一鍵套用」' : ''}`); });
  }
  const passband = (c) => { const lo = Math.max(25, c.xo.hf > 20 ? c.xo.hf * 1.25 : 25), hi = Math.min(16000, c.xo.lf < 20000 ? c.xo.lf / 1.25 : 16000); return c.role.type === 'sub' ? [25, Math.min(hi, 120)] : c.role.type === 'tw' ? [Math.max(lo, 2500), hi] : [lo, hi]; };

  function vAuto(b) {
    if (needConn(b)) return;
    if (W.src === 'none') { // 沒有麥克風：手動模式
      b.innerHTML = `<h2>手動校正</h2><div class="askcard"><b>你選了「不量測」</b><p class="note">改用捲尺量距離做時間校正、用耳朵調音量。想用自動量測，回到第 1 步把測試音改成 AUX 線或藍牙。</p></div><div id="dwMT"></div><div id="dwML"></div>`;
      vTime($('dwMT')); vLevel($('dwML')); return;
    }
    const list = used();
    b.innerHTML = `<h2>一鍵自動量測</h2>
      <p>按一個按鈕，精靈會讓每個聲道輪流發出「咻—」的掃頻聲，用筆電麥克風錄下來，自動算出：</p>
      <div class="autogrid"><div>⏱<b>延遲</b><span>聲音到你耳朵的時間</span></div><div>±<b>極性</b><span>喇叭線有沒有接反</span></div><div>🔊<b>音壓</b><span>每支喇叭多大聲</span></div><div>〰<b>音質</b><span>每支喇叭的頻率響應</span></div><div>🎯<b>超低音銜接</b><span>延遲＋相位最佳組合</span></div><div>↔<b>左右一致</b><span>左右各自修正</span></div></div>
      <div class="wcard"><b>開始前</b><ul class="wol"><li>筆電放在<b>駕駛座頭部的位置</b>（可以用頭枕撐著），螢幕朝前</li><li>關車門、關冷氣風扇，車內保持安靜</li>${W.src === 'bt' ? '<li>筆電已用<b>藍牙連到車機</b>，車機切到藍牙音源、音量開到平常聽音樂的大小</li><li>車機自己的 EQ、重低音、響度（Loudness）先關掉或歸零</li><li>關掉筆電其他會發聲的程式（通知聲會干擾量測）</li>' : W.src === 'aux' ? '<li>AUX 線已接好，精靈會自動把 DSP 切到 AUX，量完切回來</li>' : ''}<li>量測前會先把延遲、相位、音量、EQ 暫時歸零，量完再一次套用新的設定（分頻保留）</li></ul></div>
      ${tgtCard()}${ptsCard()}
      ${meterCard()}
      <div class="mrow"><button class="btn primary big" id="dwAutoGo">▶ 開始自動量測（約 ${Math.round(list.length * (7 + 3 * (ptsN() - 1)) + 15)} 秒）</button><span class="note" id="dwAutoMsg"></span></div>
      <div class="prog" id="dwAutoProg" hidden><div></div></div>
      <div id="dwAutoRes">${W.auto ? autoTable() : ''}</div>`;
    bindMeter(); bindTgt(b, () => vAuto(b)); bindPts(b, () => vAuto(b));
    $('dwAutoGo').onclick = runAuto;
  }
  function autoTable() {
    const a = W.auto; if (!a) return '';
    return `<div class="wcard"><b>量測結果</b>${a.warn ? `<p class="note warn">${esc(a.warn)}</p>` : ''}
      <table class="wt full"><tr><th>聲道</th><th>喇叭</th><th>到達時間</th><th>極性</th><th>音量</th><th>訊號品質</th></tr>
      ${a.rows.map(r => `<tr><td>CH${r.i + 1} ${esc(r.pos)}</td><td>${tName(r.type)}</td><td>${r.type === 'sub' ? '<span class="note">（由銜接計算）</span>' : fmt(r.tMs - a.t0, 2) + ' ms'}</td><td>${r.type === 'sub' ? '<span class="note">（由銜接計算）</span>' : r.pol > 0 ? '正' : '<b class="warnc">反</b>'}</td><td>${fmt(r.levelDb - a.lv0)} dB</td><td>${r.snr > 40 ? '✅ 好' : r.snr > 25 ? '⚠ 普通' : '❌ 太小聲'}</td></tr>`).join('')}</table>
      <p class="note">到達時間以最近的喇叭為 0。下一步會看到精靈算好的校正，一鍵套用。</p></div>`;
  }
  // 藍牙有 0.15–0.3 秒延遲，錄音和分析的時間窗要拉長
  const mopt = (lvl) => W.src === 'bt' ? { levelDb: lvl, tail: 1.3, irLen: 1.0 } : { levelDb: lvl, tail: 0.6, irLen: 0.5 };
  async function zeroForMeasure(list) {
    // 延遲、極性、音量歸零；EQ 只送有調過的那幾段
    for (const { c, i } of list) {
      c.delay = 0; c.pol = false; c.vol = 0;
      for (let k = 0; k < 31; k++) if (c.eq[k].g) { c.eq[k].g = 0; await C().sendBand(i, k); }
      await C().sendChan(i);
    }
    C().save();
  }
  async function runAuto() {
    if (!(await startMeasure())) return;
    const btn = $('dwAutoGo'), msg = $('dwAutoMsg'), pg = $('dwAutoProg'); btn.disabled = true; pg.hidden = false;
    const list = used(), sweep = getSweep(), FQ = C().FREQS, steps = list.length * (1 + ptsN()) + 2;
    let n = 0; const prog = (t) => { n++; msg.textContent = t; pg.firstElementChild.style.width = (n / steps * 100) + '%'; };
    const rows = []; let warn = '';
    try {
      msg.textContent = '設定歸零中…'; await zeroForMeasure(list);
      // 先用一個聲道確認音量合適
      await only([list[0].i]);
      let lvl = W.lvl ?? -18;
      for (let k = 0; k < 3; k++) { const r = await MS().measure(sweep, mopt(lvl)); if (r.peakDb > -3) lvl -= 8; else if (r.peakDb < -45) lvl = Math.min(-6, lvl + 10); else break; }
      W.lvl = lvl; prog('音量確認完成');
      for (const { c, i } of list) {
        await only([i]);
        const runs = [];
        for (let k = 0; k < 2; k++) { prog(`量測 CH${i + 1} ${c.role.pos} ${tName(c.role.type)}（${k + 1}/2）`); const m = await MS().measure(sweep, mopt(lvl)); runs.push({ m, a: MS().analyze(m.ir, m.sr, c.role.type, FQ) }); if (m.peakDb > -1) warn = '有聲道錄音太大聲（可能破音），建議把筆電音量調小一點再量一次。'; }
        if (Math.abs(runs[0].a.tMs - runs[1].a.tMs) > 0.1) warn = warn || (W.src === 'bt' ? '同一個聲道兩次量到的時間不一樣，可能是藍牙延遲不穩定。' : '兩次量測的時間差比較大，可能有雜音，結果僅供參考。');
        const best = runs[0].a.snr >= runs[1].a.snr ? runs[0] : runs[1];
        MEAS[i] = { ir: best.m.ir, sr: best.m.sr, a: best.a };
        rows.push({ i, pos: c.role.pos, type: c.role.type, tMs: (runs[0].a.tMs + runs[1].a.tMs) / 2, pol: best.a.pol, levelDb: best.a.levelDb, snr: best.a.snr, fr: best.a.fr });
      }
      // 最後再量一次第一個聲道：時間跟一開始一樣，代表藍牙延遲沒有飄掉
      if (rows.length) {
        const f = list[0]; await only([f.i]); prog('確認延遲是否穩定…');
        const m = await MS().measure(sweep, mopt(lvl)), t = MS().analyze(m.ir, m.sr, f.c.role.type, FQ).tMs, drift = Math.abs(t - rows[0].tMs);
        if (drift > 0.15) warn = `${W.src === 'bt' ? '藍牙' : '音訊'}延遲在量測中變動了 ${fmt(drift, 2)} ms，延遲結果可能不準。建議：關掉筆電其他會發聲的程式後重量一次；一直這樣的話，延遲改用捲尺量（音量、極性、EQ 結果仍可用）。`;
        W.drift = drift;
      }
      // 其他位置
      if (rows.length && ptsN() > 1) {
        const frs = {}, lvs = {}; rows.forEach(r => { frs[r.i] = [r.fr]; lvs[r.i] = [r.levelDb]; });
        await measureMore(list, lvl, prog, frs, lvs);
        rows.forEach(r => { if (frs[r.i].length > 1) { r.fr = avgDb(frs[r.i]); r.levelDb = 10 * Math.log10(lvs[r.i].reduce((s2, v) => s2 + Math.pow(10, v / 10), 0) / lvs[r.i].length); r.npts = frs[r.i].length; } });
      }
    } catch (e) { warn = '量測中斷：' + e.message; }
    finally { stopNoise(); await restoreAll(); btn.disabled = false; btn.textContent = '↻ 重新量測'; pg.hidden = true; }
    if (!rows.length) { msg.textContent = warn; return; }
    const mains = rows.filter(r => r.type !== 'sub');
    W.auto = { rows, warn, at: Date.now(), t0: Math.min(...mains.map(r => r.tMs)), lv0: Math.max(...rows.map(r => r.levelDb)) };
    W.plan = null; W.apply = null; persist();
    msg.textContent = '完成 ✅ 按「下一步」看校正結果';
    $('dwAutoRes').innerHTML = autoTable();
  }

  // ---------- 只重修 EQ：延遲、極性、音量都不動，EQ 暫時歸零後重量每個聲道，再修到目標曲線 ----------
  async function quickEq(onMsg) {
    const say = (t) => { if (onMsg) onMsg(t); };
    if (!C().connected()) { A().toast('請先連線 DSP', true); return false; }
    if (!W.auto || !W.auto.rows || !W.auto.rows.length) { A().toast('請先跑一次完整的「一鍵自動量測」（要先知道每個聲道是哪支喇叭）', true); return false; }
    if (W.src === 'none') { A().toast('第 1 步的測試音選了「不量測」，請改成藍牙或 AUX', true); return false; }
    if (!(await startMeasure())) return false;
    const rows = W.auto.rows.filter(r => S().ch[r.i] && S().ch[r.i].role.type === r.type), list = rows.map(r => ({ c: S().ch[r.i], i: r.i }));
    const snap = list.map(({ c, i }) => ({ i, eq: JSON.parse(JSON.stringify(c.eq)) })), FQ = C().FREQS, sweep = getSweep(), lvl = W.lvl ?? -18;
    let done = false;
    try {
      say('EQ 暫時歸零…');
      for (const { c, i } of list) for (let k = 0; k < 31; k++) if (c.eq[k].g) { c.eq[k].g = 0; await C().sendBand(i, k); }
      const frs = {}, lvs = {};
      for (const { c, i } of list) {
        await only([i]); say(`位置 1/${ptsN()}：量測 CH${i + 1} ${c.role.pos} ${tName(c.role.type)}`);
        const m = await MS().measure(sweep, mopt(lvl)), a = MS().analyze(m.ir, m.sr, c.role.type, FQ);
        frs[i] = [a.fr]; lvs[i] = [a.levelDb];
      }
      await measureMore(list, lvl, say, frs, lvs);
      rows.forEach(r => { r.fr = avgDb(frs[r.i]); r.npts = frs[r.i].length; });
      const np = makePlan();
      W.plan = W.plan ? Object.assign(W.plan, { eq: np.eq }) : np;
      W.baseSrc = 'plan'; W.verify = null; W.quickAt = Date.now(); persist();
      say('送出新的 EQ…');
      for (const r of rows) await sendEq(r.i, finalEq(r.i));
      C().save(); done = true;
      say(`完成 ✅ 已依「${(TARGETS[W.tgt] || TARGETS.car).n}」重修 EQ（${rows[0].npts || 1} 個位置平均）`);
      return true;
    } catch (e) { say('中斷：' + e.message); return false; }
    finally {
      stopNoise();
      if (!done) { for (const s0 of snap) { const c = S().ch[s0.i]; c.eq = s0.eq; for (let k = 0; k < 31; k++) await C().sendBand(s0.i, k); } C().save(); }
      await restoreAll();
    }
  }

  // ---------- 4. 校正結果（全部算好，一鍵套用） ----------
  function makePlan() {
    const a = W.auto, ch = S().ch, sr = 48000, FQ = C().FREQS;
    const rows = a.rows.filter(r => S().ch[r.i].role.type === r.type);
    const R = Object.fromEntries(rows.map(r => [r.i, r]));
    const align = W.seat === 'driver' || W.seat === 'pass';
    const plan = { delay: {}, pol: {}, vol: {}, eq: {}, notes: [] };
    // 1) 極性：以前門主要喇叭為準，其他跟它一樣
    const mains = rows.filter(r => !['sub', 'tw'].includes(r.type));
    const refPol = Math.sign(mains.reduce((s, r) => s + r.pol, 0)) || 1;
    rows.forEach(r => { plan.pol[r.i] = r.type === 'sub' ? false : r.pol !== refPol; });
    // 2) 延遲：最遠的喇叭不延遲，近的延遲到一起到達
    const nonSub = rows.filter(r => r.type !== 'sub'), far = Math.max(...nonSub.map(r => r.tMs));
    nonSub.forEach(r => { plan.delay[r.i] = align ? Math.round((far - r.tMs) / 1000 * sr) : 0; });
    // 3) 高音和同側中音的銜接：在交越點附近微調延遲和極性
    const sideMain = (r) => mains.find(m => sideOf(m.pos) === sideOf(r.pos) && !/後/.test(m.pos));
    rows.filter(r => r.type === 'tw').forEach(r => {
      const m = sideMain(r); if (!m || !MEAS[r.i] || !MEAS[m.i]) return;
      const fc = ch[r.i].xo.hf || 3500, fq = []; for (let f = fc / 1.6; f <= fc * 1.6; f *= Math.pow(2, 1 / 12)) fq.push(f);
      const s0 = Math.round(Math.min(MEAS[r.i].a.idx, MEAS[m.i].a.idx) - 0.002 * sr);
      const part = (x) => ({ H: MS().complexResp(MEAS[x.i].ir, sr, s0, 20, fq), s: plan.pol[x.i] ? -1 : 1, dSmp: plan.delay[x.i] });
      const best = MS().bestAlign([part(m)], part(r), sr, fq, [-24, 24], 1);
      plan.delay[r.i] = Math.max(0, plan.delay[r.i] + best.d); if (best.flip) plan.pol[r.i] = !plan.pol[r.i];
      plan.notes.push(`CH${r.i + 1} 高音和 CH${m.i + 1} 的銜接：延遲 ${best.d >= 0 ? '+' : ''}${fmt(best.d / 48, 2)} ms${best.flip ? '、改反相' : ''}`);
    });
    // 4) 超低音：模擬前門＋超低音一起響，找延遲和極性的最佳組合
    const subs = rows.filter(r => r.type === 'sub'), fronts = mains.filter(m => !/後/.test(m.pos));
    if (subs.length && fronts.length && subs.every(s => MEAS[s.i])) {
      const fc = Math.min(...subs.map(s => ch[s.i].xo.lf < 20000 ? ch[s.i].xo.lf : 80)), fq = []; for (let f = Math.max(30, fc / 2.2); f <= fc * 2.2; f *= Math.pow(2, 1 / 12)) fq.push(f);
      const s0 = Math.round(Math.min(...[...subs, ...fronts].map(x => MEAS[x.i].a.idx)) - 0.005 * sr);
      const H = (x) => MS().complexResp(MEAS[x.i].ir, sr, s0, 250, fq);
      const fixed = fronts.map(x => ({ H: H(x), s: plan.pol[x.i] ? -1 : 1, dSmp: plan.delay[x.i] }));
      // 多支超低音先合成一個（它們通常是同一支的兩個聲道）
      const subH = subs.map(H), sum = fq.map((_, k) => subH.reduce((acc, h) => [acc[0] + h[k][0], acc[1] + h[k][1]], [0, 0]));
      const best = MS().bestAlign(fixed, { H: sum, s: 1, dSmp: 0 }, sr, fq, [-240, 476], 2);
      let d = best.d;
      if (d < 0) { Object.keys(plan.delay).forEach(k => { plan.delay[k] = Math.min(476, plan.delay[k] - d); }); d = 0; } // 超低音要「提早」：改成其他聲道延後
      subs.forEach(s => { plan.delay[s.i] = Math.min(476, d); plan.pol[s.i] = best.flip; });
      plan.subFq = fq; plan.subResp = best.resp;
      const worst = MS().bestAlign(fixed, { H: sum, s: best.flip ? 1 : -1, dSmp: d }, sr, fq, [0, 0]);
      plan.notes.push(`超低音延遲 ${fmt(d / 48, 2)} ms、${best.flip ? '反相' : '正相'}：交越區比反過來接平均大 ${fmt(best.mean - worst.mean)} dB`);
    }
    // 5) 音量：依目標曲線，每個聲道在自己頻段的音量對齊；後門預設比前門小 4 dB；全部 ≤ 0 dB
    const center = (r) => { const [lo, hi] = passband(ch[r.i]); return Math.sqrt(lo * hi); };
    const ref = Math.min(...fronts.map(r => r.levelDb - T(center(r))).concat(mains.map(r => r.levelDb - T(center(r)))));
    rows.forEach(r => { let v = ref + T(center(r)) - r.levelDb; if (/後/.test(r.pos)) v += (W.rearDb ?? -4); plan.vol[r.i] = v; });
    const mx = Math.max(...Object.values(plan.vol)); Object.keys(plan.vol).forEach(k => { plan.vol[k] = Math.max(-30, Math.round(plan.vol[k] - mx)); });
    // 6) EQ：每個聲道在自己的頻段內往目標曲線修正（以削減為主，最多 +3 dB）
    rows.forEach(r => {
      const c = ch[r.i], [lo, hi] = passband(c), rear = /後/.test(r.pos);
      const inb = FQ.map(f => f >= lo && f <= hi);
      const idx = FQ.map((_, k) => k).filter(k => inb[k]);
      if (idx.length < 2) { plan.eq[r.i] = FQ.map(() => 0); return; }
      const mT = idx.reduce((s, k) => s + T(FQ[k]), 0) / idx.length, mM = idx.reduce((s, k) => s + r.fr[k], 0) / idx.length;
      let corr = FQ.map((f, k) => inb[k] ? (T(f) - mT) - (r.fr[k] - mM) : 0);
      corr = corr.map((v, k) => inb[k] ? (corr[Math.max(0, k - 1)] * (inb[k - 1] ? 1 : 0) + 2 * v + corr[Math.min(30, k + 1)] * (inb[k + 1] ? 1 : 0)) / (2 + (inb[k - 1] ? 1 : 0) + (inb[k + 1] ? 1 : 0)) : 0);
      corr = corr.map(v => Math.max(-9, Math.min(r.type === 'sub' ? 4 : 3, v)) * (rear ? 0.5 : 1));
      plan.eq[r.i] = corr.map(v => Math.round(v * 2) / 2);
    });
    return plan;
  }
  // 31 段 EQ 互相重疊，要反覆修正才會剛好得到想要的曲線
  function fitBands(tv) {
    const FQ = C().FREQS, q = C().qOf(28), D = A().D; let g = tv.slice();
    const model = (gs, f) => D.response(FQ.map((fc, j) => ({ type: 'PK', freq: fc, gain: gs[j], q })), f);
    for (let it = 0; it < 30; it++) for (let i = 0; i < 31; i++) g[i] = Math.max(-20, Math.min(20, g[i] + 0.6 * (tv[i] - model(g, FQ[i]))));
    return g.map(v => Math.round(v * 2) / 2);
  }
  // 最後送進 DSP 的 EQ ＝ 校正 ＋ 風格 ＋ 盲聽微調（第 1、2、31 段保留給盲聽）
  function finalEq(i) {
    const FQ = C().FREQS, st = styleCurve();
    const rear = /後/.test(S().ch[i].role.pos || ''), sp = (W.style && STYLES[W.style.id] && STYLES[W.style.id].space && rear) ? STYLES[W.style.id].space : null;
    const extra = FQ.map((f, k) => st[k] + (sp ? sp.rearTilt(f) : 0));
    const tone = (k) => [0, 1, 30].includes(k);
    if (!usePlan() && W.baseRaw && W.baseRaw[i]) { // 基底是一組既有的 EQ：原本的頻段完全保留，風格疊在上面
      const sg = fitBands(extra);
      return W.baseRaw[i].map((e, k) => {
        if (tone(k)) return null;
        const g = Math.max(-20, Math.min(20, Math.round((e.g + sg[k]) * 10) / 10));
        // 原本沒調的頻段：風格用標準的 1/3 倍頻程寬度；有調過的頻段保留原本的頻率和 Q
        return e.g === 0 && sg[k] !== 0 ? { f: FQ[k], qi: 28, t: 0, g } : { f: e.f, qi: e.qi, t: e.t, g };
      });
    }
    const cal = (usePlan() && W.plan.eq[i]) || FQ.map(() => 0);
    const g = fitBands(FQ.map((f, k) => cal[k] + extra[k]));
    return g.map((v, k) => tone(k) ? null : { f: FQ[k], g: v, qi: 28, t: 0 });
  }
  async function sendEq(i, bands, onProg) {
    const c = S().ch[i];
    for (let k = 0; k < 31; k++) {
      const nb = bands[k]; if (!nb) continue;
      const e = c.eq[k];
      if (e.g === nb.g && e.f === nb.f && e.qi === nb.qi && e.t === nb.t) continue;
      Object.assign(e, nb); await C().sendBand(i, k); if (onProg) onProg();
    }
    markOut(i);
  }
  // ---------- 記錄 Capy 最後寫進每個聲道的 EQ，以及其中「風格加上去的量」 ----------
  // 下次套風格時：DSP 上的 EQ 跟記錄一樣 → 用同一個基底（不會疊加）；不一樣（換了音效組、別台裝置改過）→ 重新判斷
  const TONE = [0, 1, 30];
  const sigOf = (c) => c.eq.map((e, k) => TONE.includes(k) ? '' : `${e.f},${e.qi},${e.t},${e.g}`).join('|');
  const usePlan = () => !!(W.plan && W.plan.eq && W.baseSrc !== 'raw');
  function baseBands(i) { // 目前基底（頻段物件）
    const FQ = C().FREQS;
    if (usePlan()) return FQ.map((f, k) => ({ f, qi: 28, t: 0, g: (W.plan.eq[i] || [])[k] || 0 }));
    if (W.baseRaw && W.baseRaw[i]) return W.baseRaw[i].map(e => ({ ...e }));
    return null;
  }
  function markOut(i) {
    const c = S().ch[i], bb = baseBands(i);
    W.out = W.out || {}; W.add = W.add || {};
    W.out[i] = sigOf(c);
    W.add[i] = c.eq.map((e, k) => TONE.includes(k) || !bb ? 0 : Math.round((e.g - bb[k].g) * 10) / 10);
    persist();
  }
  const flatBands = () => C().FREQS.map(f => ({ f, qi: 28, t: 0, g: 0 }));
  const liveBands = (c) => c.eq.map(e => ({ f: e.f, qi: e.qi, t: e.t, g: e.g }));
  function vResult(b) {
    if (needConn(b)) return;
    if (!W.auto) { b.innerHTML = `<h2>校正結果</h2><div class="askcard"><b>還沒有量測資料</b><p class="note">${W.src === 'none' ? '手動模式已經在上一步完成，可以直接下一步。' : '請先回上一步按「開始自動量測」。'}</p></div>`; return; }
    if (!W.plan) { try { W.plan = makePlan(); persist(); } catch (e) { b.innerHTML = `<h2>校正結果</h2><p class="note warn">計算失敗：${esc(e.message)}，請重新量測。</p>`; return; } }
    const p = W.plan, rows = W.auto.rows, ch = S().ch;
    const opt = W.apply || (W.apply = { delay: !(W.drift > 0.15), pol: true, vol: true, eq: true });
    b.innerHTML = `<h2>校正結果</h2><p>精靈已經算好每個聲道的設定。懶人做法：直接按「<b>一鍵套用</b>」。</p>
      ${tgtCard()}
      <table class="wt full"><tr><th>聲道</th><th>喇叭</th><th>延遲</th><th>極性</th><th>音量</th><th>EQ 修正</th></tr>
      ${rows.map(r => `<tr><td>CH${r.i + 1} ${esc(r.pos)}</td><td>${tName(r.type)}</td><td>${fmt((p.delay[r.i] || 0) / 48, 2)} ms <span class="note">${fmt((p.delay[r.i] || 0) * 0.715, 0)} cm</span></td><td>${p.pol[r.i] ? '<b class="warnc">反相</b>' : '正相'}</td><td>${p.vol[r.i]} dB</td><td><canvas class="mini" data-i="${r.i}" width="160" height="34"></canvas></td></tr>`).join('')}</table>
      ${p.notes.length ? `<div class="wcard"><b>銜接分析</b><ul class="wol">${p.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></div>` : ''}
      <div class="wcard"><b>要套用的項目</b><div class="mrow">${[['delay', '延遲'], ['pol', '極性'], ['vol', '音量'], ['eq', 'EQ 修正']].map(([k, t]) => `<label class="chk"><input type="checkbox" data-k="${k}" ${opt[k] ? 'checked' : ''}> ${t}</label>`).join('')}
        <span class="spacer"></span><span class="note">後門音量</span><select id="dwRear">${[[0, '跟前門一樣'], [-4, '小 4 dB（音場在前，推薦）'], [-8, '小 8 dB'], [-60, '關掉後門']].map(([v, t]) => `<option value="${v}" ${(W.rearDb ?? -4) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div></div>
      <div class="mrow"><button class="btn primary big" id="dwApply">⚡ 一鍵套用</button><button class="btn" id="dwQuick" title="延遲、極性、音量不動，只重新量測並修正 EQ">🎯 只重修 EQ</button><span class="note" id="dwApMsg"></span></div>
      <div class="prog" id="dwApProg" hidden><div></div></div>
      <div id="dwVerify">${W.verify ? verifyCard() : ''}</div>`;
    b.querySelectorAll('canvas.mini').forEach(cv => drawMini(cv, p.eq[+cv.dataset.i], rows.find(r => r.i === +cv.dataset.i)));
    b.querySelectorAll('[data-k]').forEach(x => x.onchange = () => { opt[x.dataset.k] = x.checked; persist(); });
    $('dwRear').onchange = () => { W.rearDb = +$('dwRear').value; W.plan = null; persist(); vResult(b); };
    $('dwApply').onclick = () => applyPlan(b);
    bindTgt(b, () => vResult(b));
    $('dwQuick').onclick = async () => { $('dwQuick').disabled = $('dwApply').disabled = true; const ok = await quickEq(t => { $('dwApMsg').textContent = t; }); if (ok) vResult(b); else { $('dwQuick').disabled = $('dwApply').disabled = false; } };
    bindVerify(b);
  }
  function drawMini(cv, eq, r) {
    const g = cv.getContext('2d'), W2 = cv.width, H = cv.height, FQ = C().FREQS, x = (f) => Math.log10(f / 20) / 3 * W2, y = (d) => H / 2 - d * H / 30;
    g.fillStyle = '#101318'; g.fillRect(0, 0, W2, H); g.strokeStyle = '#2a3038'; g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W2, H / 2); g.stroke();
    if (r && r.fr) { const m = r.fr.reduce((s, v) => s + v, 0) / r.fr.length; g.strokeStyle = 'rgba(124,192,240,.55)'; g.beginPath(); r.fr.forEach((v, k) => { const yy = y(Math.max(-14, Math.min(14, v - m))); k ? g.lineTo(x(FQ[k]), yy) : g.moveTo(x(FQ[k]), yy); }); g.stroke(); }
    if (eq) { g.strokeStyle = '#f3c57f'; g.lineWidth = 1.5; g.beginPath(); eq.forEach((v, k) => { k ? g.lineTo(x(FQ[k]), y(v)) : g.moveTo(x(FQ[k]), y(v)); }); g.stroke(); }
  }
  async function applyPlan(b) {
    const p = W.plan, opt = W.apply, rows = W.auto.rows, btn = $('dwApply'), pg = $('dwApProg'); btn.disabled = true; pg.hidden = false;
    let n = 0; const tot = rows.length * 30; const tick = () => { n++; pg.firstElementChild.style.width = Math.min(100, n / tot * 100) + '%'; };
    try {
      for (const r of rows) {
        const c = S().ch[r.i]; $('dwApMsg').textContent = `套用 CH${r.i + 1}…`;
        if (opt.delay) c.delay = p.delay[r.i] || 0;
        if (opt.pol) c.pol = !!p.pol[r.i];
        if (opt.vol) { c.vol = p.vol[r.i]; if (/後/.test(c.role.pos) && (W.rearDb ?? -4) <= -60) c.on = false; else c.on = true; }
        await C().sendChan(r.i); tick();
        if (opt.eq) { W.baseSrc = 'plan'; await sendEq(r.i, finalEq(r.i), tick); }
      }
      C().save(); W.applied = Date.now(); W.rearBase = null; persist();
      $('dwApMsg').textContent = '已套用 ✅ 可以按「驗證」量一次全部一起的結果';
    } finally { btn.disabled = false; pg.hidden = true; }
    $('dwVerify').innerHTML = verifyCard(); bindVerify(b);
  }
  // 驗證：全部聲道一起播放，量駕駛座聽到的整體曲線
  function verifyCard() {
    return `<div class="wcard"><div class="mrow"><b>驗證</b><span class="note">全部喇叭一起播放，量駕駛座實際聽到的曲線</span><div class="spacer"></div>
      <button class="btn sm" id="dwVer">${W.verify ? '↻ 再量一次' : '▶ 量測驗證'}</button>${W.verify ? '<button class="btn sm ghost" id="dwFix">再修正一次</button>' : ''}</div>
      <canvas id="dwVerCv" class="dweq"></canvas><p class="note" id="dwVerMsg">${W.verify ? `和目標的平均差距 ${fmt(W.verify.err)} dB（${W.verify.err < 2 ? '很好 ✅' : W.verify.err < 3.5 ? '不錯' : '可以按「再修正一次」'}）` : ''}</p></div>`;
  }
  function bindVerify(b) {
    if (!$('dwVer')) return;
    $('dwVer').onclick = async () => {
      if (!(await startMeasure())) return;
      $('dwVer').disabled = true; $('dwVerMsg').textContent = '量測中…';
      try {
        await restoreAll();
        const m = await MS().measure(getSweep(), mopt(W.lvl ?? -18)), FQ = C().FREQS;
        const pk = MS().peak(MS().bandLimit(m.ir, m.sr, 300, 3000));
        const fr = MS().freqResp(m.ir, m.sr, pk.i, 120, FQ), tgt = FQ.map(f => T(f) + styleCurve()[FQ.indexOf(f)]);
        const k0 = FQ.map((f, k) => k).filter(k => FQ[k] >= 300 && FQ[k] <= 3000), off = k0.reduce((s, k) => s + fr[k] - tgt[k], 0) / k0.length;
        const rel = fr.map(v => v - off), core = FQ.map((f, k) => k).filter(k => FQ[k] >= 40 && FQ[k] <= 12500);
        W.verify = { fr: rel, tgt, err: Math.sqrt(core.reduce((s, k) => s + Math.pow(rel[k] - tgt[k], 2), 0) / core.length), at: Date.now() }; persist();
      } finally { stopNoise(); }
      $('dwVerify').innerHTML = verifyCard(); bindVerify(b); drawVerify();
    };
    if ($('dwFix')) $('dwFix').onclick = async () => {
      // 把剩下的差距平均分攤到每個聲道（在各自頻段內，最多 ±3 dB）
      const v = W.verify, FQ = C().FREQS, resid = FQ.map((f, k) => Math.max(-3, Math.min(3, v.tgt[k] - v.fr[k])) * 0.7);
      W.auto.rows.forEach(r => { const [lo, hi] = passband(S().ch[r.i]); W.plan.eq[r.i] = W.plan.eq[r.i].map((g, k) => FQ[k] >= lo && FQ[k] <= hi ? Math.max(-12, Math.min(4, g + resid[k])) : g); });
      persist(); $('dwFix').disabled = true; $('dwVerMsg').textContent = '送出修正中…';
      for (const r of W.auto.rows) await sendEq(r.i, finalEq(r.i));
      C().save(); $('dwVerMsg').textContent = '已修正，按「再量一次」確認'; $('dwFix').disabled = false;
    };
    requestAnimationFrame(drawVerify);
  }
  function drawVerify() {
    const cv = $('dwVerCv'), v = W.verify; if (!cv || !v) return;
    const r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1; if (!r.width) return;
    cv.width = r.width * dpr; cv.height = r.height * dpr; const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const Wd = r.width, H = r.height, L = 36, R = 10, T = 10, B = 20, FQ = C().FREQS;
    const fx = (f) => L + Math.log10(f / 20) / 3 * (Wd - L - R), dy = (d) => T + (1 - (d + 15) / 30) * (H - T - B);
    g.font = '10px sans-serif'; g.fillStyle = '#5d636d';
    [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].forEach(f => { const x = fx(f); g.strokeStyle = '#20252d'; g.beginPath(); g.moveTo(x, T); g.lineTo(x, H - B); g.stroke(); g.textAlign = 'center'; g.fillText(f >= 1000 ? f / 1000 + 'k' : f, x, H - 6); });
    for (let d = -15; d <= 15; d += 5) { const y = dy(d); g.strokeStyle = d ? '#20252d' : '#3a414c'; g.beginPath(); g.moveTo(L, y); g.lineTo(Wd - R, y); g.stroke(); g.textAlign = 'right'; g.fillText(d, L - 4, y + 3); }
    const line = (vals, c, dash) => { g.beginPath(); vals.forEach((val, k) => { const x = fx(FQ[k]), y = dy(Math.max(-15, Math.min(15, val))); k ? g.lineTo(x, y) : g.moveTo(x, y); }); g.strokeStyle = c; g.lineWidth = 2; g.setLineDash(dash ? [5, 4] : []); g.stroke(); g.setLineDash([]); };
    line(v.tgt, 'rgba(243,197,127,.7)', true); line(v.fr, '#5bc489');
    g.textAlign = 'left'; g.font = '11px sans-serif'; g.fillStyle = '#f3c57f'; g.fillText('┅ 目標（含風格）', L + 8, T + 12); g.fillStyle = '#5bc489'; g.fillText('━ 駕駛座實際量到', L + 118, T + 12);
  }

  // ---------- 5. 音場（聲音定位在正中間） ----------
  function vStage(b) {
    if (needConn(b)) return;
    const fronts = used().filter(x => !/後/.test(x.c.role.pos) && x.c.role.type !== 'sub');
    const L = fronts.filter(x => sideOf(x.c.role.pos) === 'L'), Rr = fronts.filter(x => sideOf(x.c.role.pos) === 'R');
    b.innerHTML = `<h2>音場定位</h2><p>好的調音，人聲會像站在<b>儀表板正中間</b>，而不是從左邊喇叭出來。這一步用耳朵確認。</p>
      <div class="wcard"><b>1. 播放測試聲</b><p class="note">${W.src === 'none' ? '用車機播一首人聲為主的歌（單聲道錄音最好，例如老歌或 Podcast）。' : '按下面的按鈕，前門左右會同時播放一樣的聲音（會暫時關掉後門和超低音）。'}</p>
        ${W.src !== 'none' ? '<button class="btn" id="dwStPlay">▶ 播放中央測試聲</button>' : ''}</div>
      <div class="wcard"><b>2. 聲音在哪裡？</b><p class="note">閉上眼睛聽，點聲音的位置。精靈會自動微調左右的音量和延遲，直到聲音在正中間。</p>
        <div class="stage"><button data-v="-2">很偏左</button><button data-v="-1">有點偏左</button><button data-v="0" class="mid">正中間 ✓</button><button data-v="1">有點偏右</button><button data-v="2">很偏右</button></div>
        <p class="note" id="dwStMsg">${W.stage ? `目前微調：右邊 ${W.stage.db >= 0 ? '+' : ''}${fmt(W.stage.db)} dB、延遲 ${W.stage.smp >= 0 ? '右邊' : '左邊'}多 ${fmt(Math.abs(W.stage.smp) / 48, 3)} ms` : '左右還沒有微調'}</p>
        <button class="btn sm ghost" id="dwStReset">恢復到自動校正的結果</button></div>
      <div class="wcard"><b>3. 寬度和深度</b><p class="note">聲音應該在擋風玻璃前展開，比車寬一點。如果覺得聲音「黏在門板上」，通常是後門太大聲或高音角度問題，可以回上一步把後門調小。</p></div>`;
    W.stage = W.stage || { db: 0, smp: 0 };
    const apply = async () => {
      // 正值＝把聲音往右拉：左邊小聲／延後一點
      const st = W.stage;
      for (const { c, i } of L) { const base = W.plan ? W.plan.vol[i] ?? c.vol : c.vol, bd = W.plan ? W.plan.delay[i] ?? c.delay : c.delay; c.vol = Math.max(-30, Math.round(base + Math.min(0, -st.db))); c.delay = Math.max(0, Math.min(476, bd + Math.max(0, st.smp))); await C().sendChan(i); }
      for (const { c, i } of Rr) { const base = W.plan ? W.plan.vol[i] ?? c.vol : c.vol, bd = W.plan ? W.plan.delay[i] ?? c.delay : c.delay; c.vol = Math.max(-30, Math.round(base + Math.min(0, st.db))); c.delay = Math.max(0, Math.min(476, bd + Math.max(0, -st.smp))); await C().sendChan(i); }
      C().save(); persist();
      $('dwStMsg').textContent = `目前微調：${st.db ? (st.db > 0 ? '左邊' : '右邊') + '小 ' + Math.abs(st.db) + ' dB' : '音量不變'}、${st.smp ? (st.smp > 0 ? '左邊' : '右邊') + '延後 ' + fmt(Math.abs(st.smp) / 48, 3) + ' ms' : '延遲不變'}`;
    };
    b.querySelector('.stage .mid').onclick = () => A().toast('很好，音場定位完成');
    // 往右偏（v>0）→ 要往左拉 → 右邊延後（smp 負）
    b.querySelectorAll('.stage button').forEach(x => { const v = +x.dataset.v; if (v) x.onclick = async () => { const st = W.stage; st.smp += (v > 0 ? -1 : 1) * (Math.abs(v) > 1 ? 4 : 2); if (Math.abs(v) > 1) st.db += v > 0 ? -1 : 1; st.smp = Math.max(-48, Math.min(48, st.smp)); st.db = Math.max(-4, Math.min(4, st.db)); await apply(); }; });
    $('dwStReset').onclick = async () => { W.stage = { db: 0, smp: 0 }; await apply(); };
    if ($('dwStPlay')) $('dwStPlay').onclick = async () => {
      if (noiseNode) { stopNoise(); await restoreAll(); $('dwStPlay').textContent = '▶ 播放中央測試聲'; return; }
      if (!(await startMeasure())) return; await only(fronts.map(x => x.i)); playNoise(250, 6000, W.lvl ?? -18); $('dwStPlay').textContent = '■ 停止';
    };
  }

  // ---------- 6. 聲音風格 ----------
  const STYLES = {
    ref: { n: '車用參考（校正後）', d: '精靈校正好的平衡聲音，什麼都不加。', bands: [] },
    dynaudio: { p: 'dynaudio' }, bw: { p: 'bw' }, kef: { p: 'kef' },
    gothenburg: { p: 'gothenburg', d2: '車上沒有殘響效果器，改用「後門延後＋高頻收柔」模擬音樂廳的空間感（需要有後門喇叭）。', space: { rearExtraMs: 8, rearDb: 1, rearTilt: (f) => -3 / (1 + Math.pow(4000 / f, 2)) } },
    soft: { p: 'soft', d2: '車上版：車室本身會放大低頻，100 Hz 低架改成 +1.5 dB；後門比校正值大 2 dB，聲音比較散開、有包圍感。想更蓬的話，到 DSP 面板把超低音和門板的分頻改成 12 dB 貝塞爾。',
      carBands: [{ type: 'LSC', freq: 100, gain: 1.5, q: 0.7 }, { type: 'PK', freq: 200, gain: 2, q: 0.8 }, { type: 'PK', freq: 350, gain: -1, q: 1.5 }, { type: 'PK', freq: 1200, gain: -1, q: 1 }, { type: 'PK', freq: 3000, gain: -2, q: 1 }, { type: 'HSC', freq: 8000, gain: -2, q: 0.7 }, { type: 'HSC', freq: 14000, gain: 1, q: 0.7 }],
      space: { rearExtraMs: 0, rearDb: 2, rearTilt: () => 0 } },
    vocal: { p: 'vocal' },
    custom: { n: '用 Capy EQ 目前的曲線', d: '把首頁調好的 EQ（快速調音＋EQ 頻段）帶到車上。' },
  };
  Object.values(STYLES).forEach(s => { if (s.p) { const p = (window.CAPY_PRESETS || []).find(x => x.id === s.p); if (p) { s.n = p.name; s.d = p.desc; s.bands = p.bands; } } });
  function styleCurve() {
    const FQ = C().FREQS, st = W.style || { id: 'ref', amt: 100 }, s = STYLES[st.id] || STYLES.ref, D = A().D;
    const bands = st.id === 'custom' ? A().effective().filter(x => !x.ch || x.ch === 'A') : (s.carBands || s.bands || []);
    return FQ.map(f => D.response(bands, f) * (st.amt ?? 100) / 100);
  }
  function vStyle(b) {
    if (needConn(b)) return;
    W.style = W.style || { id: 'ref', amt: 100 };
    const rear = used().filter(x => /後/.test(x.c.role.pos));
    b.innerHTML = `<h2>聲音風格</h2><p>校正好之後，在上面加一層你喜歡的音色。選一個風格，按「套用」，用車機放熟悉的音樂聽。</p>
      <div class="stylegrid">${Object.entries(STYLES).map(([k, s]) => `<div class="stc ${W.style.id === k ? 'on' : ''}" data-k="${k}"><b>${esc(s.n)}</b><span>${esc(s.d || '')}</span>${s.d2 ? `<span class="note">🚗 ${esc(s.d2)}${!rear.length && s.space ? '（你的設定沒有後門，只會套用音色）' : ''}</span>` : ''}<canvas width="220" height="40"></canvas></div>`).join('')}</div>
      ${W.style.id === 'soft' ? `<label class="chk softxo"><input type="checkbox" id="dwSoftXo" ${W.softXo !== false ? 'checked' : ''}> 分頻也改柔：超低音和門板改成 12 dB 貝塞爾（低頻更蓬）。換別的風格會自動恢復原本的分頻。</label>` : ''}
      <div class="wcard"><div class="mrow"><b>強度</b><input type="range" id="dwAmt" min="0" max="150" step="10" value="${W.style.amt}" style="width:240px"><b id="dwAmtV">${W.style.amt}%</b><div class="spacer"></div>
        <button class="btn primary" id="dwStyGo">套用這個風格</button><span class="note" id="dwStyMsg"></span></div>
        <p class="note">想要快速比較好幾種風格：在最後一步可以把不同風格各存一組音效，用 DSP 遙控／顯示屏切換（切換只要 1 秒）。</p></div>`;
    b.querySelectorAll('.stc').forEach(el => {
      const k = el.dataset.k, cv = el.querySelector('canvas'), save = W.style.id; W.style.id = k; const cur = styleCurve(); W.style.id = save;
      requestAnimationFrame(() => {
        const r = cv.getBoundingClientRect(), dpr = devicePixelRatio || 1, Wc = r.width || 220, Hc = 40; cv.width = Wc * dpr; cv.height = Hc * dpr;
        const g = cv.getContext('2d'), FQ = C().FREQS; g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.strokeStyle = '#2a3038'; g.beginPath(); g.moveTo(0, Hc / 2); g.lineTo(Wc, Hc / 2); g.stroke();
        g.fillStyle = '#4d545f'; g.font = '9px sans-serif'; [[100, '100'], [1000, '1k'], [10000, '10k']].forEach(([f, t]) => g.fillText(t, Math.log10(f / 20) / 3 * Wc + 2, Hc - 2));
        g.strokeStyle = '#f3c57f'; g.lineWidth = 2; g.beginPath(); cur.forEach((v, i) => { const x = Math.log10(FQ[i] / 20) / 3 * Wc, y = Hc / 2 - v * 4; i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
      });
      el.onclick = () => { W.style.id = k; persist(); vStyle(b); };
    });
    $('dwAmt').oninput = () => { $('dwAmtV').textContent = $('dwAmt').value + '%'; };
    $('dwAmt').onchange = () => { W.style.amt = +$('dwAmt').value; persist(); };
    if ($('dwSoftXo')) $('dwSoftXo').onchange = () => { W.softXo = $('dwSoftXo').checked; persist(); };
    $('dwStyGo').onclick = async () => {
      $('dwStyGo').disabled = true;
      try { const n = await applyStyle(W.style.id, W.style.amt, (t) => { $('dwStyMsg').textContent = t; }); if (n < 0) { $('dwStyMsg').textContent = '已取消'; return; } $('dwStyMsg').textContent = `已套用「${STYLES[W.style.id].n}」✅（${n} 段 EQ）${W.xoSoftOn ? '，分頻已改柔。建議到「校正結果」按一次「驗證」，確認超低音銜接' : ''}`; }
      finally { $('dwStyGo').disabled = false; }
    };
  }
  // ---------- 風格：隨時可以切換（精靈外的 DSP 面板也用這個） ----------
  // 最後的 EQ ＝ 基底（精靈的校正結果；沒跑過精靈就用第一次套風格前的 EQ）＋ 風格 × 強度 ＋ 盲聽微調
  const styleChans = () => { const u = used(); return u.length ? u : S().ch.map((c, i) => ({ c, i })).filter(x => x.c.on); };
  function bandSum(c, f) { const D = A().D; return c.eq.reduce((s, e, k) => [0, 1, 30].includes(k) || !e.g ? s : s + D.response([{ type: ['PK', 'LSC', 'HSC'][e.t] || 'PK', freq: e.f, gain: e.g, q: e.t ? 0.707 : C().qOf(e.qi) }], f), 0); }
  // 把現在每個聲道的 EQ 記下來當基底：如果是 Capy 寫的，扣掉當時加上去的風格；不是的話原樣保留
  function setBaseFromCurrent() {
    W.baseRaw = {}; W.base = {};
    styleChans().forEach(({ c, i }) => {
      const mine = W.out && W.out[i] === sigOf(c) && W.add && W.add[i];
      W.baseRaw[i] = liveBands(c).map((e, k) => ({ ...e, g: Math.round((e.g - (mine ? W.add[i][k] : 0)) * 10) / 10 }));
    });
    W.baseSrc = 'raw'; persist();
  }
  function baseInfo() { return usePlan() ? 'calib' : W.baseRaw ? 'snapshot' : 'none'; }
  const isFlat = (c) => c.eq.every((e, k) => TONE.includes(k) || !e.g);
  // 套風格前先確認基底，回傳 false 代表使用者取消
  async function resolveBase() {
    const chans = styleChans(), slot = S().slot;
    // 1. DSP 上的 EQ 就是這台裝置上次寫的 → 基底不變
    if (W.out && chans.every(({ c, i }) => W.out[i] === sigOf(c))) return true;
    // 1b. 舊版沒有記錄：DSP 上的 EQ 剛好等於「基底＋目前風格」→ 也是自己寫的
    if (!W.out && W.styleOn && W.style && STYLES[W.style.id] && (usePlan() || W.baseRaw) && chans.every(({ c, i }) => { if (!usePlan() && !(W.baseRaw && W.baseRaw[i])) return false; const fe = finalEq(i); return fe.every((nb, k) => !nb || (Math.abs(c.eq[k].g - nb.g) < 0.06 && c.eq[k].f === nb.f)); })) { chans.forEach(({ i }) => markOut(i)); return true; }
    // 2. 是這台裝置存進這組音效的 → 用當時的基底
    const meta = window.CapyDspPresets && window.CapyDspPresets._meta && window.CapyDspPresets._meta(), m = meta && meta[slot] && meta[slot].sty;
    if (m && chans.every(({ c, i }) => m.out[i] === sigOf(c))) {
      W.baseRaw = JSON.parse(JSON.stringify(m.base)); W.baseSrc = 'raw';
      W.out = { ...m.out }; W.add = JSON.parse(JSON.stringify(m.add)); persist(); return true;
    }
    // 3. 只手動改了幾段 → 保留手動的修改，扣掉上次的風格
    if (W.out && W.add && chans.every(({ c, i }) => W.add[i] && c.eq.filter((e, k) => !TONE.includes(k) && W.out[i] && W.out[i].split('|')[k] !== `${e.f},${e.qi},${e.t},${e.g}`).length <= 6)) {
      setBaseFromCurrent(); return true;
    }
    // 4. 全平的 → 直接當基底
    if (chans.every(({ c }) => isFlat(c))) { W.baseRaw = {}; chans.forEach(({ i }) => { W.baseRaw[i] = flatBands(); }); W.baseSrc = 'raw'; persist(); return true; }
    // 5. 不認得的 EQ（另一台裝置套過風格、安裝店調的…）→ 問使用者
    const opts = Object.entries(STYLES).filter(([k]) => k !== 'custom').map(([k, st]) => `<option value="${k}">${esc(st.n)}</option>`).join('');
    return await new Promise(res => A().modal('這組音效原本就有 EQ',
      `<p>這組 EQ 不是這台${window.AndroidBle ? '手機' : '電腦'}寫的（可能是安裝店調的，或在另一台裝置套過風格）。直接套上去可能會<b>重複疊加</b>。</p>
       <div class="basepick">
        <label class="chk"><input type="radio" name="bp" value="keep" checked> <b>保留這組 EQ</b>，風格加在上面（安裝店調的選這個）</label>
        <label class="chk"><input type="radio" name="bp" value="sub"> 之前套過 <select id="bpSty">${opts}</select> 強度 <select id="bpAmt">${[150, 120, 100, 80, 60, 40].map(v => `<option ${v === 100 ? 'selected' : ''}>${v}</option>`).join('')}</select>% ，先扣掉再換</label>
        ${W.plan && W.plan.eq ? `<label class="chk"><input type="radio" name="bp" value="plan"> 改回<b>調音精靈的校正結果</b>，再加上風格</label>` : ''}
        <label class="chk"><input type="radio" name="bp" value="zero"> <b>EQ 全部歸零</b>，只留新的風格</label></div>`,
      [['繼續', () => {
        const v = (document.querySelector('input[name=bp]:checked') || {}).value || 'keep';
        if (v === 'plan') { W.baseSrc = 'plan'; W.out = null; W.add = null; persist(); return res(true); }
        W.baseRaw = {}; W.baseSrc = 'raw';
        if (v === 'zero') chans.forEach(({ i }) => { W.baseRaw[i] = flatBands(); });
        else if (v === 'sub') {
          const prev = W.style; W.style = { id: $('bpSty').value, amt: +$('bpAmt').value };
          const sg = fitBands(styleCurve());
          chans.forEach(({ c, i }) => { W.baseRaw[i] = liveBands(c).map((e, k) => ({ ...e, g: TONE.includes(k) ? e.g : Math.round((e.g - (e.f === C().FREQS[k] ? sg[k] : 0)) * 10) / 10 })); });
          W.style = prev;
        } else chans.forEach(({ c, i }) => { W.baseRaw[i] = liveBands(c); });
        W.out = null; W.add = null; persist(); res(true);
      }], ['取消', () => res(false)]]));
  }
  async function applyStyle(id, amt, onMsg) {
    if (!C().connected()) { A().toast('請先連線 DSP', true); return 0; }
    if (!(await resolveBase())) return -1;
    W.style = { id, amt }; W.styleOn = true; persist();
    const sp = STYLES[id].space; let n = 0;
    for (const { c, i } of styleChans()) {
      if (onMsg) onMsg(`送出 CH${i + 1}…`);
      await sendEq(i, finalEq(i), () => { n++; });
      if (/後/.test(c.role.pos || '')) { // 哥德堡：後門延後、稍微大聲；換成別的風格時恢復
        if (W.rearBase == null) W.rearBase = {};
        if (!(i in W.rearBase)) W.rearBase[i] = { delay: W.plan ? (W.plan.delay[i] ?? c.delay) : c.delay, vol: W.plan ? (W.plan.vol[i] ?? c.vol) : c.vol };
        const rb = W.rearBase[i];
        c.delay = Math.min(476, rb.delay + (sp ? Math.round(sp.rearExtraMs * 48 * amt / 100) : 0)); c.vol = Math.min(0, rb.vol + (sp ? sp.rearDb : 0)); await C().sendChan(i);
      }
    }
    await applySoftXo(id, onMsg);
    C().save(); persist(); return n;
  }
  // 全聲道 EQ 歸零：所有聲道 31 段全部 0 dB，取消風格（哥德堡的後門、柔鬆蓬的分頻恢復），之後套風格以「平的」為基底
  async function resetAllEq(onMsg) {
    if (!C().connected()) { A().toast('請先連線 DSP', true); return 0; }
    let n = 0; const FQ = C().FREQS;
    for (let i = 0; i < S().ch.length; i++) {
      const c = S().ch[i]; if (onMsg) onMsg(`歸零 CH${i + 1}…`);
      for (let k = 0; k < 31; k++) { const e = c.eq[k]; if (!e.g && e.f === FQ[k] && e.qi === 28 && !e.t) continue; Object.assign(e, { f: FQ[k], qi: 28, t: 0, g: 0 }); await C().sendBand(i, k); n++; }
      if (W.rearBase && i in W.rearBase) { c.delay = W.rearBase[i].delay; c.vol = W.rearBase[i].vol; await C().sendChan(i); }
    }
    W.rearBase = null; W.styleOn = false; W.tone = null;
    await applySoftXo('none', onMsg);
    W.baseRaw = {}; S().ch.forEach((c, i) => { W.baseRaw[i] = flatBands(); }); W.baseSrc = 'raw';
    W.out = {}; W.add = {}; S().ch.forEach((c, i) => { W.out[i] = sigOf(c); W.add[i] = FQ.map(() => 0); });
    C().save(); persist(); return n;
  }
  // 存進音效組時，記下這組的基底（之後切回來再套風格不會疊加）
  function slotRecord() {
    if (!W.out) return null;
    const chans = styleChans(); if (!chans.every(({ c, i }) => W.out[i] === sigOf(c))) return null;
    const base = {}; chans.forEach(({ i }) => { base[i] = baseBands(i); });
    return { base, out: { ...W.out }, add: JSON.parse(JSON.stringify(W.add || {})), style: W.styleOn ? W.style : null };
  }
  // 「柔鬆蓬」可選：超低音的低通、門板的高通改成 12 dB 貝塞爾（重疊多一點，低頻更蓬）；換風格或取消勾選時恢復原本的分頻
  const xoTargets = () => styleChans().filter(({ c }) => {
    const t = c.role.type;
    if (t) return t === 'sub' || ((t === 'woof' || t === 'pass' || t === 'full') && c.xo.hf > 20 && c.xo.hf <= 200);
    return (c.xo.lf < 20000 && c.xo.lf <= 250) || (c.xo.hf > 20 && c.xo.hf <= 200);
  });
  async function applySoftXo(id, onMsg) {
    const want = id === 'soft' && W.softXo !== false;
    if (want) {
      W.xoBase = W.xoBase || {};
      for (const { c, i } of xoTargets()) {
        if (!W.xoBase[i]) W.xoBase[i] = { ...c.xo };
        const isSub = c.role.type ? c.role.type === 'sub' : (c.xo.lf < 20000 && c.xo.lf <= 250);
        const nx = { ...W.xoBase[i] };
        if (isSub) { nx.lt = 1; nx.ls = 1; } else { nx.ht = 1; nx.hs = 1; }
        if (JSON.stringify(nx) !== JSON.stringify(c.xo)) { c.xo = nx; if (onMsg) onMsg(`分頻改柔 CH${i + 1}…`); await C().sendXo(i); }
      }
      W.xoSoftOn = true;
    } else if (W.xoBase) {
      for (const [i, x] of Object.entries(W.xoBase)) { const c = S().ch[+i]; if (!c) continue; c.xo = { ...x }; if (onMsg) onMsg(`恢復分頻 CH${+i + 1}…`); await C().sendXo(+i); }
      W.xoBase = null; W.xoSoftOn = false;
    }
    persist();
  }

  // ---------- 7. 盲聽微調 ----------
  // 每個使用中的聲道保留三段當音調控制：第 1 段→低架 120 Hz、第 2 段→峰值 2.5 kHz、第 31 段→高架 8 kHz
  const DIMS = [{ k: 'bass', n: '低頻份量', band: 0, f: 120, t: 1, qi: 14 }, { k: 'voice', n: '人聲存在感', band: 1, f: 2500, t: 0, qi: 100 }, { k: 'treble', n: '高頻亮度', band: 30, f: 8000, t: 2, qi: 14 }];
  const ROUNDS = [3, 1.5, 0.75];
  let blind = null;
  async function setTone(vals) {
    for (const { c, i } of used()) for (const d of DIMS) { const e = c.eq[d.band]; Object.assign(e, { f: d.f, t: d.t, qi: d.qi, g: vals[d.k] }); await C().sendBand(i, d.band); }
  }
  function vTone(b) {
    if (needConn(b)) return;
    b.innerHTML = `<h2>盲聽微調</h2><p>用車機播你最熟悉的音樂（音量適中）。每題切換 A／B，選比較喜歡的，不用知道哪個是哪個。共 ${DIMS.length * ROUNDS.length} 題。</p><div id="dwBl"></div>`;
    renderBlind();
  }
  function pair() {
    const d = DIMS[blind.dim], v = blind.vals[d.k], s = ROUNDS[blind.round];
    blind.pair = { lo: Math.max(-6, v - s), hi: Math.min(6, v + s), A: Math.random() < 0.5 ? 'lo' : 'hi' };
  }
  async function listen(which) {
    const d = DIMS[blind.dim], p = blind.pair, side = which === 'A' ? p.A : (p.A === 'lo' ? 'hi' : 'lo');
    blind.now = which; document.querySelectorAll('.abBig').forEach(x => x.classList.toggle('on', x.dataset.w === which));
    await setTone({ ...blind.vals, [d.k]: p[side] });
  }
  function renderBlind() {
    const el = $('dwBl'); if (!el) return;
    if (!blind) blind = { dim: 0, round: 0, n: 0, vals: { ...W.tone } };
    if (blind.done) {
      el.innerHTML = `<div class="wcard"><b>結果</b><table class="wt">${DIMS.map(d => `<tr><td>${d.n}</td><td><b>${blind.vals[d.k] > 0 ? '+' : ''}${fmt(blind.vals[d.k])} dB</b></td></tr>`).join('')}</table>
        <button class="btn primary" id="dwBlOk">就用這個</button> <button class="btn ghost" id="dwBlRe">重新來一次</button></div>`;
      $('dwBlOk').onclick = async () => { W.tone = { ...blind.vals }; persist(); await setTone(W.tone); C().save(); A().toast('已套用'); go(W.step + 1); };
      $('dwBlRe').onclick = () => { blind = null; renderBlind(); };
      return;
    }
    if (!blind.pair) { pair(); listen('A'); }
    const d = DIMS[blind.dim], tot = DIMS.length * ROUNDS.length;
    el.innerHTML = `<div class="wcard blind"><div class="bhead"><span>第 ${blind.n + 1} / ${tot} 題</span><span class="note">目前：<b>${d.n}</b></span></div>
      <div class="prog"><div style="width:${blind.n / tot * 100}%"></div></div>
      <div class="abrow"><button class="abBig ${blind.now === 'A' ? 'on' : ''}" data-w="A">A</button><button class="abBig ${blind.now === 'B' ? 'on' : ''}" data-w="B">B</button></div>
      <p class="note" style="text-align:center">切換後等一秒再聽（DSP 需要一點時間更新）</p>
      <div class="abchoose"><button class="btn" id="bA">A 比較好</button><button class="btn ghost" id="bS">聽不出差別</button><button class="btn" id="bB">B 比較好</button></div></div>`;
    el.querySelectorAll('.abBig').forEach(x => x.onclick = () => listen(x.dataset.w));
    const choose = (c) => {
      const p = blind.pair;
      if (c !== 'S') { const side = c === 'A' ? p.A : (p.A === 'lo' ? 'hi' : 'lo'); blind.vals[d.k] = p[side]; }
      blind.n++; blind.pair = null;
      if (++blind.round >= ROUNDS.length) { blind.round = 0; blind.dim++; }
      if (blind.dim >= DIMS.length) blind.done = true;
      renderBlind();
    };
    $('bA').onclick = () => choose('A'); $('bB').onclick = () => choose('B'); $('bS').onclick = () => choose('S');
  }

  // ---------- 8. 儲存完成 ----------
  function vDone(b) {
    if (needConn(b)) return;
    const list = used(), PR = window.CapyDspPresets;
    const blank = PR.blankSlots(), orig = (W.origCur && W.origCur[0]) || W.origSlot || S().slot;
    const sug = W.saveSlot || blank.find(n => n !== orig) || P().SLOTS.find(n => n !== orig);
    b.innerHTML = `<h2>儲存完成</h2>
      <table class="wt full"><tr><th>聲道</th><th>喇叭</th><th>分頻</th><th>延遲</th><th>音量</th><th>相位</th></tr>
      ${list.map(({ c, i }) => `<tr><td>CH${i + 1} ${esc(c.role.pos)}</td><td>${tName(c.role.type)}</td><td class="note">${c.xo.hf > 20 ? c.xo.hf : '—'} / ${c.xo.lf < 20000 ? c.xo.lf : '—'} Hz</td><td>${fmt(c.delay / 48, 3)} ms</td><td>${c.vol} dB</td><td>${c.pol ? '反相' : '正相'}</td></tr>`).join('')}</table>
      <div class="wcard"><b>存進 DSP 的哪一組音效？</b>
        <p class="note">DSP 可以存 ${P().SLOTS.length} 組音效。建議存到<b>另一組</b>（不要蓋掉原本的「${esc(PR.nameOf(orig))}」），這樣可以隨時切換，比較調音前後的差別。</p>
        <div class="mrow">存到 <select id="dwSlot">${P().SLOTS.map(n => `<option value="${n}" ${n === sug ? 'selected' : ''}>${esc(PR.nameOf(n))}${n === orig ? '（調音前的設定）' : blank.includes(n) ? '（空白）' : ''}</option>`).join('')}</select>
        名稱 <input id="dwSlotName" maxlength="16" value="${esc(W.slotName || 'Capy 調音 ' + new Date().toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' }))}" style="width:150px"></div>
        <p class="note warn" id="dwSlotWarn"></p>
        <button class="btn primary" id="dwSave">儲存到 DSP</button> <button class="btn ghost" id="dwExp">另存設定檔（.dsps）</button></div>
      <div class="wcard" id="dwCmp" ${W.savedSlot ? '' : 'hidden'}><b>比較調音前後</b><p class="note">播放熟悉的音樂，切換聽聽看。DSP 會停在你最後選的那組，熄火後也會記住。</p>
        <div class="mrow"><button class="btn" id="dwOld">調音前（${esc(PR.nameOf(orig))}）</button><button class="btn primary" id="dwNew">調音後（${esc(PR.nameOf(W.savedSlot || sug))}）</button></div></div>
      ${W.backup ? `<p class="note">調音前的備份：${esc(W.backup)}</p>` : ''}`;
    const warn = () => { const n = +$('dwSlot').value; $('dwSlotWarn').className = 'note ' + (n === W.savedSlot ? 'good' : 'warn'); $('dwSlotWarn').textContent = n === W.savedSlot ? '✅ 調音結果已存在這一組，熄火後也會保留。' : n === orig ? `⚠ 會覆蓋調音前的設定（桌面有備份檔）。` : blank.includes(n) ? '' : `這一組原本有設定，會被覆蓋。`; };
    $('dwSlot').onchange = warn; warn();
    $('dwSave').onclick = async () => {
      const n = +$('dwSlot').value; W.saveSlot = n; W.slotName = $('dwSlotName').value.trim(); persist();
      const m = PR._meta(); m[n] = Object.assign(m[n] || {}, { name: W.slotName || `音效 ${n}` });
      $('dwSave').disabled = true;
      const same = await PR.saveTo(n, '調音精靈');
      $('dwSave').disabled = false;
      if (same === S().ch.length) { W.savedSlot = n; persist(); vDone(b); }
    };
    $('dwExp').onclick = () => C().exportDsps();
    if ($('dwOld')) { $('dwOld').onclick = () => PR.use(orig, true).then(() => A().toast('現在是：調音前')); $('dwNew').onclick = () => PR.use(W.savedSlot, true).then(() => A().toast('現在是：調音後')); }
  }

  window.CapyDspWizard = { open, go, _W: () => W, applySoftXo, makePlan, finalEq, styleCurve, STYLES, _MEAS: MEAS, applyStyle, setBaseFromCurrent, baseInfo, resetAllEq, slotRecord, quickEq, TARGETS, T, tgtSvg, persist: () => persist() };
})();
