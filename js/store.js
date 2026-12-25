// All app data. Lives in localStorage on the device; drive.js syncs a copy to Google Drive.
// Every record has an id and updatedAt. Deleting leaves a tombstone {id, deleted:true, updatedAt}
// so a delete on one device wins over an older copy on another when the two are merged.

const DATA_KEY = 'wl_data_v1';
const COLLECTIONS = ['workouts', 'plans', 'exercises', 'media', 'notes'];

const LIB = {
  Chest: ['Bench Press','Incline Bench Press','Dumbbell Bench Press','Incline Dumbbell Press','Chest Fly (Cable)','Dumbbell Fly','Machine Chest Press','Dip','Push-up*'],
  Back: ['Deadlift','Barbell Row','Dumbbell Row','Pull-up*','Chin-up*','Lat Pulldown','Seated Cable Row','T-Bar Row','Face Pull','Back Extension*'],
  Legs: ['Squat','Front Squat','Leg Press','Romanian Deadlift','Bulgarian Split Squat','Lunge','Leg Extension','Leg Curl','Hip Thrust','Calf Raise','Goblet Squat'],
  Shoulders: ['Overhead Press','Dumbbell Shoulder Press','Lateral Raise','Rear Delt Fly','Arnold Press','Upright Row','Shrug'],
  Arms: ['Barbell Curl','Dumbbell Curl','Hammer Curl','Preacher Curl','Tricep Pushdown','Skull Crusher','Overhead Tricep Extension','Close-Grip Bench Press'],
  Core: ['Plank*','Hanging Leg Raise*','Cable Crunch','Ab Wheel*','Russian Twist','Sit-up*'],
};
export const GROUPS = [...Object.keys(LIB), 'Cardio', 'Other'];

// Built-in tab types. 'note' tabs are added by the user and point at a note page.
export const TAB_TYPES = {
  train: 'Train', plans: 'Plans', history: 'History', progress: 'Progress',
  media: 'Media', exercises: 'Exercises', settings: 'Settings', note: 'Note',
};
const DEFAULT_TABS = [
  {id: 't-train', type: 'train', label: 'Train'},
  {id: 't-plans', type: 'plans', label: 'Plans'},
  {id: 't-history', type: 'history', label: 'History'},
  {id: 't-progress', type: 'progress', label: 'Progress'},
  {id: 't-media', type: 'media', label: 'Media'},
  {id: 't-exercises', type: 'exercises', label: 'Exercises', hidden: true},
  {id: 't-settings', type: 'settings', label: 'Settings'},
];

const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function seedExercises(){
  const out = [];
  for (const [group, list] of Object.entries(LIB)) for (const raw of list){
    const name = raw.replace('*', '');
    out.push({id: 'x-' + slug(name), name, group, bw: raw.endsWith('*'), notes: '', updatedAt: 0});
  }
  return out;
}

export let db = null;
const listeners = [];
export const onChange = fn => listeners.push(fn);
const emit = () => listeners.forEach(fn => fn());

function blank(){
  return {v: 2, settings: {unit: 'lb', rest: 90, updatedAt: 0}, tabs: {list: DEFAULT_TABS.map(t => ({...t})), updatedAt: 0},
    workouts: [], plans: [], exercises: seedExercises(), media: [], notes: []};
}

// v1 (first version) stored {workouts, templates, settings:{unit, rest, custom}}.
function migrate(d){
  if (d.v === 2) return d;
  const out = blank();
  out.workouts = (d.workouts || []).map(w => ({updatedAt: w.createdAt || 1, ...w}));
  out.plans = (d.templates || []).map(t => ({id: t.id, name: t.name, updatedAt: 1,
    exercises: (t.exercises || []).map(e => ({name: e.name, sets: [{w: '', r: ''}, {w: '', r: ''}, {w: '', r: ''}]}))}));
  const s = d.settings || {};
  out.settings = {unit: s.unit || 'lb', rest: s.rest || 90, lastBackup: s.lastBackup, updatedAt: 1};
  for (const c of s.custom || []) if (!out.exercises.some(e => e.name === c.name))
    out.exercises.push({id: uid8(), name: c.name, group: 'Other', bw: !!c.bw, notes: '', updatedAt: 1});
  return out;
}
const uid8 = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36);

