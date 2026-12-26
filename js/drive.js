// Google Drive storage. Uses the drive.file permission: the app can only see files it created itself,
// nothing else in your Drive. Sign-in is a redirect to Google and back (works in a Home Screen app).
// Access tokens last 1 hour; when one runs out the app does a quick silent redirect for a new one.
import { GOOGLE_CLIENT_ID } from '../config.js?v=2';

const KEY = 'wl_drive';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER = 'Workout Log', MEDIA_FOLDER = 'Photos & videos', DATA_FILE = 'workout-log-data.json';

export const isConfigured = () => !!GOOGLE_CLIENT_ID;
export let st = {};
try{ st = JSON.parse(localStorage.getItem(KEY) || '{}'); }catch(e){ st = {}; }
const persist = () => localStorage.setItem(KEY, JSON.stringify(st));
export const isConnected = () => !!st.connected;
export const hasToken = () => !!st.token && st.exp > Date.now() + 60_000;
const redirectUri = () => location.origin + location.pathname.replace(/index\.html$/, ''); // must match the URI registered in Google Cloud

/* Call on page load: picks up the token Google sends back in the URL. */
export function handleRedirect(){
  if (!location.hash.includes('state=')) return null;
  const p = new URLSearchParams(location.hash.slice(1));
  const expected = sessionStorage.getItem('wl_oauth_state');
  history.replaceState(null, '', location.pathname + location.search);
  if (!expected || p.get('state') !== expected) return null;
  sessionStorage.removeItem('wl_oauth_state');
  if (p.get('access_token')){
    st.token = p.get('access_token'); st.exp = Date.now() + (+p.get('expires_in') || 3600) * 1000;
    st.connected = true; st.needsTap = false; persist();
    return {ok: true};
  }
  const err = p.get('error') || 'unknown';
  if (err === 'interaction_required' || err === 'login_required' || err === 'consent_required'){ st.needsTap = true; persist(); }
  return {error: err};
}

/* silent=true tries without showing Google's screen (works if you already said yes). */
export function authorize(silent = false){
  if (!GOOGLE_CLIENT_ID) throw new Error('Google Drive is not set up yet');
  const state = Math.random().toString(36).slice(2);
  sessionStorage.setItem('wl_oauth_state', state);
  if (silent){ st.lastSilent = Date.now(); persist(); }
  const q = new URLSearchParams({client_id: GOOGLE_CLIENT_ID, redirect_uri: redirectUri(), response_type: 'token',
    scope: SCOPE, include_granted_scopes: 'true', state});
  if (silent) q.set('prompt', 'none');
  if (st.email) q.set('login_hint', st.email);
  location.assign('https://accounts.google.com/o/oauth2/v2/auth?' + q);
}
/* On app open: refresh an expired token silently, at most once every 2 minutes (avoids loops). */
export function maybeSilentRefresh(){
  if (!GOOGLE_CLIENT_ID || !st.connected || hasToken() || st.needsTap || !navigator.onLine) return false;
  if (Date.now() - (st.lastSilent || 0) < 120_000) return false;
  authorize(true);
  return true;
}
export function disconnect(){
  if (st.token) fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(st.token), {method: 'POST'}).catch(() => {});
  st = {}; persist();
}

