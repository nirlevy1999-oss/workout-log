// Media tab: body progress photos (with side-by-side compare) and form videos per exercise.
// Files go to Google Drive. Until they're uploaded they wait on the phone (IndexedDB), then get removed from it.
import { $, $$, esc, uid, todayStr, fmtLong, fmtShort, daysBetween, toast, parseDay } from './util.js';
import { live, get, put, del, db } from './store.js';
import { idbGet, idbPut, idbDel } from './idb.js';
import * as drive from './drive.js';
import { openPicker } from './train.js';
import { hub } from './hub.js';

let seg = 'body', selecting = false, picked = [];
const thumbUrls = new Map();

/* ---------- gallery ---------- */
export function mediaThumbsHtml(filter){
  const items = live('media').filter(filter).sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt - a.updatedAt);
  queueMicrotask(hydrateThumbs);
  return `<div class="mgrid">${items.map(m => `<button class="mthumb ${picked.includes(m.id) ? 'picked' : ''}" data-media="${m.id}" type="button" aria-label="${m.type === 'video' ? 'Video' : 'Photo'} ${fmtLong(m.date)}">
    <img data-thumb="${m.id}" alt="">${m.type === 'video' ? '<span class="play">▶</span>' : ''}
    ${!m.driveId ? '<span class="wait" title="Waiting to upload">⇡</span>' : ''}
    <span class="d">${fmtShort(m.date)}</span></button>`).join('')}</div>`;
}
async function hydrateThumbs(){
  for (const img of $$('img[data-thumb]:not([src])')){
    const id = img.dataset.thumb;
    if (thumbUrls.has(id)){ img.src = thumbUrls.get(id); continue; }
    try{
      const blob = await idbGet('thumbs', id);
      if (blob){ const u = URL.createObjectURL(blob); thumbUrls.set(id, u); img.src = u; continue; }
      const m = get('media', id);
      if (m?.driveId && drive.hasToken()){ const link = await drive.thumbLink(m.driveId); if (link){ thumbUrls.set(id, link); img.src = link; } }
    }catch(e){}
  }
}

export function renderMedia(){
  $$('#mSeg button').forEach(b => b.classList.toggle('on', b.dataset.seg === seg));
  $('#mBodyPane').hidden = seg !== 'body'; $('#mFormPane').hidden = seg !== 'form';
  const driveOk = drive.isConnected();
  $('#mDriveNote').hidden = driveOk;
  $('#mDriveNote').innerHTML = drive.isConfigured()
    ? 'Photos and videos stay on this phone until you connect Google Drive in <b>Settings</b>. After that they upload and are removed from the phone.'
    : 'Google Drive isn’t set up yet, so photos and videos are kept on this phone for now.';
  if (seg === 'body'){
    const photos = live('media').filter(m => m.kind === 'body');
    $('#mCompare').textContent = selecting ? `Cancel (${picked.length}/2)` : 'Compare';
    $('#mCompare').hidden = photos.length < 2;
    $('#mSelHint').hidden = !selecting;
    $('#mBody').innerHTML = photos.length ? mediaThumbsHtml(m => m.kind === 'body') : '<div class="empty">No progress photos yet. Same spot, same light, same pose each time makes comparing easy.</div>';
  } else {
    const vids = live('media').filter(m => m.kind === 'form');
    const byEx = {}; vids.forEach(v => (byEx[v.exercise || 'Other'] ||= []).push(v));
    $('#mForm').innerHTML = Object.keys(byEx).sort().map(ex => `<div class="month">${esc(ex)}</div>${mediaThumbsHtml(m => m.kind === 'form' && (m.exercise || 'Other') === ex)}`).join('')
      || '<div class="empty">No form videos yet. Tap 🎥 on an exercise during a workout, or add one here.</div>';
  }
}
$('#mSeg').addEventListener('click', e => { const b = e.target.closest('[data-seg]'); if (b){ seg = b.dataset.seg; selecting = false; picked = []; renderMedia(); } });
$('#mAddPhoto').addEventListener('click', () => captureMedia({kind: 'body', type: 'image'}));
$('#mAddVideo').addEventListener('click', () => openPicker(name => captureMedia({kind: 'form', type: 'video', exercise: name}), {title: 'Video of which exercise?'}));
$('#mCompare').addEventListener('click', () => { selecting = !selecting; picked = []; renderMedia(); });
$('#view-media').addEventListener('click', e => {
  const t = e.target.closest('[data-media]'); if (!t) return;
  if (selecting){
    const id = t.dataset.media;
    picked = picked.includes(id) ? picked.filter(x => x !== id) : [...picked, id].slice(-2);
    if (picked.length === 2){ openCompare(picked); selecting = false; picked = []; }
    renderMedia(); return;
  }
  openMedia(t.dataset.media);
});

