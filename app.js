import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getAuth, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, onAuthStateChanged, signOut }
  from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager, doc, collection, setDoc, deleteDoc,
  onSnapshot, query, orderBy } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import { firebaseConfig } from "./firebase-config.js";

/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid8 = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/-/g,'').slice(0,20);
const num = v => { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : 0; };
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`; };
const parseDay = s => { const [y,m,d] = s.split('-').map(Number); return new Date(y, m-1, d); };
const fmtDay = s => parseDay(s).toLocaleDateString(undefined, {weekday:'short', month:'short', day:'numeric'});
const fmtShort = s => parseDay(s).toLocaleDateString(undefined, {month:'short', day:'numeric'});
const r1 = n => Math.round(n * 10) / 10;
const fmtN = n => (Math.round(n * 10) / 10).toLocaleString();
const mmss = sec => { sec = Math.max(0, Math.round(sec)); const h = Math.floor(sec/3600), m = Math.floor(sec%3600/60), s = sec%60;
  return h ? `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}` : `${m}:${String(s).padStart(2,'0')}`; };
const e1rm = (w, r) => (!w || !r) ? 0 : (r === 1 ? w : w * (1 + r / 30));
function toast(msg, ms = 2600){ const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('show'), ms); }
function setStatus(s, text){ const el = $('#status'); el.dataset.s = s; el.textContent = text; }
function refreshStatus(){ if (!user) return; navigator.onLine ? setStatus('ok', 'Synced') : setStatus('offline', 'Offline — saves locally'); }
window.addEventListener('online', refreshStatus);
window.addEventListener('offline', refreshStatus);

/* ---------- exercise library ---------- */
const LIB = {
  Chest: ['Bench Press','Incline Bench Press','Dumbbell Bench Press','Incline Dumbbell Press','Chest Fly (Cable)','Dumbbell Fly','Machine Chest Press','Dip','Push-up*'],
  Back: ['Deadlift','Barbell Row','Dumbbell Row','Pull-up*','Chin-up*','Lat Pulldown','Seated Cable Row','T-Bar Row','Face Pull','Back Extension*'],
  Legs: ['Squat','Front Squat','Leg Press','Romanian Deadlift','Bulgarian Split Squat','Lunge','Leg Extension','Leg Curl','Hip Thrust','Calf Raise','Goblet Squat'],
  Shoulders: ['Overhead Press','Dumbbell Shoulder Press','Lateral Raise','Rear Delt Fly','Arnold Press','Upright Row','Shrug'],
  Arms: ['Barbell Curl','Dumbbell Curl','Hammer Curl','Preacher Curl','Tricep Pushdown','Skull Crusher','Overhead Tricep Extension','Close-Grip Bench Press'],
  Core: ['Plank*','Hanging Leg Raise*','Cable Crunch','Ab Wheel*','Russian Twist','Sit-up*'],
};
let settings = {unit:'lb', rest:90, custom:[]};
function allExercises(){
  const out = [];
  for (const [g, list] of Object.entries(LIB)) for (const raw of list) out.push({name: raw.replace('*',''), group: g, bw: raw.endsWith('*')});
  for (const c of settings.custom || []) out.push({name: c.name, group: 'Custom', bw: !!c.bw});
  return out;
}
const isBW = name => !!allExercises().find(e => e.name === name)?.bw;

/* ---------- state ---------- */
let fb = null, user = null, workouts = [], templates = [], draft = null, unsub = [];
let currentTab = 'train', pMetric = 'e1rm', openDetailId = null;
const draftKey = () => `wl_draft_${user?.uid}`;
const U = () => settings.unit || 'lb';
const conv = (w, from) => (!from || from === U()) ? w : (from === 'kg' ? w * 2.20462 : w / 2.20462);

/* ---------- Firebase boot ---------- */
if (!firebaseConfig){
  $('#gateTitle').textContent = 'Setup not finished';
  $('#gateText').textContent = 'The Firebase settings are missing in firebase-config.js.';
  setStatus('error', 'Not set up');
} else {
  const app = initializeApp(firebaseConfig);
  const auth = getAuth(app);
  let db;
  try{ db = initializeFirestore(app, {localCache: persistentLocalCache({tabManager: persistentMultipleTabManager()})}); }
  catch(e){ db = initializeFirestore(app, {}); }
  fb = {app, auth, db};
  getRedirectResult(auth).catch(showGateError);
  onAuthStateChanged(auth, u => { user = u; stopListeners(); u ? startApp() : showSignIn(); });
}
function gate(title, text, {google=false, other=false} = {}){
  $('#app').hidden = true; $('#tabs').hidden = true; $('#rest').hidden = true; $('#gate').hidden = false;
  $('#gateTitle').textContent = title; $('#gateText').textContent = text;
  $('#googleBtn').hidden = !google; $('#gateSignOut').hidden = !other;
}
function showSignIn(){ setStatus('connecting', 'Signed out'); gate('Sign in', 'Log every set. See every PR. Your workouts sync to every device you sign in on.', {google:true}); }
function showGateError(e){
  if (!e) return;
  const code = e.code || '';
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return;
  toast(code === 'auth/unauthorized-domain' ? 'This web address isn’t allowed in Firebase (Authorized domains).' : 'Sign-in failed: ' + (code || e.message));
}
$('#googleBtn').addEventListener('click', async () => {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({prompt:'select_account'});
  try{ await signInWithPopup(fb.auth, provider); }
  catch(e){
    if (e.code === 'auth/popup-blocked' || e.code === 'auth/operation-not-supported-in-this-environment'){
      try{ await signInWithRedirect(fb.auth, provider); }catch(e2){ showGateError(e2); }
    } else showGateError(e);
  }
});
$('#gateSignOut').addEventListener('click', () => signOut(fb.auth));
$('#signOutBtn').addEventListener('click', () => { stopListeners(); signOut(fb.auth); });

function stopListeners(){ unsub.forEach(f => f()); unsub = []; }
const col = name => collection(fb.db, 'users', user.uid, name);
const settingsRef = () => doc(fb.db, 'users', user.uid, 'wlmeta', 'settings');

function onDenied(e){
  if (e.code === 'permission-denied'){
    setStatus('error', 'No access');
    gate('No access', `Signed in as ${user.email}, but this account can’t save here. Sign in with your own account.`, {other:true});
  } else { setStatus('offline', 'Connection problem'); toast('Sync problem: ' + (e.code || e.message)); }
}
function startApp(){
  $('#gate').hidden = true; $('#app').hidden = false; $('#tabs').hidden = false;
  refreshStatus();
  $('#who').textContent = `Signed in as ${user.email}`;
  try{ draft = JSON.parse(localStorage.getItem(draftKey()) || 'null'); }catch(e){ draft = null; }
  unsub.push(onSnapshot(query(col('workouts'), orderBy('date', 'desc')), s => {
    workouts = s.docs.map(d => ({id: d.id, ...d.data()}))
      .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
    renderAll();
  }, onDenied));
  unsub.push(onSnapshot(query(col('templates'), orderBy('name')), s => { templates = s.docs.map(d => ({id: d.id, ...d.data()})); renderTrain(); }, onDenied));
  unsub.push(onSnapshot(settingsRef(), s => { settings = {unit:'lb', rest:90, custom:[], ...(s.data() || {})}; renderAll(); }, onDenied));
  renderAll();
}
async function saveSettings(patch){
  settings = {...settings, ...patch};
  renderAll();
  try{ await setDoc(settingsRef(), settings); }catch(e){ onDenied(e); }
}

/* ---------- tabs ---------- */
$('#tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]'); if (!b) return;
  currentTab = b.dataset.tab;
  document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.view').forEach(v => v.hidden = v.id !== 'view-' + currentTab);
  window.scrollTo(0, 0);
  renderAll();
});
function renderAll(){
  if (!user) return;
  renderTrain();
  if (currentTab === 'history') renderHistory();
  if (currentTab === 'progress') renderProgress();
  if (currentTab === 'settings') renderSettings();
}

/* ---------- workout math ---------- */
const doneSets = ex => (ex.sets || []).filter(s => s.r > 0);
function workoutVolume(w){ let v = 0; for (const ex of w.exercises || []) for (const s of doneSets(ex)) v += conv(s.w, w.unit) * s.r; return v; }
function workoutSetCount(w){ return (w.exercises || []).reduce((n, ex) => n + doneSets(ex).length, 0); }
function weekStart(d = new Date()){ const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
function lastFor(name, excludeId){
  for (const w of workouts){
    if (w.id === excludeId) continue;
    const ex = (w.exercises || []).find(e => e.name === name);
    if (ex && doneSets(ex).length) return {w, sets: doneSets(ex).map(s => ({w: r1(conv(s.w, w.unit)), r: s.r}))};
  }
  return null;
}
const setLabel = (s, bw) => bw && !s.w ? `${s.r} reps` : `${fmtN(s.w)}×${s.r}`;

/* ---------- TRAIN: start screen ---------- */
function renderTrain(){
  $('#startPane').hidden = !!draft; $('#sessionPane').hidden = !draft;
  if (draft) { renderSession(); return; }
  const ws = weekStart().getTime();
  const thisWeek = workouts.filter(w => parseDay(w.date).getTime() >= ws);
  $('#weekTiles').innerHTML = [
    [thisWeek.length, 'Workouts this week'],
    [thisWeek.reduce((n, w) => n + workoutSetCount(w), 0), 'Sets this week'],
    [workouts.length, 'All-time workouts'],
  ].map(([v, k]) => `<div class="tile"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');
  $('#tplList').innerHTML = templates.length ? templates.map(t => `
    <div class="item"><button class="grow" data-tpl="${t.id}" type="button" style="text-align:left;flex:1">
      <div class="t">${esc(t.name)}</div><div class="s">${esc((t.exercises || []).map(e => e.name).join(' · '))}</div></button>
      <button class="icon" data-deltpl="${t.id}" type="button" aria-label="Delete template ${esc(t.name)}">✕</button></div>`).join('')
    : `<div class="empty">No templates yet. Finish a workout, then tap “Save as template”.</div>`;
  const recent = workouts.slice(0, 5);
  $('#recentList').innerHTML = recent.length ? recent.map(w => `
    <button class="item" data-repeat="${w.id}" type="button"><div><div class="t">${esc(w.name || 'Workout')}</div>
    <div class="s">${fmtDay(w.date)} · ${esc((w.exercises || []).map(e => e.name).join(' · '))}</div></div><span class="go">Repeat</span></button>`).join('')
    : `<div class="empty">Your finished workouts show up here.</div>`;
}
$('#startPane').addEventListener('click', async e => {
  const t = e.target.closest('[data-tpl]'), d = e.target.closest('[data-deltpl]'), r = e.target.closest('[data-repeat]');
  if (d){
    const tpl = templates.find(x => x.id === d.dataset.deltpl);
    if (tpl && confirm(`Delete template “${tpl.name}”?`)) { try{ await deleteDoc(doc(col('templates'), tpl.id)); }catch(err){ onDenied(err); } }
  } else if (t){ const tpl = templates.find(x => x.id === t.dataset.tpl); if (tpl) startFrom(tpl.name, tpl.exercises.map(e => e.name)); }
  else if (r){ const w = workouts.find(x => x.id === r.dataset.repeat); if (w) startFrom(w.name, w.exercises.map(e => e.name)); }
});
$('#startEmpty').addEventListener('click', () => startFrom('', []));

