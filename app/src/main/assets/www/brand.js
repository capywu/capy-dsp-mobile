// Capy EQ - 車用 DSP 品牌切換（預設全音素，第二個是 JBL DSP3544）
// 每個品牌的設定分開存（聲道名稱、角色、風格、音效組名稱都不會混在一起）；切換時重新載入畫面
(function () {
  const LIST = [
    { id: 'qys', name: '全音素', sub: 'DSP-480-31EQ 系列 · USB / 藍牙 DSP_Play' },
    { id: 'jbl', name: 'JBL DSP3544', sub: 'JBL DSP 擴大機 · 藍牙' },
  ];
  let id = 'qys'; try { id = localStorage.getItem('capyeq.dspbrand') || 'qys'; } catch {}
  if (!LIST.some(b => b.id === id)) id = 'qys';
  window.CapyBrand = {
    id, LIST, isJbl: id === 'jbl', info: LIST.find(b => b.id === id),
    key: (k) => id === 'qys' ? k : `${k}.${id}`,
    set(v) { try { localStorage.setItem('capyeq.dspbrand', v); localStorage.setItem('capyeq.dspbrand.open', '1'); } catch {} location.reload(); },
  };
})();
