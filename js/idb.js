// Tiny IndexedDB wrapper. Two stores:
//  pending: photo/video files waiting to upload to Drive (deleted after upload)
//  thumbs:  small preview images for the gallery (~15 KB each)
let dbp = null;
function open(){
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('workout-log', 1);
    r.onupgradeneeded = () => { r.result.createObjectStore('pending'); r.result.createObjectStore('thumbs'); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(store, mode, fn){
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode), req = fn(t.objectStore(store));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
  });
}
export const idbGet = (store, key) => tx(store, 'readonly', s => s.get(key));
export const idbPut = (store, key, val) => tx(store, 'readwrite', s => s.put(val, key));
export const idbDel = (store, key) => tx(store, 'readwrite', s => s.delete(key));
export const idbKeys = store => tx(store, 'readonly', s => s.getAllKeys());
