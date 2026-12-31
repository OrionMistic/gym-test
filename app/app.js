(()=>{const D={},M={};const require=n=>{n=n.replace('./','');if(!M[n]){const m={exports:{}};M[n]=m;D[n](m,m.exports,require)}return M[n].exports};
D["health"]=(module,exports,require)=>{'use strict';
// Safety advice. The person decides; nothing is ever blocked. This only sorts exercises using what he entered:
//  clear = on his OK list, flag = may be planned with a one-line note, avoid = he said no, so it is not planned unless he adds it himself.
const REGIONS = ['ankle', 'knee', 'hip', 'back', 'shoulder', 'elbow', 'wrist', 'fingers', 'neck', 'other'];
const WARNING = ['pain', 'injury', 'sharp', 'swelling', 'numb', 'tingling', 'giving way', 'pop', 'dizzy', 'chest'];
const isWarning = r => typeof r === 'string' && WARNING.some(w => r.trim().toLowerCase().includes(w));
function validHealth(h) {
  if (!h || typeof h !== 'object') return false;
  if (h.status === 'none') return !(h.injuries || []).some(i => i && i.active !== false);
  return h.status === 'active' && Array.isArray(h.injuries) && h.injuries.length > 0 &&
    h.injuries.every(i => i && typeof i.name === 'string' && typeof i.active === 'boolean');
}
const validEx = ex => !!(ex && ex.id && ['seated', 'lying', 'standing', 'hanging', 'floor', 'wall'].includes(ex.posture) &&
  ['none', 'load'].includes(ex.foot) && typeof ex.landing === 'boolean' && Array.isArray(ex.joints) && ex.joints.length);
const live = (c, day) => !!c && c.cleared === true && c.revoked !== true && !!c.by && Number.isFinite(c.on) && c.on <= day && (c.expires == null || (Number.isFinite(c.expires) && c.expires >= day));
// risks an exercise puts on the injured area
function risks(ex, region) {
  const r = [];
  if (['ankle', 'knee', 'hip'].includes(region)) { if (ex.foot === 'load') r.push('load'); if (ex.landing) r.push('landing'); }
  if (ex.joints.includes(region)) r.push('joint');
  return r;
}
function check(ex, health, { day, crutch = false, helper = false } = {}) {
  const out = { level: 'clear', why: null, conditions: [], maxLoad: null, injured: false }, cond = new Set();
  const flag = w => { if (out.level === 'clear') { out.level = 'flag'; out.why = w; } }, avoid = w => { if (out.level !== 'avoid') { out.level = 'avoid'; out.why = w; } };
  const end = () => ({ ...out, conditions: [...cond] });
  if (!validEx(ex)) { flag('No injury details for this exercise. Your call.'); return end(); }
  if (!validHealth(health)) { flag("Couldn't read your injury settings. Your call."); return end(); }
  if (health.status === 'active') for (const inj of health.injuries) {
    if (!inj.active) continue; const risk = risks(ex, inj.region), c = (inj.clearances || {})[ex.id], no = inj.no || {}, lower = ['ankle', 'knee', 'hip'].includes(inj.region);
    if (risk.length) out.injured = true;
    if (c && c.revoked === true) { avoid(`${inj.name}: no longer cleared`); continue; }
    if (live(c, day)) { (c.conditions || []).forEach(x => cond.add(x)); if (Number.isFinite(c.maxLoad)) out.maxLoad = out.maxLoad == null ? c.maxLoad : Math.min(out.maxLoad, c.maxLoad); if (Number.isFinite(c.maxLoad) && ex.load === 'external' && c.maxLoad < (ex.min || 0)) avoid(`${inj.name}: the lightest option is over your limit`); else if (!risk.every(x => (c.covers || []).includes(x))) flag(`${inj.name}: only partly cleared`); continue; }
    if ((no.ids || []).includes(ex.id) || (no.postures || []).includes(ex.posture)) { avoid(`${inj.name}: you said not yet`); continue; }
    if (!REGIONS.includes(inj.region) || inj.region === 'other') { flag(`${inj.name}: check that this is OK`); continue; }
    if (inj.setup !== true || !lower) { if (risk.length) avoid(`${inj.name}: works the injured area`); continue; }
    const g = inj.seatedUpper;
    if (!risk.length && live(g, day) && ex.upper && ['seated', 'lying'].includes(ex.posture)) { (g.conditions || []).forEach(x => cond.add(x)); if (ex.press) (g.pressConditions || []).forEach(x => cond.add(x)); }
    else flag(`${inj.name}: not on your OK list yet`);
  }
  if (crutch && ['standing', 'wall'].includes(ex.posture)) avoid('Crutch day'); else if (crutch && ex.carry && !helper) flag('Crutch day: you will need to get the weights over'); else if (crutch && ex.landing) flag('Crutch day: mind the dismount');
  return end();
}
module.exports = { REGIONS, WARNING, isWarning, validHealth, validEx, check };

};
D["engine"]=(module,exports,require)=>{'use strict';
// Workout engine, version 1 candidate 4. Pure functions, no network, no personal data.
const H = require('./health');
const CFG = { fadePrior: 0.03, fadeWeight: 8, capFirst: 0.10, capSecond: 0.20, rough: 0.05, missDrop: 0.05, light: 0.13, samePlates: 0.025, memoryWeight: 8, memoryKeep: 0.95, topLeft: 2, backLeft: 1,
  backReps: [8, 10], finishReps: 12, rest: { main: 180, accessory: 105, find: 75 }, stallMin: 14, stallWindow: 28, usualPace: 0.002, paceSpread: 0.0015, stallPace: 0.0006, stallSure: 0.8 };
const mean = a => a.reduce((s, v) => s + v, 0) / a.length, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const max1 = (total, r, left) => total * (1 + (r + left) / 30), totalFor = (m, r, left) => m / (1 + (r + left) / 30);
const roundTo = (w, inc, dir = 'near') => Math.max(0, (dir === 'down' ? Math.floor(w / inc + 1e-9) : dir === 'up' ? Math.ceil(w / inc - 1e-9) : Math.round(w / inc)) * inc);

function newLift(ex, o = {}) {
  const main = ex.style === 'main';
  return { id: ex.id, ex, inc: o.inc || ex.inc || 5, range: o.range || (ex.load === 'bodyweight' ? [8, 15] : main ? [6, 8] : [8, 12]), w: Number.isFinite(o.w) ? o.w : null,
    r: null, misses: 0, hist: [], fade: { n: 0, sum: 0 }, lastDay: null, returnTo: null, painDay: null };
}
// ---- what the app has learned about this one person. Averages start at a general value and move slowly.
const newMe = () => ({ rough: { n: 0, sum: 0 }, okay: { n: 0, sum: 0 }, late: { n: 0, sum: 0 }, fadeRough: { n: 0, sum: 0 }, afterMiss: { n: 0, sum: 0 }, log: [] });
const learn = (m, v) => { m.n = m.n * CFG.memoryKeep + 1; m.sum = m.sum * CFG.memoryKeep + v; };
const learned = (m, start = 0) => (start * CFG.memoryWeight + m.sum) / (CFG.memoryWeight + m.n);
const roughCut = me => clamp(learned(me.rough, CFG.rough), 0, 0.15);
const okayCut = me => (me.okay.n < 6 ? 0 : clamp(learned(me.okay, 0), 0, 0.10));
const lateCut = me => (me.late.n < 6 ? 0 : clamp(learned(me.late, 0), 0, 0.12));
// share what is known between similar lifts, so a new one doesn't start blank
function seed(lift, siblings) { const k = siblings.filter(l => l !== lift && l.ex.family === lift.ex.family && l.ex.load === lift.ex.load && l.ex.perHand === lift.ex.perHand && l.w > 0); if (!k.length) return null; const n = k.reduce((a, l) => a + l.fade.n, 0); if (n && !lift.fade.n) lift.fade = { n: Math.min(8, n / 2), sum: Math.min(8, n / 2) * mean(k.map(l => (l.fade.n ? l.fade.sum / l.fade.n : CFG.fadePrior))) }; return roundTo(mean(k.map(l => l.w)) * 0.8, lift.inc, 'down'); }
const minOf = lift => Math.max(lift.ex.load === 'added' ? 0 : lift.inc, lift.ex.min || 0);
const base = (lift, bw) => lift.ex.load === 'added' ? bw : 0;
const fadeOf = lift => clamp((CFG.fadePrior * CFG.fadeWeight + lift.fade.sum) / (CFG.fadeWeight + lift.fade.n), 0, 0.2);
// when one jump is big for the weight, earn it with more reps first
function topOfRange(lift, bw = 0) { const [lo, hi] = lift.range, W = (lift.w || 0) + base(lift, bw); if (!(W > 0)) return hi; return clamp(Math.ceil((32 + lo) * (1 + lift.inc / W) - 32), hi, 20); }
// turn a total load into something loadable; below body weight it holds body weight and cuts reps
function toTarget(lift, m, r, left, bw, dir) {
  const b = base(lift, bw), w = totalFor(m, r, left) - b;
  if (b && w < 0) return { w: 0, r: clamp(Math.floor(30 * (m / b - 1) - left), 1, r), left };
  return { w: b ? roundTo(w, lift.inc, dir) : Math.max(minOf(lift), roundTo(w, lift.inc, dir)), r, left };
}

// ---- before the lift. ctx: day, health, crutch, confirmed, feel, sets, bw, start, penalty
function planLift(lift, ctx) {
  const gate = H.check(lift.ex, ctx.health, ctx), me = ctx.me || newMe();
  const main = lift.ex.style === 'main', why = [], bw = ctx.bw || 0;
  if (lift.ex.load === 'added' && !(bw > 0)) return { ask: 'What do you weigh?' };
  const plan = { lift: lift.id, day: ctx.day, i: 0, done: [], missRun: 0, mode: 'heavy', rest: CFG.rest[main ? 'main' : 'accessory'], why, bw, maxLoad: gate.maxLoad, conditions: gate.conditions, cfgSets: ctx.sets || 3, restarted: false, feel: ctx.feel, order: ctx.order || 1, sinceClimb: ctx.sinceClimb, me, notes: [lift.ex.note, lift.ex.perHand ? 'Weight is per hand' : null, gate.why, lift.painDay != null ? 'You logged pain here last time' : null].filter(Boolean), flag: gate.level === 'clear' ? null : gate.why };
  let sets = Math.max(1, plan.cfgSets);
  if (ctx.feel === 'rough' && main) { sets = Math.max(1, sets - 1); }
  if (lift.ex.load === 'bodyweight' || lift.ex.load === 'seconds') {
    const [lo, hi] = lift.ex.load === 'seconds' ? [10, 30] : lift.range, r = lift.lastDay != null && ctx.day - lift.lastDay >= 14 ? lo : lift.r || lo;
    if (r === lo) lift.r = lo; plan.planned = Array.from({ length: sets }, () => ({ w: 0, r: Math.min(r, hi), left: 3, unit: lift.ex.load === 'seconds' ? 'seconds' : 'reps' })); plan.mode = 'simple'; plan.target = plan.planned[0]; return plan;
  }
  const off = lift.lastDay == null ? Infinity : ctx.day - lift.lastDay;
  const gaps = lift.hist.slice(-6).map((h, i, a) => (i ? h.day - a[i - 1].day : null)).filter(x => x), usual = gaps.length ? gaps.sort((a, b) => a - b)[gaps.length >> 1] : 5;
  const layoff = off >= 14 && (ctx.missed != null ? ctx.missed >= 2 : off > 2 * usual);
  const fresh = lift.w == null || (off > 56 && layoff) || (gate.injured && off > 21);
  if (fresh) {
    plan.mode = 'find'; plan.restarted = true; plan.sets = 4;
    const guess = Number.isFinite(ctx.start) ? ctx.start : gate.injured ? minOf(lift) : lift.w ? lift.w * 0.7 : ctx.siblings ? seed(lift, ctx.siblings) : null;
    if (guess == null) return { ask: 'Pick a light weight you could lift about 12 times.', find: true };
    why.push(gate.injured ? 'Starting at the lightest load' : 'Finding your weight');
    plan.target = { w: capLoad(Math.max(minOf(lift), roundTo(guess, lift.inc, 'down')), plan), r: 8, left: 3 }; plan.planned = [plan.target]; plan.slow = !!gate.injured && !Number.isFinite(ctx.start); plan.rest = CFG.rest.find; return plan;
  }
  let w = lift.w; const [lo] = lift.range; let r = lift.r || lo;
  if (layoff) { const f = 1 - (0.03 + 0.08 * Math.min(1, (off - 14) / 42)); lift.returnTo = Math.max(lift.returnTo || 0, lift.w); const b = base(lift, bw); w = (w + b) * f - b; r = lo; plan.restarted = true; if (off > 28) sets = Math.max(1, sets - 1); why.push(`Lighter after ${off} days off`); }
  const b = base(lift, bw);
  let cut = 0;
  if (ctx.feel === 'rough') { cut += roughCut(me); why.push(me.rough.n >= 5 ? `Rough day: ${Math.round(100 * roughCut(me))}% lighter, from how your rough days have gone` : 'Rough day: a little lighter'); }
  else if (ctx.feel === 'okay') { cut += okayCut(me); if (okayCut(me) >= 0.01) why.push(`Okay day: ${Math.round(100 * okayCut(me))}% lighter, from how yours have gone`); }
  if (plan.order >= 3 && lateCut(me) >= 0.01) { cut += lateCut(me); why.push('Later in the workout than usual'); }
  plan.expected = cut;
  if (ctx.light) { cut += CFG.light; sets = Math.max(1, sets - 1); plan.light = true; why.push('Light day for this lift'); } else if (ctx.medium) { cut += 0.07; plan.light = true; why.push('Medium day for this lift'); }
  if (cut) { const t = roundTo((w + b) * (1 - Math.min(0.2, cut)) - b, lift.inc); if (t >= w) r = lo; w = t; }
  if (ctx.penalty > 0) { w = (w + b) * (1 - Math.min(0.15, ctx.penalty, Math.max(0, 0.2 - cut))) - b; plan.penalized = true; why.push('More tired than usual from climbing'); }
  if (w < 0) w = 0;
  const top = { w: capLoad(b ? roundTo(w, lift.inc) : Math.max(minOf(lift), roundTo(w, lift.inc)), plan), r, left: plan.light ? 3 : main ? CFG.topLeft : 1 };
  plan.planned = [top];
  const m = max1(top.w + b, top.r, top.left), f = fadeNow(lift, plan);
  for (let i = 1; i < sets; i++) plan.planned.push(main ? cap(snap(toTarget(lift, m * Math.pow(1 - f, i), CFG.backReps[Math.min(i - 1, 1)], plan.light ? 3 : CFG.backLeft, bw), plan.planned[i - 1], b), plan) : { ...top });
  if (main) plan.warmup = warmups(lift, top, b, plan.order === 1);
  plan.target = top; return plan;
}
// fewer plate changes: keep the same weight if it is close enough
const snap = (t, last, b) => (last && t.w !== last.w && Math.abs(t.w - last.w) <= (last.w + b) * CFG.samePlates ? { ...t, w: last.w } : t);
const fadeNow = (lift, plan) => clamp(fadeOf(lift) + (plan.feel === 'rough' ? learned(plan.me.fadeRough, 0) : 0), 0, 0.2);
function warmups(lift, top, b, first) { const out = [], full = top.w + b; for (const [p, r] of first ? [[0.45, 8], [0.65, 5], [0.82, 3]] : [[0.65, 5], [0.82, 2]]) { let w = roundTo(full * p - b, lift.inc, 'down'); if (b && w < 0) w = 0; w = Math.max(minOf(lift), w); if (w < top.w && (!out.length || w > out[out.length - 1].w)) out.push({ w, r }); } return out; }
// the last warm-up can only make the day easier
function afterWarmup(plan, lift, felt) { if (felt !== 'heavy' || plan.i || plan.mode !== 'heavy' || plan.eased) return plan.target; plan.eased = true; const b = base(lift, plan.bw), drop = t => ({ ...t, w: Math.max(b ? 0 : minOf(lift), Math.min(t.w - lift.inc, roundTo((t.w + b) * 0.95 - b, lift.inc))) }); plan.planned = plan.planned.map(drop).map(t => cap(t, plan)); plan.target = plan.planned[0]; plan.why.push('Lighter: the warm-up felt heavy'); return plan.target; }
const capLoad = (w, plan) => plan.maxLoad == null ? w : Math.min(w, plan.maxLoad);
const cap = (t, plan) => ({ ...t, w: capLoad(t.w, plan) });

// ---- after each set. s: w, r, left (may be missing), reason, note
function afterSet(plan, s, lift, ctx) {
  if (plan.over) return { end: true, why: 'This lift is finished' };
  if (H.isWarning(s && s.reason) || H.isWarning(s && s.note)) { // he decides what happens next. The set is kept in the log but never used to raise the weight.
    plan.pain = true; lift.painDay = plan.day; plan.me.log.push({ day: plan.day, lift: lift.id, set: plan.i + 1, did: { w: s.w, r: s.r, left: null }, reason: String(s.reason || s.note), feel: plan.feel }); plan.i++;
    if (plan.mode !== 'find') { if (plan.i >= plan.planned.length) plan.over = true; else plan.target = plan.planned[plan.i]; }
    return { choose: ['swap', 'lighter', 'keep going', 'stop'], target: plan.over ? null : plan.target, end: plan.over || undefined, why: 'Logged. What do you want to do?' };
  }
  if (!s || !Number.isFinite(s.w) || s.w < 0 || !Number.isFinite(s.r) || s.r < 0 || s.r > 100) return { ask: 'That set is missing a number.' };
  const t = plan.target, b = base(lift, plan.bw);
  if (plan.mode === 'simple') { plan.done.push({ ...s, miss: s.r < t.r, mode: 'simple' }); plan.i++; if (plan.i >= plan.planned.length) { plan.over = true; return { end: true, why: 'Done' }; } plan.target = plan.planned[plan.i]; return { target: plan.target }; }
  const assumed = !Number.isFinite(s.left) && s.r >= t.r, left = !Number.isFinite(s.left) ? (s.r < t.r ? 0 : t.left) : clamp(s.left, 0, 5); // a miss with no entry means nothing was left
  if (plan.mode !== 'find' && !s.confirmed && ((t.w > 0 && (s.w + b > (t.w + b) * 1.5 || s.w + b < (t.w + b) * 0.5)) || s.r > t.r + 12)) return { ask: 'That looks like a typo. Is it right?' };
  const m = max1(s.w + b, s.r, left), miss = s.r < t.r, shortRest = s.reason === 'rest', prev = plan.done[plan.done.length - 1], f = fadeNow(lift, plan);
  if (prev && plan.mode === 'heavy' && !shortRest && !prev.shortRest && !assumed && !prev.assumed) { const v = clamp(1 - m / prev.max, -0.05, 0.2); if (plan.feel === 'rough') learn(plan.me.fadeRough, v - fadeOf(lift)); else { lift.fade.n = lift.fade.n * CFG.memoryKeep + 1; lift.fade.sum = lift.fade.sum * CFG.memoryKeep + v; } }
  if (prev && prev.miss && plan.mode === 'heavy' && !assumed) learn(plan.me.afterMiss, m / max1(t.w + b, t.r, t.left) - 1); // did the last adjustment work?
  plan.me.log.push({ day: plan.day, lift: lift.id, set: plan.i + 1, target: { w: t.w, r: t.r, left: t.left }, did: { w: s.w, r: s.r, left: Number.isFinite(s.left) ? s.left : null }, reason: s.reason || null, feel: plan.feel, order: plan.order, rest: s.rest || null, sinceClimb: plan.sinceClimb == null ? null : plan.sinceClimb });
  plan.done.push({ w: s.w, r: s.r, left, max: m, miss, shortRest, assumed, mode: plan.mode, target: t }); plan.i++;
  if (plan.mode === 'find') {
    if (left <= 3 || plan.i >= plan.sets || miss) { // found it: the rest of the day's sets are real work
      const best = Math.max(...plan.done.map(d => d.max)), more = Math.max(0, plan.cfgSets - 1 - (plan.feel === 'rough' ? 1 : 0)), isMain = lift.ex.style === 'main'; if (!more) { plan.over = true; return { end: true, why: 'Found your starting weight' }; }
      const top = Math.max(...plan.done.map(d => d.w)), n = plan.done.length; plan.planned = plan.done.map(d => d.target);
      for (let k = 1; k <= more; k++) { const t = toTarget(lift, best * Math.pow(1 - f, k), isMain ? CFG.backReps[Math.min(k - 1, 1)] : lift.range[0], plan.slow ? 3 : 2, plan.bw, 'down'); plan.planned.push(cap({ ...t, w: Math.max(b ? 0 : minOf(lift), Math.min(t.w, top)) }, plan)); }
      plan.mode = 'work'; plan.rest = CFG.rest[isMain ? 'main' : 'accessory']; plan.target = plan.planned[n]; return { target: plan.target, rest: plan.rest, why: 'Found your weight. Now your working sets.' };
    }
    const up = plan.slow ? Math.max(lift.inc, s.w * (left >= 5 ? 0.25 : 0.1)) : (s.w + b) * (left >= 5 ? 0.5 : 0.25); const want = left >= 5 ? s.w + (s.w + b) * 0.25 : totalFor(m, 8, 3) - b; // 5 or more left only means easy, so step up instead of trusting the number
    plan.target = { w: capLoad(Math.max(minOf(lift), roundTo(clamp(want, s.w + lift.inc, s.w + up), lift.inc, 'down')), plan), r: 8, left: 3 };
    if (plan.target.w <= s.w) { plan.over = true; return { end: true, why: 'At the cleared limit' }; }
    return { target: plan.target, why: 'Going up' };
  }
  if (plan.mode === 'work') { if (plan.i >= plan.planned.length) { plan.over = true; return { end: true, why: 'Done' }; } const p = plan.planned[plan.i]; if (miss) p.w = Math.max(b ? 0 : minOf(lift), Math.min(p.w, roundTo((s.w + b) * 0.93 - b, lift.inc, 'down'))); plan.target = p; return { target: p, rest: plan.rest, why: miss ? 'Lighter, based on the set you just did' : 'As planned' }; }
  plan.missRun = miss && !shortRest ? plan.missRun + 1 : miss ? plan.missRun : 0;
  if (plan.mode === 'finish') { plan.over = true; return { end: true, why: 'Done' }; }
  if (plan.missRun >= 3 || (plan.missRun >= 2 && plan.i >= plan.planned.length)) { // heavy work is over; finish lighter instead of stopping
    plan.mode = 'finish'; const easier = lift.ex.purpose === 'strength';
    plan.target = cap(toTarget(lift, m * (1 - f), CFG.finishReps, 1, plan.bw, 'down'), plan);
    return { target: plan.target, rest: plan.rest, easierVersion: easier, why: easier ? 'Heavy work done. Finish on an easier version.' : 'Heavy work done. Finish lighter for more reps.' };
  }
  if (plan.i >= plan.planned.length) { plan.over = true; return { end: true, why: 'Done' }; }
  const p = plan.planned[plan.i];
  let drop = f; if (prev) { const today = clamp(1 - m / prev.max, 0, 0.2); if (today > 2 * f) drop = (f + today) / 2; }
  if (shortRest) { plan.rest += 60; drop = f / 2; }
  const lim = plan.done.filter(d => d.miss).length >= 2 ? CFG.capSecond : CFG.capFirst;
  const fix = miss && plan.me.afterMiss.n >= 6 ? clamp(learned(plan.me.afterMiss, 0), -0.06, 0.04) : 0;
  let q = snap(toTarget(lift, m * (1 - drop) * (1 + fix), p.r, p.left, plan.bw, miss ? 'down' : 'near'), miss ? null : { w: s.w }, b);
  const lo = roundTo((p.w + b) * (1 - lim) - b, lift.inc, 'down'), hi = plan.done[0].left >= 4 ? Math.max(p.w, roundTo((p.w + b) * (1 + CFG.capFirst) - b, lift.inc, 'down')) : Math.max(p.w, plan.done[0].w); // back-off sets don't pass the top set unless it was very easy
  if (q.w < lo || q.w > hi) q = { ...q, w: clamp(q.w, Math.max(b ? 0 : minOf(lift), lo), Math.max(b ? 0 : minOf(lift), hi)), r: p.r };
  plan.target = cap(q, plan);
  return { target: plan.target, rest: plan.rest, why: plan.target.w < p.w ? 'Lighter, based on the set you just did' : plan.target.w > p.w ? 'Heavier: that set moved well' : 'As planned' };
}

// ---- after the lift
function finish(lift, plan, ctx) {
  if (!plan.done || (!plan.done.length && !plan.pain)) return {};
  lift.lastDay = plan.day; if (plan.pain) return { pain: true }; lift.painDay = null;
  const note = {}, [lo] = lift.range, b = base(lift, plan.bw), top = plan.done[0];
  if (plan.mode === 'simple') { if (plan.done.every(d => !d.miss)) { const hi = lift.ex.load === 'seconds' ? 30 : lift.range[1]; lift.r = Math.min(hi, (lift.r || plan.planned[0].r) + 1); } return note; }
  if (plan.mode === 'find' || plan.mode === 'work') { const m = Math.max(...plan.done.map(d => d.max)); let w = roundTo(totalFor(m, lo, 2) - b, lift.inc, 'down'); if (plan.slow) w = Math.min(w, Math.max(...plan.done.map(d => d.w))); lift.w = capLoad(b ? w : Math.max(minOf(lift), w), plan); lift.r = lo; lift.misses = 0; lift.returnTo = null; return { found: lift.w }; }
  const heavy = plan.done.filter(d => d.mode === 'heavy');
  const recent = lift.hist.filter(h => h.counted).slice(-5).map(h => h.top.max), usual = recent.length >= 3 ? mean(recent) : null, me = plan.me;
  if (usual && !plan.restarted && !plan.light && !plan.penalized && !top.assumed) { const off = clamp(1 - top.max / usual, -0.1, 0.2); if (ctx.feel === 'rough') learn(me.rough, off); else if (ctx.feel === 'okay') learn(me.okay, off); else if (plan.order >= 3) learn(me.late, off); }
  const counted = ctx.feel !== 'rough' && !ctx.cutShort && !plan.restarted && !plan.penalized && !ctx.easier && !plan.light;
  lift.hist.push({ day: plan.day, counted, sets: heavy.map(d => d.max), top: { w: top.w, r: top.r, left: top.left, max: top.max } });
  const room = left => left >= CFG.topLeft - 1 || lift.ex.style !== 'main', ideal = roundTo(totalFor(top.max, lo, 2) - b, lift.inc, 'down');
  if (plan.restarted) { // come back fast when it was easy, never past the old weight in one go
    if (!top.miss) { const w = clamp(ideal, top.w, lift.returnTo || ideal); lift.w = Math.max(top.w, top.left >= 3 ? w : Math.min(w, top.w + lift.inc)); } else lift.w = top.w; lift.r = lo; if (lift.w >= (lift.returnTo || 0)) lift.returnTo = null; note.back = lift.w; return note; }
  if (lift.returnTo && !top.miss && top.w >= lift.w && ideal > lift.w) { lift.w = Math.min(ideal, lift.returnTo); lift.r = lo; if (lift.w >= lift.returnTo) lift.returnTo = null; note.up = true; return note; }
  if (ctx.feel === 'rough' || plan.penalized || ctx.easier || plan.light) return note;
  const shift = plan.planned[0].w < lift.w ? lift.w - plan.planned[0].w : 0; // planned lighter for a known reason: judge against the plan
  if (shift && top.w >= plan.planned[0].w) { if (top.r >= lo) { lift.misses = 0; lift.r = clamp(top.r + 1, lo, topOfRange(lift, plan.bw)); } return note; }
  if (top.w + b < (lift.w + b) * 0.975) { if (top.r + top.left < lo) lift.misses++; return note; } // lighter than planned proves nothing upward
  if (top.w > lift.w && top.r >= lo) { lift.w = Math.min(top.w, Math.max(lift.w, ideal)); lift.r = clamp(top.r, lo, topOfRange(lift, plan.bw)); lift.misses = 0; note.up = true; return note; }
  if (top.r >= lo && top.left >= 4) { const w = Math.min(Math.max(ideal, lift.w + lift.inc), Math.max(lift.w + lift.inc, roundTo((lift.w + b) * 1.1 - b, lift.inc, 'down'))); if (w > lift.w) { lift.w = w; lift.r = lo; lift.misses = 0; note.up = true; return note; } }
  const hi = topOfRange(lift, plan.bw);
  if (top.r >= hi && room(top.left)) { lift.w += lift.inc; lift.r = lo; lift.misses = 0; note.up = true; }
  else if (top.r + top.left < lo) { if (++lift.misses >= 2) { lift.w = Math.max(b ? 0 : minOf(lift), Math.min(lift.w - lift.inc, roundTo((lift.w + b) * (1 - CFG.missDrop) - b, lift.inc))); lift.r = lo; lift.misses = 0; note.down = true; } }
  else { lift.misses = 0; lift.r = clamp(top.r + (room(top.left) ? 1 : 0), lo, hi); }
  lift.w = capLoad(lift.w, plan); return note;
}
// his answer after logging pain
function afterPain(plan, lift, choice) {
  if (choice === 'stop' || choice === 'swap') { plan.over = true; return { end: true, swap: choice === 'swap' }; }
  if (choice === 'lighter' && !plan.over) { const b = base(lift, plan.bw), ease = t => (!(t.w > 0) ? t : { ...t, w: Math.max(b ? 0 : minOf(lift), roundTo((t.w + b) * 0.85 - b, lift.inc, 'down')) }); if (plan.mode !== 'find') { plan.planned = plan.planned.map((t, i) => (i < plan.i ? t : ease(t))); plan.target = plan.planned[plan.i]; } else plan.target = ease(plan.target); }
  return plan.over ? { end: true } : { target: plan.target };
}

// ---- stalled, improving, or can't tell yet
function normCdf(z) { const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2), p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return z > 0 ? 1 - p : p; }
function trend(xs, y) { const n = y.length, mx = mean(xs), my = mean(y); let a = 0, b = 0, r = 0; y.forEach((v, i) => { a += (xs[i] - mx) * (v - my); b += (xs[i] - mx) ** 2; }); const s = a / b; y.forEach((v, i) => { r += (v - my - s * (xs[i] - mx)) ** 2; }); return { slope: s / my, se: Math.max(1e-5, Math.sqrt(r / (n - 2) / b) / my) }; }
const session = (lift, h) => { const f = fadeOf(lift); return mean(h.sets.map((m, i) => m / Math.pow(1 - f, i))); }; // one current fade for all history
function pace(lifts, lift, since = -1) {
  const dev = {}; for (const l of lifts) { const y = l.hist.map(h => session(l, h)); l.hist.forEach((h, i) => { const near = y.slice(Math.max(0, i - 3), i + 4); (dev[h.day] = dev[h.day] || []).push([l, y[i] / mean(near)]); }); }
  const own = l => { const h = l.hist.filter(q => q.counted && q.day > since).slice(-CFG.stallWindow); return { x: h.map((_, i) => i), y: h.map(q => { const o = dev[q.day].filter(d => d[0] !== l).map(d => d[1]); return session(l, q) / (o.length ? 1 + (mean(o) - 1) * o.length / (o.length + 1) : 1); }) }; };
  const me = own(lift); if (me.y.length < CFG.stallMin) return null;
  const g = trend(me.x, me.y), others = lifts.filter(l => l !== lift).map(own).filter(o => o.y.length >= CFG.stallMin).map(o => trend(o.x, o.y).slope);
  const prior = others.length ? 0.5 * CFG.usualPace + 0.5 * mean(others) : CFG.usualPace, pv = CFG.paceSpread ** 2, iv = 1 / g.se ** 2, v = 1 / (iv + 1 / pv);
  return { pace: (g.slope * iv + prior / pv) * v, sd: Math.sqrt(v), n: me.y.length };
}
function status(lifts, lift, since = -1) { const p = pace(lifts, lift, since); if (!p) { const h = lift.hist.filter(q => q.counted && q.day > since).map(q => q.top.max); return h.length >= 8 && Math.max(...h.slice(-5)) <= Math.max(...h.slice(0, -5)) ? 'watch' : 'too early'; } const flat = normCdf((CFG.stallPace - p.pace) / p.sd); return flat >= CFG.stallSure ? 'stalled' : flat <= 1 - CFG.stallSure ? 'improving' : "can't tell yet"; }
// one plain sentence about what changed
function explain(n, lift) { return n.pain ? 'You logged pain, so the weight stays put.' : n.found ? `Starting weight found: ${n.found} lb.` : n.back ? `Working back: ${n.back} lb next time.` : n.up ? `Up to ${lift.w} lb next time.` : n.down ? `Down to ${lift.w} lb after two real misses.` : `Same weight, aim for ${lift.r || lift.range[0]} reps.`; }
module.exports = { newMe, roughCut, okayCut, lateCut, learned, seed, afterWarmup, explain, minOf, CFG, newLift, planLift, afterSet, finish, afterPain, status, pace, max1, totalFor, roundTo, fadeOf, topOfRange, mean, clamp };

};
D["coach"]=(module,exports,require)=>{'use strict';
// Week and day planning, recovery, and "what gives way to what".
const H = require('./health'), E = require('./engine');
const CFG = { warmup: 8, laterWarmup: 3, set: { main: 3.6, accessory: 2.4 }, perSession: 8, block: 3, tankHalfH: 30, tankNeeds: 25, maxHeavy: 3, maxUses: 3,
  targets: { // weekly hard sets to start from; indirect work counts half. `extra` grows them when he is recovering well.
    rebuild: { back: 11, chest: 10, shoulders: 6, sideDelts: 6, rearDelts: 6, biceps: 8, triceps: 7, quads: 8, hams: 6, core: 6, grip: 0 },
    build: { back: 9, chest: 9, shoulders: 6, sideDelts: 6, rearDelts: 5, biceps: 5, triceps: 6, quads: 8, hams: 6, core: 6, grip: 3 },
    hold: { back: 6, chest: 5, shoulders: 3, sideDelts: 3, rearDelts: 4, biceps: 3, triceps: 4, quads: 5, hams: 4, core: 6, grip: 3 },
    'climbing first': { back: 6, chest: 4, shoulders: 3, sideDelts: 3, rearDelts: 3, biceps: 2, triceps: 3, quads: 3, hams: 3, core: 6, grip: 3 } },
  physique: ['chest', 'back', 'shoulders', 'sideDelts', 'rearDelts', 'biceps', 'triceps', 'quads', 'hams'],
  floor: { back: 6 }, order: ['back', 'core', 'grip', 'chest', 'shoulders', 'sideDelts', 'rearDelts', 'quads', 'hams', 'biceps', 'triceps'] };
const KINDS = ['easy', 'moderate', 'limit']; // how hard it was, for bouldering and high wall alike
// anything unknown, finger-heavy or very large is treated as the hardest kind
const kindOf = c => !c ? null : (c.smallHolds || !KINDS.includes(c.effort || c.kind) || c.size >= 2) ? 'limit' : c.effort || c.kind;

// what may be trained on day d, given climbs on calendar days
function pullRule(d, climbs, fingersSore) {
  const on = k => climbs.filter(c => c.day === k).map(kindOf), hard = k => on(k).includes('limit');
  const week = new Set(climbs.filter(c => c.day > d - 7 && c.day <= d && kindOf(c) === 'limit').map(c => c.day)).size; // days, not entries
  if (fingersSore) return 'none';
  if (on(d).length) return on(d).every(k => k === 'easy') ? 'light' : 'none'; // lift comes before the climb
  if (hard(d - 1) || hard(d + 1) || week >= 4) return 'light';
  return 'heavy';
}
// heavy legs, grip and competition days: what stays clear of climbing
function clash(ex, d, climbs, comp) {
  const on = k => climbs.filter(c => c.day === k).map(kindOf);
  if (ex.leg >= 3 && (on(d + 1).includes('limit') || on(d).length)) return true; if (ex.grip >= 3 && (on(d + 1).length || on(d).length)) return true;
  if (comp != null && comp >= d) { if (comp - d <= 3 && (ex.leg >= 3 || ex.grip >= 3)) return true; if (comp - d <= 2 && ex.press && ex.style === 'main') return true; } return false;
}
const PUSH = ['chest', 'shoulders', 'triceps'], pushFull = (d, m, sets, climbs) => PUSH.includes(m) && climbs.some(c => c.day === d.day && kindOf(c) === 'limit') && d.items.filter(x => PUSH.includes(x.muscle)).reduce((a, x) => a + x.sets, 0) + sets > 6;
function options(muscle, day, ctx, catalog) {
  const rule = pullRule(day.day, ctx.climbs || [], day.fingersSore), climbToday = (ctx.climbs || []).some(c => c.day === day.day);
  const footUp = !(ctx.health && ctx.health.status === 'none');
  const vars = new Set(catalog.filter(e => e.variantOf).map(e => e.variantOf));
  return catalog.filter(ex => !(footUp ? vars.has(ex.id) : ex.variantOf)) // one version of each lift at a time
    .filter(ex => (!ex.swapOnly || ctx.swap) && ex.muscle === muscle && ex.needs.every(n => ctx.gym.has.includes(n)) )
    .map(ex => ({ ex, g: H.check(ex, ctx.health, { day: day.day, crutch: day.crutch, helper: day.helper }) })).filter(o => o.g.level !== 'avoid' || (ctx.added || []).includes(o.ex.id)).sort((a, b) => (a.g.level !== 'clear') - (b.g.level !== 'clear')).map(o => Object.assign(Object.create(o.ex), o.ex, { flag: o.g.level === 'clear' ? null : o.g.why }))
    .filter(ex => !(ex.grip && rule === 'none') && !(ex.grip >= 3 && rule !== 'heavy') && !(ex.muscle === 'biceps' && rule === 'none'))
    .filter(ex => !clash(ex, day.day, ctx.climbs || [], ctx.comp))
    .filter(ex => !(climbToday && (ex.trunk >= 2 || ex.leg >= 3 || ex.heavyPull)))
    .map(ex => ({ ex, flag: ex.flag, light: !!ex.heavyPull && rule === 'light' }));
}
// Builds the week. One source for set counts: whatever this returns is what the lift plan uses.
function planWeek({ days, climbs = [], health, gym, mode = 'build', easier = false, extra = 0, slipping = [], added = [], comp = null, homeBoard = false, before = {} }, catalog) {
  if (comp != null) climbs = [...climbs, { day: comp, effort: 'limit' }];
  if (!CFG.targets[mode]) throw new Error('unknown mode ' + mode);
  const ctx = { climbs, health, gym, added, comp }, seeded = days.some(d => d.seed), out = days.map(({ seed, ...d }) => ({ ...d, items: (seed || []).map(x => ({ ...x })), time: CFG.warmup })), done = { ...before }, notes = [], T = CFG.targets[mode], credit = (m, n) => { done[m] = (done[m] || 0) + n; };
  const sets = easier ? 2 : CFG.block, grow = m => (['build', 'rebuild'].includes(mode) && CFG.physique.includes(m) ? 1 + E.clamp(extra, 0, 0.4) : 1), goal = m => (m === 'grip' && homeBoard ? 0 : T[m] || 0) * (easier ? 0.5 : grow(m)) + (!easier && slipping.includes(m) ? 3 : 0);
  const isHeavy = x => x.style === 'main' && !x.light, nextClimb = d => climbs.some(c => c.day === d.day + 1);
  const factor = d => d.feel === 'rough' ? 0.7 : 1;
  const place = (m, minGap) => {
    const cand = [];
    out.forEach((d, i) => { const n = d.items.filter(x => x.muscle === m).reduce((a, x) => a + x.sets, 0); if (n + sets > CFG.perSession || pushFull(d, m, sets, climbs)) return;
      if (minGap && out.some(o => o !== d && Math.abs(o.day - d.day) === 1 && o.items.some(x => x.muscle === m))) return;
      for (const o of options(m, d, ctx, catalog)) { if (d.items.some(x => x.id === o.ex.id)) continue; const isMain = o.ex.style === 'main', t = sets * CFG.set[o.ex.style] + (isMain && d.items.some(x => x.style === 'main') ? CFG.laterWarmup : 0);
        if (isMain && !o.light && d.items.filter(isHeavy).length >= CFG.maxHeavy) continue; if (o.ex.leg >= 3 && d.items.some(x => x.leg >= 3)) continue; if (d.time + t > d.minutes * factor(d)) continue;
        const used = out.reduce((a, q) => a + q.items.filter(x => x.id === o.ex.id).length, 0), moves = out.reduce((a, q) => a + q.items.filter(x => x.muscle === m && x.move === o.ex.move).length, 0), all = out.reduce((a, q) => a + q.items.filter(x => x.muscle === m).length, 0);
        if (used >= CFG.maxUses) continue; const next = out.some(q => Math.abs(q.day - d.day) === 1 && q.items.some(x => x.id === o.ex.id)) ? 1 : 0;
        const row = m === 'back' && o.ex.move === 'row' && all > moves * 2 ? 1 : 0;
        cand.push({ d, o, t, score: (o.ex.compound ? 3 : 0) - (o.flag ? 1.5 : 0) - (o.light ? 1.5 : 0) - n * 0.8 - used * 0.7 - next * 1.5 - (o.ex.leg >= 3 && nextClimb(d) ? 1.5 : 0) - moves * 0.3 + row + (1 - d.time / d.minutes) * 2 + (o.ex.variantOf ? 0.1 : 0) + (o.ex.id === 'edgeHangs' || o.ex.id === 'blockLift' ? 0.6 : 0) }); } });
    cand.sort((a, b) => b.score - a.score); const c = cand[0]; if (!c) return false;
    c.d.items.push({ id: c.o.ex.id, muscle: m, move: c.o.ex.move, sets, light: c.o.light, style: c.o.ex.style, compound: c.o.ex.compound, grip: c.o.ex.grip, leg: c.o.ex.leg, flag: c.o.flag }); c.d.time += c.t; credit(m, sets); (c.o.ex.half || []).forEach(h => credit(h, sets / 2)); return true;
  };
  for (const d of out) if (d.items.length) { d.time = CFG.warmup + d.items.reduce((a, y) => a + y.sets * CFG.set[y.style], 0) + CFG.laterWarmup * Math.max(0, d.items.filter(y => y.style === 'main').length - 1); for (const x of d.items) { credit(x.muscle, x.sets); (catalog.find(e => e.id === x.id).half || []).forEach(h => credit(h, x.sets / 2)); } }
  for (let round = 0; round < 6; round++) for (const m of CFG.order) if ((done[m] || 0) < goal(m) - 0.9) place(m, true) || place(m, false);
  // even out: no day with one or two lifts while another is full
  const legal = (d, x) => { const o = options(x.muscle, d, ctx, catalog).find(q => q.ex.id === x.id); if (!o || pushFull(d, x.muscle, x.sets, climbs) || d.items.some(y => y.id === x.id || (x.leg >= 3 && y.leg >= 3))) return null; const t = x.sets * CFG.set[x.style] + (x.style === 'main' && d.items.some(y => y.style === 'main') ? CFG.laterWarmup : 0); if (d.time + t > d.minutes * factor(d) || d.items.filter(y => y.muscle === x.muscle).reduce((a, y) => a + y.sets, 0) + x.sets > CFG.perSession) return null; if (x.style === 'main' && !o.light && d.items.filter(isHeavy).length >= CFG.maxHeavy) return null; if (out.some(q => Math.abs(q.day - d.day) === 1 && q.items.some(y => y.id === x.id && y !== x))) return null; return { t, light: o.light, flag: o.flag }; };
  const total = d => CFG.warmup + d.items.reduce((a, y) => a + y.sets * CFG.set[y.style], 0) + CFG.laterWarmup * Math.max(0, d.items.filter(y => y.style === 'main').length - 1);
  if (!seeded) for (let k = 0; k < 30; k++) { const thin = out.filter(d => d.items.length < 5).sort((a, b) => a.items.length - b.items.length); let moved = false; for (const d of thin) { for (const from of out.filter(q => q.items.length > d.items.length + 1).sort((a, b) => b.items.length - a.items.length)) { const x = from.items.slice().reverse().find(y => legal(d, y)); if (!x) continue; const l = legal(d, x); from.items.splice(from.items.indexOf(x), 1); d.items.push({ ...x, light: l.light, flag: l.flag }); from.time = total(from); d.time = total(d); moved = true; break; } if (moved) break; } if (!moved) break; }
  // the same main lift: two hard days a week at most, never on neighbouring days
  const byId = {}; for (const d of out) for (const x of d.items) if (x.style === 'main') (byId[x.id] = byId[x.id] || []).push({ d, x });
  for (const l of Object.values(byId)) { let last = -9, n = 0; for (const { d, x } of l.sort((a, b) => a.d.day - b.d.day)) { if (x.light) continue; if (d.day - last === 1) x.light = true; else if (n >= 2) x.medium = true; else { n++; last = d.day; } } }
  for (const d of out) { d.items.sort((a, b) => (b.compound - a.compound) || (a.grip >= 3) - (b.grip >= 3)); d.time = Math.round(d.time); }
  for (const m of CFG.order) { const g = goal(m), h = done[m] || 0; if (!g || h >= g * 0.6) continue; const any = catalog.filter(e => e.muscle === m), here = any.filter(e => e.needs.every(n => gym.has.includes(n)));
    const cleared = e => out.some(d => H.check(e, health, { day: d.day }).level !== 'avoid');
    notes.push(m === 'grip' && climbs.length >= 2 ? 'grip: climbing covers it this week' : !here.length ? `${m}: this gym has nothing for it` : !here.some(cleared) ? `${m}: you marked everything here as not yet` : `${m}: ${h} of ${Math.round(g)} sets fit this week`); }
  if ((done.back || 0) < CFG.floor.back && !easier) notes.push('Back is under its weekly minimum. Move a climb or add a short lift on a rest day.');
  return { days: out, sets: done, notes };
}
// the alternative button: same movement first, exercises on his OK list first
function swaps(id, day, ctx, catalog, taken = [], chosen = {}) { // chosen: how often he picked each swap before
  const ex = catalog.find(c => c.id === id); if (!ex) return { unknown: id, list: [] };
  return { list: options(ex.muscle, day, { ...ctx, swap: true }, catalog).map(o => o.ex).filter(c => c.id !== id && !taken.includes(c.id)).map(c => ({ c, s: (c.move === ex.move ? 4 : 0) + (c.purpose === ex.purpose ? 2 : 0) + (c.compound === ex.compound ? 1 : 0) - (c.flag ? 1 : 0) + Math.min(2.5, (chosen[c.id] || 0) * 0.5) })).sort((a, b) => b.s - a.s || (a.c.id < b.c.id ? -1 : 1)).map(o => o.c.id) };
}
// short on time today: spare physique accessories go first, climbing weak links last
function trim(items, minutes) {
  const keep = items.map(x => ({ ...x })), t = () => CFG.warmup + keep.reduce((a, x) => a + x.sets * CFG.set[x.style], 0) * (minutes < 75 ? 0.85 : 1), rank = x => x.compound ? 3 : ['core', 'grip'].includes(x.muscle) ? 2 : 1, cut = [];
  while (keep.length > 1 && t() > minutes) { const low = Math.min(...keep.map(rank)); let i = keep.length - 1; while (rank(keep[i]) !== low) i--; cut.push(keep.splice(i, 1)[0].id); }
  while (t() > minutes && keep[0].sets > 1) keep[0].sets--; return { items: keep, cut, minutes: Math.round(t()) };
}
// "okay" trims one accessory; "rough" trims a third of them (the lift plan itself goes 5% lighter with one fewer main set)
function byFeel(items, feel) { const acc = items.filter(x => !x.compound && !['core', 'grip'].includes(x.muscle)); const n = feel === 'rough' ? Math.ceil(acc.length / 3) : feel === 'okay' ? Math.min(1, acc.length) : 0; const drop = new Set(acc.slice(acc.length - n)); return items.filter(x => !drop.has(x)); }

// ---- recovery tank for pulling. Acts only on MORE fatigue than usual, and only if it has clearly predicted better.
function newTank() { return { c: { limit: 0.06, moderate: 0.03, easy: 0.01 }, P: { limit: 0.0016, moderate: 0.0009, easy: 0.0004 }, lvl: null, simple: null, edge: [], pens: [] }; }
function load(climbs, t) { const f = { limit: 0, moderate: 0, easy: 0 }; for (const x of climbs) if (Number.isFinite(x.t) && x.t <= t) f[kindOf(x)] += Math.pow(0.5, (t - x.t) * 24 / CFG.tankHalfH); return f; }
const pen = (k, f) => Math.min(0.3, Object.keys(f).reduce((a, q) => a + k.c[q] * f[q], 0));
function gate(k) { const e = k.edge.slice(-40); if (e.length < CFG.tankNeeds) return false; const m = E.mean(e), sd = Math.sqrt(E.mean(e.map(x => (x - m) ** 2)) * e.length / (e.length - 1)); return m > 2.6 * sd / Math.sqrt(e.length); }
function tankPenalty(k, climbs, t) { if (!gate(k)) return 0; return Math.max(0, pen(k, load(climbs, t)) - E.mean(k.pens.slice(-12))); }
function tankLearn(k, climbs, t, max) {
  if (!Number.isFinite(max)) return; const f = load(climbs, t), p = pen(k, f); k.pens.push(p); if (k.lvl == null) { k.lvl = max / (1 - p); k.simple = max; return; }
  k.edge.push(Math.abs(k.simple / max - 1) - Math.abs(k.lvl * (1 - p) / max - 1));
  const y = 1 - max / k.lvl - p; let V = 0.0009; for (const q in f) V += f[q] ** 2 * k.P[q]; for (const q in f) { const K = k.P[q] * f[q] / V; k.c[q] = E.clamp(k.c[q] + K * y, 0, 0.3); k.P[q] = k.P[q] * (1 - K * f[q]) + 1e-7; }
  k.lvl += 0.25 * (max / (1 - pen(k, f)) - k.lvl); k.simple += 0.25 * (max - k.simple);
}
// ---- slower judgements: each can say "can't tell yet"
const sdOf = a => { const m = E.mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)); };
function liftingVsClimbing(lift, free) { if (lift.length < 4 || free.length < 4) return "can't tell yet"; const gap = E.mean(free) - E.mean(lift), se = Math.max(0.05, Math.sqrt(sdOf(lift) ** 2 / lift.length + sdOf(free) ** 2 / free.length)), n = Math.min(lift.length, free.length), k = n < 6 ? 2.8 : n < 12 ? 2.3 : 2; return gap >= 0.3 && gap > k * se ? 'hurting' : gap >= 0.3 && gap > se ? 'watch' : 'fine'; }
// tape: tapings per site, oldest first. Waist and hips are about leanness, so they never count as lost muscle.
const NOT_MUSCLE = ['waist', 'hips'], SITE = { chest: 'chest', shoulders: 'sideDelts', armL: 'biceps', armR: 'biceps', arm: 'biceps', thigh: 'quads', thighL: 'quads', thighR: 'quads' };
const siteChange = a => { const w = a.slice(-8); return E.mean(w.slice(-2)) - E.mean(w.slice(0, 2)); };
function physiqueReport(tape, strength) {
  const all = Object.entries(tape || {}).filter(([, a]) => a.length >= 4), sites = all.filter(([k]) => !NOT_MUSCLE.includes(k));
  if (sites.length < 2 || (strength || []).length < 8) return { verdict: 'unknown', muscles: [] };
  const lost = sites.filter(([, a]) => siteChange(a) <= -0.3), big = sites.some(([, a]) => siteChange(a) <= -0.6), now = E.mean(strength.slice(-4)), was = E.mean(strength.slice(0, -4).slice(-8));
  const waist = all.find(([k]) => k === 'waist'), bad = lost.length >= 2 || big || now < was * 0.95;
  return { verdict: bad ? 'slipping' : 'holding', muscles: bad ? [...new Set(lost.map(([k]) => SITE[k]).filter(Boolean))] : [], waist: waist ? +siteChange(waist[1]).toFixed(2) : null };
}
const physique = (tape, strength) => physiqueReport(tape, strength).verdict;
// climbing wins. A slipping physique gets sets back only while climbing is fine.
function mode({ climbing, body, compDays, elite, injured }) {
  const comp = compDays >= 0 && compDays <= 14; if (injured && climbing !== 'hurting' && !comp) return 'rebuild';
  if (elite === true) return body === 'slipping' && climbing !== 'hurting' && !comp ? 'hold' : 'climbing first';
  return climbing === 'hurting' || comp ? 'hold' : 'build';
}
const addBack = ({ climbing, body, muscles = [] }) => (body === 'slipping' && climbing !== 'hurting' && climbing !== 'watch' ? muscles : []);
// weekly sets creep up only after good weeks, and come back down after bad ones
function nextExtra(extra, { feels = [], climbing, missedSets = 0 }) { const rough = feels.filter(f => f === 'rough').length; if (climbing === 'hurting' || (feels.length && rough > feels.length / 3) || missedSets > 0.25) return Math.max(0, +(extra - 0.1).toFixed(2)); if (climbing === 'watch' || rough || feels.length < 3) return extra; return Math.min(0.4, +(extra + 0.05).toFixed(2)); }

