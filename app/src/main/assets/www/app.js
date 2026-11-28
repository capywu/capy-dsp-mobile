/* Capy EQ - renderer */
(() => {
  const D = window.CapyDSP, S = window.CapySpace;
  const api = window.capy || null; // null when opened in a plain browser (preview mode)
  const $ = (id) => document.getElementById(id);
  const COLORS = ['#e8a54b', '#5aa9e6', '#5bc489', '#d878d0', '#e8645a', '#8fd3d8', '#c9b458', '#9c8cf0', '#f08c6a', '#7ad08a'];
  const FMIN = 20, FMAX = 20000, DBR = 15;

  const store = {
    get(k, d) { try { const v = localStorage.getItem('capyeq.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('capyeq.' + k, JSON.stringify(v)); } catch {} },
  };

  const state = Object.assign({
    bands: [], macro: {}, presetId: 'dynaudio', masterOn: true, autoApply: true, autoPreamp: true, preamp: 0, showSpec: true,
  }, store.get('state', {}));
  if (!state.pmode) state.pmode = state.autoPreamp === false ? 'off' : 'full'; // V1.0 設定轉換
  state.space = Object.assign({ mode: 'off', amount: 45, decay: 1.8 }, state.space || {});
  const hallOn = () => state.space.mode === 'hall';
  const hallKey = () => hallOn() ? `${state.space.amount}|${state.space.decay}` : null;
  let sentHallKey = null;
  let userPresets = store.get('userPresets', []);
  let selected = -1, ab = false, apo = { found: false };
  state.chan = Object.assign({ delayL: 0, delayR: 0, gainL: 0, gainR: 0 }, state.chan || {});
  // mode：normal 一般；measure 量測中（系統與試聽都不加 EQ）；blind 盲聽（系統平直，試聽播候選曲線）
  let mode = 'normal', blindMacro = null, blindGain = 0;

  if (!store.get('state', null)) loadPreset(window.CAPY_PRESETS.find(p => p.id === 'dynaudio'), true);

  // ---------- helpers ----------
  function macroBands(macro = state.macro) {
    return window.CAPY_MACROS.filter(m => (macro[m.key] || 0) !== 0)
      .map(m => ({ on: true, type: m.type, freq: m.freq, q: m.q, gain: macro[m.key] }));
  }
  const effective = (macro) => state.bands.filter(b => b.on !== false).concat(macroBands(macro));
  const hasSides = () => state.bands.some(b => b.on !== false && b.ch && b.ch !== 'A') || state.chan.gainL !== 0 || state.chan.gainR !== 0;
  // 兩個聲道中最大的加強量（含聲道音量微調）
  function maxBoostAll(eff = effective()) {
    return Math.max(D.maxBoost(D.side(eff, 'L')) + Math.max(0, state.chan.gainL), D.maxBoost(D.side(eff, 'R')) + Math.max(0, state.chan.gainR));
  }
  function preampValue() {
    if (state.pmode === 'off') return 0;
    const k = state.pmode === 'half' ? 0.5 : 1; // 一般：只降一半，平常音量很少碰到滿格
    const m = maxBoostAll();
    let p = m > 0 ? -(m + 0.3) * k : 0;
    if (hallOn()) p += S.headroom(state.space.amount) * k;
    return Math.round(p * 2) / 2 || 0;
  }
  // 250–500 Hz 加太多容易混濁、變悶
  function muddiness() {
    const eff = effective(); let m = -Infinity;
    for (let f = 250; f <= 500; f *= 1.05) m = Math.max(m, D.response(D.side(eff, 'L'), f), D.response(D.side(eff, 'R'), f));
    return m;
  }
  let msgTimer;
  function toast(t, err) {
    const el = $('toast'); el.textContent = t; el.className = 'msg show' + (err ? ' err' : '');
    clearTimeout(msgTimer); msgTimer = setTimeout(() => el.classList.remove('show'), 3500);
  }
  function save() { store.set('state', state); }
  function changed(opts = {}) {
    save(); draw(); updatePreamp(); scheduleAudio();
    if (!opts.noTable) renderTable();
    if (state.autoApply) scheduleApply();
  }

  // ---------- presets ----------
  function loadPreset(p, silent) {
    state.bands = p.bands.map(b => ({ on: true, ...b }));
    state.macro = { ...(p.macro || {}) };
    state.space = p.space ? { ...state.space, ...p.space } : { ...state.space, mode: 'off' };
    state.presetId = p.id; selected = -1;
    if (!silent) { renderPresets(); renderMacros(); renderSpace(); changed(); }
  }
  function renderPresets() {
    const mk = (p, user) => {
      const d = document.createElement('div');
      d.className = 'preset' + (state.presetId === p.id ? ' sel' : '');
      d.innerHTML = `<span>${esc(p.name)}</span>` + (user ? '<span class="x" title="刪除">✕</span>' : '');
      d.onclick = (e) => {
        if (e.target.classList.contains('x')) {
          confirmBox('刪除設定', `確定刪除「${esc(p.name)}」？`, () => {
            userPresets = userPresets.filter(u => u.id !== p.id); store.set('userPresets', userPresets); renderPresets();
          });
          return;
        }
        loadPreset(p);
      };
      return d;
    };
    $('presetList').replaceChildren(...window.CAPY_PRESETS.map(p => mk(p)));
    const ul = $('userList');
    ul.replaceChildren(...userPresets.map(p => mk(p, true)));
    if (!userPresets.length) ul.innerHTML = '<div class="empty">還沒有，調好後按下方儲存</div>';
    const cur = window.CAPY_PRESETS.concat(userPresets).find(p => p.id === state.presetId);
    $('presetDesc').textContent = cur ? (cur.desc || '') : '';
  }
  $('savePreset').onclick = () => promptBox('儲存目前設定', '幫這組聲音取個名字：', '我的厚實聲', (name) => {
    const p = { id: 'u' + Date.now(), name, desc: '自己調的設定', bands: state.bands.map(b => ({ ...b })), macro: { ...state.macro }, space: { ...state.space } };
    userPresets.push(p); store.set('userPresets', userPresets); state.presetId = p.id; save(); renderPresets(); toast('已儲存「' + name + '」');
  });

  // ---------- macros ----------
  function renderMacros() {
    const box = $('macros'); box.innerHTML = '';
    for (const m of window.CAPY_MACROS) {
      const v = state.macro[m.key] || 0;
      const d = document.createElement('div'); d.className = 'macro';
      d.innerHTML = `<div class="row"><span>${m.label}</span><b>${v > 0 ? '+' : ''}${D.fmtNum(v)} dB</b></div>
        <div class="hint">${m.hint}</div><input type="range" min="-6" max="6" step="0.5" value="${v}">`;
      const r = d.querySelector('input'), b = d.querySelector('b');
      r.oninput = () => { const x = parseFloat(r.value); state.macro[m.key] = x; b.textContent = (x > 0 ? '+' : '') + D.fmtNum(x) + ' dB'; markCustom(); changed({ noTable: true }); };
      r.ondblclick = () => { r.value = 0; r.oninput(); };
      box.appendChild(d);
    }
  }
  $('resetMacros').onclick = () => { state.macro = {}; renderMacros(); changed(); };
  function markCustom() {
    if (state.presetId && !state.presetId.startsWith('custom')) { state.presetId = 'custom'; renderPresets(); $('presetDesc').textContent = '已修改（按「儲存目前設定」保留下來）'; }
  }

  // ---------- space mode (Gothenburg Concert Hall) ----------
  function renderSpace() {
    const on = hallOn();
    $('spOff').classList.toggle('on', !on); $('spHall').classList.toggle('on', on);
    $('spaceCtl').classList.toggle('dim', !on);
    $('spAmt').value = state.space.amount; $('spAmtV').textContent = state.space.amount + '%';
    $('spDecay').value = state.space.decay; $('spDecayV').textContent = D.fmtNum(state.space.decay) + ' 秒';
    $('spAmt').disabled = $('spDecay').disabled = !on;
  }
  const spaceChanged = (live) => { markCustom(); renderSpace(); save(); draw(); updatePreamp(); scheduleAudio(); if (!live && state.autoApply) scheduleApply(); };
  $('spOff').onclick = () => { state.space.mode = 'off'; spaceChanged(); };
  $('spHall').onclick = () => { state.space.mode = 'hall'; spaceChanged(); };
  $('spAmt').oninput = () => { state.space.amount = parseInt($('spAmt').value, 10); spaceChanged(true); };
  $('spDecay').oninput = () => { state.space.decay = parseFloat($('spDecay').value); spaceChanged(true); };
  $('spAmt').onchange = $('spDecay').onchange = () => spaceChanged();

  // ---------- 聲道校正（時間 / 音量） ----------
  function renderChan() {
    $('chDL').value = D.fmtNum(state.chan.delayL, 2); $('chDR').value = D.fmtNum(state.chan.delayR, 2);
    $('chGL').value = D.fmtNum(state.chan.gainL, 1); $('chGR').value = D.fmtNum(state.chan.gainR, 1);
    const any = state.chan.delayL || state.chan.delayR || state.chan.gainL || state.chan.gainR;
    $('chSum').textContent = any ? `左 ${D.fmtNum(state.chan.delayL, 2)} ms / ${D.fmtNum(state.chan.gainL)} dB　右 ${D.fmtNum(state.chan.delayR, 2)} ms / ${D.fmtNum(state.chan.gainR)} dB` : '未設定（左右同時、同音量）';
  }
  [['chDL', 'delayL', 0, 20], ['chDR', 'delayR', 0, 20], ['chGL', 'gainL', -12, 6], ['chGR', 'gainR', -12, 6]].forEach(([id, k, lo, hi]) => {
    $(id).oninput = () => { const v = parseFloat($(id).value); if (!isFinite(v)) return; state.chan[k] = Math.min(hi, Math.max(lo, v)); renderChan(); changed({ noTable: true }); };
  });
  $('chReset').onclick = () => { Object.assign(state.chan, { delayL: 0, delayR: 0, gainL: 0, gainR: 0 }); renderChan(); changed({ noTable: true }); };

  // ---------- band table ----------
  function renderTable() {
    const tb = document.querySelector('#bandTable tbody'); tb.innerHTML = '';
    state.bands.forEach((b, i) => {
      const tr = document.createElement('tr'); if (i === selected) tr.className = 'sel';
      const noGain = b.type === 'LP' || b.type === 'HP';
      tr.innerHTML = `<td><input type="checkbox" ${b.on !== false ? 'checked' : ''} title="啟用"></td>
        <td><span class="sw" style="background:${COLORS[i % COLORS.length]}"></span> ${i + 1}</td>
        <td><select class="ty">${Object.entries(D.TYPES).map(([k, v]) => `<option value="${k}" ${k === b.type ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
        <td><select class="chs">${Object.entries(D.CH).map(([k, v]) => `<option value="${k}" ${k === (b.ch || 'A') ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
        <td><input type="number" min="20" max="20000" step="1" value="${Math.round(b.freq)}"></td>
        <td><input type="number" min="-15" max="15" step="0.1" value="${D.fmtNum(b.gain)}" ${noGain ? 'disabled' : ''}></td>
        <td><input type="number" min="0.1" max="10" step="0.05" value="${D.fmtNum(b.q, 2)}"></td>
        <td><button class="del" title="刪除">✕</button></td>`;
      const [on, fq, gn, q] = tr.querySelectorAll('input');
      const sel = tr.querySelector('select.ty'), chs = tr.querySelector('select.chs');
      chs.onchange = () => { b.ch = chs.value; markCustom(); changed(); };
      on.onchange = () => { b.on = on.checked; markCustom(); changed({ noTable: true }); };
      sel.onchange = () => { b.type = sel.value; if (b.type === 'LP' || b.type === 'HP') b.gain = 0; markCustom(); changed(); };
      const num = (el, key, lo, hi) => el.oninput = () => { const v = parseFloat(el.value); if (!isFinite(v)) return; b[key] = Math.min(hi, Math.max(lo, v)); markCustom(); changed({ noTable: true }); };
      num(fq, 'freq', 20, 20000); num(gn, 'gain', -15, 15); num(q, 'q', 0.1, 10);
      tr.querySelector('.del').onclick = () => { state.bands.splice(i, 1); selected = -1; markCustom(); changed(); };
      tr.onmousedown = () => { if (selected !== i) { selected = i; draw(); tb.querySelectorAll('tr').forEach((r, j) => r.className = j === i ? 'sel' : ''); } };
      tb.appendChild(tr);
    });
    if (!state.bands.length) tb.innerHTML = '<tr><td colspan="8" class="empty">沒有手動頻段。可以只用右邊的快速調音，或在曲線上雙擊新增。</td></tr>';
  }
  $('addBand').onclick = () => { state.bands.push({ on: true, type: 'PK', freq: 1000, gain: 0, q: 1 }); selected = state.bands.length - 1; markCustom(); changed(); };
  $('clearBands').onclick = () => confirmBox('全部清除', '清除所有手動頻段（快速調音滑桿不受影響）？', () => { state.bands = []; selected = -1; markCustom(); changed(); });

  // ---------- graph ----------
  const cv = $('graph'), g = cv.getContext('2d');
  let W = 0, H = 0, PADL = 44, PADR = 14, PADT = 14, PADB = 26;
  const fx = (f) => PADL + (Math.log10(f / FMIN) / Math.log10(FMAX / FMIN)) * (W - PADL - PADR);
  const xf = (x) => FMIN * Math.pow(FMAX / FMIN, (x - PADL) / (W - PADL - PADR));
  const dy = (db) => PADT + (1 - (db + DBR) / (2 * DBR)) * (H - PADT - PADB);
  const yd = (y) => (1 - (y - PADT) / (H - PADT - PADB)) * 2 * DBR - DBR;
  function resize() {
    const r = cv.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    W = r.width; H = r.height; cv.width = W * dpr; cv.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0); draw();
  }
  window.addEventListener('resize', resize);
  const nodeY = (b) => (b.type === 'LP' || b.type === 'HP') ? 0 : b.gain;

  let specData = null;
  function draw() {
    if (!W) return;
    g.clearRect(0, 0, W, H);
    // bands of "thickness" region
    g.fillStyle = 'rgba(232,165,75,0.05)'; g.fillRect(fx(80), PADT, fx(400) - fx(80), H - PADT - PADB);
    g.fillStyle = 'rgba(232,165,75,0.6)'; g.font = '11px sans-serif'; g.fillText('厚實感區域', fx(80) + 6, PADT + 14);
    // grid
    g.strokeStyle = '#20252d'; g.lineWidth = 1; g.fillStyle = '#5d636d'; g.font = '11px sans-serif';
    [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].forEach(f => {
      const x = Math.round(fx(f)) + .5; g.beginPath(); g.moveTo(x, PADT); g.lineTo(x, H - PADB); g.stroke();
      g.textAlign = 'center'; g.fillText(f >= 1000 ? f / 1000 + 'k' : f, x, H - 8);
    });
    [30, 40, 60, 70, 80, 90, 300, 400, 600, 700, 800, 900, 3000, 4000, 6000, 7000, 8000, 9000].forEach(f => {
      const x = Math.round(fx(f)) + .5; g.strokeStyle = '#181c22'; g.beginPath(); g.moveTo(x, PADT); g.lineTo(x, H - PADB); g.stroke();
    });
    g.textAlign = 'right';
    for (let d = -DBR; d <= DBR; d += 3) {
      const y = Math.round(dy(d)) + .5; g.strokeStyle = d === 0 ? '#3a414c' : '#20252d';
      g.beginPath(); g.moveTo(PADL, y); g.lineTo(W - PADR, y); g.stroke();
      g.fillStyle = '#5d636d'; g.fillText((d > 0 ? '+' : '') + d, PADL - 8, y + 4);
    }
    // spectrum
    if (state.showSpec && specData) {
      g.beginPath(); g.moveTo(PADL, H - PADB);
      const n = specData.length, nyq = (audio.ctx ? audio.ctx.sampleRate : 48000) / 2;
      for (let x = PADL; x <= W - PADR; x += 2) {
        const f = xf(x), i = Math.min(n - 1, Math.round(f / nyq * n));
        const v = Math.max(0, Math.min(1, (specData[i] + 100) / 80));
        g.lineTo(x, H - PADB - v * (H - PADT - PADB) * 0.55);
      }
      g.lineTo(W - PADR, H - PADB); g.closePath(); g.fillStyle = 'rgba(90,169,230,0.10)'; g.fill();
    }
    const bypass = ab || !state.masterOn;
    // 混濁警告
    const mud = muddiness();
    if (mud > 3.5 && !bypass) {
      g.fillStyle = 'rgba(232,100,90,0.10)'; g.fillRect(fx(250), PADT, fx(500) - fx(250), H - PADT - PADB);
      const t = `250–500 Hz 加了 +${D.fmtNum(mud)} dB，可能會混濁、變悶`;
      g.font = '12px sans-serif'; const w = g.measureText(t).width + 20, x0 = Math.min(fx(250), W - PADR - w - 4);
      g.fillStyle = 'rgba(232,100,90,.18)'; g.beginPath(); g.roundRect(x0, PADT + 22, w, 24, 12); g.fill();
      g.fillStyle = '#f2a39c'; g.textAlign = 'left'; g.fillText(t, x0 + 10, PADT + 38);
    }
    // individual bands
    state.bands.forEach((b, i) => {
      if (b.on === false) return;
      g.beginPath();
      for (let x = PADL; x <= W - PADR; x += 3) { const y = dy(D.response([b], xf(x))); x === PADL ? g.moveTo(x, y) : g.lineTo(x, y); }
      g.strokeStyle = COLORS[i % COLORS.length] + (i === selected ? 'aa' : '44'); g.lineWidth = i === selected ? 1.5 : 1; g.stroke();
    });
    // macro contribution (dashed)
    const mb = macroBands();
    if (mb.length) {
      g.beginPath(); g.setLineDash([4, 4]);
      for (let x = PADL; x <= W - PADR; x += 3) { const y = dy(D.response(mb, xf(x))); x === PADL ? g.moveTo(x, y) : g.lineTo(x, y); }
      g.strokeStyle = 'rgba(243,197,127,0.45)'; g.lineWidth = 1; g.stroke(); g.setLineDash([]);
    }
    // total
    const eff = effective();
    const curve = (list, off, color, glow) => {
      g.beginPath();
      for (let x = PADL; x <= W - PADR; x += 2) { const y = dy(D.response(list, xf(x)) + off); x === PADL ? g.moveTo(x, y) : g.lineTo(x, y); }
      g.strokeStyle = bypass ? '#555' : color; g.lineWidth = 2.5; g.shadowColor = bypass ? 'transparent' : glow; g.shadowBlur = 8; g.stroke(); g.shadowBlur = 0;
    };
    if (hasSides()) {
      curve(D.side(eff, 'R'), state.chan.gainR, '#7cc0f0', 'rgba(90,169,230,.5)');
      curve(D.side(eff, 'L'), state.chan.gainL, '#f3c57f', 'rgba(232,165,75,.5)');
      g.font = '12px sans-serif'; g.textAlign = 'left';
      g.fillStyle = '#f3c57f'; g.fillText('━ 左聲道', W - PADR - 150, PADT + 40);
      g.fillStyle = '#7cc0f0'; g.fillText('━ 右聲道', W - PADR - 76, PADT + 40);
    } else curve(eff, 0, '#f3c57f', 'rgba(232,165,75,.5)');
    if (hallOn()) {
      const t = `空間：哥德堡音樂廳  強度 ${state.space.amount}%  殘響 ${D.fmtNum(state.space.decay)} 秒`;
      g.font = '12px sans-serif'; const w = g.measureText(t).width + 20;
      g.fillStyle = bypass ? 'rgba(60,60,60,.6)' : 'rgba(90,169,230,.16)'; g.beginPath(); g.roundRect(PADL + 10, H - PADB - 34, w, 24, 12); g.fill();
      g.fillStyle = bypass ? '#777' : '#9fd0f5'; g.textAlign = 'left'; g.fillText(t, PADL + 20, H - PADB - 18);
    }
    if (bypass) { g.fillStyle = '#8a919c'; g.textAlign = 'center'; g.font = '14px sans-serif'; g.fillText(ab ? '正在聽原音（等音量 A/B 比較中）' : '系統 EQ 已關閉', (PADL + W) / 2, PADT + 30); }
    // nodes
    state.bands.forEach((b, i) => {
      const x = fx(b.freq), y = dy(nodeY(b));
      g.beginPath(); g.arc(x, y, i === selected ? 8 : 6.5, 0, Math.PI * 2);
      g.fillStyle = b.on === false ? '#333' : COLORS[i % COLORS.length]; g.fill();
      g.lineWidth = 2; g.strokeStyle = i === selected ? '#fff' : '#0d0f12'; g.stroke();
      g.fillStyle = '#0d0f12'; g.font = 'bold 9px sans-serif'; g.textAlign = 'center'; g.fillText(i + 1, x, y + 3);
      if (i === selected) {
        g.fillStyle = '#d9dde3'; g.font = '11px sans-serif';
        const t = `${Math.round(b.freq)} Hz  ${(b.type === 'LP' || b.type === 'HP') ? '' : (b.gain > 0 ? '+' : '') + D.fmtNum(b.gain) + ' dB  '}Q ${D.fmtNum(b.q, 2)}`;
        g.fillText(t, Math.min(Math.max(x, PADL + 70), W - 80), y - 14 < PADT + 10 ? y + 24 : y - 14);
      }
    });
  }
  function hit(x, y) {
    for (let i = state.bands.length - 1; i >= 0; i--) {
      const b = state.bands[i]; if (Math.hypot(fx(b.freq) - x, dy(nodeY(b)) - y) < 11) return i;
    }
    return -1;
  }
  let drag = -1;
  cv.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    const r = cv.getBoundingClientRect(), i = hit(e.clientX - r.left, e.clientY - r.top);
    selected = i; drag = i; renderTable(); draw();
  });
  window.addEventListener('mousemove', (e) => {
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (drag < 0) { cv.style.cursor = hit(x, y) >= 0 ? 'grab' : 'crosshair'; return; }
    const b = state.bands[drag];
    b.freq = Math.round(Math.min(20000, Math.max(20, xf(x))));
    if (!(b.type === 'LP' || b.type === 'HP')) b.gain = Math.round(Math.min(15, Math.max(-15, yd(y))) * 10) / 10;
    markCustom(); changed({ noTable: true });
  });
  window.addEventListener('mouseup', () => { if (drag >= 0) { drag = -1; renderTable(); } });
  cv.addEventListener('wheel', (e) => {
    const r = cv.getBoundingClientRect(); let i = hit(e.clientX - r.left, e.clientY - r.top); if (i < 0) i = selected;
    if (i < 0) return; e.preventDefault();
    const b = state.bands[i]; b.q = Math.round(Math.min(10, Math.max(0.1, b.q * (e.deltaY < 0 ? 1.08 : 1 / 1.08))) * 100) / 100;
    selected = i; markCustom(); changed();
  }, { passive: false });
  cv.addEventListener('dblclick', (e) => {
    const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (hit(x, y) >= 0) return;
    state.bands.push({ on: true, type: 'PK', freq: Math.round(xf(x)), gain: Math.round(yd(y) * 10) / 10, q: 1 });
    selected = state.bands.length - 1; markCustom(); changed();
  });
  cv.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const r = cv.getBoundingClientRect(), i = hit(e.clientX - r.left, e.clientY - r.top);
    if (i >= 0) { state.bands.splice(i, 1); selected = -1; markCustom(); changed(); }
  });

  // ---------- preamp ----------
  function updatePreamp() {
    const p = preampValue();
    $('preampVal').textContent = D.fmtNum(p) + ' dB';
    ['full', 'half', 'off'].forEach(k => $('pm-' + k).classList.toggle('on', state.pmode === k));
    const over = maxBoostAll() + p + (hallOn() ? 1 : 0);
    const n = $('preampNote');
    const tips = { full: '完整保護：加強多少就降多少，任何音量都不會破音。', half: '一般：只降一半。平常音量幾乎不會破音，音量損失比較少。', off: '關閉：不降音量。EQ 有加強時，大聲的段落可能破音。' };
    n.className = 'note' + (over > 0.05 && state.pmode === 'off' ? ' warn' : '');
    n.textContent = tips[state.pmode] + (over > 0.05 && state.pmode !== 'full' ? ` 目前最多可能超出 ${D.fmtNum(over)} dB。` : '');
    // 音量補償提示（標題列）
    const chip = $('compChip');
    if (p <= -0.5 && state.masterOn) { chip.hidden = false; chip.querySelector('b').textContent = D.fmtNum(-p) + ' dB'; }
    else chip.hidden = true;
  }
  ['full', 'half', 'off'].forEach(k => $('pm-' + k).onclick = () => { state.pmode = k; changed({ noTable: true }); });
  $('compChip').onclick = () => modal('為什麼要把音量開大？', `<p>為了避免數位破音，Capy EQ 把電腦輸出的整體音量降低了 <b>${D.fmtNum(-preampValue())} dB</b>。</p>
    <p>沒補回來的話，加強的頻段只是維持原本音量，其他頻段全都變小，聽起來就會又小聲又悶。</p>
    <p>請把 <b>WiiM Ultra</b>（或擴大機）的音量開大大約同樣的量，就能聽到 EQ 真正的效果。</p>
    <p class="note">A/B 比較已經改成等音量：切回原音時也會降同樣的量，只比較音色，不受音量大小影響。</p>`, [['知道了']]);

  // ---------- apply to system (Equalizer APO) ----------
  function configText() {
    if (mode !== 'normal') return `# Capy EQ - ${mode === 'measure' ? '量測中' : '盲聽中'}（系統平直）\r\nPreamp: 0 dB\r\n`;
    if (!state.masterOn) return '# Capy EQ - 關閉中（原音）\r\nPreamp: 0 dB\r\n';
    if (ab) return `# Capy EQ - A/B 原音比較（等音量）\r\nPreamp: ${D.fmtNum(preampValue())} dB\r\n`;
    const cur = window.CAPY_PRESETS.concat(userPresets).find(p => p.id === state.presetId);
    let t = D.toApo(effective(), preampValue(), cur ? cur.name : '自訂', state.chan);
    if (hallOn()) t += '# 空間模式：哥德堡音樂廳風格\r\n' + S.apoLines().join('\r\n') + '\r\n';
    return t;
  }
  function hallWavs() {
    const out = {};
    for (const fs of S.RATES) out[S.fileName(fs)] = S.toWav(S.generateIR(fs, state.space.amount, state.space.decay), fs);
    return out;
  }
  let applyTimer;
  function scheduleApply() { clearTimeout(applyTimer); applyTimer = setTimeout(apply, hallKey() && hallKey() !== sentHallKey ? 700 : 220); }
  async function apply(manual) {
    if (!api) { if (manual) toast('預覽模式：在 Windows 版才會套用到電腦'); return; }
    if (!apo.found) { if (manual) showApoHelp(); return; }
    const key = (state.masterOn && !ab && mode === 'normal') ? hallKey() : null;
    const wavs = key && key !== sentHallKey ? hallWavs() : null;
    const r = await api.apply(configText(), wavs);
    if (r.ok && wavs) sentHallKey = key;
    if (r.ok) { if (manual) toast('已套用到電腦 ' + new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })); }
    else toast('套用失敗：' + (r.error || '未知錯誤'), true);
    updateAudioRouting();
  }
  $('applyBtn').onclick = () => apply(true);
  $('autoApply').checked = state.autoApply;
  $('autoApply').onchange = () => { state.autoApply = $('autoApply').checked; save(); if (state.autoApply) apply(); };
  $('masterOn').checked = state.masterOn;
  $('masterOn').onchange = () => { state.masterOn = $('masterOn').checked; changed({ noTable: true }); if (!state.autoApply) apply(); };
  function setAB(v) { ab = v; $('abBtn').classList.toggle('active', ab); $('abBtn').textContent = ab ? '原音中（等音量）…再按回 EQ' : 'A/B 等音量比較'; draw(); scheduleAudio(); apply(); }
  $('abBtn').onclick = () => setAB(!ab);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { e.preventDefault(); setAB(!ab); }
    if ((e.key === 'Delete' || e.key === 'Backspace') && selected >= 0 && !/INPUT|SELECT/.test(document.activeElement.tagName)) {
      state.bands.splice(selected, 1); selected = -1; markCustom(); changed();
    }
  });

  async function detect() {
    const st = $('apoStatus'), tx = st.querySelector('.txt');
    if (!api) { st.className = 'status warn clickable'; tx.textContent = '預覽模式（瀏覽器）'; return; }
    apo = await api.detectApo();
    if (apo.found) {
      st.className = 'status ok clickable'; tx.textContent = 'Equalizer APO 已連線';
      st.title = apo.dir;
      if (state.autoApply) apply();
    } else { st.className = 'status bad clickable'; tx.textContent = '尚未安裝 Equalizer APO（點我看步驟）'; }
    updateAudioRouting();
  }
  $('apoStatus').onclick = () => apo.found ? modal('Equalizer APO', `<p>設定檔位置：</p><pre>${esc(apo.dir)}</pre><p class="note">Capy EQ 會寫入 CapyEQ.txt，並在 config.txt 加入一行 Include。第一次寫入前會備份原本的 config.txt。</p>`,
    [['重新偵測', detect], ['改選資料夾', async () => { const r = await api.chooseApoDir(); if (r) detect(); }], ['關閉']]) : showApoHelp();
  function showApoHelp() {
    modal('需要先安裝 Equalizer APO（免費）', `
      <p>Capy EQ 透過 Windows 上免費、開源的 Equalizer APO 讓整台電腦的聲音都經過 EQ（Spotify、YouTube、TIDAL 等都會生效）。</p>
      <ol style="line-height:1.9;padding-left:20px">
        <li>按下方按鈕開啟 Equalizer APO 官方下載頁，下載並安裝。</li>
        <li>安裝最後會出現 <b>Device Selector</b>：在「Playback devices」勾選你的 <b>EVERSOLO</b> USB 輸出裝置，按 OK。</li>
        <li>依提示<b>重新開機</b>。</li>
        <li>回到 Capy EQ，左上角變綠燈就完成了。</li>
      </ol>
      <p class="note">注意：如果播放軟體使用「WASAPI 獨佔模式」或 ASIO 直出到 EVERSOLO，聲音會繞過 Equalizer APO。請改成共用模式（一般模式）。</p>`,
      [['開啟官方下載頁', () => api && api.openUrl('https://sourceforge.net/projects/equalizerapo/')], ['重新偵測', detect], ['關閉']]);
  }

  // ---------- import / export ----------
  $('exportApo').onclick = async () => {
    const text = D.toApo(effective(), preampValue(), 'Capy EQ', state.chan);
    if (api) { const r = await api.saveText('CapyEQ-設定.txt', text); if (r) toast('已匯出'); }
    else downloadText('CapyEQ-設定.txt', text);
  };
  $('copyTable').onclick = () => {
    const t = D.toTable(effective(), preampValue());
    modal('WiiM / Eversolo 手動輸入表', `<p class="note">如果想讓手機 App 播放（不經過電腦）也有同樣的聲音，可以照這張表輸入到 WiiM Home App 的 PEQ，或 Eversolo 的 PEQ。<br>電腦和 WiiM 同時開 EQ 會疊加兩次，二選一就好。${hallOn() ? '<br><b>空間模式（音樂廳殘響）只能在電腦上使用</b>，WiiM / Eversolo 的 PEQ 沒有這個功能。' : ''}</p><pre>${esc(t)}</pre>`,
      [['複製', () => { navigator.clipboard.writeText(t).then(() => toast('已複製')); }], ['關閉']]);
  };
  $('importApo').onclick = () => $('importInput').click();
  $('importInput').onchange = async () => {
    const f = $('importInput').files[0]; if (!f) return;
    const r = D.fromApo(await f.text());
    if (!r.bands.length) { toast('這個檔案裡找不到 EQ 濾波器', true); return; }
    state.bands = r.bands; state.macro = {}; state.presetId = 'custom'; selected = -1;
    state.space.mode = 'off'; renderSpace();
    renderMacros(); renderPresets(); $('presetDesc').textContent = '匯入：' + f.name; changed(); toast(`已匯入 ${r.bands.length} 個頻段`);
    $('importInput').value = '';
  };
  function downloadText(name, text) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = name; a.click();
  }

  // ---------- preview player (Web Audio, exact same filters) ----------
  const audio = { el: new Audio(), ctx: null, src: null, nodes: [], gain: null, an: null, buf: null };
  audio.el.preload = 'auto';
  function ensureCtx() {
    if (audio.ctx) return;
    audio.ctx = new (window.AudioContext || window.webkitAudioContext)();
    audio.src = audio.ctx.createMediaElementSource(audio.el);
    audio.gain = audio.ctx.createGain();
    audio.an = audio.ctx.createAnalyser(); audio.an.fftSize = 8192; audio.an.smoothingTimeConstant = 0.85;
    audio.buf = new Float32Array(audio.an.frequencyBinCount);
    audio.gain.connect(audio.an); audio.an.connect(audio.ctx.destination);
    rebuildChain();
  }
  // when Equalizer APO is active the whole PC is already equalized -> don't double it in the player
  const systemDoesEq = () => api && apo.found && state.autoApply && mode === 'normal';
  function updateAudioRouting() {
    $('playNote').textContent = systemDoesEq() ? '系統 EQ 已作用，試聽直接走系統' : '試聽會用目前的 EQ 播放';
    scheduleAudio();
  }
  let audioTimer;
  function scheduleAudio() { clearTimeout(audioTimer); audioTimer = setTimeout(rebuildChain, 40); }
  function rebuildChain() {
    if (!audio.ctx) return;
    const ctx = audio.ctx, sr = ctx.sampleRate;
    audio.src.disconnect(); audio.nodes.forEach(n => n.disconnect()); audio.nodes = [];
    const blind = mode === 'blind' && blindMacro;
    const useEq = blind || (mode === 'normal' && !ab && state.masterOn && !systemDoesEq());
    const eff = blind ? effective(blindMacro) : effective();
    let last = audio.src;
    const chainIIR = (list) => { for (const b of list) { const c = D.coeffs(b, sr); const n = ctx.createIIRFilter(c.b, c.a); last.connect(n); last = n; audio.nodes.push(n); } };
    if (useEq) {
      chainIIR(eff.filter(b => !b.ch || b.ch === 'A'));
      const sides = eff.some(b => b.ch === 'L' || b.ch === 'R') || state.chan.delayL > 0 || state.chan.delayR > 0 || hasSides();
      if (sides) { // 左右聲道分開處理：專屬頻段、音量、延遲
        const sp = ctx.createChannelSplitter(2), mg = ctx.createChannelMerger(2);
        last.connect(sp); audio.nodes.push(sp, mg);
        ['L', 'R'].forEach((Sd, i) => {
          const gn = ctx.createGain(); gn.gain.value = Math.pow(10, state.chan['gain' + Sd] / 20); sp.connect(gn, i); audio.nodes.push(gn);
          last = gn; chainIIR(eff.filter(b => b.ch === Sd));
          const d = state.chan['delay' + Sd];
          if (d > 0) { const dn = ctx.createDelay(0.1); dn.delayTime.value = d / 1000; last.connect(dn); last = dn; audio.nodes.push(dn); }
          last.connect(mg, 0, i);
        });
        last = mg;
      }
    }
    if (useEq && !blind && hallOn()) {
      const k = hallKey() + '|' + sr;
      if (audio.convKey !== k) {
        const ir = S.generateIR(sr, state.space.amount, state.space.decay);
        const ab_ = ctx.createBuffer(2, ir[0].length, sr);
        ab_.copyToChannel(ir[0], 0); ab_.copyToChannel(ir[1], 1);
        audio.conv = ctx.createConvolver(); audio.conv.normalize = false; audio.conv.buffer = ab_; audio.convKey = k;
      }
      last.connect(audio.conv); last = audio.conv; audio.nodes.push(audio.conv);
    }
    const matched = useEq || (ab && state.masterOn && !systemDoesEq() && mode === 'normal');
    audio.gain.gain.value = blind ? Math.pow(10, blindGain / 20) : matched ? Math.pow(10, preampValue() / 20) : 1;
    last.connect(audio.gain);
  }
  function loadFile(f) {
    if (!f) return;
    ensureCtx();
    audio.el.src = URL.createObjectURL(f); $('trackName').textContent = f.name; $('trackName').title = f.name;
    $('playBtn').disabled = false; $('seek').disabled = false;
    audio.el.play().catch(() => {}); audio.ctx.resume();
  }
  $('openMusic').onclick = () => $('fileInput').click();
  $('fileInput').onchange = () => loadFile($('fileInput').files[0]);
  $('playBtn').onclick = () => { ensureCtx(); audio.ctx.resume(); audio.el.paused ? audio.el.play() : audio.el.pause(); };
  audio.el.onplay = () => $('playBtn').textContent = '❚❚';
  audio.el.onpause = () => $('playBtn').textContent = '▶';
  const tfmt = (s) => isFinite(s) ? Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') : '0:00';
  audio.el.ontimeupdate = () => {
    if (!seeking && audio.el.duration) $('seek').value = audio.el.currentTime / audio.el.duration * 1000;
    $('timeTxt').textContent = tfmt(audio.el.currentTime) + ' / ' + tfmt(audio.el.duration);
  };
  let seeking = false;
  $('seek').oninput = () => { seeking = true; };
  $('seek').onchange = () => { if (audio.el.duration) audio.el.currentTime = $('seek').value / 1000 * audio.el.duration; seeking = false; };
  $('showSpec').checked = state.showSpec;
  $('showSpec').onchange = () => { state.showSpec = $('showSpec').checked; save(); if (!state.showSpec) specData = null; draw(); };
  document.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drag'); });
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
  document.addEventListener('drop', (e) => {
    e.preventDefault(); document.body.classList.remove('drag');
    const f = e.dataTransfer.files[0]; if (!f) return;
    if (/\.txt$/i.test(f.name)) { const dt = new DataTransfer(); dt.items.add(f); $('importInput').files = dt.files; $('importInput').onchange(); }
    else loadFile(f);
  });
  (function specLoop() {
    if (audio.ctx && state.showSpec && !audio.el.paused) { audio.an.getFloatFrequencyData(audio.buf); specData = audio.buf; draw(); }
    requestAnimationFrame(specLoop);
  })();

  // ---------- modal ----------
  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  function modal(title, html, buttons) {
    $('mTitle').textContent = title; $('mBody').innerHTML = html;
    const bb = $('mBtns'); bb.innerHTML = '';
    buttons.forEach(([label, fn], i) => {
      const b = document.createElement('button'); b.className = 'btn' + (i === 0 && buttons.length > 1 ? ' primary' : ' ghost'); b.textContent = label;
      b.onclick = async () => { const keep = fn ? await fn() : false; if (keep !== true) $('modal').hidden = true; };
      bb.appendChild(b);
    });
    $('modal').hidden = false;
  }
  function confirmBox(t, msg, fn) { modal(t, `<p>${msg}</p>`, [['確定', fn], ['取消']]); }
  function promptBox(t, msg, def, fn) {
    modal(t, `<p>${msg}</p><input type="text" id="pIn" value="${esc(def)}">`, [['儲存', () => { const v = $('pIn').value.trim(); if (v) fn(v); }], ['取消']]);
    setTimeout(() => { $('pIn').focus(); $('pIn').select(); }, 30);
  }

  // ---------- init ----------
  if (api && api.version) $('ver').textContent = 'V' + api.version;
  renderPresets(); renderMacros(); renderSpace(); renderChan(); renderTable(); updatePreamp();
  requestAnimationFrame(resize);
  detect();
  // ---------- API for 調音精靈 / 車用調音 ----------
  window.CapyApp = {
    D, S, state, $, esc: (x) => esc(x), modal, toast, changed, save, draw, renderTable,
    effective, macroBands, preampValue, maxBoostAll, hasSides,
    getMode: () => mode,
    setMode(m) { mode = m; if (m !== 'blind') blindMacro = null; draw(); scheduleAudio(); updateAudioRouting(); apply(); },
    setBlind(macro, gainDb) { blindMacro = macro; blindGain = gainDb; rebuildChain(); },
    ctx() { ensureCtx(); audio.ctx.resume(); return audio.ctx; },
    audioEl: () => audio.el,
    openMusic: () => $('fileInput').click(),
    hasMusic: () => !!audio.el.src,
    play: () => { ensureCtx(); audio.ctx.resume(); return audio.el.play(); },
    pause: () => audio.el.pause(),
    setMacro(m) { state.macro = { ...m }; markCustom(); renderMacros(); changed(); },
    setChan(c) { Object.assign(state.chan, c); renderChan(); changed({ noTable: true }); },
    savePresetAs(name) {
      const p = { id: 'u' + Date.now(), name, desc: '調音精靈產生的設定', bands: state.bands.map(b => ({ ...b })), macro: { ...state.macro }, space: { ...state.space } };
      userPresets.push(p); store.set('userPresets', userPresets); state.presetId = p.id; save(); renderPresets();
    },
    presetName() { const c = window.CAPY_PRESETS.concat(userPresets).find(p => p.id === state.presetId); return c ? c.name : '自訂'; },
  };
  window.__capy = { state, draw, setSelected: (i) => { selected = i; renderTable(); draw(); }, setSpec: (d) => { specData = d; draw(); } };
})();
