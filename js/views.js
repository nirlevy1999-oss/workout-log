// History, Progress, Plans (builder) and Exercises (library editor) tabs.
import { $, esc, uid, convW, fmtDay, fmtShort, parseDay, r1, fmtN, e1rm, toast } from './util.js';
import { db, live, get, put, del, workoutsSorted, exercisesSorted, modeOf, exByName, renameExercise, save, GROUPS } from './store.js';
import { doneSets, workoutSetCount, workoutVolume, setLabel, findPRs, exerciseSeries, supersetLabels } from './stats.js';
import { startFrom, editWorkout, openPicker } from './train.js';
import { hub } from './hub.js';

/* ================= HISTORY ================= */
let openDetailId = null;
export function renderHistory(){
  const all = workoutsSorted();
  if (!all.length){ $('#histList').innerHTML = '<div class="empty">No workouts yet. Go to Train to log your first one.</div>'; return; }
  let html = '', month = '';
  for (const w of all){
    const m = parseDay(w.date).toLocaleDateString(undefined, {month: 'long', year: 'numeric'});
    if (m !== month){ if (month) html += '</div>'; html += `<div class="month">${m}</div><div class="list">`; month = m; }
    const nMedia = live('media').filter(x => x.workoutId === w.id).length;
    const meta = [fmtDay(w.date), `${workoutSetCount(w)} sets`, `${fmtN(Math.round(workoutVolume(w)))} ${hub.U()}`, w.durationMin ? `${w.durationMin} min` : '', nMedia ? `🎥 ${nMedia}` : ''].filter(Boolean).join(' · ');
    html += `<button class="item" data-open="${w.id}" type="button"><div><div class="t">${esc(w.name)}</div><div class="s">${meta}</div>
      <div class="s">${esc((w.exercises || []).map(e => e.name).join(' · '))}</div></div><span class="go">›</span></button>`;
  }
  $('#histList').innerHTML = html + '</div>';
}
$('#histList').addEventListener('click', e => { const b = e.target.closest('[data-open]'); if (b) openDetail(b.dataset.open); });
export function openDetail(id){
  const w = get('workouts', id); if (!w) return;
  openDetailId = id;
  const prSet = new Set(findPRs(w, w.id).map(p => p.name));
  $('#dTitle').textContent = w.name;
  $('#dBody').innerHTML = `<p class="muted small" style="margin:0 0 8px">${fmtDay(w.date)} · ${workoutSetCount(w)} sets · ${fmtN(Math.round(workoutVolume(w)))} ${hub.U()} volume${w.durationMin ? ` · ${w.durationMin} min` : ''}</p>` +
    (w.exercises || []).map(ex => { const bw = modeOf(ex.name); return `<div class="dex"><div class="n">${esc(ex.name)}${prSet.has(ex.name) ? '<span class="pr-badge">PR</span>' : ''}</div>
      <div class="sl">${ex.sets.map(s => esc(setLabel({w: r1(hub.conv(s.w, w.unit)), r: s.r}, bw))).join(' &nbsp; ')}</div></div>`; }).join('') +
    (w.notes ? `<div class="dex"><div class="n">Notes</div><div class="muted" style="white-space:pre-wrap">${esc(w.notes)}</div></div>` : '') +
    (live('media').some(m => m.workoutId === w.id) ? `<div class="dex"><div class="n">Videos & photos</div>${hub.mediaThumbsHtml(m => m.workoutId === w.id)}</div>` : '');
  $('#detail').showModal();
}
$('#dBody').addEventListener('click', e => { const t = e.target.closest('[data-media]'); if (t){ $('#detail').close(); hub.openMedia(t.dataset.media); } });
$('#dClose').addEventListener('click', () => $('#detail').close());
$('#dRepeat').addEventListener('click', () => { const w = get('workouts', openDetailId); if (!w) return; $('#detail').close(); startFrom(w.name, w.exercises.map(e => ({name: e.name}))); });
$('#dEdit').addEventListener('click', () => { const w = get('workouts', openDetailId); if (!w) return; $('#detail').close(); editWorkout(w); });
$('#dDelete').addEventListener('click', () => {
  const w = get('workouts', openDetailId); if (!w) return;
  if (!confirm(`Delete “${w.name}” from ${fmtDay(w.date)}? This can’t be undone.`)) return;
  $('#detail').close(); del('workouts', w.id); toast('Deleted');
});