// ---- one side goal at a time, only in spare minutes. goal: { name, steps: [{ ex, target }], step, passes }
function sideGoalToday(goal, day, ctx, catalog, { climbing, feel, spare }) {
  if (!goal || goal.step >= goal.steps.length) return { skip: 'done' }; if (climbing === 'hurting' || climbing === 'watch') return { skip: 'climbing comes first' }; if (feel === 'rough') return { skip: 'rough day' }; if (!(spare >= 12)) return { skip: 'no spare time' };
  const s = goal.steps[goal.step], ex = catalog.find(e => e.id === s.ex); if (!ex) return { skip: 'unknown exercise' }; const g = H.check(ex, ctx.health, { day: day.day, crutch: day.crutch, helper: day.helper }); if (g.level === 'avoid') return { skip: g.why };
  if (ex.grip && pullRule(day.day, ctx.climbs || [], day.fingersSore) !== 'heavy') return { skip: 'too close to climbing' }; if (!ex.needs.every(n => ctx.gym.has.includes(n))) return { skip: 'not at this gym' };
  return { step: s, sets: 3, conditions: g.conditions, flag: g.why };
}
function sideGoalLog(goal, best) { const s = goal.steps[goal.step]; goal.passes = best >= s.target ? (goal.passes || 0) + 1 : 0; if (goal.passes >= 2) { goal.step++; goal.passes = 0; } return goal; }
const tankStatus = k => (gate(k) ? 'active' : k.edge.length < CFG.tankNeeds ? `still learning, ${k.edge.length} of ${CFG.tankNeeds}` : 'no clear pattern yet');
// turns a planned item into what the lift engine needs
const liftCtx = (item, i, day, more) => ({ ...more, day: day.day, crutch: day.crutch, helper: day.helper, feel: day.feel, sets: item.sets, light: !!item.light, medium: !!item.medium, order: i + 1 });
function easierWeek({ stalledLifts = 0, feels = [], compDays, sinceEasier }) { if (compDays >= 0 && compDays <= 7) return 'competition coming up'; if (sinceEasier != null && sinceEasier < 28) return null; if (stalledLifts >= 2) return 'several lifts stalled'; if (feels.length >= 5 && feels.filter(f => f === 'rough').length > feels.length / 2) return 'two rough weeks'; return null; }
// tries the smallest change first, then prefers whatever has actually worked for him. tried: { action: { n, ok } }
const ACTIONS = ['add a set', 'change rep range', 'swap at the end of the block'];
function stallAdvice({ stalled = [], sleepLow, proteinMissed, climbingUp, last, tried = {} }) {
  if (!stalled.length) return null; if (sleepLow || proteinMissed || climbingUp) return 'fix recovery first'; if (stalled.length >= 2) return 'suggest an easier week';
  const rate = a => { const t = tried[a] || { n: 0, ok: 0 }; return (t.ok + 1) / (t.n + 2) - ACTIONS.indexOf(a) * 0.01; };
  return ACTIONS.filter(a => a !== last).sort((a, b) => rate(b) - rate(a))[0];
}
function adviceResult(tried, action, worked) { const t = tried[action] = tried[action] || { n: 0, ok: 0 }; t.n++; if (worked) t.ok++; return tried; }
module.exports = { CFG, kindOf, pullRule, options, planWeek, swaps, trim, byFeel, newTank, tankPenalty, tankLearn, tankStatus, gate, liftingVsClimbing, physique, physiqueReport, mode, addBack, nextExtra, sideGoalToday, sideGoalLog, liftCtx, easierWeek, stallAdvice, adviceResult };

};
D["catalog"]=(module,exports,require)=>{'use strict';
// Every exercise must state posture, foot load, landing risk and joints, or the safety gate refuses it.
const x = (id, muscle, move, o) => ({ id, muscle, move, purpose: 'size', style: 'accessory', compound: false, posture: 'seated', foot: 'none', landing: false, joints: [], needs: [], upper: true, press: false, carry: false, half: [], load: 'external', inc: 5, family: null, min: null, grip: 0, trunk: 0, leg: 0, ...o, family: o.family || move, min: o.min != null ? o.min : (o.needs || []).includes('barbell') ? 45 : 5, perHand: (o.needs || []).includes('dumbbells') });
const S = ['shoulder', 'elbow', 'wrist'], P = ['shoulder', 'elbow', 'wrist', 'fingers'];
module.exports = [
  x('bench', 'chest', 'press', { style: 'main', compound: true, posture: 'lying', joints: S, needs: ['bench', 'barbell'], press: true, half: ['triceps', 'frontDelts'] }),
  x('benchFeetUp', 'chest', 'press', { style: 'main', compound: true, posture: 'lying', joints: S, needs: ['bench', 'barbell', 'rack'], press: true, half: ['triceps', 'frontDelts'], variantOf: 'bench', note: 'Use safety arms or a spotter' }),
  x('dbBench', 'chest', 'press', { style: 'main', compound: true, posture: 'lying', joints: S, needs: ['bench', 'dumbbells'], carry: true, press: true, half: ['triceps', 'frontDelts'] }),
  x('inclineDb', 'chest', 'incline', { style: 'main', compound: true, joints: S, needs: ['bench', 'dumbbells'], carry: true, press: true, half: ['triceps', 'frontDelts'] }),
  x('machinePress', 'chest', 'press', { style: 'main', compound: true, joints: S, needs: ['machines'], press: true, half: ['triceps', 'frontDelts'] }),
  x('seatedDbPress', 'shoulders', 'ohp', { style: 'main', compound: true, joints: S, needs: ['bench', 'dumbbells'], carry: true, press: true, half: ['triceps'] }),
  x('standingPress', 'shoulders', 'ohp', { style: 'main', compound: true, posture: 'standing', foot: 'load', joints: S, needs: ['barbell'], press: true, half: ['triceps'] }),
  x('lateralSeated', 'sideDelts', 'raise', { joints: ['shoulder', 'elbow'], needs: ['dumbbells'], carry: true }),
  x('rearDeltSupported', 'rearDelts', 'raise', { posture: 'lying', joints: ['shoulder', 'elbow'], needs: ['bench', 'dumbbells'], carry: true }),
  x('weightedPullup', 'back', 'vpull', { min: 0, purpose: 'strength', style: 'main', compound: true, posture: 'hanging', landing: true, joints: P, needs: ['bar'], half: ['biceps'], load: 'added', grip: 2, heavyPull: true }),
  x('pulldown', 'back', 'vpull', { purpose: 'strength', style: 'main', compound: true, joints: P, needs: ['cable'], half: ['biceps'], grip: 2, heavyPull: true }),
  x('chestSupportedRow', 'back', 'row', { purpose: 'strength', style: 'main', compound: true, posture: 'lying', joints: P, needs: ['bench', 'dumbbells'], carry: true, half: ['biceps', 'rearDelts'], grip: 2, heavyPull: true }),
  x('chestSupportedRowWide', 'back', 'rowWide', { purpose: 'size', style: 'main', compound: true, posture: 'lying', joints: P, needs: ['bench', 'dumbbells'], carry: true, half: ['rearDelts', 'biceps'], grip: 2, heavyPull: true, family: 'row' }),
  x('bentRow', 'back', 'row', { purpose: 'strength', style: 'main', compound: true, posture: 'standing', foot: 'load', joints: [...P, 'back'], needs: ['barbell'], half: ['biceps', 'rearDelts'], grip: 2, trunk: 2, heavyPull: true }),
  x('curlSeated', 'biceps', 'curl', { joints: ['elbow', 'wrist', 'fingers'], needs: ['dumbbells'], carry: true, grip: 1 }),
  x('tricepsLying', 'triceps', 'ext', { posture: 'lying', joints: ['elbow', 'wrist'], needs: ['bench', 'dumbbells'], carry: true }),
  x('pushdown', 'triceps', 'ext', { posture: 'standing', foot: 'load', joints: ['elbow', 'wrist'], needs: ['cable'] }),
  x('legExt', 'quads', 'knee', { upper: false, joints: ['knee'], needs: ['legExtMachine'], inc: 10, leg: 1 }),
  x('legCurl', 'hams', 'curl', { upper: false, joints: ['knee'], needs: ['legCurlMachine'], inc: 10, leg: 1 }),
  x('squat', 'quads', 'squat', { style: 'main', compound: true, upper: false, posture: 'standing', foot: 'load', joints: ['knee', 'hip', 'back'], needs: ['rack', 'barbell'], half: ['glutes'], leg: 3, trunk: 2 }),
  x('boxSquatBw', 'quads', 'squat', { upper: false, posture: 'standing', foot: 'load', joints: ['knee', 'hip'], load: 'bodyweight', leg: 1 }),
  x('deadlift', 'hams', 'hinge', { purpose: 'strength', style: 'main', compound: true, upper: false, posture: 'standing', foot: 'load', joints: ['back', 'hip', 'fingers'], needs: ['barbell'], half: ['glutes', 'back'], leg: 3, trunk: 3, grip: 3, heavyPull: true }),
  x('legPress', 'quads', 'press', { style: 'main', compound: true, upper: false, foot: 'load', joints: ['knee', 'hip'], needs: ['legPressMachine'], half: ['glutes'], leg: 3 }),
  x('hipThrust', 'hams', 'hinge', { upper: false, posture: 'lying', foot: 'load', joints: ['hip'], needs: ['bench', 'barbell'], half: ['glutes'], leg: 1 }),
  x('calfRaise', 'calves', 'calf', { upper: false, posture: 'standing', foot: 'load', joints: ['ankle'], load: 'bodyweight', leg: 1 }),
  x('hangingRaise', 'core', 'flex', { purpose: 'strength', posture: 'hanging', landing: true, joints: ['shoulder', 'fingers', 'hip'], needs: ['bar'], load: 'bodyweight', grip: 2, trunk: 2 }),
  x('deadBug', 'core', 'stab', { purpose: 'strength', upper: false, posture: 'floor', joints: ['hip'], load: 'bodyweight', trunk: 1 }),
  x('plankSide', 'core', 'stab', { purpose: 'strength', upper: false, posture: 'floor', foot: 'load', joints: ['shoulder'], load: 'seconds', trunk: 1 }),
  x('hangs', 'grip', 'hang', { purpose: 'strength', posture: 'hanging', landing: true, joints: ['fingers', 'elbow', 'shoulder'], needs: ['bar'], load: 'seconds', grip: 3 }),
  x('edgeHangs', 'grip', 'hang', { purpose: 'strength', posture: 'hanging', landing: true, joints: ['fingers', 'elbow', 'shoulder'], needs: ['hangboard'], load: 'seconds', grip: 3 }),
  x('blockLift', 'grip', 'edge', { purpose: 'strength', posture: 'standing', foot: 'load', joints: ['fingers', 'elbow', 'wrist'], needs: ['liftingEdge'], grip: 3 }),
  x('hollowHold', 'core', 'stab', { purpose: 'strength', upper: false, posture: 'floor', joints: ['hip', 'back'], load: 'seconds', trunk: 1 }),
  // only offered as alternatives, never planned
  x('seatedBbPress', 'shoulders', 'ohp', { style: 'main', compound: true, joints: S, needs: ['bench', 'barbell', 'rack'], press: true, half: ['triceps'], swapOnly: true, note: 'Use safety arms or a spotter' }),
  x('arnoldSeated', 'shoulders', 'ohp', { style: 'main', compound: true, joints: S, needs: ['bench', 'dumbbells'], carry: true, press: true, half: ['triceps'], swapOnly: true }),
  x('flyDb', 'chest', 'fly', { posture: 'lying', joints: S, needs: ['bench', 'dumbbells'], carry: true, press: true, swapOnly: true }),
  x('lateralLying', 'sideDelts', 'raise', { posture: 'lying', joints: ['shoulder', 'elbow'], needs: ['bench', 'dumbbells'], carry: true, swapOnly: true }),
  x('rearDeltSeated', 'rearDelts', 'raise', { joints: ['shoulder', 'elbow', 'back'], needs: ['bench', 'dumbbells'], carry: true, swapOnly: true }),
  x('hammerSeated', 'biceps', 'curl', { joints: ['elbow', 'wrist', 'fingers'], needs: ['dumbbells'], carry: true, grip: 1, swapOnly: true }),
  x('curlIncline', 'biceps', 'curl', { joints: ['elbow', 'wrist', 'fingers', 'shoulder'], needs: ['bench', 'dumbbells'], carry: true, grip: 1, swapOnly: true }),
  x('tricepsOverhead', 'triceps', 'ext', { joints: ['elbow', 'wrist', 'shoulder'], needs: ['bench', 'dumbbells'], carry: true, swapOnly: true }),
  x('closeGripBench', 'triceps', 'press', { style: 'main', compound: true, posture: 'lying', joints: S, needs: ['bench', 'barbell', 'rack'], press: true, half: ['chest'], swapOnly: true, note: 'Use safety arms or a spotter' }),
  x('curlEz', 'biceps', 'curl', { posture: 'standing', foot: 'load', joints: ['elbow', 'wrist', 'fingers'], needs: ['ezBar'], grip: 1, min: 15, swapOnly: true }),
  x('curlEzSeated', 'biceps', 'curl', { joints: ['elbow', 'wrist', 'fingers'], needs: ['ezBar', 'bench'], grip: 1, min: 15, swapOnly: true }),
  x('tricepsEz', 'triceps', 'ext', { posture: 'lying', joints: ['elbow', 'wrist'], needs: ['ezBar', 'bench'], min: 15, swapOnly: true }),
  // climbing goes through the same gate, each type on its own
  ...[['climbTopRopeEasy', 0], ['climbAutoBelay', 1], ['climbLead', 1], ['climbLeadFalls', 1], ['climbBoulderDownclimb', 0], ['climbBoulderFalls', 1]].map(([id, l]) =>
    x(id, 'climbing', 'climb', { upper: false, posture: 'wall', foot: 'load', landing: !!l, joints: ['fingers', 'elbow', 'shoulder'], load: 'climb' })),
];

};
D["climb"]=(module,exports,require)=>{'use strict';
// Climbing: goals, session score, finger and body recovery, home finger work, and the way back after a layoff.
// A session: { day, t, gym, style, effort, sore, small, minutes, afterLift, climbs: [{ id, grade, res: 'flash'|'sent'|'fell', tries }] }
const H = require('./health'), E = require('./engine'), C = require('./coach');
const STYLES = { boulder: 'Bouldering', toprope: 'Top rope', auto: 'Auto belay', lead: 'Lead' }, disc = s => (s === 'boulder' ? 'boulder' : 'wall');
const POINTS = { limit: 4, moderate: 2, easy: 1 }, when = c => (Number.isFinite(c.t) ? c.t : c.day + 19 / 24), half = (dt, h = 1) => (dt < 0 ? 0 : Math.pow(0.5, dt / h));
// "V6-7" and "5.11a/b" read as the lower grade. Anything unreadable is refused, never guessed.
function num(g) {
  g = String(g == null ? '' : g).trim(); let m = /^V(B|\d{1,2})([+-]?)(?:-V?\d{1,2})?$/i.exec(g); if (m) return m[1].toUpperCase() === 'B' ? -1 : +m[1] + (m[2] === '+' ? 0.3 : 0);
  m = /^5\.(\d{1,2})(?:([a-d])(?:\/[a-d])?|(\+)|(-))?$/i.exec(g); return m ? +m[1] + (m[2] ? { a: 0, b: 0.25, c: 0.5, d: 0.75 }[m[2].toLowerCase()] : m[3] ? 0.5 : 0) : null;
}
const isV = g => /^V/i.test(String(g)), validGoal = g => num(g.grade) != null && ['consistent', 'project', 'peak'].includes(g.type) && (isV(g.grade) ? g.style === 'boulder' : ['toprope', 'auto', 'lead'].includes(g.style));
const flat = log => log.flatMap(s => (s.climbs || []).map(c => ({ ...c, day: s.day, style: s.style, gym: s.gym, n: num(c.grade) }))).filter(c => c.n != null);
function byClimb(list) { const m = {}; for (const c of list) { const k = c.id || Symbol(); (m[k] = m[k] || { n: c.n, days: new Set(), tries: 0, sent: null }).days.add(c.day); const q = m[k]; if (q.sent == null) { q.tries += c.tries || (c.res === 'flash' ? 1 : 2); if (c.res !== 'fell') q.sent = c.day; } } return Reflect.ownKeys(m).map(k => m[k]); }
// consistent: 4 different climbs over 3 days in six weeks, each within 10 tries, 75% of those tried. project: 2 different sends. peak: one send
function goalStatus(goal, log, today, homeGym) {
  if (!validGoal(goal)) return { ...goal, bad: true, done: false }; const n = num(goal.grade), mine = flat(log).filter(c => c.style === goal.style && c.day <= today), known = mine.filter(c => !homeGym || !c.gym || c.gym === homeGym), away = mine.length - known.length;
  const all = byClimb(known);
  if (goal.type === 'consistent') { const six = byClimb(known.filter(c => c.day > today - 42)), got = six.filter(c => c.n >= n && c.sent != null && c.tries <= 10), at = six.filter(c => c.n >= n && c.n < n + 1), rate = at.length ? at.filter(c => c.sent != null && c.tries <= 10).length / at.length : 1, days = new Set(got.map(c => c.sent)).size; return { ...goal, have: Math.min(4, got.length), need: 4, days, rate, away, done: got.length >= 4 && days >= 3 && rate >= 0.75 }; }
  const sent = all.filter(c => c.n >= n && c.sent != null).length, need = goal.type === 'project' ? 2 : 1, work = all.some(c => c.n >= n && c.n <= n + 1 && c.sent == null && c.days.size >= 2); return { ...goal, have: Math.min(sent, need), need, working: work, away, done: sent >= need };
}
// which one to pick for a flexible climb. Quiet until there is enough, and during the way back
function balance(log, today, { allowed = Object.keys(STYLES), returning = false, focus = null } = {}) {
  const s = log.filter(c => c.day <= today && c.day > today - 28 && c.effort !== 'easy'), b = s.filter(c => c.style === 'boulder').length, w = s.length - b; if (returning || focus || s.length < 6) return { boulder: b, wall: w, suggest: null };
  const want = b / s.length < 0.35 ? 'boulder' : w / s.length < 0.35 ? 'wall' : null; return { boulder: b, wall: w, suggest: want && allowed.some(x => disc(x) === want) ? want : null };
}
// how good was the session, against his own last six weeks in that style. 0 = usual. A number grade on a rope counts about double a V grade
function level(log, style, day) { const g = flat(log).filter(c => c.style === style && c.day < day && c.day >= day - 42 && c.res !== 'fell').map(c => c.n).sort((a, b) => b - a).slice(0, 5); return g.length >= 3 ? E.mean(g) : null; }
function score(s, log) { const L = level(log, s.style, s.day), c = (s.climbs || []).map(x => ({ n: num(x.grade), res: x.res })).filter(x => x.n != null).sort((a, b) => b.n - a.n).slice(0, 3); if (L == null || !c.length) return null; const k = s.style === 'boulder' ? 1 : 2; return E.mean(c.map(x => (x.n - L) * k + { flash: 0.5, sent: 0, fell: -0.75 }[x.res])); }
// is lifting hurting climbing? Only like with like: same style and effort, two days clear of the last hard climb
function liftingEffect(log, today) {
  const g = {}; for (const s of log) { if (s.day > today || s.day <= today - 84) continue; if (log.some(o => o !== s && o.effort === 'limit' && o.day < s.day && s.day - o.day < 2)) continue; const v = score(s, log); if (v == null) continue; const k = s.style + s.effort; g[k] = g[k] || { lift: [], free: [] }; g[k][s.afterLift ? 'lift' : 'free'].push(v); }
  const lift = [], free = []; for (const q of Object.values(g)) { if (!q.lift.length || !q.free.length) continue; const m = E.mean(q.free); lift.push(...q.lift.map(v => v - m)); free.push(...q.free.map(v => v - m)); }
  const r = C.liftingVsClimbing(lift, free), n = Math.min(lift.length, free.length); return { verdict: r === 'fine' && n < 8 ? 'no sign of harm yet' : r, lift: lift.length, free: free.length };
}
// ---- recovery budgets: points that halve every 24 hours
function fingerLoad(log, holds, t) { return log.reduce((a, c) => a + (when(c) > t ? 0 : ((POINTS[C.kindOf(c)] || 4) + (c.small ? 1 : 0)) * (c.minutes > 150 ? 1.5 : 1) * half(t - when(c))), 0) + (holds || []).reduce((a, h) => a + (h.t > t ? 0 : 0.6 * h.sets * (h.hard ? 1 : 0.4) * half(t - h.t)), 0); }
const fingers = (log, holds, t, sore) => { const v = fingerLoad(log, holds, t); return { load: +v.toFixed(2), state: sore || v >= 2 ? 'rest' : v >= 1.2 ? 'light' : 'ready' }; };
const setPoints = i => (i.leg >= 3 ? 1 : i.compound ? 0.6 : 0.25) * (i.light ? 0.7 : 1);
function bodyLoad(log, lifts, t) { return log.reduce((a, c) => a + ({ limit: 7, moderate: 5, easy: 2 }[C.kindOf(c)] || 7) * half(t - when(c)), 0) + lifts.reduce((a, w) => a + w.items.reduce((b, i) => b + setPoints(i) * i.sets, 0) * half(t - w.t), 0); }
function body(log, lifts, t) { const now = bodyLoad(log, lifts, t), n = log.filter(c => when(c) < t).length + lifts.filter(w => w.t < t).length; let lim = 9; if (n >= 12) { const past = Array.from({ length: 28 }, (_, i) => bodyLoad(log, lifts, t - 1 - i)); lim = Math.max(5.5, 1.4 * E.mean(past)); } return { load: +now.toFixed(1), limit: +lim.toFixed(1), tired: now > lim }; }
// ---- finger work at home. Feet stay on the floor at level 1. He moves up only after three weeks with no finger pain
const FINGER = [{ sets: 6, secs: 10, effort: 40, days: 2, text: 'Feet on the floor taking weight, open or half-crimp grip. Four fingers in a 20 mm hold, or 25 mm if that feels too hard' }, { sets: 4, secs: 10, effort: 70, days: 1, text: 'Take weight off with a foot or band, stop 3 to 5 seconds early' }, { sets: 5, secs: 10, effort: 82, days: 2, text: 'Hard but clean, 3 minutes rest' }, { sets: 6, secs: 10, effort: 87, days: 2, text: 'Very hard, 3 minutes rest. Go easy every 4th week' }];
// holds: [{ day, t, sets, hard, pain: 0-10, lvl }]
function fingerPlan(holds, climbs, today, { climbDays = [], sore = false, back = false } = {}) {
  let lvl = 0, since = null; for (const h of holds) { if (since == null || h.day - (h.prev || since) > 21) since = h.day; } const last = holds[holds.length - 1];
  if (last) { lvl = last.lvl || 0; const run = holds.filter(h => (h.lvl || 0) === lvl), first = run[0].day, recent = holds.filter(h => h.day > today - 14); if (today - last.day > 21) lvl = 0; else if (recent.some(h => h.pain > 3)) lvl = Math.max(0, lvl - 1); else if (today - first >= 21 && run.length >= 4 && recent.length && recent.every(h => !h.pain) && lvl < FINGER.length - 1 && (back || lvl < 0)) lvl++; }
  const p = { ...FINGER[lvl], lvl, hard: lvl > 0 }, no = why => ({ skip: why, lvl, plan: p }), f = fingers(climbs, holds, today + 0.75, sore), days7 = holds.filter(h => h.day > today - 7).length;
  if (sore) return no('sore fingers: rest'); if (last && last.day === today) return no('done today'); if (last && today - last.day < 2) return no('needs two days between'); if (days7 >= p.days) return no('enough for this week');
  if (climbs.filter(c => c.day > today - 7 && C.kindOf(c) !== 'easy').length + days7 >= 3) return no('three hard finger days already this week'); if (f.state === 'rest' || (f.state !== 'ready' && p.hard)) return no('still recovering from climbing'); if (climbDays.includes(today) || (p.hard && climbDays.includes(today + 1))) return no('climbing is too close');
  const why = []; if (last && last.pain > 0) { p.effort -= 15; p.sets = Math.max(3, p.sets - 2); why.push('Lighter: your fingers hurt last time'); } if (!back && lvl === 0 && last && holds.filter(h => !h.pain).length >= 6) why.push('Harder levels open once you are climbing again'); return { plan: p, lvl, why };
}
// ---- the way back. Only shows styles he has marked OK. Suggestions, he can move himself on at any time
const NEED = { toprope: ['climbTopRopeEasy'], auto: ['climbAutoBelay'], lead: ['climbLead'], falls: ['climbLeadFalls'], down: ['climbBoulderDownclimb'], bfalls: ['climbBoulderFalls'] };
const STAGES = [{ name: 'Easy top rope', need: ['toprope'], weeks: 3, per: 2, rope: -3, tension: '2 days of 3 easy sets' }, { name: 'Top rope and auto belay', need: ['toprope'], also: ['auto'], weeks: 3, per: 2, rope: -2, tension: '2 days of 3 easy sets' }, { name: 'Easy leads without planned falls, low boulders you climb down', any: ['lead', 'down'], weeks: 2, per: 2, rope: -2, boulder: -4, tension: '2 days of 3 sets' }, { name: 'Practice falls, low to high, and moderate boulders', any: ['falls', 'bfalls'], weeks: 2, per: 2, rope: -1, boulder: -2, tension: '2 days of 4 sets' }, { name: 'Projecting again, up one grade every two pain-free weeks', any: ['falls', 'bfalls'], weeks: 2, per: 3, rope: 0, boulder: -1, tension: '2 days of 4 sets' }];
const cleared = (health, day, cat) => Object.keys(NEED).filter(k => NEED[k].every(id => { const e = cat.find(x => x.id === id); return e && H.check(e, health, { day }).level === 'clear'; }));
const has = (s, ok) => (s.need || []).every(x => ok.includes(x)) && (!s.any || s.any.some(x => ok.includes(x)));
function wayBack(ret, log, ok, today, old) { // ret: { stage, since }; old: { rope: 12, boulder: 6 }
  if (!ok.length) return { waiting: true, text: 'Waiting for your surgeon to OK a type of climbing. Mark it OK in Settings.' }; if (ret.stage >= STAGES.length) return { done: true };
  const s = STAGES[ret.stage], mine = log.filter(c => c.day >= ret.since && c.day <= today), weeks = Math.floor((today - ret.since) / 7), pain = mine.some(c => c.day > today - 14 && (c.sore || c.pain)), next = STAGES[ret.stage + 1];
  const rope = old.rope != null ? '5.' + Math.max(5, Math.floor(old.rope) + s.rope) : null, boulder = s.boulder != null && old.boulder != null ? 'V' + Math.max(0, Math.floor(old.boulder) + s.boulder) : null, usable = has(s, ok);
  const ready = weeks >= s.weeks && mine.length >= s.per * s.weeks - 1 && !pain, open = !next || has(next, ok);
  return { stage: ret.stage, name: s.name, usable, rope: ok.some(k => ['toprope', 'auto', 'lead', 'falls'].includes(k)) ? rope : null, boulder: ok.includes('down') || ok.includes('bfalls') ? boulder : null, perWeek: s.per, tension: s.tension, sessions: mine.length, weeks, hold: pain ? 'Stay here until two weeks without pain' : null, ready: ready && open, blocked: ready && !open ? 'Ready to move on once the next type of climbing is marked OK' : null, landing: ok.includes('auto') ? null : 'Auto belay needs its own OK because of the landing' };
}
module.exports = { STYLES, FINGER, STAGES, disc, num, validGoal, goalStatus, balance, level, score, liftingEffect, fingerLoad, fingers, bodyLoad, body, fingerPlan, cleared, wayBack };

};
D["adapt"]=(module,exports,require)=>{'use strict';
// Ideal first. The week is planned as if every gym had everything, he felt great and nothing hurt. Only climbing and the rest of the week shape it.
// Then one day is adjusted to the real gym, injuries, time and how he feels, and every change carries its reason.
const C = require('./coach'), H = require('./health');
const ALL = ['bench', 'barbell', 'dumbbells', 'rack', 'bar', 'cable', 'machines', 'legExtMachine', 'legCurlMachine', 'legPressMachine', 'hangboard', 'liftingEdge'];
const NAMES = { bench: 'bench', barbell: 'barbell', dumbbells: 'dumbbells', rack: 'rack', bar: 'pull-up bar', cable: 'cables', machines: 'chest press machine', legExtMachine: 'leg extension', legCurlMachine: 'leg curl', legPressMachine: 'leg press', hangboard: 'hangboard', liftingEdge: 'lifting edge', ezBar: 'EZ bar' };
const IDEAL_MIN = 150, PUSH = ['chest', 'shoulders', 'triceps'];
function idealWeek({ days, climbs, mode, extra, slipping, homeBoard, comp, before }, cat) { return C.planWeek({ days: days.map(d => ({ day: d.day, minutes: IDEAL_MIN })), climbs, health: { status: 'none' }, gym: { has: ALL }, mode, extra, slipping, homeBoard, comp, before }, cat); }
// why one ideal lift can't happen as written, or null
function blocked(ex, day, ctx, cat) {
  const miss = ex.needs.filter(n => !ctx.gym.has.includes(n)); if (miss.length) return `No ${miss.map(n => NAMES[n] || n).join(' or ')} here`;
  const g = H.check(ex, ctx.health, { day: day.day, crutch: day.crutch }); if (g.level === 'avoid') return g.why;
  if (cat.some(e => e.variantOf === ex.id) && ctx.health.status !== 'none') return 'Safer version while you heal';
  if (!C.options(ex.muscle, day, { ...ctx, swap: true }, cat).some(o => o.ex.id === ex.id)) return day.fingersSore && ex.grip ? 'Sore fingers' : ctx.climbs.some(c => c.day === day.day) ? 'You are climbing after' : 'Too close to climbing'; return null;
}
const over = (list, x, day, climbs) => (x.style === 'main' && !x.light && list.filter(i => i.style === 'main' && !i.light).length >= C.CFG.maxHeavy) || (x.leg >= 3 && list.some(i => i.leg >= 3)) || (PUSH.includes(x.muscle) && climbs.some(c => c.day === day.day && C.kindOf(c) === 'limit') && list.filter(i => PUSH.includes(i.muscle)).reduce((a, i) => a + i.sets, 0) + x.sets > 6);
function swapDay(items, day, ctx, cat, chosen) {
  const out = [], changes = [];
  for (const it of items) {
    const ex = cat.find(e => e.id === it.id); let why = blocked(ex, day, ctx, cat); const o = why ? null : C.options(ex.muscle, day, { ...ctx, swap: true }, cat).find(q => q.ex.id === it.id), same = o && { ...it, light: it.light || o.light, flag: o.flag };
    if (same && !over(out, same, day, ctx.climbs)) { out.push(same); continue; } if (same) why = 'Enough pushing before you climb';
    let to = null; if (!same) for (const id of C.swaps(it.id, day, ctx, cat, [...out.map(i => i.id), ...items.map(i => i.id)], chosen).list) { const e = cat.find(q => q.id === id), l = C.options(e.muscle, day, { ...ctx, swap: true }, cat).find(q => q.ex.id === id), c = { ...it, id, move: e.move, style: e.style, compound: e.compound, grip: e.grip, leg: e.leg, light: it.light || l.light, flag: l.flag, was: it.id, why }; if (!over(out, c, day, ctx.climbs)) { to = c; break; } }
    if (to) { out.push(to); changes.push({ from: it.id, to: to.id, why }); } else changes.push({ from: it.id, to: null, why });
  }
  return { items: out, changes };
}
// ideal: idealWeek().days still to do. from: which of them he is doing now. later: real minutes of the other days, done at `gym` too
function adaptDay({ ideal, from, day, climbs, health, gym, comp, chosen, mode, extra, slipping, homeBoard, before, minutesOf, tired }, cat) {
  const ctx = { climbs: comp != null ? [...climbs, { day: comp, effort: 'limit' }] : climbs, health, gym, comp }, src = ideal.find(d => d.day === from) || { items: [] };
  const { items, changes } = swapDay(src.items, day, ctx, cat, chosen), first = C.trim(items, day.minutes); let list = first.items; const cut = [...first.cut];
  const drop = (id, why, cut) => { const j = changes.findIndex(c => c.to === id), f = j >= 0 ? changes.splice(j, 1)[0].from : id; if (f) changes.push({ from: f, to: null, why, cut }); };
  for (const id of first.cut) drop(id, `Only ${day.minutes} minutes today`, true);
  if (!cut.length) { // room left: fill it with what the week still needs
    const others = ideal.filter(d => d.day !== from && d.day > day.day).map(d => { const real = { day: d.day, minutes: minutesOf(d.day) }; return { ...real, seed: C.trim(swapDay(d.items, real, ctx, cat, chosen).items, real.minutes).items }; });
    const w = C.planWeek({ days: [{ ...day, feel: 'good', seed: list }, ...others], climbs, health, gym, mode, extra, slipping, homeBoard, comp, before }, cat), mine = w.days[0].items, had = new Set(list.map(i => i.id)); const lost = changes.some(c => !c.to);
    for (const i of mine) if (!had.has(i.id)) { i.added = true; i.why = lost ? 'Fills a gap left by something you can\'t do' : 'Your week still needs it'; changes.push({ from: null, to: i.id, why: i.why }); } list = mine;
  }
  const feel = tired ? 'rough' : day.feel, keep = C.byFeel(list, feel); for (const i of list) if (!keep.includes(i)) drop(i.id, tired ? 'You have done a lot lately' : feel === 'rough' ? 'Rough day' : 'Okay day');
  const end = C.trim(keep, day.minutes); for (const id of end.cut) { cut.push(id); drop(id, `Only ${day.minutes} minutes today`, true); }
  return { items: end.items, ideal: src.items, changes, cut };
}
module.exports = { ALL, idealWeek, adaptDay, blocked };

};
D["side"]=(module,exports,require)=>{'use strict';
// Side goals: one active at a time, never at the cost of climbing or the main lifts. He can always do it anyway.
const C = require('./coach'), H = require('./health');
const upTo = (marks, n) => [...marks.filter(m => m < n), n], HOLD = [3, 6, 10, 15, 20, 30, 45, 60, 90, 120, 180, 240, 300], REPS = n => (n > 60 ? [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 125, 150, 175, 200] : n > 20 ? [10, 15, 20, 25, 30, 35, 40, 45, 50, 55] : [3, 5, 8, 10, 12, 15]);
const shape = (pre, full, marks) => n => [...pre, ...upTo(marks(n), n).map(t => [full, t])], hold = () => HOLD;
// like: the built-in exercise whose injury and equipment rules fit best
const SKILLS = [
  { id: 'lever', name: 'Front lever', say: ['front lever', 'frontlever'], unit: 'sec', def: 10, pull: true, like: 'hangingRaise', core: true, tip: 'Arms straight, hips level with your shoulders. Stop when your hips drop.', steps: shape([['Tuck front lever', 15], ['Advanced tuck, back flat', 12], ['One leg out', 10], ['Straddle front lever', 8]], 'Full front lever', hold) },
  { id: 'backlever', name: 'Back lever', say: ['back lever', 'backlever'], unit: 'sec', def: 10, pull: true, like: 'hangingRaise', core: true, tip: 'Go slowly into this one and keep your elbows straight but not forced.', steps: shape([['Tuck back lever', 15], ['Advanced tuck', 12], ['Straddle back lever', 8]], 'Full back lever', hold) },
  { id: 'oap', name: 'One-arm pull-up', say: ['one arm pull up', 'one arm pullup', 'one armed pull up', 'one arm chin up', 'single arm pull up'], unit: 'reps', def: 1, pull: true, like: 'weightedPullup', cost: 1, tip: 'Count each arm. Your weaker arm sets the number.', steps: shape([['Archer pull-ups, each side', 6], ['One-arm pull-ups with help, each side', 5], ['Slow one-arm lowers, each side', 3]], 'One-arm pull-ups, each side', () => [1, 2, 3, 5, 8]) },
  { id: 'muscleup', name: 'Muscle-up', say: ['muscle up', 'muscleup'], unit: 'reps', def: 1, pull: true, like: 'weightedPullup', cost: 1, tip: 'Strict, without a big swing.', steps: shape([['Chest-to-bar pull-ups', 8], ['Muscle-ups with a band', 3]], 'Muscle-ups', () => [1, 3, 5, 8, 10]) },
  { id: 'pullups', name: 'Pull-ups in a row', say: ['pull up', 'pullup', 'chin up', 'chinup'], unit: 'reps', def: 50, pull: true, like: 'weightedPullup', cost: 15, tip: 'Full hang to chin over the bar.', steps: shape([], 'Pull-ups in a row', REPS) },
  { id: 'ttb', name: 'Toes to bar', say: ['toes to bar', 'toe to bar'], unit: 'reps', def: 15, pull: true, like: 'hangingRaise', core: true, steps: shape([['Hanging knee raises', 15], ['Hanging straight-leg raises', 10]], 'Toes to bar', REPS) },
  { id: 'hang', name: 'Dead hang', say: ['dead hang', 'deadhang', 'bar hang'], unit: 'sec', def: 120, pull: true, like: 'hangs', cost: 0, steps: shape([], 'Dead hang', () => HOLD.slice(5)) },
  { id: 'planche', name: 'Planche', say: ['planche'], unit: 'sec', def: 5, like: 'plankSide', steps: shape([['Planche lean', 20], ['Tuck planche', 10], ['Advanced tuck planche', 10], ['Straddle planche', 5]], 'Full planche', hold) },
  { id: 'lsit', name: 'L-sit', say: ['l sit', 'lsit'], unit: 'sec', def: 20, like: 'hollowHold', core: true, steps: shape([['Tuck L-sit', 20], ['One-leg L-sit', 15]], 'Full L-sit', hold) },
  { id: 'handstand', name: 'Handstand', say: ['handstand', 'hand stand'], unit: 'sec', def: 30, like: 'standingPress', steps: shape([['Handstand against a wall', 45]], 'Free handstand', hold) },
  { id: 'oapu', name: 'One-arm push-up', say: ['one arm push up', 'one arm pushup', 'one armed push up', 'single arm push up'], unit: 'reps', def: 5, like: 'plankSide', steps: shape([['Archer push-ups, each side', 8], ['One-arm push-ups, hands raised, each side', 5]], 'One-arm push-ups, each side', () => [1, 3, 5, 8, 10]) },
  { id: 'pushups', name: 'Push-ups in a row', say: ['push up', 'pushup', 'press up'], unit: 'reps', def: 50, like: 'plankSide', steps: shape([], 'Push-ups in a row', REPS) },
  { id: 'dips', name: 'Dips in a row', say: ['dip'], unit: 'reps', def: 20, like: 'hangingRaise', steps: shape([], 'Dips in a row', REPS) },
  { id: 'plank', name: 'Plank', say: ['plank'], unit: 'sec', def: 180, like: 'plankSide', core: true, steps: shape([], 'Plank', () => HOLD.slice(5)) },
  { id: 'pistol', name: 'Pistol squat', say: ['pistol', 'one leg squat', 'single leg squat'], unit: 'reps', def: 5, like: 'squat', steps: shape([['Pistol squats to a box, each side', 8]], 'Pistol squats, each side', () => [1, 3, 5, 8, 10]) } ];
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
// "want to do a front lever cleanly for 20 seconds" -> { skill, target, unit }. It matches known words, it doesn't guess: whatever it reads is shown to him first
function read(text) {
  let s = ' ' + String(text || '').toLowerCase().replace(/[-–]/g, ' ').replace(/[^a-z0-9.: ]/g, ' ').replace(/\s+/g, ' ') + ' ', best = null;
  for (const k of SKILLS) for (const a of k.say) { const m = new RegExp(` ${a.replace(/ /g, ' ?')}(s|es)? `).exec(s); if (m && (!best || a.length > best.a.length)) best = { k, a, m: m[0] }; }
  if (best) s = s.replace(best.m, ' # '); const weighted = / (weighted|lbs?|pounds?|kgs?) /.test(s);
  s = s.replace(/ (?:a|an) (minute|second|hundred)/g, ' 1 $1').replace(/ 1 hundred /g, ' 100 ').replace(/ (twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety) (one|two|three|four|five|six|seven|eight|nine) /g, (_, a, b) => ` ${WORDS[a] + WORDS[b]} `).replace(/[a-z]+/g, w => (WORDS[w] != null ? WORDS[w] : w)).replace(/(\d+) (?:day|week|month|year)s?\b/g, ' ').replace(/(\d+) (?:times?|x) (?:a|per) /g, ' ');
  let m, n = null, unit = null; if ((m = /(\d+):(\d\d)\b/.exec(s))) { n = +m[1] * 60 + +m[2]; unit = 'sec'; } else if ((m = /(\d+(?:\.\d+)?) ?(?:minutes?|mins?)\b(?: (?:and )?(\d+) ?s)?/.exec(s))) { n = Math.round(m[1] * 60) + (+m[2] || 0); unit = 'sec'; } else if ((m = /(\d+) ?(?:seconds?|secs?|s)\b/.exec(s))) { n = +m[1]; unit = 'sec'; } else if ((m = /(\d+) ?(?:reps?|times|in a row|unbroken|straight)\b/.exec(s))) { n = +m[1]; unit = 'reps'; } else if ((m = /(\d+)/.exec(s))) n = +m[1];
  const skill = best && !weighted && (!unit || unit === best.k.unit) ? best.k : null; return { skill: skill ? skill.id : null, target: n, unit: unit || (skill ? skill.unit : null) };
}
const okTarget = n => Number.isInteger(n) && n >= 1 && n <= 1000;
const make = (id, target) => { const k = SKILLS.find(x => x.id === id); if (!k) return null; const n = target == null ? k.def : target; if (!okTarget(n)) return null; return { key: k.id, name: k.unit === 'sec' ? `${k.name}, ${n} seconds` : `${n} ${/in a row|bar$/.test(k.name) ? k.name.toLowerCase() : k.name.toLowerCase() + (n > 1 ? 's' : '')}`, unit: k.unit, target: n, pull: !!k.pull, core: !!k.core, like: k.like, tip: k.tip || '', steps: k.steps(n).map(([name, t]) => ({ name, target: t })), step: 0, passes: 0, best: null, log: [], keep: false }; };
// something it doesn't know: five even steps up to the target
function custom(name, unit, target, pull) { name = String(name || '').trim().slice(0, 60); if (!name || !okTarget(target) || !['reps', 'sec'].includes(unit)) return null; const s = [...new Set([0.4, 0.55, 0.7, 0.85, 1].map(k => Math.max(1, Math.round(target * k))))]; return { key: 'own', name, unit, target, pull: !!pull, core: false, like: null, tip: '', steps: s.map(t => ({ name, target: t })), step: 0, passes: 0, best: null, log: [], keep: false }; }
// said before he adds it
function advice(g) { const k = SKILLS.find(x => x.id === g.key), out = []; if (g.core) out.push('Good match: it builds body tension for climbing, and can take the place of core work.'); if (k && k.cost != null && g.target >= Math.max(1, k.cost)) out.push(g.key === 'pullups' ? 'Heads up: this uses a lot of pulling recovery, so it can hold back climbing and heavy pull-ups.' : 'Heads up: this uses some of the same pulling recovery as climbing.'); else if (g.key === 'own' && g.pull) out.push('It will stay clear of hard climbing days.'); return out; }
const done = g => g.step >= g.steps.length;
// test first, then practice well short of failure, and test again after 4 practices or two weeks. A reached goal keeps a small weekly dose
function session(g, day) {
  const amt = b => Math.max(1, g.unit === 'sec' ? Math.min(b, 3) : 1, Math.round(b * 0.6)); if (done(g)) return g.keep ? { test: false, keep: true, step: g.steps[g.steps.length - 1], sets: 2, amount: amt(g.target) } : null;
  const s = g.steps[g.step], here = g.log.filter(l => l.step === g.step), i = here.map(l => l.test).lastIndexOf(true), since = i < 0 ? 0 : here.length - 1 - i;
  if (g.best == null || i < 0 || since >= 4 || day - here[i].day >= 14 || (g.passes === 1 && since >= 1)) return { test: true, step: s }; return { test: false, step: s, sets: g.unit === 'sec' ? 5 : 4, amount: amt(Math.min(Math.max(1, g.best), s.target)) };
}
// why not today, or null. spare: minutes left after the planned lifts. coreSlot: core work it could stand in for
function wait(g, { day, spare, cut, coreSlot, feel, climbing, climbs = [], fingersSore, health, crutch, bar, like }) {
  if (done(g) && !g.keep) return 'reached'; const last = g.log[g.log.length - 1];
  if (last && last.day === day) return 'done today'; if (climbing === 'hurting' || climbing === 'watch') return 'climbing comes first right now'; if (feel === 'rough') return 'rough day'; if ((cut || !(spare >= 12)) && !(g.core && coreSlot)) return 'no spare time after your lifts';
  if (last && day - last.day < (done(g) ? 7 : 2)) return done(g) ? 'once a week is enough to keep it' : 'needs a day between'; if (g.log.filter(l => l.day > day - 7).length >= 2) return 'twice this week already';
  if (g.pull) { if (C.pullRule(day, climbs, fingersSore) !== 'heavy') return fingersSore ? 'sore fingers' : 'too close to a hard climb'; if (g.key !== 'own' && !bar) return 'no pull-up bar at this gym'; }
  if (like && H.check(like, health, { day, crutch }).level === 'avoid') return 'your injury settings say not yet'; return null;
}
const note = (g, health, day, crutch, like) => (like ? H.check(like, health, { day, crutch }).why : null);
function record(g, day, r) { // r: { test, best } or { test: false, sets, amount }
  const before = { step: g.step, passes: g.passes, best: g.best }; g.log.push({ day, step: g.step, test: !!r.test, best: r.test ? r.best : null, sets: r.sets || 1, amount: r.amount || r.best, before }); if (!r.test) return g;
  g.best = r.best; const last = g.steps.length - 1; if (r.best >= g.steps[g.step].target) { if (g.step === last || g.passes + 1 >= 2) { g.step++; g.passes = 0; if (!done(g) && g.steps[g.step].name !== g.steps[g.step - 1].name) g.best = null; } else g.passes++; } else g.passes = 0; return g;
}
function undo(g) { const l = g.log.pop(); if (l) Object.assign(g, l.before); return g; }
function move(g, by) { g.step = Math.min(g.steps.length - 1, Math.max(0, g.step + by)); g.passes = 0; g.best = null; return g; }
const minutes = items => C.CFG.warmup + items.reduce((a, y) => a + y.sets * C.CFG.set[y.style], 0) + C.CFG.laterWarmup * Math.max(0, items.filter(y => y.style === 'main').length - 1);
module.exports = { SKILLS, read, make, custom, advice, done, session, wait, note, record, undo, move, minutes };

};
D["plates"]=(module,exports,require)=>{'use strict';
// What is on the bar. Works from the bar that is really being used and the plates this gym has.
const BARS = { oly: ['Olympic bar', 45], light: ['Light bar', 35], ez: ['EZ bar', 25], trap: ['Trap bar', 60] }, PLATES = [45, 35, 25, 10, 5, 2.5], ALL = [55, ...PLATES];
// Olympic colours: 55 red, 45 blue, 35 yellow, 25 green. Smaller pound plates have no one standard, so 10 is black and the rest are steel grey.
const COLOR = { 55: ['#C8322B'], 45: ['#2A62B8'], 35: ['#E8BE27'], 25: ['#2E8B47'], 10: ['#1B1C1E', '#8B9690'], 5: ['#C3C8C5'], 2.5: ['#C3C8C5'] };
// inches: [diameter, thickness]. Bumpers from 10 up are all 450 mm across; iron plates shrink with the weight
const IRON = { 55: [17.7, 1.8], 45: [17.7, 1.4], 35: [14.1, 1.4], 25: [11, 1.4], 10: [9, 0.9], 5: [7.8, 0.5], 2.5: [6.5, 0.4] }, BUMPER = { 55: [17.7, 2.5], 45: [17.7, 2.12], 35: [17.7, 1.75], 25: [17.7, 1.33], 10: [17.7, 1], 5: IRON[5], 2.5: IRON[2.5] };
const look = (p, gym) => [...((gym && gym.bumper ? BUMPER : IRON)[p] || IRON[5]), ...(COLOR[p] || COLOR[5])];
const barWeight = (gym, type) => { const w = gym && gym.bars && gym.bars[type]; return Number.isFinite(w) && w >= 0 ? w : BARS[type][1]; };
const typeOf = (ex, chosen) => (chosen && BARS[chosen] ? chosen : ex.needs.includes('ezBar') ? 'ez' : ex.needs.includes('barbell') ? 'oly' : null);
// fewest plates for one side, biggest inside, or null when it can't be made
function side(each, have) { const u = Math.round(each * 4); if (u < 0 || Math.abs(each * 4 - u) > 1e-6) return null; const best = Array(u + 1).fill(null); best[0] = []; const ps = have.slice().sort((a, b) => b - a); for (let i = 1; i <= u; i++) for (const p of ps) { const k = i - Math.round(p * 4); if (k >= 0 && best[k] && (!best[i] || best[k].length + 1 < best[i].length)) best[i] = [...best[k], p]; } return best[u] ? best[u].sort((a, b) => b - a) : null; }
function load(total, type, gym) {
  const bar = barWeight(gym, type), have = gym && Array.isArray(gym.plates) && gym.plates.length ? gym.plates : PLATES, out = { type, name: BARS[type][0], bar, total };
  if (!Number.isFinite(total) || total < 0 || total > 1500) return { ...out, bad: 'Type a weight' }; if (total < bar) return { ...out, bad: `Lighter than the bar (${bar} lb)` };
  const s = side((total - bar) / 2, have); if (s) return { ...out, side: s }; const near = []; for (let d = 0.5; d <= 100 && near.length < 2; d += 0.5) for (const t of [total - d, total + d]) if (t >= bar && near.length < 2 && !near.some(n => (n < total) === (t < total)) && side((t - bar) / 2, have)) near.push(t);
  return { ...out, bad: `Can't make ${total} here${near.length ? `. Closest: ${near.sort((a, b) => a - b).join(' or ')}` : ''}` };
}
module.exports = { BARS, PLATES, ALL, look, barWeight, typeOf, side, load };

};
D["sleep"]=(module,exports,require)=>{'use strict';
// Reads what the "Gym Sleep" shortcut copies: one line per sleep stage, "Core | start | end", plus an optional "Resting | 52".
// It only ever suggests how to set "How do you feel?". The cut-offs are judgement calls, not medical limits.
const CFG = { rough: 5, okay: 6, under: 1.5, nights: 7, window: 28, hr: 5 };
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
// wall-clock minutes, so a time zone change or a UTC phone can't move a night to another day
function when(s) {
  s = String(s).replace(/[\u202f\u00a0]/g, ' ').trim(); let m = s.match(/^(\d{4})-(\d\d)-(\d\d)[T ](\d\d):(\d\d)/);
  if (m) return Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5]) / 6e4;
  const t = s.match(/(\d{1,2}):(\d\d)(?::\d\d)?\s*([ap])?\.?m?\.?/i); if (!t) return null;
  let h = +t[1]; if (t[3]) h = h % 12 + (/p/i.test(t[3]) ? 12 : 0);
  let y, mo, d; if ((m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/))) { mo = m[1] - 1; d = +m[2]; y = +m[3] < 100 ? 2000 + +m[3] : +m[3]; }
  else { const k = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?/i), yy = s.match(/\b(20\d\d)\b/), dd = s.replace(t[0], ' ').replace(/\b20\d\d\b/, ' ').match(/\b(\d{1,2})\b/); if (!k || !yy || !dd) return null; mo = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(k[1].toLowerCase()); y = +yy[1]; d = +dd[1]; }
  return h < 24 && mo >= 0 && mo < 12 ? Date.UTC(y, mo, d, h, +t[2]) / 6e4 : null;
}
// today = the app's day number. Returns {day, hours, deep, rem, rhr} or {ask}
function parse(text, today) {
  const span = []; let rhr = null, seen = 0;
  for (const row of String(text || '').replace(/(in bed|asleep[^|\r\n]{0,20}|core|deep|rem|awake|light|unspecified|resting[a-z ]{0,12})\s*\|/gi, '\n$1|').split(/[\r\n\u2028\u2029]+/)) {
    const c = row.split('|').map(x => x.trim()); if (/^resting/i.test(c[0])) { const v = parseFloat(c[1]); if (v >= 25 && v <= 130) rhr = Math.round(v); continue; }
    if (c.length < 3) continue; const a = when(c[1]), b = when(c[2]); if (a == null || b == null) continue; seen++;
    if (!/^(asleep|core|deep|rem|light|unspecified)/i.test(c[0]) || b <= a || b - a > 960) continue; span.push([a, b, c[0].toLowerCase()]);
  }
  const near = span.filter(x => Math.floor(x[1] / 1440) === today || Math.floor(x[1] / 1440) === today - 1).sort((a, b) => a[0] - b[0]);
  if (!near.length) return { ask: !seen ? 'No sleep found in what you copied. Run the Gym Sleep shortcut, then try again.' : span.length ? 'That sleep is not from last night. Open Garmin Connect so it syncs, then run the shortcut again.' : 'Health only had time in bed, not sleep. Open Garmin Connect so it syncs, then try again.' };
  const union = a => { let t = 0, e = -Infinity; for (const [s, f] of a) { if (f > e) { t += f - Math.max(s, e); e = f; } } return t; };
  const nights = []; let end = -Infinity; for (const x of near) { if (x[0] - end > 180) nights.push([]); nights[nights.length - 1].push(x); end = Math.max(end, x[1]); }
  const mine = nights.filter(n => Math.floor(Math.max(...n.map(x => x[1])) / 1440) === today).sort((a, b) => union(b) - union(a))[0]; // the longest sleep that ended today, not a nap
  if (!mine) return { ask: 'That sleep is not from last night. Open Garmin Connect so it syncs, then run the shortcut again.' };
  const r = x => Math.round(x / 0.6) / 100, of = w => mine.filter(x => x[2].startsWith(w));
  return { day: today, hours: r(union(mine)), deep: r(union(of('deep'))), rem: r(union(of('rem'))), rhr };
}
const usual = (log, day, k) => { const v = log.filter(x => x.day < day && x.day >= day - CFG.window && Number.isFinite(x[k])).map(x => x[k]); return v.length >= CFG.nights ? mean(v) : null; };
function advise(log, day) {
  const n = log.find(x => x.day === day); if (!n) return null; const h = usual(log, day, 'hours'), p = usual(log, day, 'rhr'), why = []; let feel = 'good';
  if (n.hours < CFG.rough) { feel = 'rough'; why.push('under 5 hours'); } else if (n.hours < CFG.okay) { feel = 'okay'; why.push('under 6 hours'); } else if (h && n.hours <= h - CFG.under) { feel = 'okay'; why.push(`${(h - n.hours).toFixed(1)} hours less than your usual`); }
  if (p && Number.isFinite(n.rhr) && n.rhr >= p + CFG.hr) { if (feel === 'good') feel = 'okay'; why.push(`resting heart rate ${Math.round(n.rhr - p)} above your usual`); }
  return { feel, why, hours: n.hours, usual: h };
}
module.exports = { CFG, when, parse, advise };

};
D["ui"]=(module,exports,require)=>{'use strict';
const H=require('./health'),E=require('./engine'),C=require('./coach'),cat=require('./catalog'),K=require('./climb'),G=require('./side'),P=require('./adapt'),B2=require('./plates'),Z=require('./sleep');
const $=s=>document.querySelector(s),esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today=()=>{const d=new Date();return Math.round(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/864e5)},dow=d=>(d+3)%7,DAYS=['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],dstr=d=>new Date(d*864e5).toLocaleDateString(undefined,{timeZone:'UTC',weekday:'short',month:'short',day:'numeric'});
const NAMES={benchFeetUp:'Bench press, feet up',dbBench:'Dumbbell bench',inclineDb:'Incline dumbbell press',machinePress:'Machine chest press',seatedDbPress:'Seated dumbbell press',lateralSeated:'Seated side raise',rearDeltSupported:'Chest-supported rear raise',weightedPullup:'Weighted pull-up',chestSupportedRow:'Chest-supported row',chestSupportedRowWide:'Chest-supported row, wide',curlSeated:'Seated curl',tricepsLying:'Lying triceps extension',pushdown:'Triceps pushdown',legExt:'Leg extension',legCurl:'Leg curl',boxSquatBw:'Box squat, body weight',bench:'Bench press',seatedBbPress:'Seated barbell press',arnoldSeated:'Seated Arnold press',flyDb:'Dumbbell fly',lateralLying:'Lying side raise',rearDeltSeated:'Seated bent-over rear raise',hammerSeated:'Seated hammer curl',curlIncline:'Incline curl',tricepsOverhead:'Seated overhead triceps extension',closeGripBench:'Close-grip bench press',curlEz:'EZ-bar curl',curlEzSeated:'Seated EZ-bar curl',tricepsEz:'EZ-bar lying triceps extension',climbTopRopeEasy:'Climbing: top rope',climbAutoBelay:'Climbing: auto belay',climbLead:'Climbing: lead, no falls',climbLeadFalls:'Climbing: lead falls',climbBoulderDownclimb:'Climbing: boulders, climb down',climbBoulderFalls:'Climbing: boulder falls'};
const nm=id=>NAMES[id]||id.replace(/([A-Z])/g,' $1').toLowerCase().replace(/^./,c=>c.toUpperCase()),ex=id=>cat.find(e=>e.id===id);
const EQ={bench:'Bench',barbell:'Barbell',dumbbells:'Dumbbells',rack:'Rack',bar:'Pull-up bar',cable:'Cables',machines:'Chest press machine',legExtMachine:'Leg extension',legCurlMachine:'Leg curl',legPressMachine:'Leg press',hangboard:'Hangboard',liftingEdge:'Lifting edge',ezBar:'EZ bar'};
const GR={boulder:Array.from({length:13},(_,i)=>'V'+i),wall:['5.7','5.8','5.9',...[10,11,12,13,14].flatMap(n=>['a','b','c','d'].map(l=>'5.'+n+l))]};
const fresh=()=>({v:1,bw:null,gyms:[{name:'My gym',has:['bench','barbell','dumbbells','rack','bar']}],gym:0,days:[90,140,90,140,0,210,0],injuries:[],mode:null,extra:0,lifts:{},me:E.newMe(),sessions:[],climbs:[],holds:[],climbDays:['','','','','','',''],homeBoard:false,comp:null,ret:null,old:{},goals:[],focus:null,cdraft:null,side:{on:null,goals:{}},hs:[],pt:'',ptlog:{},tape:[],protein:{},week:null,draft:null,chosen:{},barOf:{},sleep:[]});
let S=fresh(),tab='today',open=null,msg='',db=null,rest=null,edit=null;
// ---- storage: one saved copy, written after every change
const idb=()=>new Promise((ok,no)=>{const r=indexedDB.open('workout',1);r.onupgradeneeded=()=>r.result.createObjectStore('kv');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const get=()=>new Promise((ok,no)=>{const r=db.transaction('kv').objectStore('kv').get('state');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
const save=()=>new Promise((ok,no)=>{const t=db.transaction('kv','readwrite',{durability:'strict'});t.objectStore('kv').put(JSON.stringify(S),'state');t.oncomplete=ok;t.onerror=t.onabort=()=>no(t.error);if(t.commit)t.commit()}).catch(()=>{msg='Could not save. Make a backup now.';render()});
const hide=(o,k,v)=>Object.defineProperty(o,k,{value:v,enumerable:false,writable:true,configurable:true});
const wake=()=>{for(const id in S.lifts)if(ex(id))hide(S.lifts[id],'ex',ex(id));else delete S.lifts[id];if(S.draft)for(const p of Object.values(S.draft.plans))hide(p,'me',S.me);migrate()};
const lift=id=>{if(!S.lifts[id]){const l=E.newLift(ex(id));hide(l,'ex',ex(id));S.lifts[id]=l}return S.lifts[id]};
// ---- photos live beside the main data, not in the backup file
const kv=(mode,f)=>new Promise((ok,no)=>{const t=db.transaction('kv',mode),r=f(t.objectStore('kv'));t.oncomplete=()=>ok(r.result);t.onerror=()=>no(t.error)});
async function shrink(f){const u=URL.createObjectURL(f),i=new Image();i.src=u;await i.decode();const k=Math.min(1,1400/Math.max(i.width,i.height)),c=document.createElement('canvas');c.width=i.width*k;c.height=i.height*k;c.getContext('2d').drawImage(i,0,0,c.width,c.height);URL.revokeObjectURL(u);return c.toDataURL('image/jpeg',.82)}
const SITES={chest:'Chest',shoulders:'Shoulders',armL:'Left arm',armR:'Right arm',thighL:'Left thigh',thighR:'Right thigh',waist:'Waist',hips:'Hips'};
const tapes=()=>Object.fromEntries(Object.keys(SITES).map(k=>[k,S.tape.map(t=>t[k]).filter(Number.isFinite)]));
function strength(){const m={};for(const id in S.lifts){const h=S.lifts[id].hist.filter(x=>x.counted);if(h.length<3)continue;const base=E.mean(h.slice(0,3).map(x=>x.top.max));for(const x of h)(m[x.day]=m[x.day]||[]).push(x.top.max/base)}return Object.keys(m).map(Number).sort((a,b)=>a-b).map(d=>E.mean(m[d]))}
const phys=()=>C.physiqueReport(tapes(),strength());
function line(v,unit=''){if(v.length<2)return'';const lo=Math.min(...v),hi=Math.max(...v),r=hi-lo||1,p=v.map((y,i)=>[(i/(v.length-1)*290+5),(55-(y-lo)/r*45)]);return `<svg viewBox="0 0 300 62" role=img aria-label="From ${+v[0].toFixed(1)} to ${+v[v.length-1].toFixed(1)}${unit}"><polyline points="${p.map(q=>q.map(n=>n.toFixed(1)).join()).join(' ')}"/><circle cx=${p[p.length-1][0]} cy=${p[p.length-1][1].toFixed(1)} r=3.5 /></svg>`}
// PT plan: one exercise per line, "Name | 3 x 10 | daily | note". The app never changes it.
const ptList=()=>S.pt.split('\n').map(l=>l.trim()).filter(Boolean).map(l=>{const[a,b,d,n]=l.split('|').map(x=>x.trim());return{name:a,dose:b||'',days:(d||'daily').toLowerCase(),note:n||''}}),ptDue=(p,d)=>{const m=DAYS.map(x=>x.toLowerCase()).filter(x=>p.days.includes(x));return !m.length||m.includes(DAYS[dow(d)].toLowerCase())};
// ---- injuries as he enters them -> what the rules read
function health(){const on=S.injuries.filter(i=>i.active);if(!on.length)return{status:'none'};return{status:'active',injuries:on.map(i=>({name:i.name,region:i.region,active:true,setup:true,no:{ids:Object.keys(i.say||{}).filter(k=>i.say[k]==='no'),postures:i.noStanding?['standing','wall']:[]},seatedUpper:{cleared:true,by:'me',on:0,conditions:i.notes||[],pressConditions:i.pressNotes||[]},clearances:Object.fromEntries(Object.keys(i.say||{}).filter(k=>i.say[k]==='ok').map(k=>[k,{cleared:true,by:'me',on:0,covers:['load','landing','joint'],conditions:[...(i.notes||[]),...((i.exNotes||{})[k]||[])]}]))}))}}
const gym=()=>S.gyms[S.gym]||S.gyms[0],climbList=()=>{const d=today(),st=d-dow(d),l=S.climbs.map(c=>({...c}));if(allowed().length)for(let i=0;i<14;i++){const e=S.climbDays[i%7],k=st+i;if(e&&k>=d&&!l.some(c=>c.day===k))l.push({day:k,t:k+19/24,effort:e,planned:true})}return l},allowed=()=>K.cleared(health(),today(),cat),styles=()=>{const a=allowed();return Object.keys(K.STYLES).filter(k=>k==='boulder'?a.includes('down')||a.includes('bfalls'):a.includes(k))},events=()=>S.sessions.map(x=>({t:x.t||x.day+.7,items:x.items.map(i=>{const e=ex(i.id)||{};return{leg:e.leg,compound:e.compound,sets:i.sets.length}})}));
const theMode=()=>{const d=today(),v=K.liftingEffect(S.climbs,d).verdict;return C.mode({injured:S.injuries.some(i=>i.active),climbing:v,body:phys().verdict,compDays:S.comp==null?undefined:S.comp-d,elite:S.mode==='climbing first'})==='build'?(S.mode||'build'):C.mode({injured:S.injuries.some(i=>i.active),climbing:v,body:phys().verdict,compDays:S.comp==null?undefined:S.comp-d,elite:S.mode==='climbing first'})};
const weekStart=d=>d-dow(d),inWeek=st=>S.sessions.filter(x=>x.day>=st&&x.day<st+7);
function doneSets(st){const m={};for(const x of inWeek(st))for(const i of x.items){const e=ex(i.id);if(!e)continue;m[e.muscle]=(m[e.muscle]||0)+i.sets.length;for(const h of e.half||[])m[h]=(m[h]||0)+i.sets.length/2}return m}
const climbNow=()=>K.liftingEffect(S.climbs,today()).verdict,slips=()=>C.addBack({climbing:climbNow(),body:phys().verdict,muscles:phys().muscles}),compDay=()=>S.comp!=null&&S.comp>=today()?S.comp:null;
const plainMode=()=>{const o={injured:false,climbing:climbNow(),body:phys().verdict,compDays:S.comp==null?undefined:S.comp-today(),elite:S.mode==='climbing first'},m=C.mode(o);return m==='build'?S.mode||'build':m};
// weekly sets creep up after good weeks and come down after rough ones
function growth(prev){const x=inWeek(prev);if(!x.length)return;const sets=x.flatMap(q=>q.items.flatMap(i=>i.sets));S.extra=C.nextExtra(S.extra,{feels:x.map(q=>q.feel),climbing:climbNow(),missedSets:sets.length?sets.filter(q=>q.t&&q.r<q.t.r).length/sets.length:0})}
// the ideal week: every machine, no injuries, no rush. Only climbing and the days around it shape it
function week(force){const d=today(),st=weekStart(d),old=S.week&&S.week.start===st?S.week:null;if(!force&&old&&old.ideal)return S.week;if(S.week&&S.week.start<st&&S.week.start>=st-14)growth(S.week.start);
 const done=old?old.days.filter(x=>x.done):[],days=S.days.map((m,i)=>({day:st+i,minutes:m})).filter(x=>x.minutes>0&&x.day>=d&&!done.some(o=>o.day===x.day));
 const w=P.idealWeek({days,climbs:climbList(),mode:plainMode(),extra:S.extra,slipping:slips(),homeBoard:S.homeBoard,comp:compDay(),before:doneSets(st)},cat);S.week={start:st,ideal:true,days:[...done,...w.days].sort((a,b)=>a.day-b.day).map(x=>({day:x.day,minutes:x.minutes,items:x.items,done:!!x.done})),notes:w.notes};return S.week}
const srcDay=()=>{const w=week(),d=today();return w.days.find(x=>x.day===d&&!x.done)||w.days.find(x=>!x.done&&x.items.length)||{items:[]}};
const dayClimbs=(d,on)=>climbList().filter(x=>!(x.planned&&x.day===d)).concat(on?[{day:d,effort:S.climbDays[dow(d)]||'limit'}]:[]);
// that ideal day, adjusted to this gym, the injury settings, the clock and how he feels. Each change has its reason
function pickLifts(f){const d=today(),w=week(),src=srcDay(),tired=K.body(S.climbs,events(),d+.7).tired,todo=w.days.filter(x=>!x.done),from=src.day==null?d:src.day;
 const r=P.adaptDay({ideal:src.day==null?[{day:d,items:[]}]:todo,from,day:{day:d,crutch:f.crutch,feel:f.feel,fingersSore:f.fingers,minutes:f.minutes},climbs:dayClimbs(d,f.climb),health:health(),gym:gym(),comp:compDay(),chosen:S.chosen,mode:theMode(),extra:S.extra,slipping:slips(),homeBoard:S.homeBoard,before:doneSets(w.start),minutesOf:q=>S.days[dow(q)]||90,tired},cat);
 return{day:d,from:src.day,items:r.items,cut:r.cut,ideal:r.ideal.map(i=>({id:i.id,sets:i.sets})),changes:r.changes}}
function start(f){anyway=false;S.draft={...f,...pickLifts(f),plans:{},ops:[],order:0,t0:Date.now(),gym:gym().name};form.gym=null;open=null;save()}
const ctx=(it,o={})=>({...C.liftCtx(it,Math.max(0,S.draft.order-1),{day:S.draft.day,crutch:S.draft.crutch,feel:S.draft.feel}),health:health(),bw:S.bw,me:S.me,siblings:Object.values(S.lifts),...o});
// Every action in a workout is recorded in order (ops). Changing one replays them all, so what was learned is corrected too.
const hx=h=>{const j=JSON.stringify(h);let i=S.hs.indexOf(j);if(i<0)i=S.hs.push(j)-1;return i};
const slim=c=>{const{me,siblings,health,...r}=c;return{...r,h:hx(health)}},op=o=>{(S.draft.ops=S.draft.ops||[]).push(o)};
const SHOW=['swap','lighter','keep going','stop'];
function replay(ops,live){const P={},cx={};const shut=(id,cut)=>{const p=P[id];if(p&&!p.closed){p.closed=true;p.over=true;const n=E.finish(lift(id),p,{...cx[id],cutShort:cut});p.note=p.done.length||p.pain?E.explain(n,lift(id)):'Skipped'}};
 for(const o of ops){const id=o.id;if(!ex(id))continue;const l=lift(id),p=P[id];
  if(o.a==='open'){const c=cx[id]={...o.c,health:JSON.parse(S.hs[o.c.h]),me:S.me,siblings:Object.values(S.lifts)};let n=E.planLift(l,c);if(n.ask){const f=ops.find(q=>q.id===id&&q.a==='set');n=E.planLift(l,{...c,bw:c.bw||S.bw||170,start:f?f.s.w:E.minOf(l)})}hide(n,'me',S.me);P[id]=n}
  else if(!p)continue;
  else if(o.a==='set'){if(p.closed)continue;const was=p.over||!p.target;p.over=false;while(p.planned.length<=p.i&&p.mode!=='find')p.planned.push({...(p.target||p.planned[p.planned.length-1])});if(was&&p.mode!=='find')p.target=p.planned[p.i];const r=E.afterSet(p,{...o.s,confirmed:true},l);p.pick=r.choose||null}
  else if(o.a==='heavy')E.afterWarmup(p,l,'heavy');else if(o.a==='pain'){p.pick=null;E.afterPain(p,l,o.c)}
  else if(o.a==='close'&&(!o.auto||p.over)&&!ops.slice(ops.indexOf(o)+1).some(q=>q.id===id&&q.a==='set'))shut(id,o.cut)}
 for(const id in P)if(!live||(P[id].over&&!P[id].pick))shut(id,!P[id].over);return P}
const listItems=(P,order)=>order.filter(i=>P[i.id]&&(P[i.id].done.length||P[i.id].pain)).map(i=>({id:i.id,was:i.was,note:P[i.id].note,sets:P[i.id].done.map(d=>({w:d.w,r:d.r,left:d.assumed||!Number.isFinite(d.left)?null:d.left,t:d.target}))}));
function rebuild(){const keep=JSON.stringify(S);try{S.lifts={};S.me=E.newMe();for(const x of S.sessions)x.items=listItems(replay(x.ops),x.items);S.sessions=S.sessions.filter(x=>x.items.length);if(S.draft)S.draft.plans=replay(S.draft.ops||[],true);week(true);save();return true}catch(e){S=JSON.parse(keep);wake();msg='That change did not work, so nothing was changed.';return false}}
// saves from before workouts were recorded this way
function migrate(){if(!S.hs)S.hs=[];const mk=(id,sets,o)=>[{a:'open',id,c:{...o,h:hx(health()),bw:S.bw,start:sets.length?sets[0].w:undefined}},...sets.map(x=>({a:'set',id,s:{w:x.w,r:x.r,...(Number.isFinite(x.left)?{left:x.left}:{})}}))];
 S.sessions.forEach((x,n)=>{if(x.id==null)x.id='w'+n+'-'+x.day;if(!x.ops)x.ops=x.items.flatMap((i,k)=>[...mk(i.id,i.sets,{day:x.day,feel:x.feel,order:k+1,sets:i.sets.length||1}),{a:'close',id:i.id}])});
 const D=S.draft;if(D&&!D.ops)D.ops=Object.keys(D.plans).sort((a,b)=>D.plans[a].order-D.plans[b].order).flatMap(id=>{const p=D.plans[id],i=D.items.find(x=>x.id===id)||{};return[...mk(id,p.done.map(d=>({w:d.w,r:d.r,left:d.assumed?undefined:d.left})),{day:D.day,feel:D.feel,crutch:D.crutch,order:p.order,sets:i.sets||3,light:!!i.light,medium:!!i.medium}),...(p.closed?[{a:'close',id}]:[])]})}
// where: 'draft' or a saved workout's id. n = which set of that lift. to = new numbers, or null to delete it
const opsOf=w=>w==='draft'?S.draft.ops:S.sessions.find(x=>x.id===w).ops,setsIn=(ops,id)=>ops.filter(o=>o.a==='set'&&o.id===id&&o.s.reason!=='pain');
function change(w,id,n,to){let ops=opsOf(w);const o=setsIn(ops,id)[n];if(!o)return;if(to)o.s={...o.s,...to};else ops.splice(ops.indexOf(o),1);ops=ops.filter(q=>!(q.a==='close'&&q.id===id&&w==='draft'&&(!to||q.auto)));if(w==='draft')S.draft.ops=ops;else{const x=S.sessions.find(q=>q.id===w);x.ops=ops.some(q=>q.a==='set'&&q.id===id)?ops:ops.filter(q=>q.id!==id)}if(rebuild())msg=to?'Set changed.':'Set deleted.'}
function forget(id){const x=S.sessions.find(q=>q.id===id),d=x.from==null?x.day:x.from;S.sessions=S.sessions.filter(q=>q.id!==id);const w=S.week&&S.week.days.find(q=>q.day===d);if(w&&!S.sessions.some(q=>(q.from==null?q.day:q.from)===d))w.done=false;if(rebuild())msg='Workout deleted.'}
function openLift(id,o){const it=S.draft.items.find(x=>x.id===id),D=S.draft;open=id;edit=null;if(D.plans[id])return;D.order++;const c=ctx(it,o),p=E.planLift(lift(id),c);if(p.ask){D.order--;msg=p.ask;return p}op({a:'open',id,c:slim(c)});hide(p,'me',S.me);D.plans[id]=p;save();return p}
function closeLift(id,cutShort,auto){const p=S.draft.plans[id],it=S.draft.items.find(x=>x.id===id);if(!p||p.closed)return;p.closed=true;p.over=true;op({a:'close',id,cut:cutShort,auto});const n=E.finish(lift(id),p,ctx(it,{cutShort}));p.note=(p.done.length||p.pain)?E.explain(n,lift(id)):'Skipped'}
function log(id,s){const p=S.draft.plans[id],l=lift(id),r=E.afterSet(p,s,l);if(r.ask){msg=r.ask;return r}op({a:'set',id,s:{...s}});msg=r.why||'';edit=null;if(r.end&&!r.choose)closeLift(id,undefined,true);else if(!r.choose){rest=Date.now()+(p.rest||90)*1000}if(r.choose)p.pick=r.choose;save();return r}
function endWorkout(){const D=S.draft;for(const id in D.plans)closeLift(id,true);const n={id:'w'+Date.now(),day:D.day,from:D.from,t:localT(),climbAfter:!!D.climb,gym:D.gym,feel:D.feel,minutes:Math.round((Date.now()-D.t0)/6e4),items:listItems(D.plans,D.items),ops:D.ops||[]};S.draft=null;open=null;rest=null;if(n.items.length){S.sessions.push(n);const w=S.week&&S.week.days.find(x=>x.day===D.from);if(w)w.done=true}tab=n.items.length?'history':'today';msg=n.items.length?'Saved.':'Nothing was logged, so nothing was saved.';save()}
// ---- screens
const btn=(a,t,x='')=>`<button data-a="${a}" ${x}>${t}</button>`,sel=(k,opts,v)=>`<select data-k="${k}">${opts.map(o=>`<option value="${esc(o[0])}" ${String(o[0])===String(v)?'selected':''}>${esc(o[1])}</option>`).join('')}</select>`;
const fmt=(t,l)=>t.unit==='seconds'?`${t.r} sec`:l.ex.load==='bodyweight'?`${t.r} reps`:l.ex.load==='added'?`+${t.w} lb × ${t.r}`:`${t.w} lb × ${t.r}`;
let form={gym:null,feel:'good',minutes:null,crutch:false,climb:null,fingers:false},cf={grade:null,same:'',mid:null};const localT=()=>Date.now()/864e5-new Date().getTimezoneOffset()/1440;
const hm=h=>{const m=Math.round(h*60);return `${Math.floor(m/60)}h ${m%60}m`};let paste=false;
// a shortcut can copy a list as many clipboard items, and readText only gives the first, so read them all
const clip=async()=>{const c=navigator.clipboard;if(!c.read)return c.readText();const out=[];for(const i of await c.read()){const y=i.types.find(x=>x==='text/plain')||i.types.find(x=>x.startsWith('text/'));if(y)out.push(await(await i.getType(y)).text())}return out.join('\n')};
function vSleep(){const a=Z.advise(S.sleep||[],today()),box=paste?`<label>Paste here</label><textarea id=slp rows=3></textarea>${btn('sleepsave','Save sleep')}`:'';if(!a)return `<div class=line><span class=mu>Last night's sleep</span>${btn('sleep','Paste from Gym Sleep','class=link')}</div>${box}`;
 return `<p class=mu>You slept ${hm(a.hours)}.${a.feel==='good'?'':` Suggested: <b>${a.feel==='okay'?'Okay':'Rough'}</b>, ${a.why.join(' and ')}. Your call.`}</p>`}
function takeSleep(t){const n=Z.parse(t,today());if(n.ask){msg=n.ask;return}S.sleep=(S.sleep||[]).filter(x=>x.day!==n.day).concat(n).sort((a,b)=>a.day-b.day);paste=false;msg='Sleep saved: '+hm(n.hours)+'.';save()}
function vToday(){if(S.draft)return open?vLift():vWorkout();const w=week(),d=today(),t=w.days.find(x=>x.day===d&&!x.done);if(form.minutes==null)form.minutes=t?t.minutes:90;if(form.climb==null)form.climb=!!(S.climbDays[dow(d)]&&allowed().length);
 return `${TOPO}<h1>${dstr(d)}</h1><section><h2>Start a workout</h2><label>How do you feel?</label><div class=row>${['good','okay','rough'].map(f=>btn('feel',f[0].toUpperCase()+f.slice(1),`data-v=${f} class="${form.feel===f?'on':''}"`)).join('')}</div>${vSleep()}
 <label>Minutes</label><div class=row>${[45,60,90,120,150,210].map(m=>btn('min',m,`data-v=${m} class="${form.minutes==m?'on':''}"`)).join('')}</div><label>Where are you lifting?</label><div class=row>${S.gyms.map((g,i)=>btn('gympick',esc(g.name),`data-i=${i} class="${form.gym===i?'on':''}"`)).join('')}</div>
 <div class=row>${btn('tog','Climbing after',`data-v=climb class="${form.climb?'on':''}"`)}${btn('tog','Sore fingers',`data-v=fingers class="${form.fingers?'on':''}"`)}${S.injuries.some(i=>i.active)?btn('tog','Crutch day',`data-v=crutch class="${form.crutch?'on':''}"`):''}</div>${vPreview(d)}</section>
 <section><h2>Protein today</h2><div class=row>${btn('protein',S.protein[d]?'Hit it ✓':'Hit my protein',`class="${S.protein[d]?'on':''}"`)}</div></section>
 ${vPT()}${vFinger()}${vSideCard()}<section><h2>Your ideal week</h2><p><small>Each day adjusts to your gym, injuries and energy when you start it.${S.extra>0?` Weekly sets are up ${Math.round(S.extra*100)}% after good weeks.`:''}</small></p>${w.days.map(x=>`<p><b>${dstr(x.day)}</b>${x.done?' ✓':''}<br><small>${x.items.map(i=>esc(nm(i.id))+(i.flag?' ⚠︎':'')).join(', ')||'Nothing planned'}</small></p>`).join('')}${w.notes.map(n=>`<p class=note>${esc(n)}</p>`).join('')}${btn('replan','Replan the rest of the week')}</section>`}
const why=c=>c?`<small>${esc(c)}</small>`:'';
function vIdeal(items,from,d){return `<h2 class=gap>${from!=null&&from!==d?`${dstr(from)}'s ideal workout`:"Today's ideal workout"}</h2>${items.map(i=>`<div class=line><span>${esc(nm(i.id))}</span><small>${i.sets} sets</small></div>`).join('')||'<p>Nothing planned.</p>'}`}
function vPreview(d){const src=srcDay();if(form.gym==null||!S.gyms[form.gym])return `${vIdeal(src.items,src.day,d)}<p><small>This is the best version for your week, with every machine and no limits. Pick your gym and it adjusts.</small></p>${btn('start','Pick your gym to start','class="big wait"')}`;
 const L=pickLifts(form),out=L.changes.filter(c=>!c.to);return `<h2 class=gap>Your workout at ${esc(gym().name)}</h2>${L.items.map(i=>`<div class=chg><div class=line><span>${esc(nm(i.id))}${i.flag?' ⚠︎':''}</span><small>${i.sets} sets</small></div>${i.was?why(`Instead of ${nm(i.was).toLowerCase()}. ${i.why}.`):i.added?why(`Added. ${i.why}.`):''}</div>`).join('')||'<p>Nothing fits these choices.</p>'}${out.length?`<label>Left out</label>${out.map(c=>`<div class=chg><div class=line><span class=gone>${esc(nm(c.from))}</span></div>${why(c.why+'.')}</div>`).join('')}`:''}${L.changes.length?`<details><summary>See the ideal version</summary>${vIdeal(L.ideal,L.from,d)}</details>`:'<p><small>Nothing had to change. This is the ideal version.</small></p>'}${btn('start','Start this workout','class=big')}`}
function vWorkout(){const D=S.draft;return `${TOPO}<h1>${esc(D.gym||'Workout')}</h1><p class=mu>${D.items.filter(i=>D.plans[i.id]&&D.plans[i.id].closed).length} of ${D.items.length} lifts done</p>${D.items.map(i=>{const p=D.plans[i.id];return `<button class="item ${p&&p.closed?'done':''}" data-a=open data-id=${i.id}><b>${esc(nm(i.id))}</b><small>${p&&p.closed?esc(p.note):p?`${p.done.length} of ${p.planned.length} sets`:`${i.sets} sets${i.light?', light':''}`}${i.flag?' · ⚠︎ '+esc(i.flag):''}</small>${i.was&&i.why?`<small>Instead of ${esc(nm(i.was).toLowerCase())}: ${esc(i.why)}</small>`:''}</button>`}).join('')}${D.cut.length?`<p class=note>Left out for time: ${D.cut.map(nm).join(', ')}</p>`:''}${vSideWork()}${btn('end','Finish workout','class=big')}${btn('discard',arm==='draft'?'Tap again to throw this workout away':'Discard this workout','class=link')}`}
const num=(k,v,u)=>`<span class=num><input data-e=${k} inputmode=decimal aria-label="${u}" value="${v}"> ${u}</span>`;
let es=null,seeing=null;
function setRows(w,id,sets,l){return sets.map((d,i)=>{const u=l.ex.load==='seconds'?'seconds':undefined;if(!(es&&es.w===w&&es.id===id&&es.n===i))return `<button class="item set" data-a=eset data-w="${w}" data-id=${id} data-n=${i} data-v='${JSON.stringify({w:d.w,r:d.r,left:d.left==null?null:d.left})}'><b>Set ${i+1}: ${fmt({w:d.w,r:d.r,unit:u},l)}</b><small>${d.left!=null?`${d.left===5?'5+':d.left} RIR · `:''}Tap to change</small></button>`;
 return `<section class=editing><h2>Change set ${i+1}</h2>${['bodyweight','seconds'].includes(l.ex.load)?'':`<div class=step>${btn('eadj','−',`data-k=w data-v=-${l.inc}`)}${num('w',es.v.w,'lb')}${btn('eadj','+',`data-k=w data-v=${l.inc}`)}</div>`}<div class=step>${btn('eadj','−','data-k=r data-v=-1')}${num('r',es.v.r,u||'reps')}${btn('eadj','+','data-k=r data-v=1')}</div>${u?'':`<label>How many more could you have done?</label><div class=row>${[0,1,2,3,4,5].map(n=>btn('eleft',n===5?'5+':n,`data-v=${n} class="${es.v.left===n?'on':''}"`)).join('')}</div>`}<div class=row>${btn('esave','Save change','class=on')}${btn('edel','Delete set')}${btn('ecancel','Cancel')}</div></section>`}).join('')}
const goodSet=v=>Number.isFinite(v.w)&&v.w>=0&&v.w<=1500&&Number.isFinite(v.r)&&v.r>=0&&v.r<=100;
function vSession(){const x=S.sessions.find(q=>q.id===seeing);if(!x){seeing=null;return vHistory()}return `<button data-a=unsee class=link>‹ Progress</button><h1>${dstr(x.day)}</h1>${x.items.map(i=>`<h2 class=gap>${esc(nm(i.id))}</h2>${setRows(x.id,i.id,i.sets,lift(i.id))}`).join('')}${btn('delwork',arm===x.id?'Tap again to delete this workout':'Delete this workout',`class=no data-v="${x.id}"`)}<p><small>Changing or deleting something here also corrects your weights, charts and next targets.</small></p>`}
const TOPO='<svg class=topo aria-hidden=true viewBox="0 0 390 330" preserveAspectRatio="xMidYMin slice"><path d="M-10 120C60 70 120 90 190 60S330 10 400 40M-10 160C60 105 130 125 200 92S330 45 400 72M-10 205C70 145 135 165 210 128S335 84 400 108M-10 255C75 190 145 208 220 168S340 126 400 148M-10 305C80 238 150 252 228 212S342 172 400 192M262 76c22-16 62-14 74 6s-10 40-40 42-54-34-34-48zM276 84c14-9 40-8 48 5s-7 25-26 26-34-23-22-31z"/></svg>';
let more=false;
// today's sets as a ridge: done in gold, the one in hand ringed, the rest dotted
function ridge(p,l){const kind=l.ex.load,v=x=>kind==='bodyweight'||kind==='seconds'?x.r:x.w,now=p.closed||!p.target?null:p.target,later=p.mode==='find'||p.closed?[]:p.planned.slice(p.i+1),all=[...p.done.map(d=>({...d,k:0})),...(now?[{...now,left:null,k:1}]:[]),...later.map(d=>({...d,left:null,k:2}))];if(!all.length)return'';
 const vs=all.map(v),lo=Math.min(...vs),hi=Math.max(...vs),n=all.length,X=i=>n===1?195:52+i*(286/(n-1)),Y=x=>hi===lo?52:80-(x-lo)/(hi-lo)*40,pt=[[0,108]];
 all.forEach((q,i)=>{const x=X(i),y=Y(v(q));if(i)pt.push([(X(i-1)+x)/2,Math.min(110,Math.max(y,Y(v(all[i-1])))+24)]);else pt.push([x/2,Math.min(108,y+34)]);pt.push([x,y])});pt.push([(X(n-1)+390)/2,98],[390,100]);
 const cut=all.filter(q=>q.k<2).length*2+1,J=z=>z.map(q=>q.map(c=>c.toFixed(1)).join(' ')).join('L'),big=n<=4,lab=q=>kind==='bodyweight'?`${q.r}`:kind==='seconds'?`${q.r} sec`:`${kind==='added'?'+':''}${q.w} × ${q.r}`;
 return `<svg class=ridge role=img aria-label="${esc(all.map((q,i)=>`Set ${i+1}, ${lab(q)}, ${['done','now','next'][q.k]}`).join('. '))}" viewBox="0 0 390 138"><path class=fill d="M${J(pt)}V138H0Z"/><path class=dash d="M${J(pt.slice(cut-1))}"/><path class=ln d="M${J(pt.slice(0,cut))}"/>${all.map((q,i)=>`<circle class=k${q.k} cx="${X(i).toFixed(1)}" cy="${Y(v(q)).toFixed(1)}" r="${[6,9,5][q.k]}"/>${big||q.k===1?`<text x="${X(i).toFixed(1)}" y="${(Y(v(q))-15).toFixed(1)}">${q.k===1?'now':lab(q)}</text>`:''}<text class=mu x="${X(i).toFixed(1)}" y="130">${q.k===0&&Number.isFinite(q.left)&&!q.assumed?(q.left===5?'5+':q.left)+(big?' RIR':''):big?'Set '+(i+1):i+1}</text>`).join('')}</svg>`}
// the bar as it should look right now, drawn to scale from real plate sizes
function vBar(l,w){const ty=B2.typeOf(l.ex,(S.barOf||{})[l.id]);if(!ty)return'';const L=B2.load(w,ty,gym()),q=3.7,c=175,y=35,hf={oly:95,light:95,ez:61,trap:52}[ty],sl=ty==='ez'?26:ty==='trap'?38:60,ps=(L.side||[]).map(p=>[p,...B2.look(p,gym())]),need=ps.reduce((a,p)=>a+p[2]*q+.8,12);let g=ty==='ez'?`<path class=bar d="M${c-hf} ${y}h26l12 -8l12 16l11 -8l11 8l12 -16l12 8h26"/>`:ty==='trap'?`<path class=bar d="M${c-hf} ${y}l22 -22h60l22 22l-22 22h-60z"/>`:`<path class=bar d="M${c-hf} ${y}H${c+hf}"/>`;
 for(const d of[-1,1]){let x=c+d*hf;g+=`<path class=slv d="M${x} ${y}h${d*Math.max(sl,need)}"/><rect class=col x="${Math.min(x,x+d*4)}" y="${y-7}" width="4" height="14"/>`;x+=d*5;for(const[,h,t,f,e]of ps){g+=`<rect class=pl x="${Math.min(x,x+d*t*q).toFixed(1)}" y="${(y-h*q/2).toFixed(1)}" width="${(t*q).toFixed(1)}" height="${(h*q).toFixed(1)}" rx="1.2" style="fill:${f};stroke:${e||'none'}"/>`;x+=d*(t*q+.8)}}
 const half=hf+Math.max(sl,need)+4,vb=Math.max(175,half);return `<div class=plates><svg role=img aria-label="${esc(L.name)}, ${L.side?(L.side.join(' plus ')||'no plates')+' on each side':esc(L.bad)}" viewBox="${c-vb} 0 ${vb*2} 70">${g}</svg><div class=line><button data-a=barswap class=link>${esc(L.name)}, ${L.bar} lb</button><b class="${L.bad?'warn':''}">${L.bad?esc(L.bad):L.side.length?L.side.join(' + ')+' each side':'Empty bar'}</b></div></div>`}
function vLift(){const D=S.draft,id=open,it=D.items.find(x=>x.id===id),p=D.plans[id],l=lift(id),pos=D.items.indexOf(it)+1;let h=`${TOPO}<div class=top><button data-a=back class=link>‹ All lifts</button><span class=mu>Lift ${pos} of ${D.items.length}</span></div><h1>${esc(nm(id))}</h1>`;
 if(!p)return h+(l.ex.load==='added'&&!S.bw?`<label>Body weight today, lb</label><input id=n inputmode=decimal>${btn('bw','Save','class=big')}`:`<p>Pick a light weight you could lift about 12 times.</p><input id=n inputmode=decimal placeholder="lb">${btn('startw','Start here','class=big')}`)+btn('swap','Alternative','class=link');
 const notes=[...new Set([...(p.notes||[]),...(p.conditions||[]),...(p.why||[])])],rows=()=>setRows('draft',id,p.done.map(d=>({w:d.w,r:d.r,left:d.assumed?null:d.left})),l),said=notes.length?`<p class=note>${notes.map(esc).join('. ')}</p>`:'';
 if(p.pick)return h+said+ridge(p,l)+rows()+`<section><h2>What do you want to do?</h2><div class=row>${p.pick.map(c=>btn('pain',c,`data-v="${c}"`)).join('')}</div>${btn('nopain','I tapped Pain by mistake','class=link')}</section>`;
 if(p.closed)return h+ridge(p,l)+`<p><b>${esc(p.note)}</b></p>`+rows()+btn('back','Next lift','class=big');
 const t=p.target,e=edit||(edit={w:t.w,r:t.r,left:null}),load=!['bodyweight','seconds'].includes(l.ex.load),sec=t.unit==='seconds',hs=l.hist.slice(-8).map(x=>x.top.max),on=more||(es&&es.w==='draft');
 return h+`<div class=target><div class=huge>${load?`${l.ex.load==='added'?'+':''}${t.w}<i>lb</i><em>× ${t.r}</em>`:`${t.r}<i>${sec?'sec':'reps'}</i>`}</div>${sec?'':`<div class=rir>Target effort: ${t.left} RIR</div><p class=mu>Do all ${t.r}${p.mode==='find'?', then stop, even if it is easy':''}. You should have ${t.left} more in you.</p>`}<div id=rest></div></div>${said}
 ${p.warmup&&p.warmup.length&&!p.done.length?`<div class=line><span>Warm up: ${p.warmup.map(x=>(l.ex.load==='added'?'+':'')+x.w+' × '+x.r).join(', ')}</span>${p.eased?'':btn('heavy','Felt heavy','class=link')}</div>`:''}
 ${ridge(p,l)}<div class=deck>${on?`${rows()}${hs.length>1?`<p class=mu>Estimated max, last ${hs.length} workouts. Best ${Math.round(Math.max(...hs))} lb</p>${line(hs,' pounds')}`:''}`:''}
 <div id=bar>${load?vBar(l,e.w):''}</div><div class=steps>${load?`<div class=step>${btn('adj','−',`data-k=w data-v=-${l.inc} aria-label="Less weight"`)}${num('w',e.w,'lb')}${btn('adj','+',`data-k=w data-v=${l.inc} aria-label="More weight"`)}</div>`:''}<div class=step>${btn('adj','−','data-k=r data-v=-1 aria-label="Fewer reps"')}${num('r',e.r,sec?'sec':'reps')}${btn('adj','+','data-k=r data-v=1 aria-label="More reps"')}</div></div>
 <p class=ask>${sec?'How hard was it? Tapping saves the set':'<b>How many more could you have done?</b>'}</p><div class="row six">${[0,1,2,3,4,5].map(n=>btn('log',n===5?'5+':n,`data-v=${n}`)).join('')}</div><div class=foot>${btn('log','Save without answering','class=link')}${p.done.length||hs.length>1?btn('more',on?'Hide sets and trend':'Sets and trend','class=link'):''}</div>
 <div class=foot>${btn('swap','Alternative','class=link')}${btn('hurt','Pain','class=link')}${btn('stop','Done with lift','class=link')}</div></div>`}
const U=g=>g.unit==='sec'?'seconds':'reps',sideOn=()=>S.side.on&&S.side.goals[S.side.on],likeOf=g=>g.like?ex(g.like):null;
const coreSlot=D=>D.items.find(i=>i.muscle==='core'&&!D.plans[i.id]);
const sideWait=(g,D)=>G.wait(g,{day:D.day,spare:D.minutes-G.minutes(D.items),cut:D.cut.length>0,coreSlot:!!coreSlot(D),feel:D.feel,climbing:K.liftingEffect(S.climbs,D.day).verdict,climbs:climbList().filter(x=>!(x.planned&&x.day===D.day)).concat(D.climb?[{day:D.day,effort:'limit'}]:[]),fingersSore:D.fingers,health:health(),crutch:D.crutch,bar:gym().has.includes('bar'),like:likeOf(g)});
// the active goal, or a reached one that is due its small weekly dose
function sideNow(D){const g=sideOn();if(g&&(!sideWait(g,D)||sideWait(g,D)==='done today'))return g;const k=Object.values(S.side.goals).find(x=>x!==g&&G.done(x)&&x.keep&&['done today',null].includes(sideWait(x,D)));return k||(g&&!(G.done(g)&&!g.keep)?g:null)}
let anyway=false;const sideFull=D=>D.cut.length>0||D.minutes-G.minutes(D.items)<12;
function vSideWork(){const D=S.draft,g=sideNow(D);if(!g)return'';const w=sideWait(g,D);if(w&&!(anyway&&w!=='done today'))return `<section><h2>Side goal: ${esc(g.name)}</h2><p>${w==='done today'?'Done for today ✓':'Not today: '+esc(w)+'.'}</p>${w==='done today'?btn('sideundo','Undo','class=link'):btn('sideany','Do it anyway','class=link')}</section>`;
 const s=G.session(g,D.day),n=G.note(g,health(),D.day,D.crutch,likeOf(g)),c=!w&&g.core&&sideFull(D)&&coreSlot(D);return `<section><h2>Side goal: ${esc(g.name)}</h2><p>${c?`Takes the place of ${esc(nm(c.id).toLowerCase())} today.`:'After your lifts.'}</p>${n?`<p class=note>${esc(n)}</p>`:''}${s.test?`<div class=target><div class=rir>Test: ${esc(s.step.name)}</div><small>One clean best effort. This step's target is ${s.step.target} ${U(g)}.</small></div><label>Your best, ${U(g)}</label><input id=sb inputmode=numeric placeholder="${g.best||''}">${btn('sidetest','Save test','class=big')}`:`<div class=target><div class=huge>${s.sets} × ${s.amount} ${g.unit==='sec'?'sec':''}</div><div class=rir>${esc(s.step.name)}</div><small>${s.keep?'A small dose to keep what you earned.':'Easy practice, about 60% of your best.'} Rest 2 minutes between sets.</small></div>${btn('sidedone','Did it','class=big')}`}${g.tip?`<p><small>${esc(g.tip)}</small></p>`:''}</section>`}
let ng=null; // the goal being added: { text, skill, target, unit, pull }
function readGoal(){const v=G.read(ng.text);ng.skill=v.skill;ng.target=v.target;if(v.unit)ng.unit=v.unit}
const goalOf=()=>ng.skill?G.make(ng.skill,ng.target==null?undefined:ng.target):G.custom(ng.text,ng.unit,ng.target,ng.pull);
function vGoalRead(){if(!ng.text.trim())return `<p><small>Type it in your own words, or tap one:</small></p><div class=row>${['10-second front lever','50 pull-ups in a row','30-second L-sit'].map(x=>btn('gtry',x,`data-v="${x}"`)).join('')}</div>`;
 const g=goalOf(),k=G.SKILLS.find(x=>x.id===ng.skill);return `${ng.skill?`<p class=read>I read this as: <b>${esc(g?g.name:k.name)}</b></p>`:'<p class=note>I don\'t know this one, so I can\'t build its steps. I can still track it with a number.</p>'}
 <div class=line><span>${ng.skill&&ng.target==null?'Target, or keep mine':'Target'}</span><input id=gt data-g=target inputmode=numeric value="${ng.target!=null?ng.target:k?k.def:''}"></div>${ng.skill?`<label>Not that? Pick it</label>`:`<div class=row>${btn('gunit','reps',`data-v=reps class="${ng.unit==='reps'?'on':''}"`)}${btn('gunit','seconds',`data-v=sec class="${ng.unit==='sec'?'on':''}"`)}${btn('gpull','Uses pulling or grip',`class="${ng.pull?'on':''}"`)}</div><label>Or pick one I know</label>`}${sel('gskill',[['','Something else'],...G.SKILLS.map(x=>[x.id,x.name])],ng.skill||'')}
 ${g?`<label>Steps</label><p><small>${g.steps.map(x=>`${esc(x.name)} ${x.target}${g.unit==='sec'?' sec':''}`).join(' → ')}</small></p>${G.advice(g).map(n=>`<p class=note>${esc(n)}</p>`).join('')}${likeOf(g)&&H.check(likeOf(g),health(),{day:today()}).level==='avoid'?'<p class=note>Your injury settings say not yet, so it will wait until you change that.</p>':''}`:''}`}
function vSideCard(){const g=sideOn();if(ng)return `<section id=newgoal><h2>New side goal</h2><input id=gx data-g=text placeholder="Front lever for 20 seconds" value="${esc(ng.text)}"><div id=gread>${vGoalRead()}</div>${btn('gadd','Add this goal','class=big')}${btn('gcancel','Cancel','class=link')}</section>`;
 const L=Object.entries(S.side.goals);return `<section><h2>Side goal</h2>${L.length?`<label>Working on</label>${sel('side',[['','None right now'],...L.map(([k,v])=>[k,v.name+(G.done(v)?' ✓':'')])],S.side.on||'')}`:'<p><small>Something specific you want to achieve, like a 10-second front lever. It only gets time that climbing and lifting leave free.</small></p>'}${!g?'':G.done(g)?`<p><b>Reached ✓</b> Pick your next one.</p>${btn('gkeep',g.keep?'Keeping it with a small weekly dose ✓':'Keep it with a small weekly dose',`class="${g.keep?'on':''}"`)}`:`<p><b>Step ${g.step+1} of ${g.steps.length}: ${esc(g.steps[g.step].name)}, ${g.steps[g.step].target} ${U(g)}</b><br><small>${g.best!=null?`Best test: ${g.best}. `:'Starts with a test. '}${g.step===g.steps.length-1?'One good test finishes it.':`Good tests: ${g.passes} of 2.`} It shows up under your lifts during a workout.</small></p>${line(g.log.filter(l=>l.test&&l.step===g.step).map(l=>l.best),' '+U(g))}<div class=row>${g.step?btn('sidestep','Easier step','data-v=-1'):''}${g.step<g.steps.length-1?btn('sidestep','Harder step','data-v=1'):''}</div>`}<div class=row>${btn('gnew','Add a side goal')}${g?btn('gdel',arm==='goal'?'Tap again to delete':'Delete this goal'):''}</div></section>`}
function vSwap(){const D=S.draft,it=D.items.find(x=>x.id===open),s=C.swaps(open,{day:D.day,crutch:D.crutch,fingersSore:D.fingers},{comp:S.comp,climbs:climbList().filter(x=>!(x.planned&&x.day===D.day)).concat(D.climb?[{day:D.day,effort:S.climbDays[dow(D.day)]||'limit'}]:[]),health:health(),gym:gym()},cat,D.items.map(x=>x.id),S.chosen).list;return `<h1>Instead of ${esc(nm(open))}</h1>${s.map((id,i)=>`<button class=item data-a=pick data-id=${id}><b>${i+1}. ${esc(nm(id))}</b></button>`).join('')||'<p>Nothing else here works the same muscle today.</p>'}${btn('drop','Skip this lift')}${btn('unswap','Never mind')}`}
const gr=(st,v)=>GR[K.disc(st)].map(x=>[x,x]);
function vFinger(){if(!S.homeBoard)return'';const f=K.fingerPlan(S.holds,S.climbs,today(),{climbDays:climbList().filter(c=>c.planned).map(c=>c.day),sore:form.fingers,back:S.climbs.length>0}),p=f.plan;return `<section><h2>Fingers at home, level ${f.lvl+1}</h2>${f.skip?`<p>Not today: ${esc(f.skip)}.</p>`:`<p><b>${p.sets} × ${p.secs} seconds</b>, about ${p.effort}% effort</p><p><small>${esc(p.text)}</small></p>${(f.why||[]).map(w=>`<p class=note>${esc(w)}</p>`).join('')}<label>Did it. Any finger pain?</label><div class=row>${[[0,'None'],[2,'A little'],[5,'Yes']].map(([v,t])=>btn('held',t,`data-v=${v}`)).join('')}</div>`}</section>`}
function vBack(){if(!S.ret)return'';const w=K.wayBack(S.ret,S.climbs,allowed(),today(),S.old||{});if(w.done)return'';if(w.waiting)return `<section><h2>Your way back</h2><p>${esc(w.text)}</p></section>`;return `<section><h2>Your way back: step ${w.stage+1} of ${K.STAGES.length}</h2><p><b>${esc(w.name)}</b></p>${w.usable?`<p>${w.rope?'Ropes up to about '+w.rope+'. ':''}${w.boulder?'Boulders up to about '+w.boulder+'. ':''}About ${w.perWeek} days a week.</p><p><small>Body tension: ${esc(w.tension)}. ${w.sessions} sessions, week ${w.weeks+1}.</small></p>`:'<p>The climbing in this step is not marked OK yet.</p>'}${[w.hold,w.blocked,w.landing].filter(Boolean).map(n=>`<p class=note>${esc(n)}</p>`).join('')}${w.ready?'<p><b>Ready for the next step.</b></p>':''}<div class=row>${S.ret.stage?btn('stage','Go back a step','data-v=-1'):''}${btn('stage','Next step','data-v=1')}</div></section>`}
let cdisc=null,cview='pitch',csum=null,demo=null,sample=null;
const uniq=(dsc,from)=>{const m={};for(const x of S.climbs)if(K.disc(x.style)===dsc&&x.day>from)for(const c of x.climbs||[]){m[c.id]=m[c.id]||{g:c.grade,sent:false};if(c.res!=='fell')m[c.id].sent=true}return Object.values(m)};
// goals as pitches on a wall, easiest at the bottom, with a marker for where he is now
function vPitch(G){const RANK={peak:0,project:1,consistent:2},L=G.filter(x=>!x.bad&&K.disc(x.style)===cdisc).sort((a,b)=>K.num(b.grade)-K.num(a.grade)||RANK[a.type]-RANK[b.type]);if(!L.length)return'<p class=mu>No goals here yet.</p>';
 const n=L.length,gap=n>4?100:116,H=n*gap+84,xs=[92,142,104,130,78],P=L.map((g,i)=>[xs[(n-1-i)%5],52+i*gap]);let at=n;while(at>0&&L[at-1].done)at--;const lowY=at===n?H-26:P[at][1],hiY=at===0?0:P[at-1][1],lowX=at===n?80:P[at][0],my=at===0?16:(lowY+hiY)/2+(at===n?0:6),mx=at===0?P[0][0]+14:(lowX+P[at-1][0])/2;
 const curve=z=>z.map((q,i)=>i?`C${z[i-1][0]} ${((z[i-1][1]+q[1])/2).toFixed(0)} ${q[0]} ${((z[i-1][1]+q[1])/2).toFixed(0)} ${q[0]} ${q[1]}`:`M${q[0]} ${q[1]}`).join(''),up=[[70,H],...P.slice(at).reverse(),[mx,my]],todo=[[mx,my],...P.slice(0,at).reverse()],wall=[];for(let y=0,i=0;y<H+100;y+=100,i++)wall.push(`${[176,198,160,186,150,172,140][i%7]} ${Math.min(y,H)}`);
 return `<svg class=pitch role=img aria-label="${esc(L.map(g=>`${g.grade} ${g.type}: ${g.done?'done':(g.have||0)+' of '+g.need}`).join('. '))}" viewBox="0 0 390 ${H}"><path class=fill d="M0 0L${wall.join('L')}L0 ${H}Z"/><path class=edge d="M${wall.join('L')}"/><path class=ln d="${curve(up)}"/>${at?`<path class=dash d="${curve(todo)}"/>`:''}${L.map((g,i)=>{const now=i===at-1;return `<circle class=${g.done?'k0':'k2'} cx="${P[i][0]}" cy="${P[i][1]}" r="9"/><text class="gr ${g.done||now?'':'mu'}" x="212" y="${P[i][1]+3}">${esc(g.grade)} ${esc(g.type)}</text><text class="${now?'ac':'mu'}" x="212" y="${P[i][1]+23}">${g.done?'Done':g.type==='peak'?'One send to go':`${g.have||0} of ${g.need} climbs`}${cdisc==='wall'?', '+K.STYLES[g.style].toLowerCase():''}</text>`}).join('')}<circle class=k1 cx="${mx}" cy="${my}" r="12"/><text x="212" y="${my+5}">${at?'You are here':'Top of the wall'}</text></svg>`}
// what he sends and misses at each grade
const pyr=(m,ks,key)=>{const max=Math.max(...ks.map(k=>m[k][0]+m[k][1]));return `<div class=pyr>${ks.map(k=>`<b class=gr>${esc(k)}</b><span class=pb><span class=s style="width:${m[k][0]/max*100}%"></span><span class=m style="width:${m[k][1]/max*100}%"></span></span><span>${m[k][0]}<span class=mu> of ${m[k][0]+m[k][1]}</span></span>`).join('')}</div><p class="mu key"><span class=s></span>Sent<span class=m></span>Not sent yet${key}</p>`},hard=ks=>ks.sort((a,b)=>K.num(b)-K.num(a));
function vPyr(){const key=g=>cdisc==='boulder'?g:g.replace(/[a-d]$/,''),m={};for(const c of uniq(cdisc,today()-42)){const k=key(c.g);m[k]=m[k]||[0,0];m[k][c.sent?0:1]++}const ks=hard(Object.keys(m)).slice(0,8);return ks.length?pyr(m,ks,'. Last six weeks.'):'<p class=mu>Log a few climbs and your pyramid builds here.</p>'}
const homeGym=()=>(S.gyms.find(g=>g.climb)||{}).name,CT={flash:'first try'};
// what one session came to, shown right after saving and from the list
function vSum(){const c=S.climbs[csum],q=c.climbs||[],sent=q.filter(x=>x.res!=='fell'),m={},d=today(),name=K.STYLES[c.style],rest=S.climbs.filter(x=>x!==c),G=(S.goals||[]).filter(g=>K.disc(g.style)===K.disc(c.style)),mine=G.filter(g=>g.style===c.style).map(g=>[K.goalStatus(g,S.climbs,d,homeGym()),K.goalStatus(g,rest,d,homeGym())]).filter(x=>!x[0].bad),other=[...new Set(G.filter(g=>g.style!==c.style).map(g=>K.STYLES[g.style].toLowerCase()))],F=K.fingers(S.climbs,S.holds,localT(),form.fingers);for(const x of q){m[x.grade]=m[x.grade]||[0,0];m[x.grade][x.res==='fell'?1:0]++}
 return `<h1>${name}</h1><p class=mu>${dstr(c.day)}, ${c.effort} session</p>${q.length?`<div class="tp gap"><div><span class=big2>${sent.length} of ${q.length}</span><span class=mu>sent</span></div><div><span class=big2>${sent.length?hard(sent.map(x=>x.grade))[0]:'None'}</span><span class=mu>hardest send</span></div><div><span class=big2>${q.filter(x=>x.res==='flash').length}</span><span class=mu>first try</span></div></div>${pyr(m,hard(Object.keys(m)),'')}`:'<p>No climbs were added to this session.</p>'}
 <section><h2>Your goals</h2>${mine.map(([g,b])=>`<div class=line><span><b>${esc(g.grade)}</b> ${esc(g.type)}</span><span class="${g.have>b.have||g.done&&!b.done?'ac':'mu'}">${g.done?'Done':`${g.have||0} of ${g.need} ${g.need===1?'climb':'climbs'}`}${g.have>b.have?`, +${g.have-b.have} this session`:''}</span></div>`).join('')}${other.length?`<p class=mu>${name} climbs don't count toward your ${other.join(' or ')} goals.</p>`:''}${mine.length||other.length?'':'<p class=mu>No goals for this yet.</p>'}</section>
 <section><h2>Fingers now: ${F.state}</h2></section>${btn('csumx','See your wall','class=big')}<div class=row>${btn('csumx','See your pyramid','data-v=pyr')}</div><div class=foot>${btn('edclimb','Edit',`data-i=${csum} class=link`)}${btn('delclimb',arm==='c'+csum?'Tap again to delete':'Delete',`data-i=${csum} class=link`)}</div>`}
// made-up history so every screen can be seen before there is any. Never saved
function makeSample(){const real=S,T=today();S=JSON.parse(JSON.stringify(real));S.draft=S.cdraft=null;S.lifts={};S.holds=[];
 const L=(id,inc,w,m,g)=>{lift(id);Object.assign(S.lifts[id],{w,r:6,lastDay:T-1,fade:{n:8,sum:.32},hist:Array.from({length:12},(_,i)=>{const v=m+i*g+[0,1,-.6][i%3]*g;return{day:T-34+i*3,counted:true,sets:[v,v*.96,v*.93],top:{w:Math.round((w-(11-i)*g*.8)/inc)*inc,r:6+i%3,left:2,max:v}}})})};
 L('benchFeetUp',5,155,184,1.6);L('chestSupportedRow',5,80,86,1.1);L('seatedDbPress',5,60,70,.7);L('curlSeated',5,35,45,.5);
 const it=(id,w,r)=>({id,note:'Sample',sets:[0,1,2].map(()=>({w,r,left:2}))});S.sessions=[5,3,1,0].map(k=>({id:'x'+k,day:T-k,t:T-k+.7,gym:'Sample gym',feel:'good',ops:[],items:k%2?[it('benchFeetUp',150,7),it('seatedDbPress',55,8)]:[it('chestSupportedRow',80,7),it('curlSeated',35,10)]}));
 S.tape=[{day:T-40,chest:40.2,armR:14.6,thighR:22.1,waist:32.3},{day:T-5,chest:40.6,armR:14.8,thighR:22.1,waist:32}];let n=0;
 const mk=(k,style,g)=>({day:T-k,t:T-k+.8,style,effort:'moderate',gym:homeGym(),climbs:g.split(' ').map(x=>({id:'x'+n++,grade:x.replace(/[-*]/,''),res:x[0]==='-'?'fell':x[0]==='*'?'flash':'sent',tries:x[0]==='*'?1:3}))});
 S.climbs=[mk(20,'boulder','*V3 V4 V4 V5'),mk(18,'lead','*5.9 5.10a 5.10b -5.10d'),mk(15,'boulder','V4 V5 V5 -V6'),mk(12,'lead','*5.10a 5.10a 5.10c -5.11a'),mk(10,'boulder','*V3 V5 V6 -V6'),mk(6,'lead','5.9 5.10b 5.10d 5.11a'),mk(3,'boulder','*V4 V5 V6 -V7 -V7')];
 S.goals=[['V4','consistent','boulder'],['V5','project','boulder'],['V6','consistent','boulder'],['V7','project','boulder'],['V8','peak','boulder'],['5.10a','project','lead'],['5.11a','consistent','lead'],['5.11c','project','lead'],['5.12a','peak','lead']].map(([grade,type,style])=>({grade,type,style}));sample=S;S=real}
const demoBtn=t=>`<p>${btn('demo',t,'class=link')}</p>`;
function ladder(D){const L=GR[K.disc(D.style)];if(cf.mid==null){const last=[...S.climbs].reverse().find(x=>x.style===D.style&&(x.climbs||[]).length),g=last?last.climbs.reduce((a,c)=>K.num(c.grade)>K.num(a)?c.grade:a,last.climbs[0].grade):((S.goals||[]).filter(x=>x.style===D.style&&K.num(x.grade)!=null).sort((x,y)=>K.num(x.grade)-K.num(y.grade))[0]||{}).grade||(K.disc(D.style)==='boulder'?'V3':'5.9');cf.mid=Math.max(3,L.indexOf(g))}
 const hi=Math.min(L.length-1,Math.max(6,cf.mid+3)),lo=hi-6;cf.mid=hi-3;
 return `${hi<L.length-1?btn('ladmv','Harder grades','data-v=3 class=link'):''}<div class=ladder>${L.slice(lo,hi+1).reverse().map(g=>{const mine=D.climbs.filter(c=>c.grade===g),on=cf.grade===g,known=[];if(on)for(const x of [...S.climbs].reverse())if(x.style===D.style&&D.day-x.day<60)for(const c of x.climbs||[])if(c.grade===g&&!known.some(k=>k[0]===c.id))known.push([c.id,`${g} from ${dstr(x.day)}${c.res==='fell'?', not sent yet':''}`]);
  return `<button data-a=lad data-v="${g}" aria-expanded=${on} class="${on?'open':''}"><b class=gr>${g}</b><span class=dots>${mine.map(c=>`<i class=${c.res==='fell'?'m':'s'}></i>`).join('')}</span><span class=mu>${!on&&mine.length?mine.length+' today':''}</span></button>${on?`<div class=how><p>How did it go?</p><div class=row>${[['flash','First try',1],['sent','2 to 3 tries',3],['sent','4 to 10 tries',8],['sent','More than 10',12],['fell','Not sent yet',2]].map(([r,t,n])=>btn('addc',t,`data-v=${r} data-n=${n}`)).join('')}</div>${known.length?`<label>New climb, or one you have tried?</label>${sel('same',[['','New climb'],...known.slice(0,12)],cf.same)}`:''}</div>`:''}`}).join('')}</div>${lo>0?btn('ladmv','Easier grades','data-v=-3 class=link'):''}`}
function vClimb(){const D=S.cdraft,ok=styles(),d=today();if(cdisc==null)cdisc=S.climbs.length?K.disc(S.climbs[S.climbs.length-1].style):'boulder';if(!D&&csum!=null){if(S.climbs[csum])return vSum();csum=null}if(D){const sent=D.climbs.filter(c=>c.res!=='fell').length;return `<div class=top><h1>${K.STYLES[D.style]}</h1><span class=mu>${sent} sent, ${D.climbs.length-sent} not yet</span></div><p class=mu>Tap a grade, then how it went.</p>${ok.includes(D.style)?'':'<p class=note>Not marked OK in your injury settings. You can still log it.</p>'}${ladder(D)}${D.climbs.length?`<h2 class=gap>This session</h2>${D.climbs.map((c,i)=>`<div class=line><span><b>${c.grade}</b> ${c.res==='fell'?'not sent yet':c.res==='flash'?'first try':c.tries>10?'more than 10 tries':c.tries>3?'4 to 10 tries':'2 to 3 tries'}</span>${btn('delc','Remove',`data-i=${i} class=link`)}</div>`).join('')}`:''}
  <h2 class=gap>Anything to note?</h2><div class=row>${[['sore','Sore fingers'],['small','Small holds'],['pain','Other pain'],['afterLift','Lifted first']].map(([k,t])=>btn('cd',t,`data-v=${k} class="${D[k]?'on':''}"`)).join('')}</div><h2 class=gap>How hard was the session?</h2><p class=mu>Tapping one saves it.</p><div class=row>${['easy','moderate','limit'].map(v=>btn('savec',v[0].toUpperCase()+v.slice(1),`data-v=${v}`)).join('')}</div>${btn('dropc','Discard','class=link')}`}
 const home=(S.gyms.find(g=>g.climb)||{}).name,G=(S.goals||[]).map(g=>K.goalStatus(g,S.climbs,d,home)),B=K.balance(S.climbs,d,{allowed:styles(),returning:!!S.ret,focus:S.focus}),L=K.liftingEffect(S.climbs,d),F=K.fingers(S.climbs,S.holds,localT(),form.fingers);
 return `<h1>Climb</h1><p class=mu>Log a session</p><div class="row four">${Object.keys(K.STYLES).map(k=>btn('newc',k==='boulder'?'Boulder':K.STYLES[k],`data-v=${k}`)).join('')}</div>
 <div class=tabs>${[['boulder','Bouldering'],['wall','High wall']].map(([k,t])=>btn('cdisc',t,`data-v=${k} class="${cdisc===k?'on':''}"`)).join('')}<span></span>${[['pitch','Goals'],['pyr','Pyramid']].map(([k,t])=>btn('cview',t,`data-v=${k} class="${cview===k?'on':''}"`)).join('')}</div>${cview==='pitch'?vPitch(G):vPyr()}
 ${vBack()}<section><h2>Fingers now: ${F.state}</h2>${B.suggest?`<p>Next flexible climb: ${B.suggest==='wall'?'high wall':'bouldering'}</p>`:''}<p class=mu>Is lifting hurting your climbing? ${esc(L.verdict[0].toUpperCase()+L.verdict.slice(1))}.</p></section>${vFinger()}<section><h2>Recent sessions</h2>${S.climbs.slice(-10).reverse().map(c=>{const i=S.climbs.indexOf(c);return `<button data-a=csum data-i=${i} class=item><b>${K.STYLES[c.style]}</b><small>${dstr(c.day)}, ${c.effort}<br>${(c.climbs||[]).map(q=>q.grade+(q.res==='fell'?' not sent':'')).join(', ')||'No climbs added'}</small></button>`}).join('')||'<p class=mu>No climbs yet.</p>'}</section>${demo?'':demoBtn('See this page with sample data')}`}
function vPT(){const d=today(),l=ptList().filter(p=>ptDue(p,d)),done=S.ptlog[d]||[];if(!l.length)return'';return `<section><h2>PT today, ${l.filter(p=>done.includes(p.name)).length} of ${l.length}</h2>${l.map(p=>btn('pt',`<b>${done.includes(p.name)?'✓ ':''}${esc(p.name)}</b><small>${esc([p.dose,p.note].filter(Boolean).join(' · '))}</small>`,`data-v="${esc(p.name)}" class="item ${done.includes(p.name)?'done':''}"`)).join('')}</section>`}
let photos=null;function vBody(){const T=S.tape,last=T[T.length-1]||{},a=tapes(),r=phys();if(photos===null){photos=[];kv('readonly',o=>o.getAllKeys()).then(async k=>{photos=[];for(const x of k.filter(x=>String(x).startsWith('photo:')).sort())photos.push([x,await kv('readonly',o=>o.get(x))]);if(tab==='body')soft()})}
 return `<h1>Body</h1><section><h2>Physique: ${r.verdict==='unknown'?'needs 4 tapings and 8 workouts':r.verdict}</h2>${r.muscles.length?`<p>Smaller: ${r.muscles.map(esc).join(', ')}</p>`:''}</section><section><h2>New measurements, inches</h2>${Object.keys(SITES).map(k=>`<div class=line><span>${SITES[k]}</span><input id=m-${k} inputmode=decimal placeholder="${last[k]||''}"></div>`).join('')}${btn('tape','Save measurements','class=big')}</section>
 ${Object.keys(SITES).filter(k=>a[k].length).map(k=>`<section><h2>${SITES[k]}: ${a[k][a[k].length-1]} in${a[k].length>1?` <small>(${(v=>(v>0?'+':'')+v.toFixed(2))(a[k][a[k].length-1]-a[k][0])} since you started)</small>`:''}</h2>${line(a[k],' inches')}</section>`).join('')}
 <section><h2>Photos</h2><label class=file>Add a photo<input type=file id=photo accept="image/*"></label><p><small>Photos stay on this phone and are not in the backup file.</small></p>${photos.length>1?`<div class=two>${[photos[0],photos[photos.length-1]].map(p=>`<figure><img src="${p[1]}" alt=""><figcaption>${dstr(+p[0].split(':')[1])}</figcaption></figure>`).join('')}</div>`:''}${photos.slice().reverse().map(p=>`<div class=line><span>${dstr(+p[0].split(':')[1])}</span>${btn('delphoto',arm===p[0]?'Tap again to delete':'Delete',`data-v="${p[0]}"`)}</div>`).join('')}</section>
 ${(S.sleep||[]).length?`<section><h2>Sleep</h2>${S.sleep.length>1?line(S.sleep.slice(-28).map(x=>x.hours),' hours'):''}${S.sleep.slice(-7).reverse().map(x=>`<div class=line><span>${dstr(x.day)}</span><b>${hm(x.hours)}</b><span class=mu>${x.rhr?x.rhr+' bpm':''}</span>${btn('delsleep','Remove',`data-v=${x.day} class=link`)}</div>`).join('')}</section>`:''}
 <section><h2>Weight</h2><div class=line><span>Pounds</span><input id=wt inputmode=decimal value="${S.bw||''}"></div><div class=row>${btn('weigh','Save')}${btn('health','Save and send to Health')}</div></section>`}let arm=null,reg=null;
const STAT={'too early':'Too early to judge',watch:'Worth watching',stalled:'Stalled',improving:'Improving',"can't tell yet":"Can't tell yet"},MUS={back:'Back',chest:'Chest',shoulders:'Shoulders',sideDelts:'Side delts',biceps:'Biceps',triceps:'Triceps',quads:'Quads',hams:'Hamstrings',core:'Core'};
let seelift=null;const charted=()=>Object.values(S.lifts).filter(x=>x.hist.length&&!['bodyweight','seconds'].includes(x.ex.load)).sort((a,b)=>b.hist.length-a.hist.length),sgn=v=>(v>0?'+':v<0?'−':'')+Math.abs(v);
function spark(v){const lo=Math.min(...v),r=Math.max(...v)-lo||1,p=v.map((y,i)=>[v.length<2?80:2+i*150/(v.length-1),40-(y-lo)/r*32]),j=p.map(q=>q.map(n=>n.toFixed(1)).join(' ')).join('L'),e=p[p.length-1];return `<svg aria-hidden=true viewBox="0 0 160 46"><path class=fill d="M${p[0][0].toFixed(1)} 46L${j}V46Z"/><path class=ln d="M${j}"/><circle class=k0 cx="${e[0].toFixed(1)}" cy="${e[1].toFixed(1)}" r="4"/></svg>`}
function weekBars(){const md=theMode(),T=C.CFG.targets[md]||{},n=doneSets(weekStart(today()));return `<div class=wb>${Object.keys(MUS).filter(m=>T[m]).map(m=>{const g=Math.round(T[m]*(['build','rebuild'].includes(md)&&C.CFG.physique.includes(m)?1+S.extra:1)),x=n[m]||0;return `<span>${MUS[m]}</span><span class=tr><span class="${x>=g?'full':''}" style="width:${Math.min(100,x/g*100)}%"></span></span><b>${x} of ${g}</b>`}).join('')}</div>`}
function vHistory(){if(seelift)return vLiftChart();const L=charted(),a=tapes(),sites=Object.keys(SITES).filter(k=>a[k].length);return `${TOPO}<h1>Progress</h1>${L.length?`<div class=notes>${L.map(x=>{const v=x.hist.map(h=>h.top.max),g=Math.round(v[v.length-1]-v[0]);return `<button data-a=seelift data-v=${x.id}><span class=line><span>${esc(nm(x.id))}</span><b class=ac>${v.length>1?sgn(g):''}</b></span><span class=big2>${Math.round(v[v.length-1])} lb</span>${spark(v.slice(-12))}</button>`}).join('')}</div><p class=mu>Estimated max. Tap a lift for the full chart.</p>`:'<p class=mu>Lift charts start the second time you do a lift.</p>'}${demo?'':demoBtn('See this page with sample data')}
 <h2 class=gap>Sets this week</h2>${weekBars()}${sites.length?`<h2 class=gap>Tape, inches</h2><div class=tp>${sites.map(k=>{const v=a[k],g=+(v[v.length-1]-v[0]).toFixed(2);return `<div><span class=big2>${v[v.length-1]}</span><span class=mu>${SITES[k]}</span><b class="${g?'ac':'mu'}">${v.length>1?sgn(g):''}</b></div>`}).join('')}</div>`:''}
 <h2 class=gap>Workouts</h2>${S.sessions.slice(-30).reverse().map(s=>`<section><div class=line><h2>${dstr(s.day)}</h2>${btn('see','Edit or delete',`data-v="${s.id}" class=link`)}</div>${s.items.map(i=>`<p><b>${esc(nm(i.id))}</b><br><small>${i.sets.map(x=>`${x.w?x.w+' × ':''}${x.r}`).join(', ')}<br>${esc(i.note)}</small></p>`).join('')}</section>`).join('')||'<p class=mu>Your workouts will show up here.</p>'}`}
function vLiftChart(){const x=S.lifts[seelift];if(!x||!x.hist.length){seelift=null;return vHistory()}const v=x.hist.map(h=>h.top.max),n=v.length,lo=Math.min(...v),hi=Math.max(...v),st=[1,2,5,10,20,50,100].find(q=>(hi-lo)/q<=3)||100,b0=Math.floor(lo/st)*st,b1=Math.max(b0+st,Math.ceil(hi/st)*st),Y=q=>150-(q-b0)/(b1-b0)*108,X=i=>n<2?195:40+i*320/(n-1),j=v.map((q,i)=>`${X(i).toFixed(1)} ${Y(q).toFixed(1)}`).join('L'),tk=[];for(let q=b0;q<=b1+1e-6;q+=st)tk.push(q);
 return `<button data-a=unsee class=link>‹ Progress</button><div class=chips>${charted().map(l=>`<button data-a=seelift data-v=${l.id} class="${l.id===x.id?'on':''}">${esc(nm(l.id))}</button>`).join('')}</div><h1>${esc(nm(x.id))}</h1><div class=line><span><span class=huge>${Math.round(v[n-1])}<i>lb</i></span> <span class=mu>estimated max</span></span><b class=ac>${STAT[E.status(Object.values(S.lifts),x)]}</b></div>
 <svg class=chart role=img aria-label="Estimated max from ${Math.round(v[0])} to ${Math.round(v[n-1])} pounds over ${n} workouts" viewBox="0 0 390 210">${tk.map(q=>`<path class=grid d="M0 ${Y(q).toFixed(1)}H390"/>`).join('')}<path class=fill d="M0 210V${Y(v[0]).toFixed(1)}L${j}L390 ${Y(v[n-1]).toFixed(1)}V210Z"/><path class=ln d="M${j}"/><circle class=k0 cx="${X(n-1).toFixed(1)}" cy="${Y(v[n-1]).toFixed(1)}" r="7"/>${tk.map(q=>`<text class="mu l" x="14" y="${(Y(q)-5).toFixed(1)}">${q}</text>`).join('')}<text class=l x="14" y="200">${dstr(x.hist[0].day)}</text>${n>1?`<text class=r x="376" y="200">${dstr(x.hist[n-1].day)}</text>`:''}</svg>
 <div class="tp gap"><div><span class=big2>${sgn(Math.round(v[n-1]-v[0]))} lb</span><span class=mu>since you started</span></div><div><span class=big2>${Math.round(E.fadeOf(x)*100)}%</span><span class=mu>fade per set</span></div><div><span class=big2>${n}</span><span class=mu>${n===1?'workout':'workouts'}</span></div></div><h2 class=gap>Top sets</h2>${x.hist.slice(-10).reverse().map(h=>`<div class=line><span>${dstr(h.day)}</span><b>${h.top.w} × ${h.top.r}</b><span class=mu>${h.top.left===5?'5+':h.top.left} RIR</span></div>`).join('')}`}
function vSettings(){return `<h1>Settings</h1><section><label>Body weight, lb</label><input data-k=bw inputmode=decimal value="${S.bw||''}"></section><section><h2>Minutes per day</h2>${S.days.map((m,i)=>`<div class=line><span>${DAYS[i]}</span><input data-k=day data-i=${i} inputmode=numeric value=${m}>${sel('cday:'+i,[['','No climb'],['easy','Easy climb'],['moderate','Moderate climb'],['limit','Limit climb']],S.climbDays[i])}</div>`).join('')}</section><section><h2>Climbing</h2><div class=row>${btn('board','Hangboard at home',`class="${S.homeBoard?'on':''}"`)}${btn('returning','Coming back from a layoff',`class="${S.ret?'on':''}"`)}</div><label>What comes first?</label>${sel('mode',[['build','Build both'],['hold','Hold physique'],['climbing first','Climbing first']],S.mode||'build')}<label>Next competition</label><input type=date data-k=comp value="${S.comp!=null?new Date(S.comp*864e5).toISOString().slice(0,10):''}"></section>
 ${S.gyms.map((g,i)=>`<section><h2>Gym</h2><input data-k=gymname data-i=${i} value="${esc(g.name)}"><div class=row>${Object.keys(EQ).map(e=>btn('eq',EQ[e],`data-i=${i} data-v=${e} class="${g.has.includes(e)?'on':''}"`)).join('')}</div>${g.has.includes('barbell')||g.has.includes('ezBar')?`<label>What the bars weigh here, lb</label>${Object.keys(B2.BARS).map(k=>`<div class=line><span>${B2.BARS[k][0]}</span><input data-k="bar:${i}:${k}" inputmode=decimal value="${B2.barWeight(g,k)}"></div>`).join('')}<label>Plates here</label><div class=row>${B2.ALL.map(q=>btn('plate',q,`data-i=${i} data-v=${q} class="${(g.plates||B2.PLATES).includes(q)?'on':''}"`)).join('')}</div><div class=row>${btn('bumper','Iron plates',`data-i=${i} data-v= class="${g.bumper?'':'on'}"`)}${btn('bumper','Bumper plates',`data-i=${i} data-v=1 class="${g.bumper?'on':''}"`)}</div>`:''}</section>`).join('')}${btn('addgym','Add a gym')}
 <h2>Injuries</h2>${S.injuries.map((n,i)=>`<section><input data-k=injname data-i=${i} value="${esc(n.name)}"><div class=row>${sel('region:'+i,H.REGIONS.map(r=>[r,r]),n.region)}${btn('injon',n.active?'Active':'Healed',`data-i=${i} class="${n.active?'on':''}"`)}${btn('stand','No standing work',`data-i=${i} class="${n.noStanding?'on':''}"`)}</div><details ${edit==='inj'+i?'open':''}><summary>Exercises: OK, not sure, or not yet</summary>${cat.map(e=>{const v=(n.say||{})[e.id]||'?';return `<div class=line><span>${esc(nm(e.id))}</span>${btn('say',v==='ok'?'OK':v==='no'?'Not yet':'Not sure',`data-i=${i} data-id=${e.id} class="${v==='ok'?'on':v==='no'?'no':''}"`)}</div>`}).join('')}</details></section>`).join('')}${btn('addinj','Add an injury')}
 <section><h2>PT plan</h2><label>One exercise per line: name | sets and reps | daily or days | note</label><textarea data-k=pt rows=5 placeholder="Ankle circles | 2 x 15 | daily">${esc(S.pt)}</textarea></section>
 <section><h2>Backup</h2><div class=row>${btn('backup','Save a backup')}<label class=file>Restore<input type=file id=restore accept=".json,application/json"></label></div><label>Paste a setup code</label><textarea id=setup rows=3></textarea>${btn('setup','Use setup code')}</section>`}
const SAFE=['demo','tab','cdisc','cview','seelift','unsee','csum','csumx'];
function vDemo(f){const real=S;S=sample;try{return `<div class="msg line"><span>Sample data, not yours</span>${btn('demo','Back to mine','class=link')}</div>`+f()}finally{S=real}}
function render(){document.body.className=(tab==='climb'?'route':'contour')+(tab==='today'&&S.draft&&open?' lift':'');const v={today:vToday,climb:vClimb,body:vBody,history:()=>seeing?vSession():vHistory(),settings:vSettings};const y=scrollY;$('#main').innerHTML=(msg?`<p class=msg role=status>${esc(msg)}</p>`:'')+(demo&&(tab==='climb'||tab==='history')?vDemo(v[tab]):swapping&&S.draft&&open?vSwap():v[tab]());$('nav').innerHTML=[['today',S.draft?'Workout':'Today'],['climb','Climb'],['body','Body'],['history','Progress'],['settings','Settings']].map(([k,t])=>`<button data-a=tab data-v=${k} class="${tab===k?'on':''}">${t}</button>`).join('');tick();scrollTo(0,render.keep?y:0);render.keep=false}
// redraw without losing anything half typed
function soft(){const v=[...document.querySelectorAll('#main input[id]:not([type=file]),#main textarea')].map(e=>[e.id?'#'+e.id:`[data-k=${e.dataset.k}]`,e.value]),f=document.activeElement&&document.activeElement.id;render.keep=1;render();for(const[q,x]of v){const e=$(q);if(e)e.value=x}if(f&&$('#'+f))$('#'+f).focus()}
let swapping=false;const tick=()=>{const r=$('#rest');if(!r)return;if(!rest||Date.now()-rest>6e5){r.textContent='';return}const s=Math.ceil((rest-Date.now())/1000);r.textContent=s>0?`Rest ${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`:'Go'};setInterval(tick,500);
let lock=null;const awake=async()=>{try{if(S.draft&&!lock&&navigator.wakeLock){lock=await navigator.wakeLock.request('screen');lock.addEventListener('release',()=>lock=null)}else if(!S.draft&&lock)lock.release()}catch(e){lock=null}};
function valid(o){return o&&o.v===1&&o.lifts&&Array.isArray(o.sessions)&&Array.isArray(o.gyms)&&Array.isArray(o.injuries)&&Array.isArray(o.days)&&o.days.length===7}
const tookCore=(D,g)=>{const c=!sideWait(g,D)&&g.core&&sideFull(D)&&coreSlot(D);if(c){D.items=D.items.filter(x=>x!==c);D.tookCore=c}};
const saveW=()=>{const n=parseFloat($('#wt').value);if(!(n>60&&n<600)){msg='Enter your weight in pounds.';return 0}S.bw=n;S.weights=S.weights||[];S.weights=S.weights.filter(x=>x.day!==today());S.weights.push({day:today(),w:n});msg='Weight saved.';save();return n};
const A={sideany:()=>{anyway=true;render.keep=1},sidetest:()=>{const D=S.draft,g=sideNow(D),n=Math.round(parseFloat($('#sb').value));render.keep=1;if(!(n>=0&&n<=1000)){msg='Enter your best.';return}const was=g.step;tookCore(D,g);G.record(g,D.day,{test:true,best:n});msg=G.done(g)?'Goal reached!':g.step>was?'Next step unlocked.':'Test saved.';save()},sidedone:()=>{const D=S.draft,g=sideNow(D),s=G.session(g,D.day);tookCore(D,g);G.record(g,D.day,s);msg='Practice saved.';render.keep=1;save()},sideundo:()=>{const D=S.draft;G.undo(sideNow(D));if(D.tookCore){D.items.push(D.tookCore);delete D.tookCore}render.keep=1;save()},sidestep:b=>{G.move(sideOn(),+b.dataset.v);render.keep=1;save()},
 gnew:()=>{ng={text:'',skill:null,target:null,unit:'reps',pull:false};render.keep=1},gcancel:()=>{ng=null;render.keep=1},gtry:b=>{ng.text=b.dataset.v;readGoal();render.keep=1},gunit:b=>{ng.unit=b.dataset.v;render.keep=1},gpull:()=>{ng.pull=!ng.pull;render.keep=1},gkeep:()=>{const g=sideOn();g.keep=!g.keep;render.keep=1;save()},gdel:()=>{render.keep=1;if(arm!=='goal'){arm='goal';return}arm=null;delete S.side.goals[S.side.on];S.side.on=null;msg='Side goal deleted.';save()},
 gadd:()=>{render.keep=1;const g=goalOf();if(!g){msg=ng.text.trim()?'Add a target number.':'Type your goal first.';return}const k='g'+Date.now();S.side.goals[k]=g;const first=!sideOn()||G.done(sideOn());if(first)S.side.on=k;ng=null;msg=first?'Side goal added.':'Added to your list. Switch to it under Working on.';save()},
 eset:b=>{es={w:b.dataset.w,id:b.dataset.id,n:+b.dataset.n,v:JSON.parse(b.dataset.v)};render.keep=1},eadj:b=>{const k=b.dataset.k;es.v[k]=Math.max(0,(es.v[k]||0)+ +b.dataset.v);render.keep=1},eleft:b=>{es.v.left=+b.dataset.v;render.keep=1},ecancel:()=>{es=null;render.keep=1},
 esave:()=>{render.keep=1;if(!goodSet(es.v)){msg='Check the weight and reps.';return}const v={w:es.v.w,r:es.v.r};if(es.v.left!=null)v.left=es.v.left;const q=es;es=null;edit=null;change(q.w,q.id,q.n,v)},edel:()=>{const q=es;es=null;edit=null;rest=null;change(q.w,q.id,q.n,null)},
 nopain:()=>{const D=S.draft,i=D.ops.map(o=>o.id===open&&o.a==='set'&&o.s.reason==='pain').lastIndexOf(true);if(i>=0)D.ops.splice(i,1);D.ops=D.ops.filter(o=>!(o.a==='close'&&o.id===open));edit=null;rebuild()},
 see:b=>{seeing=b.dataset.v;es=null},unsee:()=>{seeing=null;seelift=null;es=null},seelift:b=>{seelift=b.dataset.v},more:()=>{more=!more;if(!more&&es&&es.w==='draft')es=null;render.keep=1},barswap:()=>{const l=lift(open),k=Object.keys(B2.BARS);S.barOf=S.barOf||{};S.barOf[l.id]=k[(k.indexOf(B2.typeOf(l.ex,S.barOf[l.id]))+1)%k.length];render.keep=1;save()},plate:b=>{const g=S.gyms[b.dataset.i],v=+b.dataset.v,p=g.plates||[...B2.PLATES];g.plates=p.includes(v)?p.filter(x=>x!==v):[...p,v];render.keep=1;save()},bumper:b=>{S.gyms[b.dataset.i].bumper=!!b.dataset.v;render.keep=1;save()},csum:b=>{csum=+b.dataset.i},csumx:b=>{csum=null;cview=b.dataset.v||'pitch'},demo:()=>{demo=!demo;csum=null;seelift=null;cdisc=null;if(demo)makeSample()},cdisc:b=>{cdisc=b.dataset.v;render.keep=1},cview:b=>{cview=b.dataset.v;render.keep=1},lad:b=>{cf.grade=cf.grade===b.dataset.v?null:b.dataset.v;cf.same='';render.keep=1},ladmv:b=>{cf.mid+=+b.dataset.v;cf.grade=null;render.keep=1},delwork:b=>{if(arm!==b.dataset.v){arm=b.dataset.v;render.keep=1;return}arm=null;seeing=null;forget(b.dataset.v)},discard:()=>{if(arm!=='draft'){arm='draft';render.keep=1;return}arm=null;S.draft=null;open=null;rest=null;es=null;if(rebuild())msg='Workout thrown away.'},
 edclimb:b=>{S.cdraft={...JSON.parse(JSON.stringify(S.climbs[b.dataset.i])),orig:+b.dataset.i};cf={grade:null,same:'',mid:null};save()},delclimb:b=>{const k='c'+b.dataset.i;render.keep=1;if(arm!==k){arm=k;return}arm=null;S.climbs.splice(+b.dataset.i,1);csum=null;msg='Climb deleted.';week(true);save()},pt:b=>{const d=today(),l=S.ptlog[d]=S.ptlog[d]||[],v=b.dataset.v,i=l.indexOf(v);i<0?l.push(v):l.splice(i,1);save();render.keep=1},tape:()=>{const t={day:today()};for(const k in SITES){const n=parseFloat($('#m-'+k).value);if(n>4&&n<90)t[k]=n}if(Object.keys(t).length<2){msg='Enter at least one measurement.';return}const i=S.tape.findIndex(x=>x.day===t.day);i<0?S.tape.push(t):S.tape[i]={...S.tape[i],...t};msg='Measurements saved.';week(true);save()},sleep:()=>{render.keep=1;const no=()=>{paste=true;render.keep=1;render()};clip().then(t=>{render.keep=1;takeSleep(t);if(!Z.advise(S.sleep||[],today())){paste=true;msg+=' You can also paste it in the box below.'}render()}).catch(no)},sleepsave:()=>{render.keep=1;takeSleep($('#slp').value)},delsleep:b=>{S.sleep=S.sleep.filter(x=>x.day!==+b.dataset.v);render.keep=1;save()},weigh:()=>{saveW();render.keep=1},health:()=>{const n=saveW();if(n)save().then(()=>{location.href='shortcuts://run-shortcut?name=Gym%20Test%20Weight&input=text&text='+n})},delphoto:async b=>{const k=b.dataset.v;render.keep=1;if(arm!==k){arm=k;return}arm=null;await kv('readwrite',o=>o.delete(k));photos=null;msg='Photo deleted.'},tab:b=>{tab=b.dataset.v;swapping=false;seeing=null;seelift=null;csum=null;es=null},feel:b=>{form.feel=b.dataset.v;render.keep=1},min:b=>{form.minutes=+b.dataset.v;render.keep=1},tog:b=>{form[b.dataset.v]=!form[b.dataset.v];render.keep=1},gympick:b=>{form.gym=+b.dataset.i;S.gym=form.gym;save();render.keep=1},start:()=>{if(form.gym==null||!S.gyms[form.gym]){msg='Pick your gym first, so the workout fits it.';return}start({...form})},protein:()=>{const d=today();S.protein[d]=!S.protein[d];save();render.keep=1},replan:()=>{week(true);save()},
 open:b=>{const p=openLift(b.dataset.id);if(p&&p.ask)msg=''},back:()=>{open=null;edit=null},startw:()=>{const n=parseFloat($('#n').value);if(!(n>=0)){msg='Enter a weight.';return}openLift(open,{start:n})},bw:()=>{const n=parseFloat($('#n').value);if(!(n>60)){msg='Enter your body weight.';return}S.bw=n;const p=openLift(open);if(p&&p.ask)msg='';save()},
 heavy:()=>{op({a:'heavy',id:open});E.afterWarmup(S.draft.plans[open],lift(open),'heavy');edit=null;save()},adj:b=>{const k=b.dataset.k;edit[k]=Math.max(0,edit[k]+ +b.dataset.v);render.keep=1},log:b=>{if(!goodSet(edit)){msg='Check the weight and reps.';return}const s={w:edit.w,r:edit.r};if(b.dataset.v!=null&&b.dataset.v!=='')s.left=+b.dataset.v;if(edit.sure)s.confirmed=true;const r=log(open,s);if(r.ask&&edit){edit.sure=true;msg=r.ask+' Tap again to save it.'}},
 hurt:()=>{log(open,{w:edit.w,r:edit.r,reason:'pain'})},pain:b=>{const p=S.draft.plans[open],c=b.dataset.v;p.pick=null;op({a:'pain',id:open,c});const r=E.afterPain(p,lift(open),c);edit=null;msg='';if(r.end)closeLift(open);if(c==='swap')swapping=true;save()},stop:()=>{closeLift(open,true);open=null;save()},
 swap:()=>{swapping=true},unswap:()=>{swapping=false},drop:()=>{const D=S.draft;closeLift(open,true);if(!(D.plans[open]&&(D.plans[open].done.length||D.plans[open].pain))){D.items=D.items.filter(x=>x.id!==open);D.ops=D.ops.filter(o=>o.id!==open);delete D.plans[open];rebuild()}swapping=false;open=null;save()},
 pick:b=>{const D=S.draft,i=D.items.findIndex(x=>x.id===open),old=D.items[i],e=ex(b.dataset.id),did=D.plans[open]&&(D.plans[open].done.length||D.plans[open].pain);closeLift(open,true);const n={...old,id:e.id,move:e.move,style:e.style,compound:e.compound,was:old.id,why:'Your choice',added:false,flag:H.check(e,health(),{day:D.day,crutch:D.crutch}).why};if(did){n.sets=Math.max(1,old.sets-D.plans[open].done.length);D.items.splice(i+1,0,n)}else{delete D.plans[open];D.ops=D.ops.filter(o=>o.id!==open);D.items[i]=n;rebuild()}S.chosen[e.id]=(S.chosen[e.id]||0)+1;swapping=false;const p=openLift(e.id);if(p&&p.ask)msg='';save()},end:()=>endWorkout(),
 newc:b=>{const d=today();S.cdraft={day:d,style:b.dataset.v,climbs:[],afterLift:S.sessions.some(x=>x.day===d)};cf={grade:null,same:'',mid:null};save()},addc:b=>{const D=S.cdraft;D.climbs.push({id:cf.same||'c'+Date.now().toString(36)+D.climbs.length,grade:cf.grade,res:b.dataset.v,tries:+b.dataset.n});cf.same='';cf.grade=null;save();render.keep=1},delc:b=>{S.cdraft.climbs.splice(+b.dataset.i,1);save();render.keep=1},cd:b=>{const D=S.cdraft,k=b.dataset.v;D[k]=!D[k];save();render.keep=1},savec:b=>{const g=S.gyms.find(x=>x.climb);const{orig,...c}=S.cdraft;if(orig!=null)S.climbs[orig]={...c,effort:b.dataset.v};else S.climbs.push({...c,effort:b.dataset.v,t:localT(),gym:g?g.name:null});csum=orig!=null?orig:S.climbs.length-1;cdisc=K.disc(c.style);S.cdraft=null;msg='Climb saved.';week(true);save()},dropc:()=>{S.cdraft=null;save()},held:b=>{const f=K.fingerPlan(S.holds,S.climbs,today(),{climbDays:[],back:S.climbs.length>0});S.holds.push({day:today(),t:localT(),sets:f.plan.sets,hard:f.plan.hard,pain:+b.dataset.v,lvl:f.lvl});msg='Finger work saved.';save()},stage:b=>{S.ret={stage:Math.max(0,S.ret.stage+ +b.dataset.v),since:today()};save()},board:()=>{S.homeBoard=!S.homeBoard;week(true);save();render.keep=1},returning:()=>{S.ret=S.ret?null:{stage:0,since:today()};save();render.keep=1},
 eq:b=>{const g=S.gyms[b.dataset.i],v=b.dataset.v;g.has=g.has.includes(v)?g.has.filter(x=>x!==v):[...g.has,v];week(true);save();render.keep=1},addgym:()=>{S.gyms.push({name:'New gym',has:[]});save();render.keep=1},addinj:()=>{S.injuries.push({name:'New injury',region:'other',active:true,say:{},notes:[]});week(true);save();render.keep=1},injon:b=>{const n=S.injuries[b.dataset.i];n.active=!n.active;week(true);save();render.keep=1},stand:b=>{const n=S.injuries[b.dataset.i];n.noStanding=!n.noStanding;week(true);save();render.keep=1},
 say:b=>{const n=S.injuries[b.dataset.i],k=b.dataset.id;n.say=n.say||{};n.say[k]={undefined:'ok',ok:'no',no:undefined}[n.say[k]];edit='inj'+b.dataset.i;week(true);save();render.keep=1},
 backup:async()=>{const f=new File([JSON.stringify(S)],`workout-backup-${new Date().toISOString().slice(0,10)}.json`,{type:'application/json'});try{if(navigator.canShare&&navigator.canShare({files:[f]})){await navigator.share({files:[f]});return}}catch(e){if(e.name==='AbortError')return}const a=document.createElement('a');a.href=URL.createObjectURL(f);a.download=f.name;a.click()},
 setup:()=>{try{const o=JSON.parse($('#setup').value);for(const k of['bw','gyms','days','injuries','goals','climbDays','homeBoard','ret','old','mode','pt'])if(o[k]!=null)S[k]=o[k];if(!valid(S))throw 0;if(S.ret&&!Number.isFinite(S.ret.since))S.ret.since=today();week(true);save();msg='Setup loaded.'}catch(e){msg="That code didn't work."}}};
document.addEventListener('click',async e=>{const b=e.target.closest('[data-a]');if(!b)return;const a=b.dataset.a;msg='';if(demo&&(tab==='climb'||tab==='history')&&!SAFE.includes(a)){msg='That is only a sample. Tap Back to mine first.';render.keep=1;render();return}if(!['adj','say'].includes(a)&&typeof edit==='string')edit=null;if(!['delphoto','delwork','discard','delclimb','gdel'].includes(a))arm=null;await A[a](b);render();awake()});
document.addEventListener('input',e=>{const gk=e.target.dataset.g;if(gk&&ng){if(gk==='text'){ng.text=e.target.value;readGoal();$('#gread').innerHTML=vGoalRead()}else ng.target=/^\d+$/.test(e.target.value.trim())?+e.target.value:NaN;return}const k=e.target.dataset.e;if(!k)return;const v=parseFloat(e.target.value),o=e.target.closest('.editing')?es.v:edit;if(o)o[k]=k==='r'?Math.round(v):v;if(k==='w'&&o===edit&&open&&$('#bar'))$('#bar').innerHTML=vBar(lift(open),v)});
document.addEventListener('change',e=>{const t=e.target,k=t.dataset.k;if(t.id==='restore'&&t.files[0]){t.files[0].text().then(x=>{const o=JSON.parse(x);if(!valid(o))throw 0;S=Object.assign(fresh(),o);wake();save();msg='Backup restored.';render()}).catch(()=>{msg="That file isn't a backup from this app.";render()});return}if(t.id==='photo'&&t.files[0]){shrink(t.files[0]).then(d=>kv('readwrite',o=>o.put(d,'photo:'+today()+':'+Date.now()))).then(()=>{photos=null;msg='Photo saved.';render()}).catch(()=>{msg='That photo could not be saved.';render()});return}if(!k)return;if(k==='pt'){S.pt=t.value;save();return}
 if(k==='side'){S.side.on=t.value||null;save();render.keep=1;render();return}if(k==='gskill'){ng.skill=t.value||null;if(ng.skill){ng.unit=G.SKILLS.find(x=>x.id===ng.skill).unit}render.keep=1;render();return}if(k.startsWith('bar:')){const[,i,b]=k.split(':'),g=S.gyms[i],v=parseFloat(t.value);g.bars=g.bars||{};if(v>=0&&v<=150)g.bars[b]=v;else delete g.bars[b]}else if(k==='same')cf.same=t.value;else if(k==='mode'){S.mode=t.value;week(true)}else if(k==='comp'){S.comp=t.value?Math.round(Date.parse(t.value+'T00:00Z')/864e5):null;week(true)}else if(k.startsWith('cday:')){S.climbDays[k.slice(5)]=t.value;week(true)}else if(k==='bw')S.bw=parseFloat(t.value)||null;else if(k==='day'){S.days[t.dataset.i]=Math.max(0,parseInt(t.value)||0);week(true)}else if(k==='gymname')S.gyms[t.dataset.i].name=t.value;else if(k==='injname')S.injuries[t.dataset.i].name=t.value;else if(k.startsWith('region:')){S.injuries[k.slice(7)].region=t.value;week(true)}save()});
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){awake();if(reg)reg.update().catch(()=>{});if(db)soft()}});
(async()=>{try{db=await idb();const j=await get();if(j){S=Object.assign(fresh(),JSON.parse(j));wake()}if(navigator.storage&&navigator.storage.persist)navigator.storage.persist()}catch(e){msg='Storage is not working, so nothing will be saved.'}render();awake();if('serviceWorker'in navigator){const had=!!navigator.serviceWorker.controller;navigator.serviceWorker.addEventListener('controllerchange',()=>{if(had){msg='A new version is ready. Close the app and open it again.';soft()}});navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).then(r=>{reg=r;return r.update()}).catch(()=>{})}})();

};
require('./ui')})();