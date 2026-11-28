// Capy EQ - 車用 DSP 音效組管理（全音素 6 組；JBL 依機器回報的組數）
// 讀取（不切換）：B4 slot n idx AB；切換：B4 slot n idx 00；存入：B3 slot n idx 00（296 bytes）＋讀回比對
(function () {
  const A = () => window.CapyApp, C = () => window.CapyCarDsp, P = () => window.CapyDspProto;
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const slots = () => (P() && P().SLOTS) || [1, 2, 3, 4, 5, 6];
  const KEY = window.CapyBrand ? window.CapyBrand.key('capyeq.dsppresets') : 'capyeq.dsppresets';
  const caps = () => (P() && P().caps) || { peek: true, files: true };
  const store = { get() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } }, set(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch {} } };
  // meta[n] = { name, note, savedAt, byCapy }
  let meta = Object.assign({}, store.get());
  const nameOf = (n) => (meta[n] && meta[n].name) || `音效 ${n}`;
  const persist = () => store.set(meta);
  let cache = {}; // n -> { chs, at }
  let root, mode = 'manage', pickCb = null, picked = null, busy = false;

  const sig = (chs) => chs.map(c => c ? Array.from(P().buildTable(c)).join(',') : 'x').join('|');
  const liveSig = () => sig(C().state().ch);
  function summary(chs) {
    if (chs && !caps().peek && chs.every(c => !c)) return { txt: '要切換過去才看得到內容', blank: false, unknown: true };
    if (!chs || chs.some(c => !c)) return { txt: '讀取失敗', blank: false };
    const used = chs.filter(c => c.on && (c.xo.hf > 20 || c.xo.lf < 20000 || c.delay || c.eq.some(e => e.g)));
    const eqN = chs.reduce((s, c) => s + c.eq.filter(e => e.g).length, 0);
    const dl = chs.filter(c => c.delay).length, xo = chs.filter(c => c.xo.hf > 20 || c.xo.lf < 20000).length;
    const blank = !used.length;
    return { blank, txt: blank ? '空白（全部預設值）' : `${xo} 個聲道有分頻 · ${dl} 個有延遲 · EQ 調整 ${eqN} 段`, eqN, dl, xo };
  }
  const current = () => { const ls = liveSig(), m = slots().filter(n => cache[n] && sig(cache[n].chs) === ls), sl = C().state().slot; return m.includes(sl) ? [sl] : m; };

  async function readAllSlots(onProg) {
    for (const n of slots()) { const chs = await P().peekSlot(n, (ch) => onProg && onProg(n, ch)); cache[n] = { chs, at: Date.now() }; }
  }

  function open(opts = {}) {
    mode = opts.pick ? 'pick' : 'manage'; pickCb = opts.onPick || null; picked = opts.default || null;
    if (!root) {
      root = document.createElement('div'); root.className = 'modal presetm'; root.hidden = true;
      document.body.appendChild(root);
    }
    root.hidden = false; render();
    if (P().connected() && !Object.keys(cache).length) refresh();
  }
  const close = () => { root.hidden = true; C().render(); };

  async function refresh() {
    if (!P().connected()) return A().toast('請先連線', true);
    if (busy) return; busy = true; render();
    try { await readAllSlots((n, ch) => { const el = $('pmMsg'); if (el) el.textContent = `讀取音效 ${n}　CH${ch + 1}…`; }); }
    finally { busy = false; render(); }
  }

  function render() {
    if (!root || root.hidden) return;
    const S = C().state(), cur = current(), live = S.slot;
    const dirty = caps().peek && Object.keys(cache).length === slots().length && !cur.length;
    root.innerHTML = `<div class="mbox wide"><div class="mhead"><b>🎚 ${mode === 'pick' ? '選擇要存入的音效' : `DSP 的 ${slots().length} 組音效`}</b><div class="spacer"></div>
        <span class="note" id="pmMsg">${busy ? '讀取中…' : Object.keys(cache).length ? '已讀取 ' + new Date(Math.min(...Object.values(cache).map(c => c.at))).toLocaleTimeString('zh-TW', { hour12: false }) : ''}</span>
        <button class="btn sm" id="pmRef" ${busy ? 'disabled' : ''}>↻ ${caps().peek ? `讀取 ${slots().length} 組` : '讀取目前這組'}</button><button class="btn sm ghost" id="pmX">關閉 ✕</button></div>
      ${dirty ? `<div class="pwarn"><b>⚠ DSP 現在的聲音沒有存在任何一組音效裡</b><span class="note">（有還沒存的調整）切換音效之前，先按某一組的「存入目前設定」，不然會不見。</span></div>` : ''}
      ${!caps().peek ? `<p class="note">JBL 的 DSP 不能「不切換就偷看」其他組音效，所以只有目前使用中的那一組看得到內容；其他組按「切換使用」就會讀進來。</p>` : ''}
      ${mode === 'pick' ? `<p class="note">建議存到<b>空白</b>或<b>不常用</b>的那一組，原本的設定就會保留，隨時可以切回去比較。</p>` : ''}
      <div class="pgrid">${slots().map(n => card(n, cur, live)).join('')}</div>
      ${mode === 'manage' ? `<div class="wcard"><b>快速比較兩組音效</b><div class="mrow">
          <select id="pmA">${slots().map(n => `<option value="${n}" ${n === (meta._a || 1) ? 'selected' : ''}>${esc(nameOf(n))}</option>`).join('')}</select>
          <button class="btn" id="pmPlayA">聽 A</button><span class="note">↔</span><button class="btn" id="pmPlayB">聽 B</button>
          <select id="pmB">${slots().map(n => `<option value="${n}" ${n === (meta._b || 2) ? 'selected' : ''}>${esc(nameOf(n))}</option>`).join('')}</select>
          <span class="note">切換約 1 秒；DSP 停在最後聽的那組</span></div></div>` : `<div class="mfoot"><button class="btn ghost" id="pmCancel">取消</button><button class="btn primary" id="pmOk" ${picked ? '' : 'disabled'}>存到「${esc(picked ? nameOf(picked) : '—')}」</button></div>`}
    </div>`;
    $('pmX').onclick = close; $('pmRef').onclick = refresh;
    root.querySelectorAll('.pcard').forEach(el => {
      const n = +el.dataset.n;
      if (mode === 'pick') el.onclick = (e) => { if (e.target.closest('input')) return; picked = n; render(); };
      const q = (k) => el.querySelector(`[data-a="${k}"]`);
      const nm = el.querySelector('input.pname');
      if (nm) nm.onchange = () => { meta[n] = Object.assign(meta[n] || {}, { name: nm.value.trim() || `音效 ${n}` }); persist(); };
      if (q('use')) q('use').onclick = () => use(n);
      if (q('save')) q('save').onclick = () => confirmSave(n);
      if (q('copy')) q('copy').onclick = () => copyDialog(n);
      if (q('exp')) q('exp').onclick = () => exportSlot(n);
    });
    if (mode === 'manage') {
      const ab = async (w) => { const n = +$(w === 'A' ? 'pmA' : 'pmB').value; meta._a = +$('pmA').value; meta._b = +$('pmB').value; persist(); await use(n, true); };
      $('pmPlayA').onclick = () => ab('A'); $('pmPlayB').onclick = () => ab('B');
    } else {
      $('pmCancel').onclick = close;
      $('pmOk').onclick = async () => { const n = picked; close(); if (pickCb) await pickCb(n); };
    }
  }
  function card(n, cur, live) {
    const c = cache[n], sm = c ? summary(c.chs) : null, m = meta[n] || {};
    const isCur = cur.includes(n) || (!Object.keys(cache).length && n === live);
    const tags = [isCur ? '<span class="tag on">使用中</span>' : '', sm && sm.blank ? '<span class="tag">空白</span>' : '', m.byCapy ? '<span class="tag capy">Capy 調音</span>' : ''].join('');
    return `<div class="pcard ${mode === 'pick' && picked === n ? 'sel' : ''} ${isCur ? 'cur' : ''}" data-n="${n}">
      <div class="ph"><span class="pn">${n}</span><input class="pname" value="${esc(nameOf(n))}" maxlength="16">${tags}</div>
      <div class="ps">${c ? esc(sm.txt) : '<span class="note">尚未讀取</span>'}</div>
      ${m.savedAt ? `<div class="note">上次用 Capy 存入：${new Date(m.savedAt).toLocaleString('zh-TW', { hour12: false })}${m.note ? '　' + esc(m.note) : ''}</div>` : ''}
      ${c && !sm.blank ? `<div class="pmini">${c.chs.map((t, i) => t ? `<span class="${t.on && (t.xo.hf > 20 || t.xo.lf < 20000 || t.eq.some(e => e.g) || t.delay) ? 'u' : ''}" title="CH${i + 1}">${i + 1}</span>` : '').join('')}</div>` : ''}
      ${mode === 'manage' ? `<div class="pa"><button class="btn sm ${isCur ? 'ghost' : 'primary'}" data-a="use" ${isCur ? 'disabled' : ''}>${isCur ? '使用中' : '切換使用'}</button>
        <button class="btn sm ghost" data-a="save">存入目前設定</button>${caps().peek ? '<button class="btn sm ghost" data-a="copy">複製到…</button>' : ''}${caps().files ? '<button class="btn sm ghost" data-a="exp">匯出</button>' : ''}</div>` : ''}
    </div>`;
  }

  async function use(n, quiet) {
    if (!P().connected()) return A().toast('請先連線', true);
    const S = C().state(), cur = current();
    const go = async () => {
      await C().clearSolo();
      const el = $('pmMsg'); if (el) el.textContent = `切換到 ${nameOf(n)}…`;
      await P().loadSlot(n); S.slot = n; await C().readAll();
      if (!cache[n]) cache[n] = { chs: await P().peekSlot(n), at: Date.now() };
      render(); if (!quiet) A().toast(`已切換到「${nameOf(n)}」`);
    };
    if (cache[S.slot] && !cur.length && !quiet) A().modal('目前的調整還沒存', `<p>切換到「${esc(nameOf(n))}」後，現在還沒存的調整會不見。</p>`, [['不存，直接切換', go], ['先存起來', () => confirmSave(S.slot)], ['取消']]);
    else await go();
  }
  async function saveTo(n, note) {
    const same = await C().doSave(n);
    if (same === C().state().ch.length) { const WZ = window.CapyDspWizard, rec = WZ && WZ.slotRecord ? WZ.slotRecord() : null; meta[n] = Object.assign(meta[n] || {}, { savedAt: Date.now(), byCapy: true, note: note || '', sty: rec }); persist(); }
    cache[n] = { chs: await P().peekSlot(n), at: Date.now() };
    render();
    return same;
  }
  function confirmSave(n) {
    if (!P().connected()) return A().toast('請先連線', true);
    const c = cache[n], sm = c && summary(c.chs);
    A().modal(`存到「${nameOf(n)}」`, `<p>把 DSP 目前的設定存進「${esc(nameOf(n))}」。</p>${sm && !sm.blank ? `<p class="note warn">這一組原本有設定（${esc(sm.txt)}），會被覆蓋。不確定的話先按「匯出」備份。</p>` : ''}`,
      [['存入', () => saveTo(n)], ['取消']]);
  }
  function copyDialog(from) {
    if (!P().connected()) return A().toast('請先連線', true);
    A().modal(`把「${nameOf(from)}」複製到…`, `<div class="mrow">目的地 <select id="pmTo">${slots().filter(n => n !== from).map(n => `<option value="${n}">${esc(nameOf(n))}${cache[n] && summary(cache[n].chs).blank ? '（空白）' : ''}</option>`).join('')}</select></div><p class="note">目的地原本的設定會被覆蓋。</p>`,
      [['複製', async () => {
        const to = +$('pmTo').value;
        const chs = cache[from] ? cache[from].chs : await P().peekSlot(from);
        if (chs.some(c => !c)) return A().toast('來源讀取失敗', true);
        await P().saveSlot(chs, to);
        const back = await P().peekSlot(to), ok = sig(back) === sig(chs);
        cache[to] = { chs: back, at: Date.now() };
        meta[to] = Object.assign(meta[to] || {}, { name: meta[to] && meta[to].name || `${nameOf(from)} 副本`, savedAt: Date.now(), byCapy: true, note: `從「${nameOf(from)}」複製` }); persist();
        render(); A().toast(ok ? '已複製並確認 ✅' : '複製後比對不一致，請按「通訊紀錄」截圖', !ok);
      }], ['取消']]);
  }
  async function exportSlot(n) {
    if (!P().connected() && !cache[n]) return A().toast('請先連線', true);
    const chs = cache[n] ? cache[n].chs : await P().peekSlot(n);
    if (chs.some(c => !c)) return A().toast('讀取失敗', true);
    const data = P().buildDsps(chs, C().state().header);
    const t = new Date(), p2 = (x) => String(x).padStart(2, '0');
    const name = `${nameOf(n).replace(/[\\/:*?"<>|]/g, '_')}-${t.getFullYear()}${p2(t.getMonth() + 1)}${p2(t.getDate())}.dsps`;
    if (window.capy && window.capy.saveBinary) { const r = await window.capy.saveBinary(name, data.buffer); if (r) A().toast('已匯出：' + r); }
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = name; a.click(); }
  }
  // 調音精靈開始前：把 6 組全部備份到桌面
  async function backupAll(prefix) {
    const t = new Date(), p2 = (x) => String(x).padStart(2, '0'), stamp = `${t.getFullYear()}${p2(t.getMonth() + 1)}${p2(t.getDate())}-${p2(t.getHours())}${p2(t.getMinutes())}`;
    if (!caps().files) { // JBL：沒有原廠設定檔，備份目前的設定（Capy 的 JSON）
      const S = C().state(), name = `${prefix || 'DSP備份'}-${P().label || 'DSP'}-${stamp}-音效${S.slot}.json`.replace(/\s+/g, '');
      const data = new TextEncoder().encode(JSON.stringify({ brand: P().brand, slot: S.slot, devName: S.devName, ch: S.ch }, null, 1));
      try { return [window.capy && window.capy.saveDesktopBinary ? await window.capy.saveDesktopBinary(name, data.buffer) : name]; } catch { return []; }
    }
    await readAllSlots();
    const out = [];
    for (const n of slots()) {
      const chs = cache[n].chs; if (chs.some(c => !c)) continue;
      const data = P().buildDsps(chs, C().state().header), name = `${prefix || 'DSP備份'}-${stamp}-音效${n}.dsps`;
      try { out.push(window.capy && window.capy.saveDesktopBinary ? await window.capy.saveDesktopBinary(name, data.buffer) : name); } catch {}
    }
    return out;
  }
  const blankSlots = () => slots().filter(n => cache[n] && summary(cache[n].chs).blank);

  window.CapyDspPresets = { open, refresh, use, saveTo, exportSlot, backupAll, current, blankSlots, nameOf, summary, _cache: () => cache, _meta: () => meta };
})();