async function api(url, opts = {}){
  if (!hasToken()){ const e = new Error('Drive needs reconnecting'); e.code = 401; throw e; }
  const res = await fetch(url, {...opts, headers: {...(opts.headers || {}), Authorization: 'Bearer ' + st.token}});
  if (res.status === 401){ st.token = null; persist(); const e = new Error('Drive needs reconnecting'); e.code = 401; throw e; }
  if (!res.ok){ const e = new Error(`Drive error ${res.status}`); e.code = res.status; e.body = await res.text().catch(() => ''); throw e; }
  return res;
}
const q = s => encodeURIComponent(s);
async function findOne(query){
  const r = await (await api(`${API}/files?q=${q(query + ' and trashed=false')}&fields=files(id,name)&spaces=drive&pageSize=5`)).json();
  return r.files?.[0]?.id || null;
}
async function createFolder(name, parent){
  const r = await api(`${API}/files?fields=id`, {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({name, mimeType: 'application/vnd.google-apps.folder', ...(parent ? {parents: [parent]} : {})})});
  return (await r.json()).id;
}
export async function ensureFolders(){
  if (!st.email){
    try{ st.email = (await (await api(`${API}/about?fields=user(emailAddress)`)).json()).user?.emailAddress; }catch(e){}
  }
  if (!st.folderId) st.folderId = await findOne(`name='${FOLDER}' and mimeType='application/vnd.google-apps.folder'`) || await createFolder(FOLDER);
  if (!st.mediaFolderId) st.mediaFolderId = await findOne(`name='${MEDIA_FOLDER}' and '${st.folderId}' in parents`) || await createFolder(MEDIA_FOLDER, st.folderId);
  if (!st.dataFileId) st.dataFileId = await findOne(`name='${DATA_FILE}' and '${st.folderId}' in parents`);
  persist();
}

export async function pullData(){
  if (!st.dataFileId) return null;
  try{ return await (await api(`${API}/files/${st.dataFileId}?alt=media`)).json(); }
  catch(e){ if (e.code === 404){ st.dataFileId = null; persist(); return null; } throw e; }
}
export async function pushData(obj){
  const body = JSON.stringify(obj);
  if (st.dataFileId){
    await api(`${UPLOAD}/files/${st.dataFileId}?uploadType=media`, {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body});
  } else {
    st.dataFileId = await multipart({name: DATA_FILE, parents: [st.folderId], mimeType: 'application/json'}, new Blob([body], {type: 'application/json'}));
  }
  st.lastSync = Date.now(); persist();
}
async function multipart(meta, blob){
  const b = 'wl' + Math.random().toString(36).slice(2);
  const body = new Blob([`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${blob.type || 'application/octet-stream'}\r\n\r\n`, blob, `\r\n--${b}--`]);
  const r = await api(`${UPLOAD}/files?uploadType=multipart&fields=id`, {method: 'POST', headers: {'Content-Type': `multipart/related; boundary=${b}`}, body});
  return (await r.json()).id;
}

/* Upload a photo/video into the Drive folder. Returns the Drive file id. */
export async function uploadMedia(blob, name, onProgress){
  await ensureFolders();
  const meta = {name, parents: [st.mediaFolderId], mimeType: blob.type || 'application/octet-stream'};
  if (blob.size <= 4.5 * 1024 * 1024) { const id = await multipart(meta, blob); onProgress?.(1); return id; }
  // Big files (videos): resumable upload with progress.
  const start = await api(`${UPLOAD}/files?uploadType=resumable&fields=id`, {method: 'POST',
    headers: {'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': meta.mimeType, 'X-Upload-Content-Length': String(blob.size)},
    body: JSON.stringify(meta)});
  const loc = start.headers.get('Location');
  if (!loc) throw new Error('Drive did not return an upload address');
  return new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open('PUT', loc); x.setRequestHeader('Content-Type', meta.mimeType);
    x.upload.onprogress = e => e.lengthComputable && onProgress?.(e.loaded / e.total);
    x.onload = () => x.status < 300 ? res(JSON.parse(x.responseText).id) : rej(new Error('Upload failed ' + x.status));
    x.onerror = () => rej(new Error('Upload failed (network)'));
    x.send(blob);
  });
}
export async function fetchMedia(id){ return (await api(`${API}/files/${id}?alt=media`)).blob(); }
export async function trashFile(id){
  try{ await api(`${API}/files/${id}`, {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({trashed: true})}); }
  catch(e){ if (e.code !== 404) throw e; }
}
export async function thumbLink(id){
  const r = await (await api(`${API}/files/${id}?fields=thumbnailLink`)).json();
  return r.thumbnailLink || null;
}
export const folderUrl = () => st.folderId ? `https://drive.google.com/drive/folders/${st.folderId}` : 'https://drive.google.com/';
