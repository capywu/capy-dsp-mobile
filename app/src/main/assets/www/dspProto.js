// Capy EQ - 全音素 DSP（DSP-410 / DSP-480-31EQ 系列）通訊層
// 由原廠軟體分析 + 實車 USB 錄製確認（2026-11-28 診斷報告）
//   寫入：A2A2A2A3 B3 01 [音效槽] [類型] [聲道] [序號] 00 00 [長度LE] 資料 XOR AA   → DSP 回 64（確認）
//   讀取：A2A2A2A3 B4 01 [音效槽] [類型] [聲道] [序號] 00 00 08 00 00×8 XOR AA → DSP 回 66（附資料）
//   類型 3 聲道表 296 bytes（37 筆×8）：0–30 EQ、31 聲道（開關/相位/音量/延遲）、32 分頻、33–35 混音、36 名稱
//   類型 4 系統：0x88 裝置名稱、0x90 輸入源/總音量、0x86 音效名稱、0x03 狀態輪詢
(function () {
  const VID = 0x0483, PID = 0x5750;
  const HDR_B64 = 'EURTUC00MTAtVjIuSEktMS4wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADoA1gCBAAAAOgDWAIEAAAA6ANYAgQAAADoA1gCAAAAAOgDWAIAAAAA6ANYAgAAAADoA1gCAAAAAOgDWAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACgAWAIPAAABUABYAg8AAgCgAFgCDwACAD0BWAIPAAIAeAJYAg8AAgDtBFgCDwACANMJWAIPAAIAmhNYAg8AAgAQJ1gCDwAAAgAAAQEAACgAFAACACBOAgAoAAAAAAAAAPQBAAAAAAAATWljIDEAAAAoAFgCDwAAAVAAWAIPAAIAoABYAg8AAgA9AVgCDwACAHgCWAIPAAIA7QRYAg8AAgDTCVgCDwACAJoTWAIPAAIAECdYAg8AAAIAAAABAAA8ABQAAgAgTgIAKAAAAAAAAAD0AQAAAAAAAE11c2ljIDEA';
  const hex = (u8) => Array.from(u8, x => x.toString(16).padStart(2, '0')).join(' ');
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const P = {
    brand: 'qys', label: '全音素', CH: 10, SLOTS: [1, 2, 3, 4, 5, 6], EQMAX: 20, VOLMAX: 0,
    caps: { peek: true, diag: true, files: true, usb: true, input: true },
    h: null, rx: [], waiters: [], log: [], onLog: null, busy: Promise.resolve(), devName: '',

    frame(cmd, slot, type, ch, idx, payload) {
      const len = payload.length, b = new Uint8Array(14 + len + 2);
      b.set([0xA2, 0xA2, 0xA2, 0xA3, cmd, 0x01, slot, type, ch, idx, 0x00, 0x00, len & 255, len >> 8], 0);
      b.set(payload, 14);
      let x = 0; for (let i = 4; i < b.length - 2; i++) x ^= b[i];
      b[b.length - 2] = x; b[b.length - 1] = 0xAA;
      return b;
    },
    _log(dir, u8, note) {
      const e = { t: Date.now(), dir, hex: u8 ? hex(u8) : '', note: note || '' };
      this.log.push(e); if (this.log.length > 4000) this.log.shift();
      if (this.onLog) this.onLog(e);
    },
    // DSP 回覆可能跨好幾份 64 bytes 報告：接起來再切出完整訊息
    _onReport(u8) {
      for (const b of u8) this.rx.push(b);
      for (;;) {
        let i = -1;
        for (let k = 0; k + 3 < this.rx.length; k++) if (this.rx[k] === 0xA2 && this.rx[k + 1] === 0xA2 && this.rx[k + 2] === 0xA2 && this.rx[k + 3] === 0xA3) { i = k; break; }
        if (i < 0) { if (this.rx.length > 4) this.rx.splice(0, this.rx.length - 3); return; }
        if (this.rx.length < i + 14) { this.rx.splice(0, i); return; }
        const len = this.rx[i + 12] | (this.rx[i + 13] << 8), total = 16 + len;
        if (len > 4096) { this.rx.splice(0, i + 4); continue; }
        if (this.rx.length < i + total) { this.rx.splice(0, i); return; }
        const f = Uint8Array.from(this.rx.slice(i, i + total)); this.rx.splice(0, i + total);
        const m = { cmd: f[4], slot: f[6], type: f[7], ch: f[8], idx: f[9], len, data: f.slice(14, 14 + len), raw: f };
        if (!(m.cmd === 0x66 && m.type === 4 && m.ch === 0x03)) this._log('in', f);
        const w = this.waiters.findIndex(w => w.match(m));
        if (w >= 0) { const [x] = this.waiters.splice(w, 1); clearTimeout(x.timer); x.resolve(m); }
      }
    },
    _wait(match, ms) {
      return new Promise(resolve => { const w = { match, resolve }; w.timer = setTimeout(() => { this.waiters.splice(this.waiters.indexOf(w), 1); resolve(null); }, ms); this.waiters.push(w); });
    },
    async _send(f) {
      if (this.h.send) return this.h.send(f); // 藍牙：整個封包交給傳輸層（會自己分段）
      for (let o = 0; o < f.length; o += 64) { const r = new Uint8Array(64); r.set(f.subarray(o, o + 64)); await this.h.sendReport(0, r); }
    },
    // 一次只處理一筆，等 DSP 確認（或逾時）再送下一筆
    _q(fn) { const p = this.busy.then(fn, fn); this.busy = p.catch(() => {}); return p; },
    write(type, ch, idx, payload, note, slot = 0, waitMs = 0) {
      return this._q(async () => {
        if (!this.h) { this._log('err', null, '未連線：' + note); return false; }
        const f = this.frame(0xB3, slot, type, ch, idx, payload);
        // 藍牙的回覆比 USB 慢：等久一點；沒收到確認就重送一次（同一筆設定重送不會有副作用）
        const ms = waitMs || (this.via === 'ble' ? 1500 : 600);
        for (let t = 0; t < 2; t++) {
          const ack = this._wait(m => m.cmd === 0x64 && m.type === type && m.ch === ch && m.idx === idx, t ? ms * 2 : ms);
          try { await this._send(f); } catch (e) { this._log('err', null, e.message); return false; }
          this._log('out', f, t ? note + '（重送）' : note);
          if (await ack) return true;
        }
        this._log('warn', null, '沒有收到確認：' + note);
        this.missed = (this.missed || 0) + 1;
        return false;
      });
    },
    read(type, ch, idx, slot = 0, ms = 1200) {
      return this._q(async () => {
        if (!this.h) return null;
        const f = this.frame(0xB4, slot, type, ch, idx, new Uint8Array(8));
        const rep = this._wait(m => m.cmd === 0x66 && m.type === type && m.ch === ch, ms);
        try { await this._send(f); } catch (e) { this._log('err', null, e.message); return null; }
        this._log('out', f, '讀取');
        return rep;
      });
    },

    async connect() {
      if (!navigator.hid) throw new Error('這個環境不支援 USB HID');
      let list = (await navigator.hid.getDevices()).filter(d => d.vendorId === VID && d.productId === PID);
      if (!list.length) list = await navigator.hid.requestDevice({ filters: [{ vendorId: VID, productId: PID }] });
      if (!list.length) throw new Error('找不到 DSP：確認 USB 線已接上、DSP 有電、原廠軟體已關閉');
      const d = list[0]; if (!d.opened) await d.open();
      if (!d.__capy) { d.addEventListener('inputreport', (e) => this._onReport(new Uint8Array(e.data.buffer, e.data.byteOffset, e.data.byteLength))); d.__capy = true; }
      this.h = d; this.rx = [];
      this._log('info', null, '已連線 ' + (d.productName || ''));
      return d;
    },
    // ---------- 藍牙（BLE）：服務 AE30，寫入 AE01、通知 AE02（2026-11-28 藍牙探測確認，指令跟 USB 一樣） ----------
    BLE: { svc: '0000ae30-0000-1000-8000-00805f9b34fb', tx: '0000ae01-0000-1000-8000-00805f9b34fb', rx: '0000ae02-0000-1000-8000-00805f9b34fb' },
    via: 'usb',
    // 手機 APK：由 Android 原生程式負責藍牙（window.AndroidBle），資料用十六進位字串傳遞
    async connectAndroid(address) {
      const B = window.AndroidBle; if (!B) throw new Error('這個環境沒有藍牙');
      const ev = window.__ble = window.__ble || {};
      if (B.setProfiles) B.setProfiles(JSON.stringify([[this.BLE.svc, this.BLE.tx, this.BLE.rx]]), 244);
      const ok = await new Promise((res) => { ev.onState = (st, msg) => { if (st === 'ready') res(true); else if (st === 'error' || st === 'disconnected') { res(false); if (st === 'disconnected' && this.h && this.h.android) { this.h = null; this._log('info', null, '藍牙已中斷'); if (this.onDrop) this.onDrop(); } else if (msg) this._log('err', null, msg); } }; B.connect(address); setTimeout(() => res(false), 15000); });
      if (!ok) { try { B.disconnect(); } catch {} throw new Error('藍牙連線失敗：確認 DSP 有電、手機的微信小程式已關閉'); }
      ev.onData = (hx) => this._onReport(Uint8Array.from(hx.split(' ').filter(Boolean).map(h => parseInt(h, 16))));
      this.h = { android: true, productName: 'DSP_Play(BLE)', send: async (f) => { if (!B.write(hex(f))) throw new Error('藍牙寫入失敗'); await sleep(Math.ceil(f.length / 180) * 12); }, close: async () => B.disconnect() };
      this.rx = []; this.via = 'ble'; this._log('info', null, '已用藍牙連線');
      return this.h;
    },
    // 電腦或 Chrome：Web Bluetooth
    async connectWebBle() {
      if (!navigator.bluetooth) throw new Error('這台電腦不支援藍牙');
      const d = await navigator.bluetooth.requestDevice({ filters: [{ namePrefix: 'DSP' }], optionalServices: [this.BLE.svc] });
      const g = await d.gatt.connect(), s = await g.getPrimaryService(this.BLE.svc);
      const tx = await s.getCharacteristic(this.BLE.tx), rxc = await s.getCharacteristic(this.BLE.rx);
      await rxc.startNotifications();
      rxc.addEventListener('characteristicvaluechanged', (e) => this._onReport(new Uint8Array(e.target.value.buffer)));
      d.addEventListener('gattserverdisconnected', () => { if (this.h && this.h.web) { this.h = null; this._log('info', null, '藍牙已中斷'); if (this.onDrop) this.onDrop(); } });
      this.h = { web: true, productName: d.name, send: async (f) => { for (let o = 0; o < f.length; o += 20) { await tx.writeValueWithoutResponse(f.slice(o, o + 20)); await sleep(8); } }, close: async () => { try { g.disconnect(); } catch {} } };
      this.rx = []; this.via = 'ble'; this._log('info', null, '已用藍牙連線 ' + (d.name || ''));
      return this.h;
    },
    async disconnect() { try { if (this.h) await this.h.close(); } catch {} this.h = null; this.via = 'usb'; this._log('info', null, '已中斷連線'); },
    connected() { return !!this.h; },

    // ---------- 資料表解析 / 組合 ----------
    parseTable(d) {
      const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
      const eq = []; for (let i = 0; i < 31; i++) eq.push({ f: v.getUint16(i * 8, true), g: (v.getUint16(i * 8 + 2, true) - 600) / 10, qi: v.getUint16(i * 8 + 4, true), t: d[i * 8 + 7] });
      const c = 31 * 8, x = 32 * 8;
      return {
        eq,
        on: d[c] !== 0, pol: d[c + 1] !== 0, vol: v.getUint16(c + 2, true) - 60, delay: v.getUint16(c + 4, true),
        xo: { hf: v.getUint16(x, true), ht: d[x + 2], hs: d[x + 3], lf: v.getUint16(x + 4, true), lt: d[x + 6], ls: d[x + 7] },
        raw: hex(d),
      };
    },
    defaultRaw() {
      const d = new Uint8Array(296), v = new DataView(d.buffer);
      [20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000]
        .forEach((f, i) => { v.setUint16(i * 8, f, true); v.setUint16(i * 8 + 2, 600, true); v.setUint16(i * 8 + 4, 14, true); });
      d.set([1, 0, 60, 0, 0, 0, 0, 0], 31 * 8); d.set([0x14, 0, 1, 3, 0x20, 0x4e, 1, 3], 32 * 8);
      d.set([0x64, 0, 0, 0, 0x64, 0, 0x64, 0], 33 * 8); d.set([0x64, 0, 0x64, 0, 0x64, 0, 0, 0], 34 * 8);
      d.set([0x68, 1, 0x6a, 5, 0, 0, 0, 0], 35 * 8); d.set([32, 32, 32, 32, 32, 32, 32, 0], 36 * 8);
      return d;
    },
    buildTable(c) { // 以讀回的原始資料為底，只覆蓋 Capy EQ 管理的欄位，其他（混音、名稱）原封不動
      const d = c.raw ? Uint8Array.from(c.raw.split(' ').map(h => parseInt(h, 16))) : this.defaultRaw();
      const v = new DataView(d.buffer);
      c.eq.forEach((e, i) => { v.setUint16(i * 8, Math.round(e.f), true); v.setUint16(i * 8 + 2, this.gainRaw(e.g), true); v.setUint16(i * 8 + 4, e.qi, true); d[i * 8 + 6] = 0; d[i * 8 + 7] = e.t; });
      d.set(this.chanPayload(c, d.subarray(31 * 8, 32 * 8)), 31 * 8);
      d.set(this.xoPayload(c.xo), 32 * 8);
      return d;
    },
    gainRaw: (g) => Math.round(600 + Math.max(-20, Math.min(20, g)) * 10),
    eqPayload(e) {
      const p = new Uint8Array(8), v = new DataView(p.buffer);
      v.setUint16(0, Math.round(e.f), true); v.setUint16(2, P.gainRaw(e.g), true); v.setUint16(4, e.qi, true); p[7] = e.t;
      return p;
    },
    xoPayload(x) {
      const p = new Uint8Array(8), v = new DataView(p.buffer);
      v.setUint16(0, Math.round(x.hf), true); p[2] = x.ht; p[3] = x.hs; v.setUint16(4, Math.round(x.lf), true); p[6] = x.lt; p[7] = x.ls;
      return p;
    },
    chanPayload(c, base) {
      const p = base ? Uint8Array.from(base) : new Uint8Array(8), v = new DataView(p.buffer);
      p[0] = c.on ? 1 : 0; p[1] = c.pol ? 1 : 0;
      v.setUint16(2, Math.max(0, Math.min(60, Math.round(60 + c.vol))), true);
      v.setUint16(4, Math.max(0, Math.min(476, Math.round(c.delay))), true);
      return p;
    },

    // ---------- 高階操作 ----------
    async readInfo() {
      const n = await this.read(4, 0x88, 0); this.devName = n ? new TextDecoder().decode(n.data).replace(/\0+$/, '') : '';
      const s = await this.read(4, 0x90, 0);
      const st = await this.read(4, 0x03, 0, 0, 800);
      return { name: this.devName, sys: s ? hex(s.data) : null, status: st ? Array.from(st.data) : null };
    },
    async readChannel(ch, slot = 0) {
      const r = await this.read(3, ch, 0xAB, slot);
      return r && r.len === 296 ? this.parseTable(r.data) : null;
    },
    writeBand(ch, i, e) { return this.write(3, ch, i, this.eqPayload(e), `CH${ch + 1} EQ${i + 1}`); },
    writeXo(ch, x) { return this.write(3, ch, 32, this.xoPayload(x), `CH${ch + 1} 分頻`); },
    writeChan(ch, c) { const base = c.raw ? Uint8Array.from(c.raw.split(' ').slice(248, 256).map(h => parseInt(h, 16))) : null; return this.write(3, ch, 31, this.chanPayload(c, base), `CH${ch + 1} 聲道`); },
    writeSys(sysHex, input, master) {
      const p = sysHex ? Uint8Array.from(sysHex.split(' ').map(h => parseInt(h, 16))) : Uint8Array.from([0, 0, 50, 0, 0, 1, 0, 0]);
      if (input != null) p[0] = input; if (master != null) p[2] = Math.max(0, Math.min(60, Math.round(60 + master)));
      return this.write(4, 0x90, 0, p, '系統（輸入源 / 總音量）');
    },
    // 存到 DSP 的音效槽（1–6）：每個聲道送出完整 296 bytes
    // 存進音效組：DSP 要寫進記憶體，第一次存到「從來沒用過」的那一組（例如音效 3、4）要先清除，會比較久
    async saveSlot(chs, slot, only) {
      let ok = 0;
      const wait = this.via === 'ble' ? 4000 : 2500;
      for (let i = 0; i < chs.length; i++) {
        if (only && !only.includes(i)) { ok++; continue; }
        if (await this.write(3, i, 0, this.buildTable(chs[i]), `儲存 CH${i + 1} 到音效 ${slot}`, slot, wait)) ok++;
        await sleep(this.via === 'ble' ? 120 : 30); // 讓 DSP 寫完再送下一個聲道
      }
      return ok;
    },
    // 讀取某個音效槽的內容，但不切換（原廠「文件」按鈕就是這樣讀 6 組音效）
    async peekSlot(slot, onCh) {
      const out = [];
      for (let ch = 0; ch < 10; ch++) { const r = await this.read(3, ch, 0xAB, slot); out.push(r && r.len === 296 ? this.parseTable(r.data) : null); if (onCh) onCh(ch); }
      return out;
    },
    async saveTables(chs, slot) { return this.saveSlot(chs, slot); },
    // 噪聲門（type 4 / 0x96）：讀回 8 bytes，寫入 16 bytes；第 4 個 byte 是等級（0 關閉、1–8；連線時讀到 1）
    GATE: [{ v: 0, n: '關' }, ...[1, 2, 3, 4, 5, 6, 7, 8].map(v => ({ v, n: String(v) }))], // 跟原廠軟體一樣：0 關閉、1–8 等級
    async readGate() {
      const r = await this.read(4, 0x96, 0);
      if (!r || r.len < 4) return null;
      this.gateRaw = Uint8Array.from(r.data);
      return r.data[3];
    },
    async writeGate(v) {
      const p = Uint8Array.from([0, 0, 0, 0, 0, 0x1e, 1, 0, 6, 0, 0, 0x7f, 0, 0, 0, 0]);
      if (this.gateRaw) p.set(this.gateRaw.slice(0, 8), 0);
      p[3] = v;
      const ok = await this.write(4, 0x96, 0, p, `噪聲門 ${v}`);
      if (ok) this.gateRaw = p.slice(0, 8);
      return ok;
    },
    // 存完讀回比對（每個聲道 296 bytes 完全一樣才算）
    // 讀回比對；不一樣的聲道等一下再讀一次（DSP 可能還在寫），還是不一樣就把差在哪些位置記到紀錄
    async verifySlot(chs, slot) {
      await sleep(this.via === 'ble' ? 600 : 200);
      const bad = [];
      for (let i = 0; i < chs.length; i++) if (!(await this._same(chs, i, slot, false))) bad.push(i);
      if (bad.length) { await sleep(1500); for (const i of bad.slice()) if (await this._same(chs, i, slot, true)) bad.splice(bad.indexOf(i), 1); }
      this.lastBad = bad;
      return chs.length - bad.length;
    },
    async _same(chs, i, slot, report) {
      const want = this.buildTable(chs[i]), t = await this.read(3, i, 0xAB, slot, this.via === 'ble' ? 2500 : 1200);
      if (!t) { if (report) this._log('warn', null, `音效 ${slot} CH${i + 1}：讀不到（DSP 沒有回覆）`); return false; }
      if (t.len !== 296) { if (report) this._log('warn', null, `音效 ${slot} CH${i + 1}：讀回長度 ${t.len}（應該是 296）`); return false; }
      const diff = []; for (let k = 0; k < 296; k++) if (t.data[k] !== want[k]) diff.push(k);
      if (diff.length && report) this._log('warn', null, `音效 ${slot} CH${i + 1}：有 ${diff.length} 個位置不一樣，例如 ` + diff.slice(0, 6).map(k => `第 ${k} 個 寫入 ${want[k].toString(16).padStart(2, '0')} 讀回 ${t.data[k].toString(16).padStart(2, '0')}`).join('、'));
      return !diff.length;
    },
    async loadSlot(slot) { // 切換音效：DSP 會載入並回傳該音效的資料
      const out = [];
      for (let ch = 0; ch < 10; ch++) { const r = await this.read(3, ch, 0x00, slot); out.push(r && r.len === 296 ? this.parseTable(r.data) : null); }
      return out;
    },

    // ---------- .dsps 檔 ----------
    parseDsps(buf) {
      const u8 = new Uint8Array(buf);
      if (u8.length < 426 + 2960) throw new Error('檔案太小，不是 .dsps 設定檔');
      const name = new TextDecoder().decode(u8.slice(1, 1 + u8[0]));
      const chs = []; for (let i = 0; i < 10; i++) chs.push(this.parseTable(u8.slice(426 + i * 296, 426 + (i + 1) * 296)));
      return { name, header: hex(u8.slice(0, 426)), chs };
    },
    buildDsps(chs, headerHex) {
      const hdr = headerHex ? Uint8Array.from(headerHex.split(' ').map(h => parseInt(h, 16))) : Uint8Array.from(atob(HDR_B64), c => c.charCodeAt(0));
      const out = new Uint8Array(426 + 2960); out.set(hdr.slice(0, 426), 0);
      chs.forEach((c, i) => out.set(this.buildTable(c), 426 + i * 296));
      return out;
    },
  };
  window.CapyDspProto = P;
  if (typeof module !== 'undefined') module.exports = P;
})();
