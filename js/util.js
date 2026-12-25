// Small shared helpers: DOM, formatting, dates, sound.
export const $ = s => document.querySelector(s);
export const $$ = s => [...document.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/-/g, '').slice(0, 20);
export const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : 0; };
export const todayStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
export const parseDay = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
export const fmtDay = s => parseDay(s).toLocaleDateString(undefined, {weekday:'short', month:'short', day:'numeric'});
export const fmtShort = s => parseDay(s).toLocaleDateString(undefined, {month:'short', day:'numeric'});
export const fmtLong = s => parseDay(s).toLocaleDateString(undefined, {month:'short', day:'numeric', year:'numeric'});
export const r1 = n => Math.round(n * 10) / 10;
export const fmtN = n => (Math.round(n * 10) / 10).toLocaleString();
export const mmss = sec => { sec = Math.max(0, Math.floor(sec)); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}` : `${m}:${String(s).padStart(2,'0')}`; };
export const mmssCs = ms => { const cs = Math.floor(ms / 10) % 100; return `${mmss(ms / 1000)}.${String(cs).padStart(2, '0')}`; };
/* Convert a typed weight between lb and kg. Empty stays empty. lb rounds to 0.5, kg to 0.25. */
export function convW(v, from, to){
  if (v === '' || v == null || from === to) return v;
  const n = num(v); if (!n) return v;
  const x = from === 'kg' ? n * 2.20462 : n / 2.20462, step = to === 'kg' ? 0.25 : 0.5;
  return String(Math.round(x / step) * step);
}
export const e1rm = (w, r) => (!w || !r) ? 0 : (r === 1 ? w : w * (1 + r / 30));
export const daysBetween = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 864e5);

export function toast(msg, ms = 2600){
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms);
}
export function beep(freq = 880){
  try{
    const a = beep.ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    const o = a.createOscillator(), g = a.createGain();
    o.frequency.value = freq; g.gain.setValueAtTime(.25, a.currentTime); g.gain.exponentialRampToValueAtTime(.001, a.currentTime + .45);
    o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + .45);
  }catch(e){}
}
export const vibrate = p => { try{ navigator.vibrate && navigator.vibrate(p); }catch(e){} };
