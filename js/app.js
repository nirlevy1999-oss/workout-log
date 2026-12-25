// App shell: boot, tab bar (editable), note pages, Settings, and Google Drive sync.
import { $, $$, esc, uid, num, todayStr, toast } from './util.js';
import * as store from './store.js';
import { db, live, get, put, del, setSettings, setTabs, TAB_TYPES } from './store.js';
import * as drive from './drive.js';
import { hub } from './hub.js';

import { applyStarters } from './starters.js';

const redirect = drive.handleRedirect();
store.load();
const seeded = applyStarters();
// An expired Drive token is renewed with a quick hop to Google and back, before anything renders.
const leaving = drive.maybeSilentRefresh();

hub.U = () => db.settings.unit || 'lb';
hub.conv = (w, from) => (!from || from === hub.U()) ? w : (from === 'kg' ? w * 2.20462 : w / 2.20462);

// Feature modules register their DOM listeners on import, so load them after hub is ready.
const train = await import('./train.js');
const views = await import('./views.js');
const media = await import('./media.js');
Object.assign(hub, {
  goTab, renderAll, openPicker: train.openPicker, startFrom: train.startFrom, captureMedia: media.captureMedia,
  mediaThumbsHtml: media.mediaThumbsHtml, openMedia: media.openMedia, openDetail: views.openDetail,
});

/* ================= tabs ================= */
let currentTabId = null;
const RENDER = {
  train: train.renderTrain, plans: views.renderPlans, history: views.renderHistory, progress: views.renderProgress,
  media: media.renderMedia, exercises: views.renderExercises, settings: renderSettings, note: renderNote,
};
const visibleTabs = () => db.tabs.list.filter(t => !t.hidden);
const currentTab = () => db.tabs.list.find(t => t.id === currentTabId) || visibleTabs()[0];