function newExerciseEntry(name){
  const last = lastFor(name, draft?.id);
  const sets = last ? last.sets.map(s => ({w: s.w ? String(s.w) : '', r: String(s.r), done: false})) : [{w:'', r:'', done:false}];
  return {name, sets};
}
function startFrom(name, exNames){
  const h = new Date().getHours();
  draft = {name: name || (h < 12 ? 'Morning workout' : h < 17 ? 'Afternoon workout' : 'Evening workout'),
    date: todayStr(), start: Date.now(), notes: '', exercises: []};
  draft.exercises = exNames.map(newExerciseEntry);
  persistDraft(); renderTrain(); window.scrollTo(0, 0);
  if (!exNames.length) openPicker();
}
function persistDraft(){ if (draft) localStorage.setItem(draftKey(), JSON.stringify(draft)); else localStorage.removeItem(draftKey()); }

/* ---------- TRAIN: session ---------- */
function renderSession(){
  $('#sName').value = draft.name; $('#sDate').value = draft.date; $('#sNotes').value = draft.notes || '';
  $('#finishBtn').textContent = draft.id ? 'Save changes' : 'Finish & save';
  tickClock();
  const u = U();
  $('#exList').innerHTML = draft.exercises.map((ex, ei) => {
    const bw = isBW(ex.name), last = lastFor(ex.name, draft.id);
    const lastTxt = last ? `Last (${fmtShort(last.w.date)}): ${last.sets.map(s => setLabel(s, bw)).join(', ')}` : 'First time — nice.';
    return `<div class="ex" data-ei="${ei}">
      <div class="ex-head"><div><div class="ex-name">${esc(ex.name)}</div><div class="ex-last">${esc(lastTxt)}</div></div>
        <div class="ex-menu">
          <button class="icon" data-act="up" type="button" aria-label="Move ${esc(ex.name)} up" ${ei ? '' : 'disabled'}>↑</button>
          <button class="icon" data-act="rmex" type="button" aria-label="Remove ${esc(ex.name)}">✕</button></div></div>
      <table class="sets"><thead><tr><th>Set</th><th>Prev</th><th>${bw ? '+' + u : u}</th><th>Reps</th><th>Done</th></tr></thead><tbody>
      ${ex.sets.map((s, si) => `<tr class="${s.done ? 'done' : ''}" data-si="${si}">
        <td>${si + 1}</td><td class="prev">${last?.sets[si] ? esc(setLabel(last.sets[si], bw)) : '—'}</td>
        <td><input data-f="w" inputmode="decimal" value="${esc(s.w)}" placeholder="${bw ? '0' : '—'}" aria-label="Set ${si+1} weight"></td>
        <td><input data-f="r" inputmode="numeric" value="${esc(s.r)}" placeholder="—" aria-label="Set ${si+1} reps"></td>
        <td><button class="chk ${s.done ? 'on' : ''}" data-act="done" type="button" aria-pressed="${s.done}" aria-label="Set ${si+1} done">✓</button></td></tr>`).join('')}
      </tbody></table>
      <div class="row" style="gap:8px">
        <button class="addset" data-act="addset" type="button" style="flex:1">+ Set</button>
        ${ex.sets.length > 1 ? `<button class="addset" data-act="rmset" type="button" style="flex:0 0 auto;padding:9px 14px" aria-label="Remove last set">− Set</button>` : ''}
      </div></div>`;
  }).join('') || `<div class="empty" style="padding:20px 2px">No exercises yet.</div>`;
}
function tickClock(){ if (draft && !$('#sessionPane').hidden) $('#sClock').textContent = draft.start ? mmss((Date.now() - draft.start) / 1000) : 'editing'; }
setInterval(tickClock, 1000);

