// One-time starter content, added the first time the app opens after it ships.
// Fixed ids so two devices syncing through Drive never end up with duplicates.
import { db, put, setSettings, renameExercise } from './store.js';

const S = (n, w, r) => Array.from({length: n}, () => ({w: w === '' ? '' : String(w), r: r === '' ? '' : String(r)}));

const EXERCISES = [
  {id: 'x-dead-hang', name: 'Dead Hang', group: 'Back', bw: true, timed: true, notes: ''},
  {id: 'x-static-hold-advanced', name: 'Static Hold (advanced)', group: 'Back', bw: true, timed: true, notes: 'Rename to the exact hold in Exercises'},
  {id: 'x-advanced-row', name: 'Advanced Row', group: 'Back', bw: true, notes: ''},
  {id: 'x-bodyweight-pullover', name: 'Bodyweight Pullover', group: 'Back', bw: true, notes: ''},
  {id: 'x-pullover', name: 'Pullover', group: 'Back', bw: false, notes: ''},
  {id: 'x-l-sit', name: 'L-Sit', group: 'Core', bw: true, timed: true, notes: ''},
  {id: 'x-pike-push-up', name: 'Pike Push-up', group: 'Shoulders', bw: true, notes: ''},
  {id: 'x-forward-lean', name: 'Forward Lean', group: 'Shoulders', bw: true, timed: true, notes: 'Planche lean'},
];
// Library exercises that need a different type for these plans.
const PATCH = {'x-dip': {bw: true}, 'x-ab-wheel': {notes: 'Ab roller'}};

const PLANS = [
  {id: 'p-pull', name: 'Pull', exercises: [
    {name: 'Dead Hang', sets: S(1, '', 70)},
    {name: 'Static Hold (advanced)', sets: S(2, '', '')},
    {name: 'Pull-up', sets: S(4, 25, 7)},
    {name: 'Advanced Row', ss: true, sets: S(3, '', 6)},
    {name: 'Dumbbell Row', sets: S(3, 50, 6)},
    {name: 'Bodyweight Pullover', ss: true, sets: S(3, '', 6)},
    {name: 'Pullover', sets: S(3, '', 6)},
    {name: 'Chin-up', ss: true, sets: S(4, '', 6)},
    {name: 'Dumbbell Curl', sets: S(4, 20, 6)},
    {name: 'Dead Hang', sets: S(1, '', '')},
    {name: 'L-Sit', sets: S(3, '', 30)},
  ]},
  {id: 'p-push', name: 'Push', exercises: [
    {name: 'Dip', sets: S(4, 30, 6)},
    {name: 'Incline Bench Press', sets: S(4, 50, 6)},
    {name: 'Pike Push-up', ss: true, sets: S(4, '', 6)},
    {name: 'Chest Fly (Cable)', sets: S(4, 45, 6)},
    {name: 'Forward Lean', sets: S(3, '', '')},
    {name: 'Lateral Raise', ss: true, sets: S(3, '', 12)},
    {name: 'Tricep Pushdown', sets: S(3, 90, 12)},
    {name: 'Ab Wheel', sets: S(3, '', '')},
  ]},
];

/* v2 (user corrections): the static hold is a front lever, 'advanced row' is an advanced front lever pull,
   and Push uses incline dumbbell press. */
function applyV2(){
  const done = db.settings.seeded || [];
  if (done.includes('pushpull-v2')) return false;
  const now = Date.now();
  const fix = (id, oldName, patch) => {
    const e = db.exercises.find(x => x.id === id && !x.deleted);
    if (!e || db.exercises.some(x => !x.deleted && x.name === patch.name && x.id !== id)) return;
    if (e.name !== oldName) return;   // already renamed by you: leave it
    renameExercise(oldName, patch.name);
    Object.assign(e, patch, {updatedAt: now});
  };
  fix('x-static-hold-advanced', 'Static Hold (advanced)', {name: 'Front Lever (advanced)', notes: ''});
  fix('x-advanced-row', 'Advanced Row', {name: 'Advanced Front Lever Pull', notes: ''});
  const push = db.plans.find(p => p.id === 'p-push' && !p.deleted);
  if (push){ push.exercises.forEach(e => { if (e.name === 'Incline Bench Press') e.name = 'Incline Dumbbell Press'; }); push.updatedAt = now; }
  setSettings({seeded: [...done, 'pushpull-v2']});
  return true;
}

export function applyStarters(){
  const first = applyV1();
  applyV2();
  return first;
}
function applyV1(){
  const done = db.settings.seeded || [];
  if (done.includes('pushpull-v1')) return false;
  const now = Date.now();
  for (const x of EXERCISES){
    const byName = db.exercises.find(e => !e.deleted && e.name === x.name);
    if (!byName && !db.exercises.some(e => e.id === x.id)) db.exercises.push({...x, updatedAt: now});
  }
  for (const [id, patch] of Object.entries(PATCH)){
    const e = db.exercises.find(x => x.id === id && !x.deleted);
    if (e) Object.assign(e, patch, {updatedAt: now});
  }
  for (const p of PLANS) if (!db.plans.some(x => x.id === p.id)) db.plans.push({...structuredClone(p), updatedAt: now});
  setSettings({seeded: [...done, 'pushpull-v1']});   // saves everything
  return true;
}
