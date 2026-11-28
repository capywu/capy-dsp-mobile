// 畫面上的程式錯誤寫進錯誤紀錄（%APPDATA%\Capy EQ\logs\capyeq.log），方便找出偶爾自動關閉的原因
(function () {
  const send = (m) => { try { window.capy && window.capy.logErr && window.capy.logErr(m); } catch {} };
  window.addEventListener('error', (e) => send(`${e.message} @ ${(e.filename || '').split('/').pop()}:${e.lineno}:${e.colno} ${e.error && e.error.stack ? e.error.stack : ''}`));
  window.addEventListener('unhandledrejection', (e) => send('未處理的 Promise：' + (e.reason && e.reason.stack ? e.reason.stack : e.reason)));
  window.addEventListener('DOMContentLoaded', () => {
    const v = document.getElementById('ver'); if (!v || !window.capy || !window.capy.openLog) return;
    v.style.cursor = 'pointer'; v.title = '點一下：打開錯誤紀錄資料夾';
    v.addEventListener('click', () => window.capy.openLog());
  });
})();
