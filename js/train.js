// Train tab: start screen, the live workout, exercise picker, between-sets timer and stopwatch.
import { $, esc, uid, num, convW, todayStr, parseDay, fmtDay, fmtShort, r1, mmss, mmssCs, toast, beep, vibrate } from './util.js';
import { db, live, put, workoutsSorted, exercisesSorted, modeOf, exByName, GROUPS } from './store.js';
import { doneSets, workoutSetCount, weekStart, setLabel, lastFor, findPRs, supersetLabels } from './stats.js';
import { hub } from './hub.js';

const DRAFT_KEY = 'wl_draft_v1';
export let draft = null;
try{ draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); }catch(e){}
// v1 drafts used id only when editing.
if (draft && !draft.id) draft.id = uid();
const persistDraft = () => draft ? localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)) : localStorage.removeItem(DRAFT_KEY);

/* ================= start screen ================= */
export function renderTrain(){
  $('#startPane').hidden = !!draft; $('#sessionPane').hidden = !draft;
  if (draft){ renderSession(); return; }
  const all = workoutsSorted(), ws = weekStart().getTime();
  const thisWeek = all.filter(w => parseDay(w.date).getTime() >= ws);
  $('#weekTiles').innerHTML = [[thisWeek.length, 'Workouts this week'], [thisWeek.reduce((n, w) => n + workoutSetCount(w), 0), 'Sets this week'], [all.length, 'All-time workouts']]
    .map(([v, k]) => `<div class="tile"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');
  const plans = live('plans').sort((a, b) => a.name.localeCompare(b.name));
  $('#planQuick').innerHTML = plans.length ? plans.map(p => `
    <button class="item" data-plan="${p.id}" type="button"><div><div class="t">${esc(p.name)}</div>
    <div class="s">${esc((p.exercises || []).map(e => `${e.name} ${e.sets?.length || 0}×`).join(' · '))}</div></div><span class="go">Start</span></button>`).join('')
    : `<div class="empty">No plans yet. Make one in the Plans tab, or save a workout as a plan.</div>`;
  const recent = all.slice(0, 4);
  $('#recentList').innerHTML = recent.length ? recent.map(w => `
    <button class="item" data-repeat="${w.id}" type="button"><div><div class="t">${esc(w.name || 'Workout')}</div>
    <div class="s">${fmtDay(w.date)} · ${esc((w.exercises || []).map(e => e.name).join(' · '))}</div></div><span class="go">Repeat</span></button>`).join('')
    : `<div class="empty">Your finished workouts show up here.</div>`;
}
$('#startPane').addEventListener('click', e => {
  const p = e.target.closest('[data-plan]'), r = e.target.closest('[data-repeat]');
  if (p){ const plan = live('plans').find(x => x.id === p.dataset.plan); if (plan) startFrom(plan.name, plan.exercises, plan.unit); }
  else if (r){ const w = live('workouts').find(x => x.id === r.dataset.repeat); if (w) startFrom(w.name, w.exercises.map(e => ({name: e.name}))); }
});
$('#startEmpty').addEventListener('click', () => startFrom('', []));

/* exercises: [{name, sets?:[{w,r}]}]. Plan targets win; otherwise last time's numbers are filled in. */
function entryFor(spec, fromUnit = hub.U()){
  const last = lastFor(spec.name, draft?.id);
  const plan = (spec.sets || []).filter(s => s && (s.w !== '' || s.r !== '')).map(s => ({...s, w: convW(s.w, fromUnit, hub.U())}));
  let sets;
  if (plan.length) sets = plan.map((s, i) => ({w: String(s.w ?? '') || (last?.sets[i]?.w ? String(last.sets[i].w) : ''), r: String(s.r ?? ''), done: false}));
  else if (spec.sets?.length) sets = spec.sets.map((_, i) => ({w: last?.sets[i]?.w ? String(last.sets[i].w) : '', r: last?.sets[i] ? String(last.sets[i].r) : '', done: false}));
  else if (last) sets = last.sets.map(s => ({w: s.w ? String(s.w) : '', r: String(s.r), done: false}));
  else sets = [{w: '', r: '', done: false}];
  return {name: spec.name, sets, ...(spec.ss ? {ss: true} : {})};
}
/* Unit switched: convert the weights typed into the workout in progress. */
export function convertDraft(from, to){
  if (!draft) return;
  const f = draft.unit || from;
  if (f !== to) for (const ex of draft.exercises) for (const s of ex.sets) s.w = convW(s.w, f, to);
  draft.unit = to; persistDraft();
}
export function guardDraft(){ return !draft || confirm('You have a workout in progress. Replace it?'); }
export function startFrom(name, exercises, fromUnit){
  if (draft && !confirm('You have a workout in progress. Replace it?')) return;
  const h = new Date().getHours();
  draft = {id: uid(), editing: false, name: name || (h < 12 ? 'Morning workout' : h < 17 ? 'Afternoon workout' : 'Evening workout'),
    date: todayStr(), start: Date.now(), notes: '', unit: hub.U(), exercises: []};
  draft.exercises = exercises.map(e => entryFor(e, fromUnit || 'lb'));
  draft.exercises.forEach((ex, i) => { ex.closed = i > 0; });
  persistDraft(); hub.goTab('train'); renderTrain(); window.scrollTo(0, 0);
  if (!exercises.length) openPicker(addToDraft, {title: 'Add exercise'});
}
export function editWorkout(w){
  if (!guardDraft()) return;
  draft = {id: w.id, editing: true, name: w.name, date: w.date, start: null, notes: w.notes || '', unit: hub.U(),
    exercises: w.exercises.map(ex => ({name: ex.name, closed: true, ...(ex.ss ? {ss: true} : {}), sets: ex.sets.map(s => ({w: s.w ? String(r1(hub.conv(s.w, w.unit))) : '', r: String(s.r), done: true}))}))};
  persistDraft(); hub.goTab('train'); renderTrain();
}
/* Superset group = the run of exercises chained with ⛓ around index i. */
function groupOf(i){
  const xs = draft.exercises; let a = i, b = i;
  while (a > 0 && xs[a - 1].ss) a--;
  while (b < xs.length - 1 && xs[b].ss) b++;
  return [a, b];
}
const finished = ex => ex.sets.length > 0 && ex.sets.every(s => s.done);
/* Last set of an exercise (or of its whole superset) ticked: fold it, open the next unfinished one. */
function autoAdvance(i){
  const [a, b] = groupOf(i), xs = draft.exercises;
  for (let k = a; k <= b; k++) if (!finished(xs[k])) return false;
  for (let k = a; k <= b; k++) xs[k].closed = true;
  const n = xs.findIndex((ex, k) => k > b && !finished(ex));
  if (n >= 0){ const [na, nb] = groupOf(n); for (let k = na; k <= nb; k++) xs[k].closed = false; }
  return true;
}
function scrollToOpen(){
  setTimeout(() => document.querySelector('#exList .ex:not(.closed)')?.scrollIntoView({behavior: 'smooth', block: 'start'}), 50);
}
function addToDraft(name){
  draft.exercises.push(entryFor({name}, hub.U())); persistDraft(); renderSession();
  setTimeout(() => document.querySelector('#exList .ex:last-child')?.scrollIntoView({behavior: 'smooth', block: 'center'}), 50);
}

/* ================= live session ================= */
const progHtml = (nDone, n) => n > 0 && nDone === n ? `<span class="ex-prog ok" aria-label="All done">✓</span>` : `<span class="ex-prog">${nDone}/${n}</span>`;
function lastText(name, bw){
  const last = lastFor(name, draft.id);
  return {last, txt: last ? `Last (${fmtShort(last.w.date)}): ${last.sets.map(s => setLabel(s, bw)).join(', ')}` : 'First time — nice.'};
}
function vidCount(name){ return live('media').filter(m => m.workoutId === draft.id && m.exercise === name).length; }
function moveBtns(a, b, label){
  const n = draft.exercises.length;
  return `<button class="icon" data-act="up" type="button" aria-label="Move ${esc(label)} up" ${a ? '' : 'disabled'}>↑</button>
          <button class="icon" data-act="down" type="button" aria-label="Move ${esc(label)} down" ${b < n - 1 ? '' : 'disabled'}>↓</button>`;
}
function renderSingle(ex, ei, u){
  const bw = modeOf(ex.name), {last, txt} = lastText(ex.name, bw), cue = exByName(ex.name)?.notes, vids = vidCount(ex.name);
  const nDone = ex.sets.filter(s => s.done).length, allDone = ex.sets.length > 0 && nDone === ex.sets.length;
  return `<div class="ex ${ex.closed ? 'closed' : ''} ${allDone ? 'all-done' : ''}" data-ei="${ei}" data-a="${ei}" data-b="${ei}">
      <div class="ex-head"><button class="ex-toggle" data-act="toggle" type="button" aria-expanded="${!ex.closed}">
          <span class="ex-chev" aria-hidden="true">${ex.closed ? '▸' : '▾'}</span><span class="ex-name">${esc(ex.name)}</span>${progHtml(nDone, ex.sets.length)}</button>
        ${ex.closed ? '' : `<div class="ex-menu">
          <button class="icon" data-act="video" type="button" aria-label="Record form video for ${esc(ex.name)}" title="Form video">🎥${vids ? `<sup>${vids}</sup>` : ''}</button>
          ${moveBtns(ei, ei, ex.name)}
          <button class="icon" data-act="ss" type="button" aria-label="Superset ${esc(ex.name)} with the next exercise" aria-pressed="false" title="Superset with next" ${ei < draft.exercises.length - 1 ? '' : 'disabled'}>⛓</button>
          <button class="icon" data-act="rmex" type="button" aria-label="Remove ${esc(ex.name)}">✕</button></div>`}</div>
      ${ex.closed ? '' : `<div class="ex-body"><div class="ex-last">${esc(txt)}</div>
        ${cue ? `<div class="ex-cue">${esc(cue)}</div>` : ''}
      <table class="sets"><thead><tr><th>Set</th><th class="prev">Prev</th><th>${bw ? '+' + u : u}</th><th>${bw === 'timed' ? 'Sec' : 'Reps'}</th><th>Done</th></tr></thead><tbody>
      ${ex.sets.map((s, si) => `<tr class="${s.done ? 'done' : ''}" data-si="${si}">
        <td>${si + 1}</td><td class="prev">${last?.sets[si] ? esc(setLabel(last.sets[si], bw)) : '—'}</td>
        <td><input data-f="w" inputmode="decimal" value="${esc(s.w)}" placeholder="${bw ? '0' : '—'}" aria-label="Set ${si + 1} weight"></td>
        <td><input data-f="r" inputmode="numeric" value="${esc(s.r)}" placeholder="—" aria-label="Set ${si + 1} ${bw === 'timed' ? 'seconds' : 'reps'}"></td>
        <td><button class="chk ${s.done ? 'on' : ''}" data-act="done" type="button" aria-pressed="${s.done}" aria-label="Set ${si + 1} done">✓</button></td></tr>`).join('')}
      </tbody></table>
      <div class="set-btns"><button class="addset" data-act="addset" type="button">+ Set</button>
        ${ex.sets.length > 1 ? `<button class="addset narrow" data-act="rmset" type="button" aria-label="Remove last set">− Set</button>` : ''}</div></div>`}</div>`;
}
/* A superset is one card: each round row holds every exercise, with one ✓ for the whole round. */
function renderGroup(a, b, label, u){
  const xs = draft.exercises.slice(a, b + 1), closed = !!xs[0].closed;
  const rounds = Math.max(...xs.map(ex => ex.sets.length));
  const roundDone = si => xs.every(ex => !ex.sets[si] || ex.sets[si].done) && xs.some(ex => ex.sets[si]);
  let nDone = 0; for (let si = 0; si < rounds; si++) if (roundDone(si)) nDone++;
  const names = xs.map(ex => ex.name).join(' + ');
  const unitTag = ex => { const bw = modeOf(ex.name); return (bw ? '+' : '') + u + (bw === 'timed' ? ' · sec' : ''); };
  return `<div class="ex ss-card ${closed ? 'closed' : ''} ${rounds && nDone === rounds ? 'all-done' : ''}" data-ei="${a}" data-a="${a}" data-b="${b}">
      <div class="ss-badge">Superset ${label}</div>
      <div class="ex-head"><button class="ex-toggle" data-act="toggle" type="button" aria-expanded="${!closed}">
          <span class="ex-chev" aria-hidden="true">${closed ? '▸' : '▾'}</span><span class="ex-name">${xs.map(ex => esc(ex.name)).join('<span class="ss-plus"> + </span>')}</span>${progHtml(nDone, rounds)}</button>
        ${closed ? '' : `<div class="ex-menu">${moveBtns(a, b, names)}
          <button class="icon on" data-act="unss" type="button" aria-label="Split ${esc(names)} back into separate exercises" aria-pressed="true" title="Split superset">⛓</button></div>`}</div>
      ${closed ? '' : `<div class="ex-body">
        ${xs.map((ex, k) => { const bw = modeOf(ex.name), cue = exByName(ex.name)?.notes, vids = vidCount(ex.name);
          return `<div class="ss-ex" data-ei="${a + k}"><div style="min-width:0"><div class="ss-ex-name">${esc(ex.name)}</div>
            <div class="ex-last">${esc(lastText(ex.name, bw).txt)}</div>${cue ? `<div class="ex-cue">${esc(cue)}</div>` : ''}</div>
            <div class="ex-menu"><button class="icon" data-act="video" type="button" aria-label="Record form video for ${esc(ex.name)}" title="Form video">🎥${vids ? `<sup>${vids}</sup>` : ''}</button>
            <button class="icon" data-act="rmex" type="button" aria-label="Remove ${esc(ex.name)}">✕</button></div></div>`; }).join('')}
        <div class="ss-rounds">
        <div class="ss-head"><span>Set</span><span></span><span>Weight</span><span>Reps</span><span>Done</span></div>
        ${Array.from({length: rounds}, (_, si) => { const done = roundDone(si);
          return `<div class="ss-round ${done ? 'done' : ''}" data-si="${si}"><div class="ss-n">${si + 1}</div>
          <div class="ss-lines">${xs.map((ex, k) => { const s = ex.sets[si], bw = modeOf(ex.name);
            return `<div class="ss-line" data-ei="${a + k}"><div class="ss-lbl">${esc(ex.name)}<small>${esc(unitTag(ex))}</small></div>
              ${s ? `<input data-f="w" inputmode="decimal" value="${esc(s.w)}" placeholder="${bw ? '0' : '—'}" aria-label="${esc(ex.name)} set ${si + 1} weight">
              <input data-f="r" inputmode="numeric" value="${esc(s.r)}" placeholder="—" aria-label="${esc(ex.name)} set ${si + 1} ${bw === 'timed' ? 'seconds' : 'reps'}">`
              : `<span class="ss-none">—</span><span class="ss-none">—</span>`}</div>`; }).join('')}</div>
          <button class="chk ${done ? 'on' : ''}" data-act="gdone" type="button" aria-pressed="${done}" aria-label="Round ${si + 1} done">✓</button></div>`; }).join('')}
        </div>
        <div class="set-btns"><button class="addset" data-act="gaddset" type="button">+ Set</button>
          ${rounds > 1 ? `<button class="addset narrow" data-act="grmset" type="button" aria-label="Remove last set">− Set</button>` : ''}</div></div>`}</div>`;
}
function renderSession(){
  $('#sName').value = draft.name; $('#sDate').value = draft.date; $('#sNotes').value = draft.notes || '';
  $('#finishBtn').textContent = draft.editing ? 'Save changes' : 'Finish & save';
  tickClock();
  const u = hub.U(), ssl = supersetLabels(draft.exercises), xs = draft.exercises, out = [];
  for (let i = 0; i < xs.length;){
    const [a, b] = groupOf(i);
    out.push(a < b ? renderGroup(a, b, ssl[a], u) : renderSingle(xs[i], i, u));
    i = b + 1;
  }
  $('#exList').innerHTML = out.join('') || `<div class="empty" style="padding:20px 2px">No exercises yet.</div>`;
}
function tickClock(){ if (draft && !$('#sessionPane').hidden) $('#sClock').textContent = draft.start ? mmss((Date.now() - draft.start) / 1000) : 'editing'; }
setInterval(tickClock, 1000);

$('#sName').addEventListener('input', e => { draft.name = e.target.value; persistDraft(); });
$('#sDate').addEventListener('change', e => { draft.date = e.target.value || todayStr(); persistDraft(); });
$('#sNotes').addEventListener('input', e => { draft.notes = e.target.value; persistDraft(); });
$('#exList').addEventListener('input', e => {
  const inp = e.target.closest('input[data-f]'); if (!inp) return;
  draft.exercises[+inp.closest('[data-ei]').dataset.ei].sets[+inp.closest('[data-si]').dataset.si][inp.dataset.f] = inp.value;
  persistDraft();
});
/* Move the block a..b (one exercise or a whole superset) past its neighbouring block. */
function moveUnit(a, b, dir){
  const xs = draft.exercises;
  if (dir < 0 && a > 0){ const [pa] = groupOf(a - 1); xs.splice(pa, 0, ...xs.splice(a, b - a + 1)); }
  if (dir > 0 && b < xs.length - 1){ const [, nb] = groupOf(b + 1); const blk = xs.splice(a, b - a + 1); xs.splice(a + (nb - b), 0, ...blk); }
}
$('#exList').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const card = b.closest('.ex'), ga = +card.dataset.a, gb = +card.dataset.b, xs = draft.exercises;
  const ei = +b.closest('[data-ei]').dataset.ei, ex = xs[ei], act = b.dataset.act;
  if (act === 'toggle'){ const c = !xs[ga].closed; for (let k = ga; k <= gb; k++) xs[k].closed = c; }
  else if (act === 'done'){
    const si = +b.closest('[data-si]').dataset.si, s = ex.sets[si];
    if (!s.done && !num(s.r)){ toast(modeOf(ex.name) === 'timed' ? 'Enter seconds first' : 'Enter reps first'); b.closest('tr').querySelector('[data-f=r]').focus(); return; }
    s.done = !s.done;
    if (s.done){ startGap(); vibrate(15); if (autoAdvance(ei)){ persistDraft(); renderSession(); scrollToOpen(); return; } }
  } else if (act === 'gdone'){
    const si = +b.closest('[data-si]').dataset.si, sets = xs.slice(ga, gb + 1).map(x => x.sets[si]).filter(Boolean);
    const allOn = sets.every(s => s.done);
    if (!allOn){
      const k = xs.slice(ga, gb + 1).findIndex(x => x.sets[si] && !num(x.sets[si].r));
      if (k >= 0){ const x = xs[ga + k]; toast(`Enter ${modeOf(x.name) === 'timed' ? 'seconds' : 'reps'} for ${x.name} first`);
        b.closest('.ss-round').querySelector(`[data-ei="${ga + k}"] [data-f=r]`)?.focus(); return; }
    }
    sets.forEach(s => { s.done = !allOn; });
    if (!allOn){ startGap(); vibrate(15); if (autoAdvance(ga)){ persistDraft(); renderSession(); scrollToOpen(); return; } }
  } else if (act === 'addset'){ const p = ex.sets[ex.sets.length - 1]; ex.sets.push({w: p?.w || '', r: p?.r || '', done: false}); }
  else if (act === 'rmset') ex.sets.pop();
  else if (act === 'gaddset'){ for (let k = ga; k <= gb; k++){ const p = xs[k].sets[xs[k].sets.length - 1]; xs[k].sets.push({w: p?.w || '', r: p?.r || '', done: false}); } }
  else if (act === 'grmset'){ const n = Math.max(...xs.slice(ga, gb + 1).map(x => x.sets.length)); for (let k = ga; k <= gb; k++) if (xs[k].sets.length === n) xs[k].sets.pop(); }
  else if (act === 'rmex'){
    if (ex.sets.some(s => s.done) && !confirm(`Remove ${ex.name} and its sets?`)) return;
    if (ei === gb && ei > ga) xs[ei - 1].ss = false;   // last of a superset: the one before no longer chains onward
    xs.splice(ei, 1);
  }
  else if (act === 'up') moveUnit(ga, gb, -1);
  else if (act === 'down') moveUnit(ga, gb, 1);
  else if (act === 'ss'){ ex.ss = true; const [na, nb] = groupOf(ei); for (let k = na; k <= nb; k++) xs[k].closed = false; }
  else if (act === 'unss'){ for (let k = ga; k <= gb; k++){ xs[k].ss = false; xs[k].closed = false; } }
  else if (act === 'video'){ hub.captureMedia({kind: 'form', type: 'video', exercise: ex.name, workoutId: draft.id, date: draft.date}); return; }
  persistDraft(); renderSession();
});
$('#addExBtn').addEventListener('click', () => openPicker(addToDraft, {title: 'Add exercise'}));
$('#discardBtn').addEventListener('click', () => {
  if (!confirm(draft.editing ? 'Discard your edits? The saved workout stays as it was.' : 'Discard this workout? Nothing will be saved.')) return;
  draft = null; persistDraft(); stopGap(); renderTrain();
});

function cleanExercises(onlyDone){
  return draft.exercises.map(ex => ({name: ex.name, ...(ex.ss ? {ss: true} : {}),
    sets: ex.sets.filter(s => num(s.r) > 0 && (!onlyDone || s.done)).map(s => ({w: r1(num(s.w)), r: Math.round(num(s.r))}))
  })).filter(ex => ex.sets.length);
}
$('#finishBtn').addEventListener('click', () => {
  let onlyDone = true;
  const anyDone = draft.exercises.some(ex => ex.sets.some(s => s.done));
  if (!anyDone){
    if (!cleanExercises(false).length){ toast('Log at least one set (reps) first'); return; }
    if (!confirm('No sets are ticked ✓. Save every set that has reps filled in?')) return;
    onlyDone = false;
  } else if (draft.exercises.some(ex => ex.sets.some(s => !s.done && num(s.r) > 0))){
    onlyDone = confirm('Some sets aren’t ticked ✓ (not done).\n\nOK = save only the ticked sets\nCancel = save the unticked ones too');
  }
  const prev = live('workouts').find(w => w.id === draft.id);
  const rec = {id: draft.id, name: draft.name.trim() || 'Workout', date: draft.date || todayStr(), unit: hub.U(), notes: (draft.notes || '').trim(),
    exercises: cleanExercises(onlyDone),
    durationMin: draft.start ? Math.round((Date.now() - draft.start) / 60000) : (prev?.durationMin ?? null),
    createdAt: prev?.createdAt || Date.now()};
  const prs = findPRs(rec, rec.id).map(p => `${p.name} ${p.label}`);
  draft = null; persistDraft(); stopGap();
  put('workouts', rec);
  toast(prs.length ? `Saved. New PR${prs.length > 1 ? 's' : ''}: ${prs.join(', ')} 🎉` : 'Workout saved 💪', prs.length ? 5000 : 2600);
});
$('#saveTplBtn').addEventListener('click', () => {
  if (!draft.exercises.length){ toast('Add exercises first'); return; }
  const name = prompt('Plan name', draft.name); if (!name) return;
  const existing = live('plans').find(t => t.name.toLowerCase() === name.trim().toLowerCase());
  if (existing && !confirm(`Replace plan “${existing.name}”?`)) return;
  put('plans', {id: existing?.id || uid(), name: name.trim(), unit: hub.U(),
    exercises: draft.exercises.map(e => ({name: e.name, ...(e.ss ? {ss: true} : {}), sets: e.sets.map(s => ({w: s.w, r: s.r}))}))});
  toast('Saved as a plan');
});

/* ================= exercise picker (shared) ================= */
let pickCb = null;
export function openPicker(onPick, {title = 'Choose exercise'} = {}){
  pickCb = onPick; $('#pickTitle').textContent = title;
  $('#pickSearch').value = ''; renderPicker(); $('#picker').showModal();
  setTimeout(() => $('#pickSearch').focus(), 50);
}
function renderPicker(){
  const raw = $('#pickSearch').value.trim(), q = raw.toLowerCase();
  const inDraft = new Set((draft?.exercises || []).map(e => e.name));
  const used = new Map(); live('workouts').forEach(w => (w.exercises || []).forEach(e => used.set(e.name, (used.get(e.name) || 0) + 1)));
  const all = exercisesSorted(), match = all.filter(e => !q || e.name.toLowerCase().includes(q));
  const btn = n => `<button class="pick" data-name="${esc(n)}" type="button">${esc(n)}${inDraft.has(n) ? '<small>in workout</small>' : used.get(n) ? `<small>${used.get(n)}×</small>` : ''}</button>`;
  let html = '';
  if (q && !all.some(e => e.name.toLowerCase() === q)) html += `<button class="pick add" data-new="1" type="button">+ Add “${esc(raw)}” as a new exercise</button>`;
  if (!q){
    const top = [...used.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([n]) => n).filter(n => exByName(n));
    if (top.length) html += `<h3>Your most used</h3>` + top.map(btn).join('');
  }
  const groups = {}; match.forEach(e => (groups[e.group || 'Other'] ||= []).push(e.name));
  for (const g of [...GROUPS, ...Object.keys(groups).filter(g => !GROUPS.includes(g))]) if (groups[g]) html += `<h3>${esc(g)}</h3>` + groups[g].map(btn).join('');
  $('#pickList').innerHTML = html || '<div class="empty">No match.</div>';
}
$('#pickSearch').addEventListener('input', renderPicker);
$('#pickSearch').addEventListener('keydown', e => { if (e.key === 'Enter'){ e.preventDefault(); $('#pickList .pick')?.click(); } });
$('#pickClose').addEventListener('click', () => $('#picker').close());
$('#pickList').addEventListener('click', e => {
  const b = e.target.closest('.pick'); if (!b) return;
  let name = b.dataset.name;
  if (b.dataset.new){
    name = $('#pickSearch').value.trim().replace(/\s+/g, ' '); name = name.charAt(0).toUpperCase() + name.slice(1);
    const bw = confirm(`Is “${name}” a bodyweight exercise (track reps, weight optional)?`);
    put('exercises', {id: uid(), name, group: 'Other', bw, notes: ''});
  }
  $('#picker').close();
  pickCb?.(name);
});

/* ================= between-sets timer (counts up) ================= */
let gapH = null, gapBeeped = false;
function startGap(){
  draft.gapStart = Date.now(); persistDraft(); gapBeeped = false;
  $('#gap').hidden = false; document.body.classList.add('timer-on');
  clearInterval(gapH); gapH = setInterval(gapTick, 250); gapTick();
}
function gapTick(){
  if (!draft?.gapStart){ stopGap(); return; }
  const sec = (Date.now() - draft.gapStart) / 1000, target = db.settings.rest || 90;
  $('#gapClock').textContent = mmss(sec);
  $('#gapTarget').textContent = `target ${mmss(target)}`;
  $('#gapFill').style.width = Math.min(100, sec / target * 100) + '%';
  $('#gap').classList.toggle('ended', sec >= target);
  if (sec >= target && !gapBeeped){ gapBeeped = true; beep(); vibrate([200, 100, 200]); }
}
function stopGap(){ clearInterval(gapH); $('#gap').hidden = true; document.body.classList.remove('timer-on'); }
$('#gapReset').addEventListener('click', startGap);
$('#gapClose').addEventListener('click', () => { if (draft){ draft.gapStart = null; persistDraft(); } stopGap(); });
export function resumeGap(){ if (draft?.gapStart && Date.now() - draft.gapStart < 3600_000){ gapBeeped = (Date.now() - draft.gapStart) / 1000 >= (db.settings.rest || 90); $('#gap').hidden = false; document.body.classList.add('timer-on'); clearInterval(gapH); gapH = setInterval(gapTick, 250); gapTick(); } }

/* ================= manual stopwatch with laps ================= */
const SW_KEY = 'wl_sw';
let sw = {running: false, startedAt: 0, acc: 0, laps: []};
try{ sw = {...sw, ...JSON.parse(localStorage.getItem(SW_KEY) || '{}')}; }catch(e){}
const swElapsed = () => sw.acc + (sw.running ? Date.now() - sw.startedAt : 0);
const swSave = () => localStorage.setItem(SW_KEY, JSON.stringify(sw));
function swRender(){
  const ms = swElapsed();
  $('#swClock').textContent = mmssCs(ms);
  $('#swStart').textContent = sw.running ? 'Stop' : (ms ? 'Resume' : 'Start');
  $('#swStart').classList.toggle('danger-solid', sw.running);
  $('#swLap').disabled = !sw.running;
  $('#swBtn').classList.toggle('running', sw.running);
  $('#swBtnTime').textContent = sw.running || ms ? mmss(ms / 1000) : '';
  let prev = 0;
  $('#swLaps').innerHTML = sw.laps.map((t, i) => { const d = t - prev; prev = t; return {i, d, t}; }).reverse()
    .map(l => `<tr><td>Lap ${l.i + 1}</td><td class="num">${mmssCs(l.d)}</td><td class="num muted">${mmssCs(l.t)}</td></tr>`).join('');
}
setInterval(() => { if (sw.running) swRender(); }, 100);
$('#swBtn').addEventListener('click', () => { swRender(); $('#sw').showModal(); });
$('#swClose').addEventListener('click', () => $('#sw').close());
$('#swStart').addEventListener('click', () => {
  if (sw.running){ sw.acc += Date.now() - sw.startedAt; sw.running = false; }
  else { sw.startedAt = Date.now(); sw.running = true; }
  swSave(); swRender();
});
$('#swLap').addEventListener('click', () => { if (sw.running){ sw.laps.push(swElapsed()); swSave(); swRender(); vibrate(10); } });
$('#swReset').addEventListener('click', () => { sw = {running: false, startedAt: 0, acc: 0, laps: []}; swSave(); swRender(); });
swRender();