export function load(){
  let d = null;
  try{ d = JSON.parse(localStorage.getItem(DATA_KEY) || 'null'); }catch(e){}
  db = d ? migrate(d) : blank();
  normalize();
  return db;
}
function normalize(){
  for (const c of COLLECTIONS) db[c] ||= [];
  if (!db.tabs?.list) db.tabs = {list: DEFAULT_TABS.map(t => ({...t})), updatedAt: 0};
  db.settings = {unit: 'lb', rest: 90, ...db.settings};
  // Settings must always be reachable.
  const st = db.tabs.list.find(t => t.type === 'settings');
  if (!st) db.tabs.list.push({id: 't-settings', type: 'settings', label: 'Settings'}); else st.hidden = false;
}

let dirtyHook = null;
export const onDirty = fn => { dirtyHook = fn; };
export function save({silent = false, sync = true} = {}){
  try{ localStorage.setItem(DATA_KEY, JSON.stringify(db)); }
  catch(e){ alert('Phone storage is full. Connect Google Drive or download a backup in Settings.'); }
  if (sync && dirtyHook) dirtyHook();
  if (!silent) emit();
}

/* ---------- collection helpers ---------- */
export const live = c => db[c].filter(x => !x.deleted);
export const get = (c, id) => db[c].find(x => x.id === id && !x.deleted);
export function put(c, rec){
  rec.updatedAt = Date.now();
  const i = db[c].findIndex(x => x.id === rec.id);
  if (i >= 0) db[c][i] = rec; else db[c].push(rec);
  save();
  return rec;
}
export function del(c, id){
  const i = db[c].findIndex(x => x.id === id);
  const t = {id, deleted: true, updatedAt: Date.now()};
  if (i >= 0) db[c][i] = t; else db[c].push(t);
  save();
}
export function setSettings(patch){ db.settings = {...db.settings, ...patch, updatedAt: Date.now()}; save(); }
export function setTabs(list){ db.tabs = {list, updatedAt: Date.now()}; save(); }

export const workoutsSorted = () => live('workouts').sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
export const exercisesSorted = () => live('exercises').sort((a, b) => a.name.localeCompare(b.name));
export const exByName = name => live('exercises').find(e => e.name === name);
export const isBW = name => !!exByName(name)?.bw;
export const isTimed = name => !!exByName(name)?.timed;
/* 'timed' (seconds), true (bodyweight: weight is extra), or false (normal weight × reps). */
export const modeOf = name => { const e = exByName(name); return e?.timed ? 'timed' : !!e?.bw; };

/* Rename an exercise everywhere it is used (past workouts, plans, media). */
export function renameExercise(oldName, newName){
  const now = Date.now();
  for (const w of db.workouts) if (!w.deleted && w.exercises?.some(e => e.name === oldName)){
    w.exercises.forEach(e => { if (e.name === oldName) e.name = newName; }); w.updatedAt = now; }
  for (const p of db.plans) if (!p.deleted && p.exercises?.some(e => e.name === oldName)){
    p.exercises.forEach(e => { if (e.name === oldName) e.name = newName; }); p.updatedAt = now; }
  for (const m of db.media) if (!m.deleted && m.exercise === oldName){ m.exercise = newName; m.updatedAt = now; }
}

/* ---------- merge (used by Drive sync and backup import) ---------- */
export function merge(remote){
  if (!remote) return false;
  remote = migrate(remote);
  let changed = false;
  for (const c of COLLECTIONS){
    const map = new Map(db[c].map(x => [x.id, x]));
    for (const r of remote[c] || []){
      if (!r || !r.id) continue;
      const l = map.get(r.id);
      if (!l || (r.updatedAt || 0) > (l.updatedAt || 0)){ map.set(r.id, r); changed = true; }
    }
    db[c] = [...map.values()];
  }
  if ((remote.settings?.updatedAt || 0) > (db.settings.updatedAt || 0)){ db.settings = remote.settings; changed = true; }
  if ((remote.tabs?.updatedAt || 0) > (db.tabs.updatedAt || 0)){ db.tabs = remote.tabs; changed = true; }
  if (changed) normalize();
  return changed;
}

/* Drop tombstones older than 60 days so the file doesn't grow forever. */
export function compact(){
  const cutoff = Date.now() - 60 * 864e5;
  for (const c of COLLECTIONS) db[c] = db[c].filter(x => !x.deleted || x.updatedAt > cutoff);
}