/* ================= PROGRESS ================= */
let pMetric = 'e1rm';
const METRICS = {e1rm: 'Est. 1RM', top: 'Top weight', vol: 'Volume', reps: 'Best reps'};
export function renderProgress(){
  const counts = new Map(); live('workouts').forEach(w => (w.exercises || []).forEach(e => counts.set(e.name, (counts.get(e.name) || 0) + 1)));
  const names = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  const sel = $('#pEx');
  if (!names.length){
    sel.innerHTML = ''; $('#pTiles').innerHTML = ''; $('#pMetric').innerHTML = ''; $('#pPRs').innerHTML = ''; $('#pVids').innerHTML = '';
    $('#pChart').innerHTML = '<div class="empty">Log a workout to see progress here.</div>'; $('#pTitle').textContent = 'Progress'; return;
  }
  const keep = names.includes(sel.value) ? sel.value : names[0];
  sel.innerHTML = names.map(n => `<option ${n === keep ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const name = keep, bw = modeOf(name), timed = bw === 'timed', pts = exerciseSeries(name), u = hub.U();
  const allowed = bw ? ['reps', 'vol'] : ['e1rm', 'top', 'vol', 'reps'];
  if (!allowed.includes(pMetric)) pMetric = allowed[0];
  const mLabel = m => timed ? (m === 'vol' ? 'Total time' : 'Longest hold') : m === 'vol' && bw ? 'Total reps' : METRICS[m];
  $('#pMetric').innerHTML = allowed.map(m => `<button data-m="${m}" class="${m === pMetric ? 'on' : ''}" type="button">${mLabel(m)}</button>`).join('');
  const val = p => pMetric === 'vol' && bw ? p.tot : p[pMetric];
  const unit = timed ? 'sec' : (pMetric === 'reps' || (pMetric === 'vol' && bw)) ? 'reps' : u;
  const best = Math.max(...pts.map(p => bw ? p.reps : p.e1rm)), first = pts[0], lastP = pts[pts.length - 1];
  const delta = bw ? lastP.reps - first.reps : lastP.e1rm - first.e1rm;
  $('#pTiles').innerHTML = [[bw ? best : fmtN(Math.round(best)), timed ? 'Longest hold (sec)' : bw ? 'Best reps' : `Best est. 1RM (${u})`], [pts.length, 'Sessions'],
    [(delta >= 0 ? '+' : '') + fmtN(Math.round(delta)), `Since ${fmtShort(first.date)}`]]
    .map(([v, k]) => `<div class="tile"><div class="v">${v}</div><div class="k">${k}</div></div>`).join('');
  $('#pTitle').textContent = `${name}: ${mLabel(pMetric)} per session (${unit})`;
  drawChart(pts.map(p => ({date: p.date, v: val(p), p})), unit, bw);
  $('#pTable').innerHTML = `<table class="tbl"><thead><tr><th>Date</th><th class="num">${esc(mLabel(pMetric))}</th><th class="num">Top set</th><th class="num">Sets</th></tr></thead><tbody>` +
    [...pts].reverse().map(p => `<tr><td>${fmtDay(p.date)}</td><td class="num">${fmtN(Math.round(val(p)))}</td><td class="num">${p.topSet ? setLabel(p.topSet, bw) : '—'}</td><td class="num">${p.sets}</td></tr>`).join('') + '</tbody></table>';
  const byReps = new Map();
  for (const w of live('workouts')){ const ex = (w.exercises || []).find(e => e.name === name); if (!ex) continue;
    for (const s of doneSets(ex)){ const x = r1(hub.conv(s.w, w.unit)); const cur = byReps.get(s.r); if (!cur || x > cur.w || (x === cur.w && w.date < cur.date)) byReps.set(s.r, {w: x, date: w.date}); } }
  const rows = [...byReps.entries()].sort((a, b) => a[0] - b[0]).filter(([r]) => r <= 20);
  $('#pPRs').innerHTML = bw ? `<p class="muted" style="margin:0">Best set: <b class="mono" style="color:var(--text)">${best} ${timed ? 'sec' : 'reps'}</b></p>` : rows.length ?
    `<table class="tbl"><thead><tr><th>Reps</th><th class="num">Heaviest (${u})</th><th class="num">Est. 1RM</th><th class="num">Date</th></tr></thead><tbody>` +
    rows.map(([r, x]) => `<tr><td class="mono">${r}</td><td class="num">${fmtN(x.w)}</td><td class="num">${fmtN(Math.round(e1rm(x.w, r)))}</td><td class="num">${fmtShort(x.date)}</td></tr>`).join('') + '</tbody></table>' : '';
  const hasVids = live('media').some(m => m.kind === 'form' && m.exercise === name);
  $('#pVidsCard').hidden = !hasVids;
  $('#pVids').innerHTML = hasVids ? hub.mediaThumbsHtml(m => m.kind === 'form' && m.exercise === name) : '';
}
$('#pEx').addEventListener('change', renderProgress);
$('#pMetric').addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b){ pMetric = b.dataset.m; renderProgress(); } });
$('#pVids').addEventListener('click', e => { const t = e.target.closest('[data-media]'); if (t) hub.openMedia(t.dataset.media); });
$('#pTableBtn').addEventListener('click', () => {
  const show = $('#pTable').hidden; $('#pTable').hidden = !show; $('#pChart').hidden = show;
  $('#pTableBtn').textContent = show ? 'Show chart' : 'Show table';
});

function niceTicks(min, max, n = 4){
  if (min === max){ min -= 1; max += 1; }
  const step0 = (max - min) / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= step0);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step, out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(6));
  return out;
}
function drawChart(data, unit, bw){
  const box = $('#pChart');
  if (data.length < 2){ box.innerHTML = `<div class="empty">One session so far: <b class="mono">${fmtN(Math.round(data[0].v))} ${unit}</b>. Log ${esc($('#pEx').value)} again to see a trend.</div>`; return; }
  const W = Math.max(300, Math.round(box.clientWidth || 600)), H = 230, L = 44, R = 14, T = 16, B = 28;
  const xs = data.map(d => parseDay(d.date).getTime()), vs = data.map(d => d.v);
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const ticks = niceTicks(Math.min(...vs) * 0.97, Math.max(...vs) * 1.02), y0 = ticks[0], y1 = ticks[ticks.length - 1];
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
    <text x="${pts[maxI][0]}" y="${pts[maxI][1] - 10}" text-anchor="${maxI === data.length - 1 ? 'end' : maxI === 0 ? 'start' : 'middle'}" class="peak">${fmtN(Math.round(vs[maxI]))}</text>
    <line class="xh" y1="${T}" y2="${H - B}" visibility="hidden"/><circle class="dot hl" r="6" visibility="hidden"/>
    <rect x="${L}" y="0" width="${W - L - R}" height="${H}" fill="transparent"/></svg><div class="tip" hidden></div>`;
  const svg = box.querySelector('svg'), tip = box.querySelector('.tip'), xh = svg.querySelector('.xh'), hl = svg.querySelector('.hl');
  const move = ev => {
    const r = svg.getBoundingClientRect(), sx = (ev.clientX - r.left) / r.width * W;
    let bi = 0; pts.forEach((p, i) => { if (Math.abs(p[0] - sx) < Math.abs(pts[bi][0] - sx)) bi = i; });
    const [px, py] = pts[bi], d = data[bi];
    xh.setAttribute('x1', px); xh.setAttribute('x2', px); hl.setAttribute('cx', px); hl.setAttribute('cy', py);
    xh.setAttribute('visibility', 'visible'); hl.setAttribute('visibility', 'visible');
    tip.hidden = false; tip.style.left = (px / W * r.width) + 'px'; tip.style.top = (py / H * r.height) + 'px';
    tip.innerHTML = `${fmtDay(d.date)}<br><b>${fmtN(Math.round(d.v))} ${unit}</b>${d.p.topSet ? ` · top ${setLabel(d.p.topSet, bw)}` : ''}`;
  };
  svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move);
  svg.addEventListener('pointerleave', () => { tip.hidden = true; xh.setAttribute('visibility', 'hidden'); hl.setAttribute('visibility', 'hidden'); });
}