$('#sName').addEventListener('input', e => { draft.name = e.target.value; persistDraft(); });
$('#sDate').addEventListener('change', e => { draft.date = e.target.value || todayStr(); persistDraft(); });
$('#sNotes').addEventListener('input', e => { draft.notes = e.target.value; persistDraft(); });
$('#exList').addEventListener('input', e => {
  const inp = e.target.closest('input[data-f]'); if (!inp) return;
  const ei = +inp.closest('[data-ei]').dataset.ei, si = +inp.closest('[data-si]').dataset.si;
  draft.exercises[ei].sets[si][inp.dataset.f] = inp.value; persistDraft();
});
$('#exList').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const ei = +b.closest('[data-ei]').dataset.ei, ex = draft.exercises[ei];
  const act = b.dataset.act;
  if (act === 'done'){
    const si = +b.closest('[data-si]').dataset.si, s = ex.sets[si];
    if (!s.done && !num(s.r)){ toast('Enter reps first'); b.closest('tr').querySelector('[data-f=r]').focus(); return; }
    s.done = !s.done;
    if (s.done){ startRest(); if (navigator.vibrate) navigator.vibrate(15); }
  } else if (act === 'addset'){
    const p = ex.sets[ex.sets.length - 1];
    ex.sets.push({w: p?.w || '', r: p?.r || '', done:false});
  } else if (act === 'rmset'){ ex.sets.pop(); }
  else if (act === 'rmex'){
    if (ex.sets.some(s => s.done) && !confirm(`Remove ${ex.name} and its sets?`)) return;
    draft.exercises.splice(ei, 1);
  } else if (act === 'up' && ei){ [draft.exercises[ei-1], draft.exercises[ei]] = [draft.exercises[ei], draft.exercises[ei-1]]; }
  persistDraft(); renderSession();
});
$('#addExBtn').addEventListener('click', openPicker);
$('#discardBtn').addEventListener('click', () => {
  if (!confirm(draft.id ? 'Discard your edits? The saved workout stays as it was.' : 'Discard this workout? Nothing will be saved.')) return;
  draft = null; persistDraft(); stopRest(); renderTrain();
});

