// Capy EQ 手機版（Android APK）：直接開啟車用 DSP 面板；檔案存到手機的「下載」資料夾
(function () {
  const isMobile = !!window.AndroidBle || /[?&]mobile/.test(location.search);
  if (!isMobile) return;
  document.body.classList.add('mobile');
  // 存檔：交給 Android（Download/CapyDSP），回傳實際路徑
  const F = window.AndroidFiles;
  const b64 = (buf) => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  if (!window.capy) window.capy = {
    version: (document.getElementById('ver') || {}).textContent || '',
    saveDesktop: async (name, text) => F ? F.saveText(name, text) : name,
    saveText: async (name, text) => F ? F.saveText(name, text) : name,
    saveDesktopBinary: async (name, buf) => F ? F.saveBase64(name, b64(buf)) : name,
    saveBinary: async (name, buf) => F ? F.saveBase64(name, b64(buf)) : name,
    showFile: async (p) => { if (F) F.share(p); },
  };
  // 精靈和說明文字是給電腦寫的：手機上自動換成手機的說法
  const SWAP = [
    ['筆電用 USB 接 DSP 的「PC」孔', '手機會用藍牙自動連 DSP（DSP_Play），不用接線'],
    ['筆電用藍牙連到車機（跟平常放音樂一樣）', '手機用藍牙連到車機（跟平常放音樂一樣）'],
    ['筆電用藍牙連到車機', '手機用藍牙連到車機'],
    ['筆電的音訊輸出請選「耳機」', '手機要用耳機孔或轉接線接 AUX'],
    ['（可以用頭枕撐著），螢幕朝前', '（可以夾在頭枕上），麥克風朝前'],
    ['麥克風朝前', '麥克風朝前'],
    ['筆電', '手機'],
    ['個檔案在桌面', '個檔案在手機的「下載／CapyDSP」資料夾'],
    ['存到桌面', '存到手機的「下載／CapyDSP」資料夾'],
    ['桌面有備份檔', '手機的「下載／CapyDSP」有備份檔'],
    ['到桌面', '到手機的「下載／CapyDSP」資料夾'],
  ];
  const fix = (node) => {
    if (node.nodeType === 3) { let t = node.data, o = t; for (const [a, b] of SWAP) if (t.includes(a)) t = t.split(a).join(b); if (t !== o) node.data = t; return; }
    if (node.nodeType === 1 && !/^(SCRIPT|STYLE|TEXTAREA)$/.test(node.tagName)) node.childNodes.forEach(fix);
  };
  new MutationObserver((ms) => ms.forEach(m => { m.addedNodes.forEach(fix); if (m.type === 'characterData') fix(m.target); })).observe(document.body, { childList: true, subtree: true, characterData: true });
  window.addEventListener('load', () => {
    const t = document.getElementById('toast'); if (t) document.body.appendChild(t); // 頂列隱藏後，提示訊息還是看得到
    setTimeout(() => { if (window.CapyCarDsp) window.CapyCarDsp.open(); }, 50);
  });
  // Android 返回鍵：先關掉最上層的視窗
  window.__back = () => {
    const m = document.getElementById('modal'); if (m && !m.hidden) { m.hidden = true; return true; }
    const pm = document.querySelector('.presetm:not([hidden])'); if (pm) { pm.hidden = true; return true; }
    const w = [...document.querySelectorAll('.wiz:not([hidden])')].filter(x => !x.querySelector('.cdsp')).pop(); if (w) { const x = w.querySelector('#dwClose,#bpX'); if (x) x.click(); else w.hidden = true; return true; }
    return false;
  };
})();
