// Capy EQ - JBL DSP3544（以及同一套 DspManApp 的 JBL DSP 擴大機）通訊
// 協定是從 JBL 官方 App（JBLDSPAMP.apk，Xamarin）分析出來的：
//   封包：07 77 16 12 | 功能 u16 | 資料長度/4 u16 | 總頁數 u16 | 目前頁 u16 | 資料（4 bytes 對齊）| 校驗 u32
//   校驗：資料每 4 bytes 當一個 u32，從「字數」開始累加，最後取負數
//   參數：每個參數 12 bytes，用編號存取（0 音源、9–16 輸出音量、17 起 31 段 EQ、265 高通、273 低通、281 混音、289 延遲、308 總音量）
//   功能：3 機器資訊、4 連線狀態、5 寫參數、8 音效組資訊、9 存音效、10 載入音效、26 分頁讀取全部參數、32/33 音效名稱
// 介面跟 dspProto.js（全音素）一樣，畫面不用分兩套
(function () {
  const HEAD = 0x12167707;
  const hex = (u8) => Array.from(u8, b => b.toString(16).padStart(2, '0')).join(' ');
  const unhex = (s) => Uint8Array.from(s.split(' ').filter(Boolean).map(h => parseInt(h, 16)));
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const FREQS = [20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000];
  // Q ↔ 全音素的 Q 編號（畫面共用同一套）
  const qOf = (qi) => 1 / (2 * Math.sinh(Math.LN2 / 2 * (0.05 + 0.01 * qi)));
  const qiOf = (q) => Math.max(0, Math.min(295, Math.round((2 / Math.LN2 * Math.asinh(1 / (2 * q)) - 0.05) / 0.01)));
  // 參數編號
  const ID = { gain: (ch) => 9 + ch, eq: (ch, k) => 17 + ch * 31 + k, hpf: (ch) => 265 + ch, lpf: (ch) => 273 + ch, mix: (ch) => 281 + ch, dly: (ch) => 289 + ch, master: 308 };
  // 分頻斜率：JBL 0–3 巴特沃斯 6/12/18/24、4–5 貝塞爾 12/24、6–7 林克威茲 12/24
  // 全音素畫面：類型 0 寧克（林克威茲）1 貝塞爾 2 巴特沃斯；斜率 0=6 1=12 2=18 3=24 dB…
  const xoToJbl = (t, s) => t === 2 ? Math.min(3, s) : t === 1 ? (s <= 1 ? 4 : 5) : (s <= 1 ? 6 : 7);
  const xoFromJbl = (j) => j <= 3 ? [2, j] : j === 4 ? [1, 1] : j === 5 ? [1, 3] : j === 6 ? [0, 1] : [0, 3];
  const DLY = 0.02 * 48; // 延遲：JBL 單位 0.02 ms；畫面用 48 kHz 的樣本數

  function crc(d) {
    const n = d.length >> 2; if (!n) return 0;
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength); let s = n;
    for (let i = 0; i < n; i++) s = (s + v.getUint32(i * 4, true)) >>> 0;
    return ((~s) + 1) >>> 0;
  }
  function rec() { return new Uint8Array(12); }

  const J = {
    brand: 'jbl', label: 'JBL DSP3544', CH: 8, SLOTS: [1, 2, 3, 4, 5, 6], EQMAX: 12, VOLMAX: 15,
    caps: { peek: false, diag: false, files: false, usb: false, input: false },
    BLE: [ // 依序嘗試（官方 App 也是這個順序）
      { svc: '0000ffe0-0000-1000-8000-00805f9b34fb', tx: '0000ffe1-0000-1000-8000-00805f9b34fb', rx: '0000ffe1-0000-1000-8000-00805f9b34fb' },
      { svc: '0000ae00-0000-1000-8000-00805f9b34fb', tx: '0000ae01-0000-1000-8000-00805f9b34fb', rx: '0000ae02-0000-1000-8000-00805f9b34fb' },
      { svc: '0000fff0-0000-1000-8000-00805f9b34fb', tx: '0000fff2-0000-1000-8000-00805f9b34fb', rx: '0000fff1-0000-1000-8000-00805f9b34fb' },
    ],
    log: [], onLog: null, onDrop: null, h: null, via: 'ble', rx: [], waiters: [], busy: Promise.resolve(),
    tab: null, prefix: null, info: null, preset: null, curSlot: 0, pages: {}, lastTx: 0, frames: [],
    _log(dir, u8, note) {
      const e = { t: Date.now(), dir, hex: u8 ? hex(u8) : '', note: note || '' };
      this.log.push(e); if (this.log.length > 2000) this.log.splice(0, 500);
      if (this.onLog) this.onLog(e);
    },
    frame(fun, data, tot = 0, cur = 0) {
      const n = data ? (data.length + 3) & ~3 : 0, d = new Uint8Array(n); if (data) d.set(data);
      const f = new Uint8Array(12 + n + 4), v = new DataView(f.buffer);
      v.setUint32(0, HEAD, true); v.setUint16(4, fun, true); v.setUint16(6, n >> 2, true); v.setUint16(8, tot, true); v.setUint16(10, cur, true);
      f.set(d, 12); v.setUint32(12 + n, crc(d), true);
      return f;
    },
    // 收到的資料可能被切成好幾段（藍牙每段 20 bytes）：接起來再切出完整封包
    _onReport(u8) {
      for (const b of u8) this.rx.push(b);
      for (;;) {
        let i = -1;
        for (let k = 0; k + 3 < this.rx.length; k++) if (this.rx[k] === 0x07 && this.rx[k + 1] === 0x77 && this.rx[k + 2] === 0x16 && this.rx[k + 3] === 0x12) { i = k; break; }
        if (i < 0) { if (this.rx.length > 4) this.rx.splice(0, this.rx.length - 3); return; }
        if (this.rx.length < i + 12) { this.rx.splice(0, i); return; }
        const len = (this.rx[i + 6] | (this.rx[i + 7] << 8)) * 4, total = 12 + len + 4;
        if (len > 4096) { this.rx.splice(0, i + 4); continue; }
        if (this.rx.length < i + total) { this.rx.splice(0, i); return; }
        const f = Uint8Array.from(this.rx.slice(i, i + total)); this.rx.splice(0, i + total);
        const v = new DataView(f.buffer), data = f.slice(12, 12 + len);
        const m = { fun: v.getUint16(4, true), tot: v.getUint16(8, true), cur: v.getUint16(10, true), data, ok: v.getUint32(12 + len, true) === crc(data), raw: f };
        if (m.fun !== 4) this._log('in', f, m.ok ? '' : '校驗不符');
        if (m.fun === 26) this.pages[m.cur] = m;
        const w = this.waiters.findIndex(w => w.match(m));
        if (w >= 0) { const [x] = this.waiters.splice(w, 1); clearTimeout(x.timer); x.resolve(m); }
      }
    },
    _wait(match, ms) {
      return new Promise(resolve => { const w = { match, resolve }; w.timer = setTimeout(() => { const k = this.waiters.indexOf(w); if (k >= 0) this.waiters.splice(k, 1); resolve(null); }, ms); this.waiters.push(w); });
    },
    async _send(f) { this.lastTx = Date.now(); return this.h.send(f); },
    _q(fn) { const p = this.busy.then(fn, fn); this.busy = p.catch(() => {}); return p; },
    // 送一個指令，等回覆（同一個功能，或功能 1 = 結果碼）；沒回覆重送一次
    req(fun, data, { tot = 0, cur = 0, note = '', match = null, ms = null } = {}) {
      return this._q(async () => {
        if (!this.h) { this._log('err', null, '未連線：' + note); return null; }
        const f = this.frame(fun, data, tot, cur), wait = ms || (this.via === 'ble' ? 1500 : 700);
        for (let t = 0; t < 2; t++) {
          const p = this._wait(match || (m => m.fun === fun || m.fun === 1), t ? wait * 2 : wait);
          try { await this._send(f); } catch (e) { this._log('err', null, e.message); return null; }
          if (fun !== 4) this._log('out', f, t ? note + '（重送）' : note);
          const r = await p; if (r) return r;
        }
        if (fun !== 4) this._log('warn', null, '沒有收到確認：' + note);
        this.missed = (this.missed || 0) + 1;
        return null;
      });
    },
    // 結果碼：功能 1 的資料是 u32（0 正常、8 存檔成功）
    okOf(r) { if (!r) return false; if (r.fun !== 1) return true; const e = r.data.length >= 4 ? new DataView(r.data.buffer).getUint32(0, true) : 0; if (e !== 0 && e !== 8 && e !== 10) this._log('warn', null, '錯誤碼 ' + e + '（' + (['', '資料錯誤', '校驗錯誤', '機型不符', '位址錯誤', '功能錯誤', '擴大機過熱', '擴大機異常', '', '存檔失敗'][e] || '') + '）'); return e === 0 || e === 8 || e === 10; },

    // ---------- 連線 ----------
    async connect() { throw new Error('JBL DSP 請用藍牙連線'); },
    _ready(via) {
      this.rx = []; this.pages = {}; this.via = via; this.tab = null;
      clearInterval(this._ka);
      // 官方 App 每 2 秒問一次連線狀態；閒置時照做，避免 DSP 以為斷線
      this._ka = setInterval(() => { if (this.h && Date.now() - this.lastTx > 1800) this.req(4, null, { ms: 800, note: '連線狀態' }); }, 2000);
    },
    async connectAndroid(address) {
      const B = window.AndroidBle; if (!B) throw new Error('沒有藍牙');
      const ev = window.__ble = window.__ble || {};
      ev.onData = (hx) => this._onReport(unhex(hx));
      if (B.setProfiles) B.setProfiles(JSON.stringify(this.BLE.map(p => [p.svc, p.tx, p.rx])), 20);
      const ok = await new Promise((res) => {
        ev.onState = (st, msg) => {
          if (st === 'ready') res(true);
          else if (st === 'error' || st === 'disconnected') { res(false); if (st === 'disconnected' && this.h) { this.h = null; clearInterval(this._ka); this._log('info', null, '藍牙已中斷'); if (this.onDrop) this.onDrop(); } else if (msg) this._log('err', null, msg); }
        };
        B.connect(address); setTimeout(() => res(false), 15000);
      });
      if (!ok) throw new Error('藍牙連線失敗（可以按「紀錄」看原因）');
      this.h = { android: true, send: async (f) => { if (!B.write(hex(f))) throw new Error('藍牙寫入失敗'); }, close: async () => B.disconnect() };
      this._ready('ble'); this._log('info', null, '已用藍牙連線（JBL）');
      return this.h;
    },
    async connectWebBle() {
      if (!navigator.bluetooth) throw new Error('這台電腦不支援藍牙');
      const d = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: this.BLE.map(p => p.svc) });
      const g = await d.gatt.connect();
      let tx = null, rx = null;
      for (const p of this.BLE) {
        try { const s = await g.getPrimaryService(p.svc); tx = await s.getCharacteristic(p.tx); rx = p.rx === p.tx ? tx : await s.getCharacteristic(p.rx); this._log('info', null, '藍牙服務 ' + p.svc.slice(4, 8).toUpperCase()); break; } catch {}
      }
      if (!tx) { try { g.disconnect(); } catch {} throw new Error('這個藍牙裝置不是 JBL DSP（找不到通訊服務）'); }
      rx.addEventListener('characteristicvaluechanged', (e) => this._onReport(new Uint8Array(e.target.value.buffer)));
      await rx.startNotifications();
      const noResp = tx.properties.writeWithoutResponse;
      d.addEventListener('gattserverdisconnected', () => { if (this.h && this.h.web) { this.h = null; clearInterval(this._ka); this._log('info', null, '藍牙已中斷'); if (this.onDrop) this.onDrop(); } });
      this.h = { web: true, productName: d.name, send: async (f) => { for (let o = 0; o < f.length; o += 20) { const c = f.slice(o, o + 20); if (noResp) await tx.writeValueWithoutResponse(c); else await tx.writeValueWithResponse(c); await sleep(10); } }, close: async () => { try { g.disconnect(); } catch {} } };
      this._ready('ble'); this._log('info', null, '已用藍牙連線 ' + (d.name || ''));
      return this.h;
    },
    async disconnect() { clearInterval(this._ka); try { if (this.h) await this.h.close(); } catch {} this.h = null; this._log('info', null, '已中斷連線'); },
    connected() { return !!this.h; },

    // ---------- 讀取 ----------
    async readInfo() {
      const r = await this.req(3, null, { note: '機器資訊', match: m => m.fun === 3 });
      let name = '';
      if (r && r.data.length >= 12) {
        const v = new DataView(r.data.buffer), pid = v.getUint32(0, true);
        const out = pid & 0xff, inn = (pid >>> 24) & 0x7f, outCh = (pid >>> 16) & 0xff;
        name = r.data.length >= 44 ? new TextDecoder().decode(r.data.slice(24, 44)).replace(/\0.*$/s, '').trim() : '';
        this.info = { pid: pid >>> 0, pidHex: (pid >>> 0).toString(16).padStart(8, '0'), ver: v.getUint32(4, true), inCh: inn, outCh, outEq: out & 0x7f, karaoke: !!(pid >>> 31), date: `${v.getUint16(8, true)}-${r.data[10]}-${r.data[11]}`, name };
        this._log('info', null, `機型編號 ${this.info.pidHex}：輸入 ${inn}、輸出 ${outCh}、EQ ${out & 0x7f} 段`);
      }
      const p = await this.req(8, null, { note: '音效組資訊', match: m => m.fun === 8 });
      if (p && p.data.length >= 4) {
        this.preset = { count: p.data[0], start: p.data[1], cur: p.data[2] };
        if (this.preset.count >= 1 && this.preset.count <= 16) this.SLOTS = Array.from({ length: this.preset.count }, (_, i) => i + 1);
        this.curSlot = this.preset.cur - this.preset.start + 1;
      }
      this.devName = name || 'JBL DSP';
      return { name: this.devName, sys: null, info: this.info, preset: this.preset };
    },
    slotNo(n) { return (this.preset ? this.preset.start : 0) + n - 1; },
    // 分頁讀取全部參數（每頁 48 bytes）：缺哪一頁就要哪一頁，DSP 一次送完也可以
    async readTable(onProg) {
      this.pages = {};
      let tot = 81;
      for (let guard = 0; guard < 400; guard++) {
        let cur = 0; while (this.pages[cur]) cur++;
        const known = Object.values(this.pages)[0]; if (known) tot = known.tot;
        if (cur >= tot) break;
        const d = new Uint8Array(4), v = new DataView(d.buffer); v.setUint16(0, tot, true); v.setUint16(2, cur, true);
        const r = await this.req(26, d, { tot, cur, note: `讀取 ${cur + 1}/${tot}`, match: m => m.fun === 26 && m.cur === cur, ms: 1200 });
        if (!r) { if (cur === 0) return false; this._log('warn', null, `第 ${cur + 1} 頁讀不到`); return false; }
        if (onProg) onProg(cur + 1, r.tot);
      }
      const parts = []; for (let i = 0; i < tot; i++) parts.push(this.pages[i].data);
      const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0)); let o = 0; parts.forEach(p => { all.set(p, o); o += p.length; });
      this.prefix = all.slice(0, 24); this.tab = [];
      for (let k = 0; 24 + k * 12 + 12 <= all.length; k++) this.tab.push(all.slice(24 + k * 12, 36 + k * 12));
      this._log('info', null, `讀到 ${this.tab.length} 個參數`);
      return true;
    },
    R(id) { return this.tab && this.tab[id] ? this.tab[id] : rec(); },
    parseCh(ch) {
      const dv = (u) => new DataView(u.buffer, u.byteOffset, 12);
      const g = this.R(ID.gain(ch)), gv = dv(g);
      const eq = FREQS.map((f0, k) => {
        const r = this.R(ID.eq(ch, k)), v = dv(r), q = v.getFloat32(4, true) || 1.41, byp = r[11] === 1;
        return { f: v.getUint16(8, true) || f0, g: byp ? 0 : Math.round(v.getFloat32(0, true) * 10) / 10, qi: qiOf(q), t: Math.min(2, r[10]), q };
      });
      const h = this.R(ID.hpf(ch)), l = this.R(ID.lpf(ch)), d = this.R(ID.dly(ch));
      const [ht, hs] = xoFromJbl(h[4]), [lt, ls] = xoFromJbl(l[4]);
      const hf = h[5] === 1 ? 20 : dv(h).getUint32(0, true), lf = l[5] === 1 ? 20000 : dv(l).getUint32(0, true);
      const raw = [g, ...FREQS.map((_, k) => this.R(ID.eq(ch, k))), h, l, this.R(ID.mix(ch)), d].map(hex).join(' ');
      return {
        eq, on: g[4] !== 1, pol: g[5] === 0, vol: Math.round(gv.getFloat32(0, true) * 10) / 10,
        delay: d[2] === 1 ? 0 : Math.round(dv(d).getUint16(0, true) * DLY),
        xo: { hf: Math.max(20, Math.min(20000, hf || 20)), ht, hs, lf: Math.max(20, Math.min(20000, lf || 20000)), lt, ls }, raw,
      };
    },
    async readChannel(ch) {
      if (ch === 0 || !this.tab) {
        let ok = await this.readTable();
        if (!ok) { // 有些機器要先「載入音效」才會送資料
          const no = this.preset ? this.preset.cur : 0, d = new Uint8Array(4); new DataView(d.buffer).setUint32(0, no, true);
          await this.req(10, d, { note: '載入目前的音效', match: m => m.fun === 10 || m.fun === 1 || m.fun === 26, ms: 2500 });
          ok = await this.readTable();
        }
        if (!ok) return null;
      }
      return ch < this.CH ? this.parseCh(ch) : null;
    },

    // ---------- 寫入 ----------
    rawRecs(c) { return c && c.raw ? (() => { const b = unhex(c.raw); const out = []; for (let i = 0; i + 12 <= b.length; i += 12) out.push(b.slice(i, i + 12)); return out; })() : null; },
    eqRec(e, base) {
      const r = base ? Uint8Array.from(base) : rec(), v = new DataView(r.buffer);
      const g = Math.max(-this.EQMAX, Math.min(this.EQMAX, e.g));
      // Q：沒動過的頻段保留 DSP 原本的值（全音素的 Q 編號比較粗）
      const q = e.q && qiOf(e.q) === e.qi ? e.q : qOf(e.qi);
      v.setFloat32(0, g, true); v.setFloat32(4, q, true); v.setUint16(8, Math.round(e.f), true); r[10] = e.t; r[11] = 0;
      return r;
    },
    gainRec(c, base) {
      const r = base ? Uint8Array.from(base) : rec(), v = new DataView(r.buffer);
      v.setFloat32(0, Math.max(-60, Math.min(this.VOLMAX, c.vol)), true); r[4] = c.on ? 0 : 1; r[5] = c.pol ? 0 : 1; r[6] = 0;
      return r;
    },
    xoRec(f, t, s, off, base) {
      const r = base ? Uint8Array.from(base) : rec(), v = new DataView(r.buffer);
      if (!off) v.setUint32(0, Math.round(f), true); r[4] = xoToJbl(t, s); r[5] = off ? 1 : 0;
      return r;
    },
    dlyRec(c, base) {
      const r = base ? Uint8Array.from(base) : rec(), v = new DataView(r.buffer), t = Math.max(0, Math.round(c.delay / DLY));
      v.setUint16(0, t, true); r[2] = 0;
      return r;
    },
    async setParam(id, r, note) {
      const d = new Uint8Array(16), v = new DataView(d.buffer); v.setUint16(0, 0, true); v.setUint16(2, id, true); d.set(r, 4);
      const ok = this.okOf(await this.req(5, d, { note }));
      if (ok && this.tab) this.tab[id] = Uint8Array.from(r);
      return ok;
    },
    writeBand(ch, i, e) { return this.setParam(ID.eq(ch, i), this.eqRec(e, this.tab && this.tab[ID.eq(ch, i)]), `CH${ch + 1} EQ${i + 1}`); },
    async writeXo(ch, x) {
      const a = await this.setParam(ID.hpf(ch), this.xoRec(x.hf, x.ht, x.hs, x.hf <= 20, this.tab && this.tab[ID.hpf(ch)]), `CH${ch + 1} 高通`);
      const b = await this.setParam(ID.lpf(ch), this.xoRec(x.lf, x.lt, x.ls, x.lf >= 20000, this.tab && this.tab[ID.lpf(ch)]), `CH${ch + 1} 低通`);
      return a && b;
    },
    // JBL 只有部分斜率：把畫面上的選擇換成最接近、DSP 做得到的
    normXo(x) { const [ht, hs] = xoFromJbl(xoToJbl(x.ht, x.hs)), [lt, ls] = xoFromJbl(xoToJbl(x.lt, x.ls)); return { ...x, ht, hs, lt, ls }; },
    async writeChan(ch, c) {
      const a = await this.setParam(ID.gain(ch), this.gainRec(c, this.tab && this.tab[ID.gain(ch)]), `CH${ch + 1} 聲道`);
      const want = this.dlyRec(c, this.tab && this.tab[ID.dly(ch)]), now = this.tab && this.tab[ID.dly(ch)];
      const b = now && hex(now) === hex(want) ? true : await this.setParam(ID.dly(ch), want, `CH${ch + 1} 延遲`);
      return a && b;
    },
    async writeSys(_sysHex, _input, master) {
      if (master == null) return true;
      const base = this.tab && this.tab[ID.master], r = base ? Uint8Array.from(base) : rec();
      new DataView(r.buffer).setFloat32(0, Math.max(-60, Math.min(this.VOLMAX, master)), true);
      return this.setParam(ID.master, r, '總音量');
    },
    // 噪聲門：參數 309，門檻 dB（float）；出廠 -110 dB ＝ 等於關閉
    // 跟全音素一樣分 9 段：關（-110 dB）、1–8 級＝門檻 -90 到 -62 dB（數字越大擋得越多）
    GATE: [{ v: -110, n: '關' }, ...[1, 2, 3, 4, 5, 6, 7, 8].map(k => ({ v: -94 + k * 4, n: String(k) }))],
    async readGate() { return this.tab && this.tab[309] ? Math.round(new DataView(this.tab[309].buffer, this.tab[309].byteOffset, 12).getFloat32(0, true)) : null; },
    writeGate(v) { const r = this.tab && this.tab[309] ? Uint8Array.from(this.tab[309]) : new Uint8Array(12); new DataView(r.buffer).setFloat32(0, v, true); return this.setParam(309, r, `噪聲門 ${v} dB`); },
    masterVol() { return this.tab && this.tab[ID.master] ? Math.round(new DataView(this.tab[ID.master].buffer, this.tab[ID.master].byteOffset, 12).getFloat32(0, true)) : null; },
    // 一個聲道的全部參數（音量、31 段 EQ、高通、低通、混音、延遲）：用來比對「跟某組音效一樣嗎」
    buildTable(c) {
      const b = this.rawRecs(c) || [];
      const recs = [this.gainRec(c, b[0]), ...c.eq.map((e, k) => this.eqRec(e, b[1 + k])), this.xoRec(c.xo.hf, c.xo.ht, c.xo.hs, c.xo.hf <= 20, b[32]), this.xoRec(c.xo.lf, c.xo.lt, c.xo.ls, c.xo.lf >= 20000, b[33]), b[34] || rec(), this.dlyRec(c, b[35])];
      const out = new Uint8Array(recs.length * 12); recs.forEach((r, i) => out.set(r, i * 12)); return out;
    },
    // 存到音效組：先把畫面上的設定全部確認送到 DSP，再叫 DSP 存檔
    async saveSlot(chs, slot) {
      let ok = 0;
      for (let i = 0; i < Math.min(chs.length, this.CH); i++) {
        const c = chs[i]; let good = await this.writeChan(i, c) && await this.writeXo(i, c.xo);
        for (let k = 0; k < 31; k++) { const id = ID.eq(i, k), want = this.eqRec(c.eq[k], this.tab && this.tab[id]); if (!this.tab || hex(this.tab[id]) !== hex(want)) good = await this.setParam(id, want, `CH${i + 1} EQ${k + 1}`) && good; }
        if (good) ok++;
      }
      const d = new Uint8Array(4); new DataView(d.buffer).setUint32(0, this.slotNo(slot), true);
      const r = await this.req(9, d, { note: `儲存到音效 ${slot}`, ms: 4000 });
      if (!this.okOf(r)) return 0;
      this.curSlot = slot; if (this.preset) this.preset.cur = this.slotNo(slot);
      return ok;
    },
    // 存完重新讀一次，逐聲道比對
    async verifySlot(chs) {
      if (!(await this.readTable())) return 0;
      let same = 0; for (let i = 0; i < Math.min(chs.length, this.CH); i++) if (hex(this.buildTable(this.parseCh(i))) === hex(this.buildTable(chs[i]))) same++;
      return same;
    },
    // 不切換就讀某組音效：JBL 做不到，只回報目前這一組
    async peekSlot(slot, onCh) {
      const out = [];
      for (let ch = 0; ch < this.CH; ch++) { out.push(slot === this.curSlot && this.tab ? this.parseCh(ch) : null); if (onCh) onCh(ch); }
      return out;
    },
    async loadSlot(slot) {
      const d = new Uint8Array(4); new DataView(d.buffer).setUint32(0, this.slotNo(slot), true);
      await this.req(10, d, { note: `切換到音效 ${slot}`, match: m => m.fun === 10 || m.fun === 1 || m.fun === 26, ms: 2500 });
      this.curSlot = slot; if (this.preset) this.preset.cur = this.slotNo(slot);
      this.tab = null;
      const out = []; for (let ch = 0; ch < this.CH; ch++) out.push(await this.readChannel(ch));
      return out;
    },
    async saveTables(chs, slot) { return this.saveSlot(chs, slot); },
    parseDsps() { throw new Error('原廠設定檔只支援全音素'); },
    buildDsps() { throw new Error('原廠設定檔只支援全音素'); },
    read() { return Promise.resolve(null); },
    _crc: crc, ID,
  };
  window.CapyJblProto = J;
  // 目前選的是 JBL：畫面用 JBL 的通訊（全音素的留在 CapyDspProtoQ）
  if (window.CapyBrand && window.CapyBrand.isJbl && window.CapyDspProto) { window.CapyDspProtoQ = window.CapyDspProto; window.CapyDspProto = J; }
  if (typeof module !== 'undefined') module.exports = J;
})();