function cleanExercises(onlyDone){
  return draft.exercises.map(ex => ({name: ex.name,
    sets: ex.sets.filter(s => num(s.r) > 0 && (!onlyDone || s.done)).map(s => ({w: r1(num(s.w)), r: Math.round(num(s.r))}))
  })).filter(ex => ex.sets.length);
}
$('#finishBtn').addEventListener('click', async () => {
  let onlyDone = true;
  const anyDone = draft.exercises.some(ex => ex.sets.some(s => s.done));
  if (!anyDone){
    if (!cleanExercises(false).length){ toast('Log at least one set (reps) first'); return; }
    if (!confirm('No sets are ticked ✓. Save every set that has reps filled in?')) return;
    onlyDone = false;
  } else if (draft.exercises.some(ex => ex.sets.some(s => !s.done && num(s.r) > 0))){
    onlyDone = !confirm('Some filled-in sets aren’t ticked ✓.\n\nOK = save them too\nCancel = save only ticked sets');
  }
  const exercises = cleanExercises(onlyDone);
  const id = draft.id || uid8();
  const prev = workouts.find(w => w.id === id);
  const rec = {name: draft.name.trim() || 'Workout', date: draft.date || todayStr(), unit: U(), notes: (draft.notes || '').trim(), exercises,
    durationMin: draft.start ? Math.round((Date.now() - draft.start) / 60000) : (prev?.durationMin ?? null),
    createdAt: prev?.createdAt || Date.now(), updatedAt: Date.now()};
  const prs = findPRs(rec, id).map(p => `${p.name} ${p.label}`);
  try{ setDoc(doc(col('workouts'), id), rec).catch(onDenied); }catch(e){ onDenied(e); return; }
  draft = null; persistDraft(); stopRest(); renderTrain();
  toast(prs.length ? `Saved. New PR${prs.length > 1 ? 's' : ''}: ${prs.join(', ')} 🎉` : 'Workout saved 💪', prs.length ? 5000 : 2600);
});
$('#saveTplBtn').addEventListener('click', async () => {
  if (!draft.exercises.length){ toast('Add exercises first'); return; }
  const name = prompt('Template name', draft.name); if (!name) return;
  const existing = templates.find(t => t.name.toLowerCase() === name.trim().toLowerCase());
  if (existing && !confirm(`Replace template “${existing.name}”?`)) return;
  try{ await setDoc(doc(col('templates'), existing?.id || uid8()), {name: name.trim(), exercises: draft.exercises.map(e => ({name: e.name}))}); toast('Template saved'); }
  catch(e){ onDenied(e); }
});