/* ---------- capture ---------- */
let pendingOpts = null;
export function captureMedia(opts){
  pendingOpts = opts;
  const inp = $('#mediaFile');
  inp.accept = opts.type === 'video' ? 'video/*' : 'image/*';
  // Videos open the camera straight away; photos let you pick camera or library.
  if (opts.type === 'video') inp.setAttribute('capture', 'environment'); else inp.removeAttribute('capture');
  inp.value = ''; inp.click();
}
$('#mediaFile').addEventListener('change', async e => {
  const file = e.target.files[0], opts = pendingOpts; pendingOpts = null;
  if (!file || !opts) return;
  const isVideo = file.type.startsWith('video');
  try{
    toast(isVideo ? 'Saving video…' : 'Saving photo…');
    const blob = isVideo ? file : await resizeImage(file, 2048, 0.88);
    const thumb = isVideo ? await videoThumb(file) : await resizeImage(file, 360, 0.75);
    const id = uid();
    if (thumb) await idbPut('thumbs', id, thumb);
    await idbPut('pending', id, blob);
    put('media', {id, kind: opts.kind, type: isVideo ? 'video' : 'image', mime: blob.type, size: blob.size,
      date: opts.date || todayStr(), exercise: opts.exercise || '', workoutId: opts.workoutId || '', caption: ''});
    toast(drive.isConnected() ? 'Saved — uploading to Drive' : 'Saved on this phone');
    processQueue();
  }catch(err){ toast('Couldn’t save that file: ' + err.message, 4000); }
});
function loadImg(file){
  return new Promise((res, rej) => { const u = URL.createObjectURL(file), i = new Image();
    i.onload = () => { res(i); setTimeout(() => URL.revokeObjectURL(u), 1000); }; i.onerror = () => rej(new Error('not an image')); i.src = u; });
}
async function resizeImage(file, max, q){
  const img = await loadImg(file), k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise(res => c.toBlob(res, 'image/jpeg', q));
}
function videoThumb(file){
  return new Promise(res => {
    const v = document.createElement('video'), u = URL.createObjectURL(file);
    const done = b => { URL.revokeObjectURL(u); res(b); };
    const timer = setTimeout(() => done(null), 8000);
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = u;
    v.addEventListener('loadeddata', () => { v.currentTime = Math.min(0.5, (v.duration || 1) / 2); }, {once: true});
    v.addEventListener('seeked', () => {
      clearTimeout(timer);
      const k = Math.min(1, 360 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas');
      c.width = Math.round(v.videoWidth * k) || 360; c.height = Math.round(v.videoHeight * k) || 640;
      c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      c.toBlob(done, 'image/jpeg', 0.7);
    }, {once: true});
    v.addEventListener('error', () => { clearTimeout(timer); done(null); }, {once: true});
  });
}

/* ---------- upload queue ---------- */
let uploading = false;
export async function processQueue(){
  if (uploading || !drive.isConnected() || !drive.hasToken() || !navigator.onLine) return;
  uploading = true;
  try{
    for (const m of live('media').filter(x => !x.driveId)){
      const blob = await idbGet('pending', m.id);
      if (!blob) continue;
      const sub = (m.mime || '').split('/')[1]?.split(';')[0] || '';
      const ext = m.type === 'video' ? ({quicktime: 'mov', 'x-matroska': 'mkv'}[sub] || sub || 'mp4') : 'jpg';
      const name = `${m.date} ${m.kind === 'body' ? 'progress photo' : (m.exercise || 'form video')} ${m.id.slice(0, 4)}.${ext}`;
      showUp(`Uploading ${m.type === 'video' ? 'video' : 'photo'}…`, 0);
      const driveId = await drive.uploadMedia(blob, name, p => showUp(`Uploading ${m.type === 'video' ? 'video' : 'photo'}… ${Math.round(p * 100)}%`, p));
      const cur = get('media', m.id);
      if (cur){ put('media', {...cur, driveId}); await idbDel('pending', m.id); }
      else await drive.trashFile(driveId);   // deleted while uploading
    }
  }catch(e){ if (e.code !== 401) toast('Upload paused: ' + e.message, 4000); }
  finally{ uploading = false; showUp(''); }
}
function showUp(text, p = 0){ $('#upBar').hidden = !text; $('#upText').textContent = text; $('#upFill').style.width = (p * 100) + '%'; }
export const pendingCount = () => live('media').filter(m => !m.driveId).length;

/* ---------- viewer ---------- */
let viewId = null, viewUrl = null;
async function fullBlob(m){
  const local = await idbGet('pending', m.id);
  if (local) return local;
  if (!m.driveId) throw new Error('This file is on the phone it was taken on and hasn’t uploaded yet');
  if (!drive.hasToken()) throw new Error('Reconnect Google Drive in Settings to view this');
  return drive.fetchMedia(m.driveId);
}
export async function openMedia(id){
  const m = get('media', id); if (!m) return;
  viewId = id;
  $('#mvTitle').textContent = m.kind === 'body' ? 'Progress photo' : (m.exercise || 'Form video');
  $('#mvDate').value = m.date; $('#mvCaption').value = m.caption || '';
  $('#mvExRow').hidden = m.kind !== 'form'; $('#mvEx').textContent = m.exercise || 'Choose…';
  $('#mvWorkout').hidden = !m.workoutId || !get('workouts', m.workoutId);
  $('#mvStage').innerHTML = '<div class="empty">Loading…</div>';
  $('#mv').showModal();
  try{
    const blob = await fullBlob(m);
    if (viewId !== id) return;
    viewUrl = URL.createObjectURL(blob);
    $('#mvStage').innerHTML = m.type === 'video' ? `<video src="${viewUrl}" controls playsinline></video>` : `<img src="${viewUrl}" alt="Progress photo ${fmtLong(m.date)}">`;
  }catch(e){ $('#mvStage').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}
function closeViewer(){ $('#mv').close(); }
$('#mv').addEventListener('close', () => { if (viewUrl){ URL.revokeObjectURL(viewUrl); viewUrl = null; } $('#mvStage').innerHTML = ''; viewId = null; });
$('#mvClose').addEventListener('click', closeViewer);
$('#mvEx').addEventListener('click', () => { const id = viewId; openPicker(name => { const m = get('media', id); if (m){ put('media', {...m, exercise: name}); openMedia(id); } }, {title: 'Which exercise?'}); });
$('#mvWorkout').addEventListener('click', () => { const m = get('media', viewId); closeViewer(); if (m) hub.openDetail(m.workoutId); });
$('#mvSave').addEventListener('click', () => {
  const m = get('media', viewId); if (!m) return;
  put('media', {...m, date: $('#mvDate').value || m.date, caption: $('#mvCaption').value.trim()});
  closeViewer(); toast('Saved');
});
$('#mvDelete').addEventListener('click', async () => {
  const m = get('media', viewId); if (!m) return;
  if (!confirm(`Delete this ${m.type === 'video' ? 'video' : 'photo'}? It goes to the Google Drive trash (kept 30 days).`)) return;
  closeViewer();
  del('media', m.id); idbDel('pending', m.id); idbDel('thumbs', m.id);
  if (m.driveId){ try{ await drive.trashFile(m.driveId); }catch(e){ toast('Removed here; move it to trash in Drive yourself (offline)', 4000); return; } }
  toast('Deleted');
});

/* ---------- compare two photos ---------- */
async function openCompare(ids){
  const ms = ids.map(id => get('media', id)).sort((a, b) => a.date.localeCompare(b.date));
  const gap = daysBetween(ms[0].date, ms[1].date);
  $('#cmpTitle').textContent = gap ? `${gap} days apart` : 'Same day';
  $('#cmpStage').innerHTML = ms.map(m => `<figure><div class="cmp-img" data-cmp="${m.id}"><div class="empty">Loading…</div></div><figcaption>${fmtLong(m.date)}${m.caption ? ' · ' + esc(m.caption) : ''}</figcaption></figure>`).join('');
  $('#cmp').showModal();
  for (const m of ms){
    const box = $(`[data-cmp="${m.id}"]`);
    try{ const u = URL.createObjectURL(await fullBlob(m)); box.innerHTML = m.type === 'video' ? `<video src="${u}" controls playsinline muted></video>` : `<img src="${u}" alt="${fmtLong(m.date)}">`; }
    catch(e){ box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
}
$('#cmpClose').addEventListener('click', () => { $$('#cmpStage img, #cmpStage video').forEach(x => URL.revokeObjectURL(x.src)); $('#cmp').close(); });