/* ================= PLANS (builder) ================= */
let pe = null, peDirty = false;   // plan being edited (a working copy)
export function renderPlans(){
  $('#plansListPane').hidden = !!pe; $('#planEditPane').hidden = !pe;
  if (pe){ renderPlanEditor(); return; }
  const plans = live('plans').sort((a, b) => a.name.localeCompare(b.name));
  $('#plansList').innerHTML = plans.length ? plans.map(p => `
    <div class="item"><button class="grow" data-editplan="${p.id}" type="button"><div class="t">${esc(p.name)}</div>
      <div class="s">${esc((p.exercises || []).map(e => e.name).join(' · ') || 'No exercises yet')}</div></button>
      <button class="primary sm" data-startplan="${p.id}" type="button">Start</button></div>`).join('')
    : `<div class="empty">No plans yet. A plan is a workout you repeat, like “Push day” or “Legs A”, with target sets and reps.</div>`;
}
$('#plansList').addEventListener('click', e => {
  const ed = e.target.closest('[data-editplan]'), st = e.target.closest('[data-startplan]');
  if (st){ const p = get('plans', st.dataset.startplan); if (p) startFrom(p.name, p.exercises, p.unit); }
  else if (ed){ const p = get('plans', ed.dataset.editplan); if (p){ pe = structuredClone(p); convertPlanEditor(p.unit || 'lb', hub.U()); peDirty = false; renderPlans(); window.scrollTo(0, 0); } }
});
$('#newPlanBtn').addEventListener('click', () => { pe = {id: uid(), name: '', exercises: [], unit: hub.U(), isNew: true}; peDirty = true; renderPlans(); setTimeout(() => $('#peName').focus(), 50); });