function renderTabBar(){
  const tabs = visibleTabs(), cur = currentTab();
  $('#tabs').style.setProperty('--n', Math.min(tabs.length, 6));
  $('#tabs').classList.toggle('scroll', tabs.length > 6);
  $('#tabs').innerHTML = tabs.map(t => `<button data-tab="${t.id}" class="${t.id === cur?.id ? 'on' : ''}" type="button">${esc(t.label || TAB_TYPES[t.type])}</button>`).join('');
  $('#tabs .on')?.scrollIntoView({block: 'nearest', inline: 'nearest'});
}
function showTab(id){
  currentTabId = id; const t = currentTab();
  $$('.view').forEach(v => v.hidden = v.id !== 'view-' + t.type);
  renderTabBar(); RENDER[t.type]?.(); window.scrollTo(0, 0);
  sessionStorage.setItem('wl_tab', id);
}
function goTab(type){
  const t = db.tabs.list.find(x => x.type === type);
  if (t) showTab(t.id);
}
function renderAll(){
  renderTabBar();
  const t = currentTab();
  if (t){ $$('.view').forEach(v => v.hidden = v.id !== 'view-' + t.type); RENDER[t.type]?.(); }
  if (t?.type !== 'train') train.renderTrain();   // keeps the session pane state right
  renderStatus(); renderUnitBtn();
}
$('#tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab); });
// Long-press the tab bar to edit tabs.
let lp = null;
$('#tabs').addEventListener('pointerdown', () => { lp = setTimeout(() => { goTab('settings'); setTimeout(() => $('#tabsCard').scrollIntoView({behavior: 'smooth'}), 80); }, 650); });
['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => $('#tabs').addEventListener(ev, () => clearTimeout(lp)));

/* ================= note pages ================= */
let noteSaveH = null;
function renderNote(){
  const t = currentTab(), n = get('notes', t.noteId);
  if (!n){ $('#noteTitle').value = ''; $('#noteBody').value = ''; $('#noteBody').placeholder = 'This note was deleted.'; return; }
  if (document.activeElement !== $('#noteTitle')) $('#noteTitle').value = n.title || '';
  if (document.activeElement !== $('#noteBody')) $('#noteBody').value = n.body || '';
  $('#noteBody').placeholder = 'Write anything: goals, diet, injuries, what to try next…';
}
function saveNote(){
  const t = currentTab(), n = get('notes', t?.noteId); if (!n) return;
  const title = $('#noteTitle').value.trim() || 'Notes';
  n.title = title; n.body = $('#noteBody').value; n.updatedAt = Date.now();
  if (t.label !== title){ t.label = title; db.tabs.updatedAt = Date.now(); }
  store.save({silent: true}); renderTabBar();
  $('#noteSaved').textContent = 'Saved';
}
['#noteTitle', '#noteBody'].forEach(s => $(s).addEventListener('input', () => { $('#noteSaved').textContent = '…'; clearTimeout(noteSaveH); noteSaveH = setTimeout(saveNote, 600); }));

/* ================= Settings ================= */
function renderSettings(){
  $('#unitSeg').innerHTML = ['lb', 'kg'].map(u => `<button data-u="${u}" class="${hub.U() === u ? 'on' : ''}" type="button">${u}</button>`).join('');
  if (document.activeElement !== $('#restIn')) $('#restIn').value = db.settings.rest || 90;
  renderTabEditor(); renderDriveCard();
}
function setUnit(u){
  const from = hub.U(); if (u === from) return;
  train.convertDraft(from, u); views.convertPlanEditor(from, u);
  setSettings({unit: u});
  toast(`Showing ${u === 'kg' ? 'kilograms' : 'pounds'}`);
}
function renderUnitBtn(){ const u = hub.U(); $('#unitBtn').textContent = u; $('#unitBtn').setAttribute('aria-label', `Units: ${u}. Tap to switch to ${u === 'kg' ? 'lb' : 'kg'}`); }
$('#unitBtn').addEventListener('click', () => setUnit(hub.U() === 'kg' ? 'lb' : 'kg'));
$('#unitSeg').addEventListener('click', e => { const b = e.target.closest('[data-u]'); if (b) setUnit(b.dataset.u); });
$('#restIn').addEventListener('change', e => { const v = Math.round(num(e.target.value)); setSettings({rest: v >= 10 && v <= 900 ? v : 90}); toast('Target updated'); });
$('#openLib').addEventListener('click', () => { currentTabId = (db.tabs.list.find(t => t.type === 'exercises') || {}).id; showTab(currentTabId); });

/* ---- tab editor ---- */
function renderTabEditor(){
  const list = db.tabs.list;
  $('#tabEdit').innerHTML = list.map((t, i) => `<div class="te-row" data-i="${i}">
    <div class="te-move"><button class="icon" data-te="up" type="button" aria-label="Move ${esc(t.label)} up" ${i ? '' : 'disabled'}>↑</button>
      <button class="icon" data-te="down" type="button" aria-label="Move ${esc(t.label)} down" ${i < list.length - 1 ? '' : 'disabled'}>↓</button></div>
    <input data-te="label" value="${esc(t.label)}" aria-label="Tab name" maxlength="16">
    <label class="switch" title="${t.type === 'settings' ? 'Settings always stays visible' : 'Show this tab'}"><input type="checkbox" data-te="show" ${t.hidden ? '' : 'checked'} ${t.type === 'settings' ? 'disabled' : ''}><span></span></label>
    ${t.type === 'note' ? `<button class="icon" data-te="rm" type="button" aria-label="Delete ${esc(t.label)}">✕</button>` : '<span class="icon-sp"></span>'}
  </div>`).join('');
}
$('#tabEdit').addEventListener('click', e => {
  const b = e.target.closest('button[data-te]'); if (!b) return;
  const i = +b.closest('[data-i]').dataset.i, list = db.tabs.list.map(t => ({...t}));
  if (b.dataset.te === 'up' && i > 0) [list[i - 1], list[i]] = [list[i], list[i - 1]];
  else if (b.dataset.te === 'down' && i < list.length - 1) [list[i + 1], list[i]] = [list[i], list[i + 1]];
  else if (b.dataset.te === 'rm'){
    const t = list[i]; if (!confirm(`Delete the “${t.label}” page and everything written in it?`)) return;
    if (t.noteId) del('notes', t.noteId);
    list.splice(i, 1);
  }
  setTabs(list);
});
$('#tabEdit').addEventListener('change', e => {
  const inp = e.target.closest('[data-te]'); if (!inp) return;
  const i = +inp.closest('[data-i]').dataset.i, list = db.tabs.list.map(t => ({...t}));
  if (inp.dataset.te === 'show'){
    list[i].hidden = !inp.checked;
    if (!list.some(t => !t.hidden)){ inp.checked = true; return; }
  } else if (inp.dataset.te === 'label'){
    list[i].label = inp.value.trim() || TAB_TYPES[list[i].type];
    const n = list[i].noteId && get('notes', list[i].noteId); if (n){ n.title = list[i].label; n.updatedAt = Date.now(); }
  }
  setTabs(list);
});
$('#addNoteTab').addEventListener('click', () => {
  const title = (prompt('Name for the new page (e.g. Goals, Diet, Injuries)', 'Notes') || '').trim(); if (!title) return;
  const n = put('notes', {id: uid(), title: title.slice(0, 16), body: ''});
  const t = {id: 't-' + uid(), type: 'note', label: n.title, noteId: n.id};
  const list = [...db.tabs.list]; const si = list.findIndex(x => x.type === 'settings');
  list.splice(si >= 0 ? si : list.length, 0, t);
  setTabs(list); showTab(t.id); setTimeout(() => $('#noteBody').focus(), 80);
});
$('#resetTabs').addEventListener('click', () => {
  if (!confirm('Put the tabs back to the original order and names? Your note pages stay at the end.')) return;
  const notes = db.tabs.list.filter(t => t.type === 'note');
  const base = ['train', 'plans', 'history', 'progress', 'media', 'exercises', 'settings'].map(type => ({id: 't-' + type, type, label: TAB_TYPES[type], hidden: type === 'exercises'}));
  base.splice(base.length - 1, 0, ...notes);
  setTabs(base);
});

/* ================= Google Drive ================= */
const DIRTY_KEY = 'wl_dirty';
let syncTimer = null, syncing = false, lastErr = '';
store.onDirty(() => { localStorage.setItem(DIRTY_KEY, '1'); clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 2500); });

async function syncNow(){
  if (!drive.isConnected() || !drive.hasToken() || !navigator.onLine || syncing){ renderStatus(); return; }
  syncing = true; renderStatus();
  try{
    await drive.ensureFolders();
    const remote = await drive.pullData();
    const changed = store.merge(remote);
    store.compact();
    store.save({sync: false, silent: !changed});
    await drive.pushData(db);
    localStorage.removeItem(DIRTY_KEY); lastErr = '';
  }catch(e){ lastErr = e.code === 401 ? '' : e.message; if (lastErr) toast('Drive sync problem: ' + lastErr, 4000); }
  finally{ syncing = false; renderStatus(); if (currentTab()?.type === 'settings') renderDriveCard(); media.processQueue(); }
}
function renderStatus(){
  const el = $('#status'), dirty = localStorage.getItem(DIRTY_KEY), pend = media.pendingCount();
  let s = 'ok', text = 'On this phone';
  if (drive.isConnected()){
    if (syncing){ s = 'connecting'; text = 'Syncing…'; }
    else if (!drive.hasToken()){ s = 'offline'; text = 'Tap to reconnect Drive'; }
    else if (!navigator.onLine){ s = 'offline'; text = 'Offline'; }
    else if (lastErr){ s = 'error'; text = 'Sync problem'; }
    else if (dirty || pend){ s = 'connecting'; text = pend ? `Uploading ${pend}` : 'Saving…'; }
    else text = 'Saved to Drive';
  }
  el.dataset.s = s; el.textContent = text;
}
$('#status').addEventListener('click', () => {
  if (drive.isConnected() && !drive.hasToken()) drive.authorize(!drive.st.needsTap);
  else if (drive.isConnected()) syncNow();
  else goTab('settings');
});
function renderDriveCard(){
  const c = drive.isConfigured(), on = drive.isConnected(), tok = drive.hasToken(), pend = media.pendingCount();
  $('#drvText').innerHTML = !c ? 'Google Drive isn’t set up for this app yet. Until it is, everything stays on this phone.'
    : !on ? 'Connect your Google Drive to keep workouts, photos and videos there instead of on this phone. The app can only see the files it creates in a <b>Workout Log</b> folder.'
    : `Connected${drive.st.email ? ' as <b>' + esc(drive.st.email) + '</b>' : ''}. ${drive.st.lastSync ? 'Last synced ' + new Date(drive.st.lastSync).toLocaleString() + '.' : ''}
       ${pend ? `<br>${pend} photo/video${pend === 1 ? '' : 's'} waiting to upload.` : ''}${!tok ? '<br>Needs a quick reconnect.' : ''}`;
  $('#drvConnect').hidden = !c || (on && tok);
  $('#drvConnect').textContent = on ? 'Reconnect Google Drive' : 'Connect Google Drive';
  $('#drvSync').hidden = !(on && tok);
  $('#drvOpen').hidden = !on; $('#drvOpen').href = drive.folderUrl();
  $('#drvOff').hidden = !on;
}
$('#drvConnect').addEventListener('click', () => drive.authorize(false));
$('#drvSync').addEventListener('click', syncNow);
$('#drvOff').addEventListener('click', () => {
  if (!confirm('Disconnect Google Drive? Your files stay in Drive; this phone stops syncing.')) return;
  drive.disconnect(); renderSettings(); renderStatus();
});

/* ================= backup ================= */
const stale = () => !drive.isConnected() && live('workouts').length >= 3 && Date.now() - (db.settings.lastBackup || 0) > 14 * 864e5;
function downloadBackup(){
  const blob = new Blob([JSON.stringify({app: 'workout-log', exportedAt: new Date().toISOString(), ...db}, null, 2)], {type: 'application/json'});
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `workouts-backup-${todayStr()}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  setSettings({lastBackup: Date.now()});
  toast('Backup downloaded');
}
$('#exportBtn').addEventListener('click', downloadBackup);
$('#backupNow').addEventListener('click', downloadBackup);
$('#importBtn').addEventListener('click', () => $('#importFile').click());
$('#importFile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  let d; try{ d = JSON.parse(await f.text()); }catch(err){ toast('That file isn’t a workout backup'); return; }
  if (!Array.isArray(d.workouts)){ toast('That file isn’t a workout backup'); return; }
  const before = live('workouts').length;
  if (!confirm(`Merge this backup (${d.workouts.length} workouts) into the app? Nothing here gets deleted.`)) return;
  store.merge(d); store.save();
  toast(`Imported. ${live('workouts').length - before} new workout(s).`);
});
const origRenderTrain = train.renderTrain;
RENDER.train = () => { origRenderTrain(); $('#backupNag').hidden = !stale(); };

/* ================= first-open welcome ================= */
const WELCOME_KEY = 'wl_welcomed';
function showWelcome(){
  $('#welcome').hidden = false; document.body.classList.add('welcome-on');
  setTimeout(() => $('#wDrive').focus(), 50);
}
function closeWelcome(){ localStorage.setItem(WELCOME_KEY, '1'); $('#welcome').hidden = true; document.body.classList.remove('welcome-on'); }
$('#wDrive').addEventListener('click', () => {
  closeWelcome();
  if (!drive.isConfigured()){ toast('Google Drive isn’t switched on in this app yet. Saving on this phone for now; connect later in Settings.', 6000); return; }
  if (!navigator.onLine){ toast('You’re offline. Connect Drive later in Settings.', 4000); return; }
  drive.authorize(false);
});
$('#wLocal').addEventListener('click', () => { closeWelcome(); toast('Saving on this phone. Connect Drive any time in Settings.', 3500); });

/* ================= boot ================= */
store.onChange(renderAll);
window.addEventListener('online', () => { renderStatus(); syncNow(); });
window.addEventListener('offline', renderStatus);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible'){ if (!drive.maybeSilentRefresh()) syncNow(); } });
if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

if (!leaving){
  const saved = sessionStorage.getItem('wl_tab');
  currentTabId = (saved && db.tabs.list.some(t => t.id === saved)) ? saved : visibleTabs()[0].id;
  if (redirect?.ok){ currentTabId = db.tabs.list.find(t => t.type === 'settings').id; toast('Google Drive connected ✓'); }
  else if (redirect?.error === 'access_denied') toast('Drive not connected. You can connect any time in Settings.', 4000);
  else if (redirect?.error && redirect.error !== 'interaction_required') toast('Google Drive: ' + redirect.error, 4000);
  if (seeded && !redirect) toast('Added your Push and Pull plans 💪', 4000);
  showTab(currentTabId);
  train.resumeGap();
  // Shown once per device, and only after Drive is switched on (config.js has a client ID).
  if (drive.isConfigured() && !localStorage.getItem(WELCOME_KEY) && !drive.isConnected() && !redirect) showWelcome();
  if (redirect) localStorage.setItem(WELCOME_KEY, '1');
  syncNow();
}