/* PRs: best estimated 1RM (or best reps for bodyweight) versus every earlier workout */
function bestOf(ex, unit, bw){
  let best = 0, label = '';
  for (const s of ex.sets){ const w = conv(s.w, unit); const v = bw && !s.w ? s.r : e1rm(w, s.r); if (v > best){ best = v; label = setLabel({w: r1(w), r: s.r}, bw); } }
  return {best, label};
}
function findPRs(rec, id){
  const out = [];
  for (const ex of rec.exercises){
    const bw = isBW(ex.name);
    const mine = bestOf(ex, rec.unit, bw);
    let prior = 0, had = false;
    for (const w of workouts){
      if (w.id === id || w.date > rec.date) continue;
      const pe = (w.exercises || []).find(e => e.name === ex.name); if (!pe) continue;
      had = true; prior = Math.max(prior, bestOf(pe, w.unit, bw).best);
    }
    if (had && mine.best > prior + 0.01) out.push({name: ex.name, label: mine.label});
  }
  return out;
}

/* ---------- exercise picker ---------- */
function openPicker(){ $('#pickSearch').value = ''; renderPicker(); $('#picker').showModal(); setTimeout(() => $('#pickSearch').focus(), 50); }
function renderPicker(){
  const q = $('#pickSearch').value.trim().toLowerCase();
  const inDraft = new Set(draft.exercises.map(e => e.name));
  const used = new Map(); workouts.forEach(w => (w.exercises || []).forEach(e => used.set(e.name, (used.get(e.name) || 0) + 1)));
  const all = allExercises().filter(e => !q || e.name.toLowerCase().includes(q));
  let html = '';
  if (q && !allExercises().some(e => e.name.toLowerCase() === q))
    html += `<button class="pick add" data-new="1" type="button">+ Add “${esc($('#pickSearch').value.trim())}” as a new exercise</button>`;
  if (!q){
    const top = [...used.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n]) => n);
    if (top.length) html += `<h3>Your most used</h3>` + top.map(n => pickBtn(n, inDraft, used)).join('');
  }
  const groups = {}; all.forEach(e => (groups[e.group] ||= []).push(e.name));
  for (const [g, names] of Object.entries(groups)) html += `<h3>${g}</h3>` + names.map(n => pickBtn(n, inDraft, used)).join('');
  $('#pickList').innerHTML = html || '<div class="empty">No match.</div>';
}
const pickBtn = (n, inDraft, used) => `<button class="pick" data-name="${esc(n)}" type="button">${esc(n)}${inDraft.has(n) ? '<small>in workout</small>' : used.get(n) ? `<small>${used.get(n)}×</small>` : ''}</button>`;
$('#pickSearch').addEventListener('input', renderPicker);
$('#pickSearch').addEventListener('keydown', e => { if (e.key === 'Enter'){ const first = $('#pickList .pick'); if (first) first.click(); } });
$('#pickClose').addEventListener('click', () => $('#picker').close());
$('#pickList').addEventListener('click', async e => {
  const b = e.target.closest('.pick'); if (!b) return;
  let name = b.dataset.name;
  if (b.dataset.new){
    name = $('#pickSearch').value.trim().replace(/\s+/g, ' ');
    name = name.charAt(0).toUpperCase() + name.slice(1);
    const bw = confirm(`Is “${name}” a bodyweight exercise (track reps, weight optional)?`);
    saveSettings({custom: [...(settings.custom || []), {name, bw}]});
  }
  draft.exercises.push(newExerciseEntry(name));
  persistDraft(); $('#picker').close(); renderSession();
  setTimeout(() => document.querySelector('.ex:last-of-type')?.scrollIntoView({behavior:'smooth', block:'center'}), 50);
});

/* ---------- rest timer ---------- */
let rest = {end: 0, total: 0, h: null};
function startRest(sec = settings.rest || 90){
  rest.total = sec; rest.end = Date.now() + sec * 1000;
  $('#rest').hidden = false; $('#rest').classList.remove('ended'); document.body.classList.add('resting');
  clearInterval(rest.h); rest.h = setInterval(restTick, 250); restTick();
}
function restTick(){
  const left = (rest.end - Date.now()) / 1000;
  $('#restClock').textContent = left > 0 ? mmss(Math.ceil(left)) : 'Go!';
  $('#restFill').style.width = Math.max(0, Math.min(100, left / rest.total * 100)) + '%';
  if (left <= 0 && !$('#rest').classList.contains('ended')){
    $('#rest').classList.add('ended'); beep(); if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    setTimeout(() => { if (rest.end <= Date.now()) stopRest(); }, 4000);
  }
}
function stopRest(){ clearInterval(rest.h); rest.end = 0; $('#rest').hidden = true; document.body.classList.remove('resting'); }
function beep(){ try{ const a = beep.ctx ||= new AudioContext(); const o = a.createOscillator(), g = a.createGain();
  o.frequency.value = 880; g.gain.setValueAtTime(.2, a.currentTime); g.gain.exponentialRampToValueAtTime(.001, a.currentTime + .4);
  o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + .4); }catch(e){} }
$('#restSkip').addEventListener('click', stopRest);
$('#restPlus').addEventListener('click', () => { rest.end += 15000; rest.total += 15; $('#rest').classList.remove('ended'); });
$('#restMinus').addEventListener('click', () => { rest.end -= 15000; });