/* Show plan targets in the current unit (plans remember the unit they were written in). */
export function convertPlanEditor(from, to){
  if (!pe) return;
  const f = pe.unit || from;
  if (f !== to) for (const ex of pe.exercises) for (const s of ex.sets) s.w = convW(s.w, f, to);
  pe.unit = to;
}
function renderPlanEditor(){
  $('#peName').value = pe.name;
  $('#peDelete').hidden = !!pe.isNew;
  const u = hub.U(), ssl = supersetLabels(pe.exercises);
  $('#peList').innerHTML = pe.exercises.map((ex, ei) => {
    const bw = modeOf(ex.name), cue = exByName(ex.name)?.notes;
    return `<div class="ex ${ssl[ei] ? 'in-ss' : ''} ${ex.ss && ei < pe.exercises.length - 1 ? 'ss-link' : ''}" data-ei="${ei}">${ssl[ei] && ssl[ei] !== ssl[ei - 1] ? `<div class="ss-badge">Superset ${ssl[ei]}</div>` : ''}<div class="ex-head"><div style="min-width:0"><div class="ex-name">${esc(ex.name)}</div>${cue ? `<div class="ex-cue">${esc(cue)}</div>` : ''}</div><div class="ex-menu">
      <button class="icon" data-act="up" type="button" aria-label="Move up" ${ei ? '' : 'disabled'}>↑</button>
      <button class="icon" data-act="down" type="button" aria-label="Move down" ${ei < pe.exercises.length - 1 ? '' : 'disabled'}>↓</button>
      <button class="icon ${ex.ss ? 'on' : ''}" data-act="ss" type="button" aria-label="Superset with the next exercise" aria-pressed="${!!ex.ss}" title="Superset with next" ${ei < pe.exercises.length - 1 ? '' : 'disabled'}>⛓</button>
      <button class="icon" data-act="rmex" type="button" aria-label="Remove ${esc(ex.name)}">✕</button></div></div>
      <table class="sets"><thead><tr><th>Set</th><th>Target ${bw ? '+' + u : u}</th><th>Target ${bw === 'timed' ? 'sec' : 'reps'}</th></tr></thead><tbody>
      ${ex.sets.map((s, si) => `<tr data-si="${si}"><td>${si + 1}</td>
        <td><input data-f="w" inputmode="decimal" value="${esc(s.w)}" placeholder="last time" aria-label="Set ${si + 1} target weight"></td>
        <td><input data-f="r" inputmode="numeric" value="${esc(s.r)}" placeholder="—" aria-label="Set ${si + 1} target reps"></td></tr>`).join('')}
      </tbody></table>
      <div class="set-btns"><button class="addset" data-act="addset" type="button">+ Set</button>
      ${ex.sets.length > 1 ? `<button class="addset narrow" data-act="rmset" type="button" aria-label="Remove last set">− Set</button>` : ''}</div></div>`;
  }).join('') || '<div class="empty">Add the exercises for this plan.</div>';
}
$('#peName').addEventListener('input', e => { pe.name = e.target.value; peDirty = true; });
$('#peList').addEventListener('input', e => {
  const inp = e.target.closest('input[data-f]'); if (!inp) return;
  pe.exercises[+inp.closest('[data-ei]').dataset.ei].sets[+inp.closest('[data-si]').dataset.si][inp.dataset.f] = inp.value; peDirty = true;
});
$('#peList').addEventListener('click', e => {
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const ei = +b.closest('[data-ei]').dataset.ei, ex = pe.exercises[ei], a = b.dataset.act;
  if (a === 'addset'){ const p = ex.sets[ex.sets.length - 1]; ex.sets.push({w: p?.w || '', r: p?.r || ''}); }
  else if (a === 'rmset') ex.sets.pop();
  else if (a === 'rmex') pe.exercises.splice(ei, 1);
  else if (a === 'ss') ex.ss = !ex.ss;
  else if (a === 'up' && ei > 0) [pe.exercises[ei - 1], pe.exercises[ei]] = [pe.exercises[ei], pe.exercises[ei - 1]];
  else if (a === 'down' && ei < pe.exercises.length - 1) [pe.exercises[ei + 1], pe.exercises[ei]] = [pe.exercises[ei], pe.exercises[ei + 1]];
  peDirty = true; renderPlanEditor();
});
$('#peAdd').addEventListener('click', () => openPicker(name => {
  pe.exercises.push({name, sets: [{w: '', r: '10'}, {w: '', r: '10'}, {w: '', r: '10'}]}); peDirty = true; renderPlanEditor();
}, {title: 'Add to plan'}));
function savePlan(){
  if (!pe.name.trim()){ toast('Give the plan a name'); $('#peName').focus(); return false; }
  const {isNew, ...rec} = pe; rec.name = rec.name.trim(); rec.unit = hub.U();
  put('plans', rec); pe = {...rec}; peDirty = false; return true;
}
$('#peSave').addEventListener('click', () => { if (savePlan()){ toast('Plan saved'); pe = null; renderPlans(); } });
$('#peStart').addEventListener('click', () => { if (!pe.exercises.length){ toast('Add exercises first'); return; } if (savePlan()){ const p = pe; pe = null; renderPlans(); startFrom(p.name, p.exercises, p.unit); } });
$('#peBack').addEventListener('click', () => { if (peDirty && !confirm('Leave without saving your changes?')) return; pe = null; renderPlans(); });
$('#peDelete').addEventListener('click', () => { if (!confirm(`Delete plan “${pe.name}”? Past workouts stay.`)) return; del('plans', pe.id); pe = null; renderPlans(); toast('Plan deleted'); });

