// Capy EQ - built-in starting-point presets (adjust to your room by ear)
window.CAPY_PRESETS = [
  {
    id: 'flat', name: '平直（原音）', desc: '不做任何調整，用來比較原本的聲音。',
    bands: [], macro: {},
  },
  {
    id: 'dynaudio', name: '厚實溫暖・Dynaudio 風',
    desc: '中低頻 120–250 Hz 加厚、2–4 kHz 稍微退一點，高頻收柔。聲音更飽滿、人聲有肉感、長時間聽不累。',
    bands: [
      { type: 'LSC', freq: 110, gain: 3.0, q: 0.70 },
      { type: 'PK', freq: 220, gain: 2.0, q: 1.00 },
      { type: 'PK', freq: 3200, gain: -1.5, q: 1.20 },
      { type: 'HSC', freq: 9000, gain: -1.5, q: 0.70 },
    ], macro: {},
  },
  {
    id: 'bw', name: '飽滿寬鬆・B&W 風',
    desc: '低頻份量與下潛加強、中頻保持乾淨，高頻延伸帶一點空氣感。規模感大、有現場感。',
    bands: [
      { type: 'LSC', freq: 80, gain: 3.5, q: 0.70 },
      { type: 'PK', freq: 160, gain: 1.5, q: 0.90 },
      { type: 'PK', freq: 1800, gain: -1.0, q: 1.40 },
      { type: 'PK', freq: 5000, gain: -1.0, q: 2.00 },
      { type: 'HSC', freq: 12000, gain: 1.0, q: 0.70 },
    ], macro: {},
  },
  {
    id: 'kef', name: '中性精準・KEF 風',
    desc: '參考 KEF Uni-Q 同軸單體的聲音：中性、乾淨、聲像精準。低頻紮實但不膨，中低頻 300 Hz 附近收乾淨，人聲清楚自然，高頻順而不刺。適合想要「準」而不是「肥」的人。',
    bands: [
      { type: 'LSC', freq: 90, gain: 1.5, q: 0.70 },
      { type: 'PK', freq: 300, gain: -1.0, q: 1.00 },
      { type: 'PK', freq: 2500, gain: 0.5, q: 1.20 },
      { type: 'HSC', freq: 10000, gain: 0.5, q: 0.70 },
    ], macro: {},
  },
  {
    id: 'soft', name: '柔鬆蓬',
    desc: '聲音更柔、更鬆、更蓬：100 Hz 以下和 200 Hz 寬寬地加厚（蓬、有肉），350 Hz 稍微收避免變糊；1.2 kHz 和 3 kHz 退一點讓人聲不逼人、不刺耳，8 kHz 以上收柔，14 kHz 保留一點空氣感。Q 值都用低的，聽起來放鬆自然。',
    bands: [
      { type: 'LSC', freq: 100, gain: 3.0, q: 0.70 },
      { type: 'PK', freq: 200, gain: 2.0, q: 0.80 },
      { type: 'PK', freq: 350, gain: -1.0, q: 1.50 },
      { type: 'PK', freq: 1200, gain: -1.0, q: 1.00 },
      { type: 'PK', freq: 3000, gain: -2.0, q: 1.00 },
      { type: 'HSC', freq: 8000, gain: -2.0, q: 0.70 },
      { type: 'HSC', freq: 14000, gain: 1.0, q: 0.70 },
    ], macro: {},
  },
  {
    id: 'gothenburg', name: '哥德堡音樂廳・Volvo B&W 風',
    desc: '參考 Volvo × B&W 的「Concert Hall」模式：模擬坐在瑞典哥德堡音樂廳聽現場的空間感。音色偏溫暖，中低頻飽滿、高頻柔和；再加上早期反射和殘響（預設 1.8 秒，可調），聲音不再貼在喇叭上，而是在你前方展開。古典、爵士、人聲最明顯。',
    bands: [
      { type: 'LSC', freq: 120, gain: 2.0, q: 0.70 },
      { type: 'PK', freq: 250, gain: 1.5, q: 0.90 },
      { type: 'PK', freq: 2500, gain: -1.0, q: 1.00 },
      { type: 'HSC', freq: 10000, gain: -2.0, q: 0.70 },
    ], macro: {}, space: { mode: 'hall', amount: 45, decay: 1.8 },
  },
  {
    id: 'evo', name: 'EVO 高音柔化',
    desc: '針對 Wharfedale EVO 系列 AMT 帶狀高音偏亮、偏細的傾向：壓一點 3–6 kHz，補一點中低頻。',
    bands: [
      { type: 'PK', freq: 180, gain: 2.0, q: 0.90 },
      { type: 'PK', freq: 4000, gain: -2.0, q: 1.80 },
      { type: 'HSC', freq: 8000, gain: -1.5, q: 0.70 },
    ], macro: {},
  },
  {
    id: 'vocal', name: '人聲飽滿',
    desc: '人聲的胸腔共鳴（200–400 Hz）加厚，齒音區稍微收斂。適合流行、爵士女聲。',
    bands: [
      { type: 'PK', freq: 300, gain: 2.0, q: 1.00 },
      { type: 'PK', freq: 1200, gain: 0.8, q: 1.20 },
      { type: 'PK', freq: 7000, gain: -2.0, q: 3.00 },
    ], macro: {},
  },
  {
    id: 'night', name: '夜間小音量（響度補償）',
    desc: '音量小時人耳對低頻、高頻比較不敏感，這組把兩端補回來，小聲聽也有厚度。',
    bands: [
      { type: 'LSC', freq: 100, gain: 5.0, q: 0.70 },
      { type: 'HSC', freq: 10000, gain: 2.0, q: 0.70 },
    ], macro: {},
  },
];

// 快速調音滑桿：每支滑桿就是一個固定頻率的濾波器
window.CAPY_MACROS = [
  { key: 'sub', label: '低頻下潛', hint: '60 Hz 以下的震撼感（跟超低音一起作用）', type: 'LSC', freq: 60, q: 0.7 },
  { key: 'body', label: '中低頻厚度', hint: '厚實感的核心：100–200 Hz 的份量', type: 'PK', freq: 150, q: 0.9 },
  { key: 'warm', label: '溫暖度', hint: '250–500 Hz，人聲與樂器的肉感', type: 'PK', freq: 350, q: 1.0 },
  { key: 'presence', label: '人聲存在感', hint: '2–3 kHz，往左退會更柔、更不刺', type: 'PK', freq: 2500, q: 1.0 },
  { key: 'treble', label: '高頻亮度', hint: '6 kHz 以上，往左更柔順', type: 'HSC', freq: 6000, q: 0.7 },
  { key: 'air', label: '空氣感', hint: '14 kHz 以上的空間與延伸', type: 'HSC', freq: 14000, q: 0.7 },
];