/* ---------- HISTORY ---------- */
function renderHistory(){
  if (!workouts.length){ $('#histList').innerHTML = '<div class="empty">No workouts yet. Go to Train to log your first one.</div>'; return; }
  let html = '', month = '';
  for (const w of workouts){
    const m = parseDay(w.date).toLocaleDateString(undefined, {month:'long', year:'numeric'});
    if (m !== month){ if (month) html += '</div>'; html += `<div class="month">${m}</div><div class="list">`; month = m; }
    const meta = [fmtDay(w.date), `${workoutSetCount(w)} sets`, `${fmtN(Math.round(workoutVolume(w)))} ${U()}`, w.durationMin ? `${w.durationMin} min` : ''].filter(Boolean).join(' · ');
    html += `<button class="item" data-open="${w.id}" type="button"><div><div class="t">${esc(w.name)}</div><div class="s">${meta}</div>
      <div class="s">${esc((w.exercises || []).map(e => e.name).join(' · '))}</div></div><span class="go">›</span></button>`;
  }
  $('#histList').innerHTML = html + '</div>';
}
$('#histList').addEventListener('click', e => { const b = e.target.closest('[data-open]'); if (b) openDetail(b.dataset.open); });
function openDetail(id){
  const w = workouts.find(x => x.id === id); if (!w) return;
  openDetailId = id;
  const prSet = new Set(findPRs(w, w.id).map(p => p.name));
  $('#dTitle').textContent = w.name;
  $('#dBody').innerHTML = `<p class="muted small" style="margin:0 0 8px">${fmtDay(w.date)} · ${workoutSetCount(w)} sets · ${fmtN(Math.round(workoutVolume(w)))} ${U()} volume${w.durationMin ? ` · ${w.durationMin} min` : ''}</p>` +
    (w.exercises || []).map(ex => { const bw = isBW(ex.name); return `<div class="dex"><div class="n">${esc(ex.name)}${prSet.has(ex.name) ? '<span class="pr-badge">PR</span>' : ''}</div>
      <div class="sl">${ex.sets.map(s => esc(setLabel({w: r1(conv(s.w, w.unit)), r: s.r}, bw))).join(' &nbsp; ')}</div></div>`; }).join('') +
    (w.notes ? `<div class="dex"><div class="n">Notes</div><div class="muted" style="white-space:pre-wrap">${esc(w.notes)}</div></div>` : '');
  $('#detail').showModal();
}
$('#dClose').addEventListener('click', () => $('#detail').close());
function guardDraft(){ return !draft || confirm('You have a workout in progress. Replace it?'); }
$('#dRepeat').addEventListener('click', () => {
  const w = workouts.find(x => x.id === openDetailId); if (!w || !guardDraft()) return;
  $('#detail').close(); goTab('train'); startFrom(w.name, w.exercises.map(e => e.name));
});
$('#dEdit').addEventListener('click', () => {
  const w = workouts.find(x => x.id === openDetailId); if (!w || !guardDraft()) return;
  draft = {id: w.id, name: w.name, date: w.date, start: null, notes: w.notes || '',
    exercises: w.exercises.map(ex => ({name: ex.name, sets: ex.sets.map(s => ({w: s.w ? String(r1(conv(s.w, w.unit))) : '', r: String(s.r), done: true}))}))};
  persistDraft(); $('#detail').close(); goTab('train');
});
$('#dDelete').addEventListener('click', async () => {
  const w = workouts.find(x => x.id === openDetailId); if (!w) return;
  if (!confirm(`Delete “${w.name}” from ${fmtDay(w.date)}? This can’t be undone.`)) return;
  $('#detail').close();
  try{ await deleteDoc(doc(col('workouts'), w.id)); toast('Deleted'); }catch(e){ onDenied(e); }
});
function goTab(t){ document.querySelector(`#tabs button[data-tab=${t}]`).click(); }