/* ================= EXERCISES (library editor) ================= */
let exEditId = null;
export function renderExercises(){
  const q = $('#exSearch').value.trim().toLowerCase();
  const used = new Map(); live('workouts').forEach(w => (w.exercises || []).forEach(e => used.set(e.name, (used.get(e.name) || 0) + 1)));
  const list = exercisesSorted().filter(e => !q || e.name.toLowerCase().includes(q) || (e.group || '').toLowerCase().includes(q));
  const groups = {}; list.forEach(e => (groups[e.group || 'Other'] ||= []).push(e));
  let html = '';
  for (const g of [...GROUPS, ...Object.keys(groups).filter(g => !GROUPS.includes(g))]) if (groups[g])
    html += `<div class="month">${esc(g)}</div><div class="list">` + groups[g].map(e => `<button class="item" data-ex="${e.id}" type="button"><div>
      <div class="t">${esc(e.name)}${e.timed ? ' <span class="tag">TIMED</span>' : e.bw ? ' <span class="tag">BW</span>' : ''}</div>
      <div class="s">${used.get(e.name) ? `Logged ${used.get(e.name)}×` : 'Not logged yet'}${e.notes ? ' · ' + esc(e.notes) : ''}</div></div><span class="go">Edit</span></button>`).join('') + '</div>';
  $('#exLib').innerHTML = html || '<div class="empty">No match.</div>';
}
$('#exSearch').addEventListener('input', renderExercises);
$('#exLib').addEventListener('click', e => { const b = e.target.closest('[data-ex]'); if (b) openExEdit(b.dataset.ex); });
$('#exNew').addEventListener('click', () => openExEdit(null));
function openExEdit(id){
  exEditId = id; const x = id ? get('exercises', id) : {name: '', group: 'Other', bw: false, notes: ''};
  $('#xeTitle').textContent = id ? 'Edit exercise' : 'New exercise';
  $('#xeName').value = x.name; $('#xeBW').checked = !!x.bw; $('#xeTimed').checked = !!x.timed; $('#xeNotes').value = x.notes || '';
  $('#xeGroup').innerHTML = [...new Set([...GROUPS, x.group || 'Other'])].map(g => `<option ${g === (x.group || 'Other') ? 'selected' : ''}>${esc(g)}</option>`).join('');
  $('#xeDelete').hidden = !id;
  $('#exEdit').showModal(); if (!id) setTimeout(() => $('#xeName').focus(), 50);
}
$('#xeClose').addEventListener('click', () => $('#exEdit').close());
$('#xeSave').addEventListener('click', () => {
  const name = $('#xeName').value.trim().replace(/\s+/g, ' ');
  if (!name){ toast('Enter a name'); return; }
  const clash = live('exercises').find(e => e.name.toLowerCase() === name.toLowerCase() && e.id !== exEditId);
  if (clash){ toast('An exercise with that name already exists'); return; }
  const old = exEditId ? get('exercises', exEditId) : null;
  if (old && old.name !== name){
    const n = live('workouts').filter(w => w.exercises?.some(e => e.name === old.name)).length;
    if (n && !confirm(`Rename “${old.name}” to “${name}” in ${n} past workout${n === 1 ? '' : 's'} too?`)) return;
    renameExercise(old.name, name);
  }
  put('exercises', {...(old || {id: uid()}), name, group: $('#xeGroup').value, bw: $('#xeBW').checked || $('#xeTimed').checked, timed: $('#xeTimed').checked, notes: $('#xeNotes').value.trim()});
  $('#exEdit').close(); toast('Saved');
});
$('#xeDelete').addEventListener('click', () => {
  const x = get('exercises', exEditId); if (!x) return;
  if (!confirm(`Remove “${x.name}” from your library? Past workouts keep their sets.`)) return;
  del('exercises', x.id); $('#exEdit').close(); toast('Removed');
});
