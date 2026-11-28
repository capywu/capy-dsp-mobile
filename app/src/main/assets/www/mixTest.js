// Capy EQ - 混音相減檢測（為「環繞感：後門送 左−右」做準備）
// 混音格式（實錄確認）：聲道表第 33、34 筆，每個輸入 1 byte，0–100（%），共 16 個輸入
// 檢測：讓一支喇叭播放左右完全一樣的測試聲（單聲道），比較
//   ① 只有左　② 左＋右　③ 左＋(−右)（兩種可能的負數寫法）
// 如果 DSP 真的會相減，③ 左右互相抵消，聲音會幾乎消失（比 ① 小 10 dB 以上）。
// 結束時一定恢復原本的混音。
(function () {
  const A = () => window.CapyApp, C = () => window.CapyCarDsp, P = () => window.CapyDspProto, M = () => window.CapyMeasure, MS = () => window.CapyDspMeasure;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const fmt = (n, d = 1) => (Math.round(n * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d);
  // 「負 100%」可能的寫法：有號數（−100 = 0x9C）、最高位當反相旗標（0x80 + 100 = 0xE4）
  const NEG = [{ k: 'int8', n: '有號數（0x9C）', v: 0x9C }, { k: 'flag', n: '反相旗標（0xE4）', v: 0xE4 }];
  let root, R = null, busy = false, keep = null;

  const S = () => C().state();
  const mixOf = (c) => { const b = (c.raw || '').split(' ').map(h => parseInt(h, 16)); return b.length >= 296 ? b.slice(33 * 8, 35 * 8) : null; };
  // 左、右輸入：用前左／前右聲道目前混到哪些輸入來判斷
  function lrInputs() {
    const ch = S().ch, find = (re, fb) => ch.findIndex(c => re.test((c.role && c.role.pos) || '')) >= 0 ? ch.findIndex(c => re.test(c.role.pos)) : fb;
    const fl = mixOf(ch[find(/前左/, 0)]), fr = mixOf(ch[find(/前右/, 1)]);
    let L = fl ? fl.map((v, i) => v ? i : -1).filter(i => i >= 0) : [], Rr = fr ? fr.map((v, i) => v ? i : -1).filter(i => i >= 0) : [];
    if (!L.length || !Rr.length || L.some(i => Rr.includes(i))) { L = [0, 4]; Rr = [1, 5]; }
    const n = Math.min(L.length, Rr.length); L = L.slice(0, n); Rr = Rr.slice(0, n); // 左右一對一，才會完整抵消
    return { L, R: Rr };
  }
  function pickChannel() {
    const ch = S().ch;
    let i = ch.findIndex(c => /後/.test((c.role && c.role.pos) || '') && c.role.type !== 'none');
    if (i < 0) i = ch.findIndex(c => c.role && c.role.type && c.role.type !== 'sub' && c.role.type !== 'none' && c.role.type !== 'tw');
    return i < 0 ? 2 : i;
  }

  function open() {
    if (!root) { root = document.createElement('div'); root.className = 'wiz'; root.hidden = true; document.body.appendChild(root); }
    root.hidden = false; view();
  }
  function close() { if (busy) return A().toast('檢測中，請等它結束', true); stopKeep(); root.hidden = true; }

  function view() {
    const ch = S().ch, t = R ? R.ch : pickChannel(), lr = lrInputs();
    root.innerHTML = `<div class="wbox mixt"><div class="whead"><b>🎛 混音相減檢測</b><span class="wsub">確認 DSP 能不能把「左−右」送到後門（環繞感）</span><div class="spacer"></div><button class="btn sm ghost" id="mtX">關閉 ✕</button></div>
      <div class="bpbody">
        <p>錄音裡的空間感、殘響，主要藏在「左右聲道不一樣的地方」。把<b>左減右</b>送到後門再延遲一點，就會有包圍的空間感（老式 Hafler 環繞的原理）。但要 DSP 的混音能做「相減」才行，這個檢測會自動確認。</p>
        <div class="bigchk">
          <div><span>1</span>DSP 已連線（${C().connected() ? '✅ 已連線' : '<b>還沒連線</b>，請先按「連線 DSP」'}）</div>
          <div><span>2</span>${window.AndroidBle ? '手機' : '筆電'}用<b>藍牙連到車機</b>放測試聲（跟自動量測一樣），車機音量開到平常大小</div>
          <div><span>3</span>${window.AndroidBle ? '手機' : '筆電'}放在測試喇叭附近（後座中間就好），車內保持安靜</div>
        </div>
        <div class="wcard"><b>設定</b>
          <div class="mrow">測試喇叭 <select id="mtCh">${ch.map((c, i) => `<option value="${i}" ${i === t ? 'selected' : ''}>CH${i + 1} ${esc((c.role && c.role.pos) || '')} ${esc(c.name || '')}</option>`).join('')}</select>
          <span class="note">左輸入：${lr.L.map(i => '輸入 ' + (i + 1)).join('、')}　右輸入：${lr.R.map(i => '輸入 ' + (i + 1)).join('、')}</span></div>
          <div class="mrow" style="margin-top:8px">方式 <div class="seg sm" id="mtMode"><button data-v="mic" class="on">麥克風自動判斷</button><button data-v="ear">用耳朵聽</button></div></div>
          <p class="note">只會暫時改這一個喇叭的混音，檢測完一定恢復原本的設定。測試時其他喇叭會暫時靜音。</p></div>
        <div class="mrow"><button class="btn primary big" id="mtGo" ${C().connected() ? '' : 'disabled'}>▶ 開始檢測（約 30 秒）</button><span class="note" id="mtMsg"></span></div>
        <div class="prog" id="mtProg" hidden><div></div></div>
        <div id="mtRes">${R && R.done ? resultHtml() : ''}</div>
      </div></div>`;
    $('mtX').onclick = close;
    let mode = 'mic';
    $('mtMode').querySelectorAll('button').forEach(b => b.onclick = () => { mode = b.dataset.v; $('mtMode').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); });
    $('mtGo').onclick = () => (mode === 'mic' ? runMic : runEar)(+$('mtCh').value);
    if ($('mtShow')) $('mtShow').onclick = () => window.capy && window.capy.showFile(R.file);
  }

  // ---------- 共用：寫入混音、讀回 ----------
  async function setMix(ch, bytes16) {
    const a = Uint8Array.from(bytes16.slice(0, 8)), b = Uint8Array.from(bytes16.slice(8, 16));
    const ok1 = await P().write(3, ch, 33, a, `CH${ch + 1} 混音 1–8`), ok2 = await P().write(3, ch, 34, b, `CH${ch + 1} 混音 9–16`);
    return ok1 && ok2;
  }
  async function readMix(ch) {
    const t = await P().read(3, ch, 0xAB); if (!t || t.len !== 296) return null;
    return Array.from(t.data.slice(33 * 8, 35 * 8));
  }
  const build = (lr, wl, wr) => { const m = new Array(16).fill(0); lr.L.forEach(i => { m[i] = wl; }); lr.R.forEach(i => { m[i] = wr; }); return m; };
  async function only(i) { for (let j = 0; j < 10; j++) await P().writeChan(j, { ...S().ch[j], on: j === i ? true : (S().ch[j].on && false) }); }
  async function restoreChans() { for (let j = 0; j < 10; j++) await C().sendChan(j); }
  function startKeep() { // 藍牙不中斷：持續送極小的聲音
    if (keep) return; const ctx = A().ctx(), sr = ctx.sampleRate, b = ctx.createBuffer(1, sr, sr), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * 3e-5;
    const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; s.connect(ctx.destination); s.start(); keep = s;
  }
  function stopKeep() { if (keep) { try { keep.stop(); } catch {} keep = null; } }

  // ---------- 麥克風自動判斷 ----------
  async function runMic(ch) {
    if (!C().connected()) return A().toast('請先連線 DSP', true);
    busy = true; const btn = $('mtGo'), msg = $('mtMsg'), pg = $('mtProg'); btn.disabled = true; pg.hidden = false;
    const lr = lrInputs(), orig = mixOf(S().ch[ch]);
    R = { created: new Date().toISOString(), ch, lr, orig, rows: [], readback: {}, done: false, mode: 'mic' };
    const steps = 3 + NEG.length; let n = 0; const prog = (t) => { n++; msg.textContent = t; pg.firstElementChild.style.width = (n / steps * 100) + '%'; };
    try {
      A().setMode('measure');
      if (!M().an) await M().openMic();
      startKeep(); await sleep(1200);
      await C().clearSolo(); await only(ch);
      const sr = A().ctx().sampleRate, sweep = MS().makeSweep(sr, 1.5), FQ = C().FREQS;
      const meas = async (label, mix, key) => {
        prog(`量測：${label}`);
        await setMix(ch, mix); await sleep(250);
        const back = await readMix(ch); R.readback[key] = back;
        const m = await MS().measure(sweep, { levelDb: -14, tail: 1.3, irLen: 1.0 });
        const a = MS().analyze(m.ir, m.sr, 'full', FQ);
        R.rows.push({ key, label, mix, back, db: a.levelDb, snr: a.snr, peak: m.peakDb });
        return a.levelDb;
      };
      const dL = await meas('只有左', build(lr, 100, 0), 'L');
      const dLR = await meas('左＋右', build(lr, 100, 100), 'LR');
      for (const c of NEG) await meas(`左＋(−右)：${c.n}`, build(lr, 100, c.v), c.k);
      R.dL = dL; R.dLR = dLR;
      R.verdict = R.rows.filter(r => NEG.some(c => c.k === r.key)).map(r => ({ key: r.key, drop: dL - r.db, stored: r.back ? r.back[lr.R[0]] : null }));
      const win = R.verdict.find(v => v.drop >= 10);
      R.works = !!win; R.encoding = win ? win.key : null; R.sane = dLR - dL > 3; // 左＋右要比只有左大，代表測試聲真的是左右都有
    } catch (e) { R.error = e.message; }
    finally {
      prog('恢復原本的混音…');
      if (orig) await setMix(ch, orig);
      await restoreChans(); stopKeep(); A().setMode('normal');
      busy = false; btn.disabled = false; pg.hidden = true; msg.textContent = '';
    }
    R.done = true; await saveReport(); view();
  }

  // ---------- 用耳朵聽 ----------
  let noise = null;
  function playMono() {
    stopMono(); const ctx = A().ctx(), sr = ctx.sampleRate, b = ctx.createBuffer(1, sr * 4, sr), d = b.getChannelData(0);
    let x = 0; for (let i = 0; i < d.length; i++) { x = 0.97 * x + (Math.random() * 2 - 1) * 0.1; d[i] = x * 0.5; } // 帶一點低頻的粉紅噪音
    const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; const g = ctx.createGain(); g.gain.value = 0.3; s.connect(g); g.connect(ctx.destination); s.start(); noise = s;
  }
  function stopMono() { if (noise) { try { noise.stop(); } catch {} noise = null; } }
  async function runEar(ch) {
    if (!C().connected()) return A().toast('請先連線 DSP', true);
    busy = true; const lr = lrInputs(), orig = mixOf(S().ch[ch]);
    R = { created: new Date().toISOString(), ch, lr, orig, rows: [], readback: {}, done: false, mode: 'ear' };
    await C().clearSolo(); await only(ch); startKeep(); playMono();
    const opts = [['A', '左＋右', build(lr, 100, 100), 'LR'], ...NEG.map((c, i) => [String.fromCharCode(66 + i), `左＋(−右)：${c.n}`, build(lr, 100, c.v), c.k])];
    const box = $('mtRes');
    box.innerHTML = `<div class="wcard"><b>用耳朵聽：測試喇叭正在播放沙沙聲</b><p class="note">依序按 A、B、C，聽聲音大小。如果 B 或 C 的聲音<b>明顯變很小、幾乎聽不到</b>，就代表 DSP 會相減。</p>
      <div class="abrow">${opts.map(o => `<button class="abBig" data-k="${o[0]}">${o[0]}</button>`).join('')}</div>
      <p class="note" id="mtNow"></p>
      <div class="mrow"><span>結果：</span>${NEG.map((c, i) => `<button class="btn sm" data-ans="${c.k}">${String.fromCharCode(66 + i)} 幾乎沒聲音</button>`).join('')}<button class="btn sm ghost" data-ans="none">都差不多大聲</button></div></div>`;
    box.querySelectorAll('.abBig').forEach(b => b.onclick = async () => {
      const o = opts.find(x => x[0] === b.dataset.k); box.querySelectorAll('.abBig').forEach(x => x.classList.toggle('on', x === b));
      $('mtNow').textContent = `切換到 ${o[0]}：${o[1]}…`; await setMix(ch, o[2]); R.readback[o[3]] = await readMix(ch); $('mtNow').textContent = `現在是 ${o[0]}：${o[1]}`;
    });
    box.querySelectorAll('[data-ans]').forEach(b => b.onclick = async () => {
      stopMono(); stopKeep();
      if (orig) await setMix(ch, orig); await restoreChans();
      R.works = b.dataset.ans !== 'none'; R.encoding = R.works ? b.dataset.ans : null; R.done = true; busy = false;
      await saveReport(); view();
    });
  }

  function resultHtml() {
    const lr = R.lr;
    const rows = R.mode === 'mic' ? `<table class="wt full"><tr><th>混音</th><th>量到的音量</th><th>DSP 讀回的數值</th></tr>
      ${R.rows.map(r => `<tr><td>${esc(r.label)}</td><td>${fmt(r.db - R.dL)} dB</td><td class="note">${r.back ? lr.R.map(i => r.back[i]).join('、') : '—'}</td></tr>`).join('')}</table>` : '';
    const stored = R.readback && NEG.map(c => R.readback[c.k] ? `${c.n} → 讀回 ${lr.R.map(i => R.readback[c.k][i]).join('、')}` : '').filter(Boolean).join('；');
    return `<div class="wcard"><b>${R.error ? '⚠ 檢測中斷' : R.works ? '✅ 可以相減！' : '❌ 不能相減'}</b>
      ${R.error ? `<p class="note warn">${esc(R.error)}</p>` : R.works ? `<p>DSP 會把「左＋(−右)」真的相減，寫法是「${esc((NEG.find(c => c.k === R.encoding) || {}).n)}」。可以做「環繞感」功能了。</p>` : `<p>負數的混音值沒有產生相減效果${R.sane === false ? '（而且「左＋右」沒有比「只有左」大聲，測試聲可能不是左右一樣，結果不一定準）' : ''}。這台 DSP 的混音可能只能 0–100%，環繞感要改用其他方法（例如手機播放器先加效果）。</p>`}
      ${rows}${stored ? `<p class="note">${esc(stored)}</p>` : ''}
      <p class="note">原本的混音已恢復。報告：${esc(R.file || '')}</p>${R.file ? '<button class="btn sm" id="mtShow">打開報告所在的資料夾</button>' : ''}</div>`;
  }
  async function saveReport() {
    const t = new Date(), p2 = (x) => String(x).padStart(2, '0');
    const name = `CapyEQ-MixTest-${t.getFullYear()}${p2(t.getMonth() + 1)}${p2(t.getDate())}-${p2(t.getHours())}${p2(t.getMinutes())}.json`;
    try { R.file = window.capy ? await window.capy.saveDesktop(name, JSON.stringify({ format: 'capyeq-mixtest-1', dsp: S().devName, ...R }, null, 1)) : name; } catch (e) { R.file = '儲存失敗：' + e.message; }
    if (R.works) { S().mixNeg = R.encoding; C().save(); }
  }

  window.CapyMixTest = { open, _R: () => R, NEG };
})();