/* ---------- PROGRESS ---------- */
const METRICS = {e1rm: 'Est. 1RM', top: 'Top weight', vol: 'Volume', reps: 'Best reps'};
function exerciseSeries(name){
  const bw = isBW(name), pts = [];
  for (const w of [...workouts].reverse()){
    const ex = (w.exercises || []).find(e => e.name === name); if (!ex || !doneSets(ex).length) continue;
    let e = 0, top = 0, vol = 0, reps = 0, tot = 0, topSet = null;
    for (const s of doneSets(ex)){
      const kg = conv(s.w, w.unit);
      e = Math.max(e, e1rm(kg, s.r)); vol += kg * s.r; tot += s.r; reps = Math.max(reps, s.r);
      if (kg > top || (kg === top && s.r > (topSet?.r || 0))){ top = kg; topSet = {w: r1(kg), r: s.r}; }
    }
    pts.push({date: w.date, e1rm: e, top, vol, reps, tot, topSet, sets: doneSets(ex).length, bw});
  }
  return pts;
}
function renderProgress(){
  const counts = new Map(); workouts.forEach(w => (w.exercises || []).forEach(e => counts.set(e.name, (counts.get(e.name) || 0) + 1)));
  const names = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  const sel = $('#pEx');
  if (!names.length){
    sel.innerHTML = ''; $('#pTiles').innerHTML = ''; $('#pMetric').innerHTML = '';
    $('#pChart').innerHTML = '<div class="empty">Log a workout to see progress here.</div>'; $('#pPRs').innerHTML = ''; $('#pTitle').textContent = 'Progress'; return;
  }
  const keep = names.includes(sel.value) ? sel.value : names[0];
  sel.innerHTML = names.map(n => `<option ${n === keep ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const name = keep, bw = isBW(name), pts = exerciseSeries(name), u = U();
  const allowed = bw ? ['reps', 'vol'] : ['e1rm', 'top', 'vol', 'reps'];
  if (!allowed.includes(pMetric)) pMetric = allowed[0];
  $('#pMetric').innerHTML = allowed.map(m => `<button data-m="${m}" class="${m === pMetric ? 'on' : ''}" type="button">${m === 'vol' && bw ? 'Total reps' : METRICS[m]}</button>`).join('');
  const val = p => pMetric === 'vol' && bw ? p.tot : p[pMetric];
  const unitOf = m => (m === 'reps' || (m === 'vol' && bw)) ? 'reps' : u;

  const best = Math.max(...pts.map(p => bw ? p.reps : p.e1rm));
  const first = pts[0], lastP = pts[pts.length - 1];
  const delta = bw ? lastP.reps - first.reps : lastP.e1rm - first.e1rm;
  $('#pTiles').innerHTML = [
    [bw ? best : fmtN(Math.round(best)), bw ? 'Best reps' : `Best est. 1RM (${u})`],
    [pts.length, 'Sessions'],
    [(delta >= 0 ? '+' : '') + fmtN(Math.round(delta)), `Since ${fmtShort(first.date)}`],
  ].map(([v, k]) => `<div class="tile"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');
  $('#pTitle').textContent = `${name} — ${pMetric === 'vol' && bw ? 'Total reps' : METRICS[pMetric]} per session (${unitOf(pMetric)})`;
  drawChart(pts.map(p => ({date: p.date, v: val(p), p})), unitOf(pMetric), bw);
  $('#pTable').innerHTML = `<table class="tbl"><thead><tr><th>Date</th><th class="num">${esc(pMetric === 'vol' && bw ? 'Total reps' : METRICS[pMetric])}</th><th class="num">Top set</th><th class="num">Sets</th></tr></thead><tbody>` +
    [...pts].reverse().map(p => `<tr><td>${fmtDay(p.date)}</td><td class="num">${fmtN(Math.round(val(p)))}</td><td class="num">${p.topSet ? setLabel(p.topSet, bw) : '—'}</td><td class="num">${p.sets}</td></tr>`).join('') + '</tbody></table>';

  // rep PRs: heaviest weight lifted for each rep count
  const byReps = new Map();
  for (const w of workouts){ const ex = (w.exercises || []).find(e => e.name === name); if (!ex) continue;
    for (const s of doneSets(ex)){ const kg = r1(conv(s.w, w.unit)); const cur = byReps.get(s.r); if (!cur || kg > cur.w || (kg === cur.w && w.date < cur.date)) byReps.set(s.r, {w: kg, date: w.date}); } }
  const rows = [...byReps.entries()].sort((a, b) => a[0] - b[0]).filter(([r]) => r <= 20);
  $('#pPRs').innerHTML = bw ? `<p class="muted" style="margin:0">Best set: <b class="mono" style="color:var(--text)">${best} reps</b></p>` : rows.length ?
    `<table class="tbl"><thead><tr><th>Reps</th><th class="num">Heaviest (${u})</th><th class="num">Est. 1RM</th><th class="num">Date</th></tr></thead><tbody>` +
    rows.map(([r, x]) => `<tr><td class="mono">${r}</td><td class="num">${fmtN(x.w)}</td><td class="num">${fmtN(Math.round(e1rm(x.w, r)))}</td><td class="num">${fmtShort(x.date)}</td></tr>`).join('') + '</tbody></table>' : '';
}
$('#pEx').addEventListener('change', renderProgress);
$('#pMetric').addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b){ pMetric = b.dataset.m; renderProgress(); } });
$('#pTableBtn').addEventListener('click', () => {
  const show = $('#pTable').hidden; $('#pTable').hidden = !show; $('#pChart').hidden = show;
  $('#pTableBtn').textContent = show ? 'Show chart' : 'Show table';
});

