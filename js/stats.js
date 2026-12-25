// Workout math shared by Train, History and Progress.
import { workoutsSorted, modeOf } from './store.js';
import { r1, fmtN, e1rm, parseDay } from './util.js';
import { hub } from './hub.js';

export const doneSets = ex => (ex.sets || []).filter(s => s.r > 0);
export const workoutSetCount = w => (w.exercises || []).reduce((n, ex) => n + doneSets(ex).length, 0);
export function workoutVolume(w){ let v = 0; for (const ex of w.exercises || []){ if (modeOf(ex.name) === 'timed') continue; for (const s of doneSets(ex)) v += hub.conv(s.w, w.unit) * s.r; } return v; }

/* Superset labels: an exercise with ss:true is paired with the next one. Returns 'A', 'B'... or '' per exercise. */
export function supersetLabels(list){
  const out = list.map(() => ''); let letter = 0;
  for (let i = 0; i < list.length; i++){
    if (list[i].ss && i < list.length - 1){
      const L = String.fromCharCode(65 + letter++);
      let j = i; while (j < list.length - 1 && list[j].ss){ out[j] = L; j++; } out[j] = L; i = j;
    }
  }
  return out;
}
export function weekStart(d = new Date()){ const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
export const setLabel = (s, bw) => bw === 'timed' ? (s.w ? `+${fmtN(s.w)}·${s.r}s` : `${s.r}s`)
  : bw && !s.w ? `${s.r} reps` : `${fmtN(s.w)}×${s.r}`;

/* Most recent logged sets for an exercise, in the current unit. */
export function lastFor(name, excludeId){
  for (const w of workoutsSorted()){
    if (w.id === excludeId) continue;
    const ex = (w.exercises || []).find(e => e.name === name);
    if (ex && doneSets(ex).length) return {w, sets: doneSets(ex).map(s => ({w: r1(hub.conv(s.w, w.unit)), r: s.r}))};
  }
  return null;
}

function bestOf(ex, unit, bw){
  let best = 0, label = '';
  for (const s of ex.sets){ const w = hub.conv(s.w, unit); const v = (bw === 'timed' || (bw && !s.w)) ? s.r : e1rm(w, s.r); if (v > best){ best = v; label = setLabel({w: r1(w), r: s.r}, bw); } }
  return {best, label};
}
/* Exercises in this workout that beat every earlier workout (est. 1RM, or reps for bodyweight). */
export function findPRs(rec, id){
  const out = [], all = workoutsSorted();
  for (const ex of rec.exercises || []){
    const bw = modeOf(ex.name), mine = bestOf(ex, rec.unit, bw);
    let prior = 0, had = false;
    for (const w of all){
      if (w.id === id || w.date > rec.date) continue;
      const pe = (w.exercises || []).find(e => e.name === ex.name); if (!pe) continue;
      had = true; prior = Math.max(prior, bestOf(pe, w.unit, bw).best);
    }
    if (had && mine.best > prior + 0.01) out.push({name: ex.name, label: mine.label});
  }
  return out;
}

/* One point per session for the Progress chart. */
export function exerciseSeries(name){
  const bw = modeOf(name), pts = [];
  for (const w of [...workoutsSorted()].reverse()){
    const ex = (w.exercises || []).find(e => e.name === name); if (!ex || !doneSets(ex).length) continue;
    let e = 0, top = 0, vol = 0, reps = 0, tot = 0, topSet = null;
    for (const s of doneSets(ex)){
      const x = hub.conv(s.w, w.unit);
      e = Math.max(e, e1rm(x, s.r)); vol += x * s.r; tot += s.r; reps = Math.max(reps, s.r);
      if (x > top || (x === top && s.r > (topSet?.r || 0))){ top = x; topSet = {w: r1(x), r: s.r}; }
    }
    pts.push({date: w.date, t: parseDay(w.date).getTime(), e1rm: e, top, vol, reps, tot, topSet, sets: doneSets(ex).length, bw});
  }
  return pts;
}