function niceTicks(min, max, n = 4){
  if (min === max){ min -= 1; max += 1; }
  const span = max - min, step0 = span / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step, out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(6));
  return out;
}
function drawChart(data, unit, bw){
  const box = $('#pChart');
  if (data.length < 2){
    box.innerHTML = `<div class="empty">One session so far: <b class="mono">${fmtN(Math.round(data[0].v))} ${unit}</b>. Log ${esc($('#pEx').value)} again to see a trend.</div>`; return;
  }
  const W = Math.max(300, Math.round(box.clientWidth || 600)), H = 230, L = 44, R = 14, T = 16, B = 28;
  const xs = data.map(d => parseDay(d.date).getTime()), vs = data.map(d => d.v);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const ticks = niceTicks(Math.min(...vs) * 0.97, Math.max(...vs) * 1.02);
  const y0 = ticks[0], y1 = ticks[ticks.length - 1];
  const X = t => L + (x1 === x0 ? 0.5 : (t - x0) / (x1 - x0)) * (W - L - R);
  const Y = v => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const pts = data.map((d, i) => [X(xs[i]), Y(d.v)]);
  const xt = [0, Math.floor((data.length - 1) / 2), data.length - 1].filter((v, i, a) => a.indexOf(v) === i);
  const maxI = vs.indexOf(Math.max(...vs));
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc($('#pTitle').textContent)}">
    <g class="grid">${ticks.map(t => `<line x1="${L}" x2="${W - R}" y1="${Y(t)}" y2="${Y(t)}"/>`).join('')}</g>
    <g class="axis">${ticks.map(t => `<text x="${L - 8}" y="${Y(t) + 4}" text-anchor="end">${fmtN(t)}</text>`).join('')}
      ${xt.map(i => `<text x="${pts[i][0]}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === data.length - 1 ? 'end' : 'middle'}">${fmtShort(data[i].date)}</text>`).join('')}</g>
    <path class="ln" d="${pts.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('')}"/>
    ${data.length <= 40 ? pts.map(p => `<circle class="dot" cx="${p[0]}" cy="${p[1]}" r="4"/>`).join('') : ''}
    <text x="${pts[maxI][0]}" y="${pts[maxI][1] - 10}" text-anchor="${maxI === data.length - 1 ? 'end' : maxI === 0 ? 'start' : 'middle'}" style="fill:var(--text);font:700 12px var(--mono)">${fmtN(Math.round(vs[maxI]))}</text>
    <line class="xh" y1="${T}" y2="${H - B}" visibility="hidden"/><circle class="dot hl" r="6" visibility="hidden"/>
    <rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent" class="hit"/></svg><div class="tip" hidden></div>`;
  const svg = box.querySelector('svg'), tip = box.querySelector('.tip'), xh = svg.querySelector('.xh'), hl = svg.querySelector('.hl');
  const move = ev => {
    const r = svg.getBoundingClientRect(), sx = (ev.clientX - r.left) / r.width * W;
    let bi = 0; pts.forEach((p, i) => { if (Math.abs(p[0] - sx) < Math.abs(pts[bi][0] - sx)) bi = i; });
    const [px, py] = pts[bi], d = data[bi];
    xh.setAttribute('x1', px); xh.setAttribute('x2', px); hl.setAttribute('cx', px); hl.setAttribute('cy', py); xh.setAttribute('visibility', 'visible'); hl.setAttribute('visibility', 'visible');
    tip.hidden = false; tip.style.left = (px / W * r.width) + 'px'; tip.style.top = (py / H * r.height) + 'px';
    tip.innerHTML = `${fmtDay(d.date)}<br><b>${fmtN(Math.round(d.v))} ${unit}</b>${d.p.topSet ? ` · top ${setLabel(d.p.topSet, bw)}` : ''}`;
  };
  svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', () => { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); hl.setAttribute('visibility', 'hidden'); });
}

/* ---------- SETTINGS ---------- */
function renderSettings(){
  $('#unitSeg').innerHTML = ['lb', 'kg'].map(u => `<button data-u="${u}" class="${U() === u ? 'on' : ''}" type="button">${u}</button>`).join('');
  if (document.activeElement !== $('#restIn')) $('#restIn').value = settings.rest || 90;
  $('#customList').innerHTML = (settings.custom || []).length ? settings.custom.map((c, i) => `<span class="chip">${esc(c.name)}${c.bw ? ' <span class="muted small">BW</span>' : ''}<button data-rmc="${i}" type="button" aria-label="Remove ${esc(c.name)}">✕</button></span>`).join('')
    : '<div class="empty">None. Add one by typing a new name in the exercise search.</div>';
}
$('#unitSeg').addEventListener('click', e => { const b = e.target.closest('[data-u]'); if (b && b.dataset.u !== U()) saveSettings({unit: b.dataset.u}); });
$('#restIn').addEventListener('change', e => { const v = Math.round(num(e.target.value)); saveSettings({rest: v >= 10 && v <= 900 ? v : 90}); toast('Rest timer updated'); });
$('#customList').addEventListener('click', e => {
  const b = e.target.closest('[data-rmc]'); if (!b) return;
  const c = settings.custom[+b.dataset.rmc];
  if (confirm(`Remove “${c.name}” from your list? Past workouts keep it.`)) saveSettings({custom: settings.custom.filter((_, i) => i !== +b.dataset.rmc)});
});
$('#exportBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({exportedAt: new Date().toISOString(), settings, templates, workouts}, null, 2)], {type: 'application/json'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `workouts-${todayStr()}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});
