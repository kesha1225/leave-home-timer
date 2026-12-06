// Timing logic for a pedestrian crossing light and a bus 40 stop.
// Pure functions: every one takes the current time as an argument and never reads the clock or the DOM.

import { DIR0, DIR1, DIR0_BASE, DIR1_BASE } from "./route40.js";

// ---------- crossing light ----------

// Fixed-time controller, measured from videos (Dec 2026).
// PLANS hold the green onsets of the countdown car light, which the videos measured. The pedestrian light across
// the main road turns green pedLagS later (timed by eye) and is taken to last 24 s like the car green.
// Onset second-of-day ≡ phase (mod 100); 3600 and 86400 divide by 100, so the phase is the same for every hour.
export const LIGHT = { cycle: 100, green: 24, pedLagS: 2 };

export const PLANS = {
  morning: { label: "утро", phase: 76 }, // 09:31–09:35 Fri: 75.9
  day: { label: "день", phase: 50 },     // 14:44 Thu: 49.7, 16:07 Fri: 50.9, 12:53 Sat by hand
};

// Windows where the phase was filmed or timed: weekday numbers (1 = Mon … 7 = Sun), minutes of day.
export const MEASURED = [
  { days: [1, 2, 3, 4, 5], from: 9 * 60 + 31, to: 9 * 60 + 35 },
  { days: [1, 2, 3, 4, 5], from: 14 * 60 + 42, to: 16 * 60 + 33 },
  { days: [6], from: 12 * 60 + 53, to: 12 * 60 + 57 },
];

// Walking budget around the crossing, seconds.
export const WALK = {
  doorToKerb: 70,  // default; the user can change it
  early: 5,        // arrive this much before the green
  lateOk: 10,      // leaving up to this much later still crosses within the 24 s green (crossing takes ~12 s)
  greenToStop: 60, // green onset → far kerb (12 s) → bus stop (45 s)
};

const MSK_OFFSET_S = 3 * 3600;

const mod = (a, n) => ((a % n) + n) % n;

/** Moscow wall-clock parts of an epoch time. */
export function msk(nowMs) {
  const d = new Date(nowMs + MSK_OFFSET_S * 1000);
  const weekday = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  return { weekday, minute: d.getUTCHours() * 60 + d.getUTCMinutes(), date: d.toISOString().slice(0, 10) };
}

/** Signal plan in force: the weekday morning plan 07:00–10:00, the day plan otherwise. */
export function planAt(nowMs) {
  const { weekday, minute } = msk(nowMs);
  return weekday <= 5 && minute >= 7 * 60 && minute < 10 * 60 ? "morning" : "day";
}

export function isMeasured(nowMs) {
  const { weekday, minute } = msk(nowMs);
  return MEASURED.some((w) => w.days.includes(weekday) && minute >= w.from && minute <= w.to);
}

/** A manual sync holds for this long: long enough for one trip, short enough not to outlive an unknown plan switch. */
export const SYNC_VALID_MS = 3600e3;

/**
 * Pedestrian-light phase in force: a manual sync (tapped on the pedestrian light) wins for SYNC_VALID_MS;
 * otherwise the assumed plan's car-light phase plus the pedestrian lag.
 */
export function phaseAt(nowMs, sync) {
  if (sync && nowMs - sync.atMs < SYNC_VALID_MS) return { plan: sync.plan, phase: sync.phase, synced: true };
  const plan = planAt(nowMs);
  return { plan, phase: PLANS[plan].phase + LIGHT.pedLagS, synced: false };
}

/**
 * Which plan an observed pedestrian phase belongs to. The plans sit 26 s apart, so a tap within 8 s of one
 * tells them apart; `plan` is null when the phase fits neither (a new plan, or a mistimed tap).
 */
export function planFromPhase(phase) {
  let best = null;
  for (const [plan, p] of Object.entries(PLANS)) {
    const offsetS = mod(phase - (p.phase + LIGHT.pedLagS) + LIGHT.cycle / 2, LIGHT.cycle) - LIGHT.cycle / 2;
    if (!best || Math.abs(offsetS) < Math.abs(best.offsetS)) best = { plan, offsetS };
  }
  return Math.abs(best.offsetS) <= 8 ? best : { plan: null, offsetS: best.offsetS };
}

/** Phase implied by a tap on «зелёный загорелся»: the tap lands about a second after the onset. */
export function phaseFromTap(tapMs, reactionS = 1) {
  return mod(tapMs / 1000 - reactionS, LIGHT.cycle);
}

/** Light state at `nowMs`: green with seconds left, or red with seconds to the next green. */
export function lightAt(nowMs, phase) {
  const t = nowMs / 1000;
  const into = mod(t - phase, LIGHT.cycle);
  if (into < LIGHT.green) return { state: "green", left: LIGHT.green - into, onsetMs: (t - into) * 1000 };
  return { state: "red", left: LIGHT.cycle - into, onsetMs: (t - into + LIGHT.cycle) * 1000 };
}

/**
 * When to leave the building door to reach the kerb as the green starts.
 * mode "now": leave now, `leftS` seconds remain; mode "wait": leave in `inS` seconds.
 */
export function leaveFor(nowMs, phase, doorToKerb = WALK.doorToKerb) {
  const t = nowMs / 1000;
  const lead = doorToKerb + WALK.early;
  let onset = t - mod(t - phase, LIGHT.cycle) - Math.ceil(lead / LIGHT.cycle) * LIGHT.cycle;
  while (onset - lead + WALK.lateOk < t) onset += LIGHT.cycle;
  const leaveAt = onset - lead;
  if (t >= leaveAt) return { mode: "now", leftS: leaveAt + WALK.lateOk - t, onsetMs: onset * 1000 };
  return { mode: "wait", inS: leaveAt - t, onsetMs: onset * 1000, leaveAtMs: leaveAt * 1000 };
}

/**
 * Latest door departure that still makes a bus arriving at `etaMs`:
 * cross on the last green whose walk ends at the stop `marginS` before the bus.
 */
export function leaveForBus(nowMs, etaMs, phase, doorToKerb = WALK.doorToKerb, marginS = BUS.marginS) {
  const t = nowMs / 1000;
  const limit = etaMs / 1000 - marginS - WALK.greenToStop;
  const onset = limit - mod(limit - phase, LIGHT.cycle);
  const leaveAt = onset - doorToKerb - WALK.early;
  if (leaveAt + WALK.lateOk < t) return { ok: false };
  if (t >= leaveAt) return { ok: true, mode: "now", leftS: leaveAt + WALK.lateOk - t, onsetMs: onset * 1000 };
  return { ok: true, mode: "wait", inS: leaveAt - t, onsetMs: onset * 1000, leaveAtMs: leaveAt * 1000 };
}

// ---------- bus 40 ----------

export const BUS = {
  stopOrder: 6,          // the stop in direction 0 (towards the centre), across the main road from the crossing start
  // Seconds from leaving the terminus to reaching stop k (k = 0…6) in direction 0.
  // From stop spacing (273–460 m) at ~22 km/h plus 20 s per stop: 7.6 min in all. The same stretch in the
  // opposite direction took 7.5–7.6 min on 2026-12-05; no bus drove it towards the centre that day.
  runCum: [0, 65, 128, 200, 288, 383, 457],
  layoverS: 60,          // a bus reaching the terminus leaves on the first timetable slot at least this much later (seen: 1 min)
  freshS: 6 * 60,        // ignore positions older than this
  terminusFreshS: 20 * 60, // a bus standing at the terminus stops reporting (seen: 15 min frozen), so it stays counted longer
  matchM: 150,           // a position within this of the chord between two stops is on that stretch
  headingTolDeg: 70,     // and its heading must point along the stretch, which separates the two directions
  headingMinKmh: 10,     // below this speed the reported heading is not used
  labelFitM: 450,        // Bustime's last-stop label is used only when the bus is this close to that stretch
  terminusM: 350,        // within this of the terminus a bus counts as standing there
  // On 2026-12-05 both buses towards the centre left the terminus along another street and skipped the stop.
  // A moving bus that far off the stop's side of the road and off the usual path took that bypass.
  bypassOffRoadM: 200,
  bypassOffPathM: 150,
  bypassNearM: 2500,
  slotGraceS: 4 * 60,    // positions lag 50–150 s, so a bus still shown at the terminus may have left on a slot this old
  approachFrom: 44,      // direction-1 orders from «Метро Кировская» on count as heading to the terminus
  marginS: 60,           // be at the stop this long before the predicted arrival
  horizonS: 75 * 60,     // list arrivals up to this far ahead
  // Bustime stores times in its server zone (UTC+7); the city is UTC+3 (`us_city_timediffk = -4`).
  feedShiftS: 4 * 3600,
};

const TERMINUS_ARRIVAL_ENTRY = DIR1_BASE + DIR1.length - 1;
const TERMINUS = [DIR0[0], DIR1[DIR1.length - 1]];

function metres(lonA, latA, lonB, latB) {
  const kx = 111320 * Math.cos((latA * Math.PI) / 180);
  return Math.hypot((lonA - lonB) * kx, (latA - latB) * 110540);
}

/** Fraction along stop a → b of the point nearest to (lon, lat), and the distance to it. */
function project(lon, lat, a, b) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180);
  const ax = (a[1] - lon) * kx, ay = (a[2] - lat) * 110540;
  const bx = (b[1] - lon) * kx, by = (b[2] - lat) * 110540;
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const f = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
  return { f, dist: Math.hypot(ax + f * dx, ay + f * dy) };
}

function entryOf(id) {
  if (id >= DIR0_BASE && id < DIR0_BASE + DIR0.length) return { dir: 0, order: id - DIR0_BASE };
  if (id >= DIR1_BASE && id < DIR1_BASE + DIR1.length) return { dir: 1, order: id - DIR1_BASE };
  return null;
}

/**
 * Normalise one Bustime `bdata_mode10` payload (rpc reply or push).
 * @returns {{receivedMs:number, buses:Array, predictedMs:Object<number,number>, slots:Array<[number,number]>|null}}
 */
export function normalizeFeed(payload, receivedMs) {
  const shift = BUS.feedShiftS;
  const all = (payload.bdata_mode10?.l ?? []).map((b) => ({
    plate: b.g,
    entry: entryOf(b.b),
    lon: b.x,
    lat: b.y,
    speed: b.s,
    heading: b.h,
    posMs: (b.ts + shift) * 1000,
  }));
  // The feed can list one bus twice (two trackers); keep the freshest position per plate.
  const byPlate = new Map();
  for (const b of all) if (!byPlate.has(b.plate) || byPlate.get(b.plate).posMs < b.posMs) byPlate.set(b.plate, b);
  const buses = [...byPlate.values()];
  const predictedMs = {};
  for (const [id, v] of Object.entries(payload.time_bst ?? {})) if (v > 0) predictedMs[id] = (v + shift) * 1000;
  return { receivedMs, buses, predictedMs, slots: payload.first_last?.s0 ?? null };
}

/** Compass bearing from stop a to stop b, degrees clockwise from north. */
function bearing(a, b) {
  const kx = Math.cos((a[2] * Math.PI) / 180);
  return ((Math.atan2((b[1] - a[1]) * kx, b[2] - a[2]) * 180) / Math.PI + 360) % 360;
}
const turn = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

/**
 * Best stretch of `line` (stops from…to) for a bus position: near the chord between two stops and,
 * when the feed gives a heading, pointing the same way. Returns {order, f, dist, turn} or null.
 */
export function matchLine(bus, line, from, to) {
  let best = null;
  for (let k = from; k < to; k++) {
    const p = project(bus.lon, bus.lat, line[k], line[k + 1]);
    if (p.dist > BUS.matchM) continue;
    const t = Number.isFinite(bus.heading) ? turn(bus.heading, bearing(line[k], line[k + 1])) : 0;
    if (t > BUS.headingTolDeg) continue;
    if (!best || p.dist + t < best.dist + best.turn) best = { order: k, f: p.f, dist: p.dist, turn: t };
  }
  return best;
}

/**
 * Where a bus is relative to the stop: "moving" (towards the centre, before the stop), "terminus", "approach"
 * (heading to the terminus), "bypass" (left the terminus on a road that misses the stop), or null. Position and heading decide; Bustime's last-stop label lags or is wrong
 * often enough (a bus labelled near the terminus while driving 2 km away) that it is not used here.
 */
export function classifyBus(bus, nowMs) {
  const ageS = (nowMs - bus.posMs) / 1000;
  const nearTerminus = Math.min(...TERMINUS.map((s) => metres(bus.lon, bus.lat, s[1], s[2])));
  // A frozen report near the terminus is a bus standing there, whatever speed it last sent (seen: 16 km/h on arrival).
  const standing = bus.speed <= 5 || ageS > 120;
  if (nearTerminus <= BUS.terminusM && standing && ageS <= BUS.terminusFreshS) return { kind: "terminus" };
  if (ageS > BUS.freshS) return null;
  // Heading is noise below walking-pace speeds (seen: 321° while creeping south-east).
  const probe = bus.speed >= BUS.headingMinKmh ? bus : { ...bus, heading: undefined };
  let out = matchLine(probe, DIR0, 0, BUS.stopOrder);
  let back = matchLine(probe, DIR1, BUS.approachFrom, DIR1.length - 1);
  if (out && back && probe.heading === undefined) {
    // Both directions share these streets; a slow bus keeps Bustime's direction when its label fits its position.
    if (!labelFits(bus)) return null;
    if (bus.entry.dir === 0) back = null;
    else out = null;
  }
  if (out && (!back || out.dist + out.turn <= back.dist + back.turn)) return { kind: "moving", order: out.order, f: out.f };
  if (back) return { kind: "approach", order: back.order, f: back.f };
  if (nearTerminus <= BUS.terminusM) return { kind: "terminus" };
  if (bus.speed > 10 && isBypass(bus)) return { kind: "bypass" };
  return null;
}

function labelFits(bus) {
  const e = bus.entry;
  if (!e) return false;
  const line = e.dir === 0 ? DIR0 : DIR1;
  return project(bus.lon, bus.lat, line[e.order], line[Math.min(e.order + 1, line.length - 1)]).dist <= BUS.labelFitM;
}

/** On the stop side of the main road, well away from both the road and the usual path to the stop. */
function isBypass(bus) {
  const stop = DIR0[BUS.stopOrder], next = DIR0[BUS.stopOrder + 1];
  if (metres(bus.lon, bus.lat, stop[1], stop[2]) > BUS.bypassNearM) return false;
  const kx = 111320 * Math.cos((stop[2] * Math.PI) / 180);
  const rx = (next[1] - stop[1]) * kx, ry = (next[2] - stop[2]) * 110540;
  const px = (bus.lon - stop[1]) * kx, py = (bus.lat - stop[2]) * 110540;
  const rightOfRoad = (px * ry - py * rx) / Math.hypot(rx, ry); // the stop's side, looking along the road to the centre
  if (rightOfRoad < BUS.bypassOffRoadM) return false;
  for (let k = 0; k < BUS.stopOrder; k++) {
    if (project(bus.lon, bus.lat, DIR0[k], DIR0[k + 1]).dist <= BUS.bypassOffPathM) return false;
  }
  return true;
}

/** Seconds a direction-1 bus at `order` (fraction f to the next stop) needs to reach the terminus. */
function toTerminusS(order, f) {
  let s = 0;
  for (let k = order; k < DIR1.length - 1; k++) {
    const seg = metres(DIR1[k][1], DIR1[k][2], DIR1[k + 1][1], DIR1[k + 1][2]) / 6 + 20;
    s += k === order ? seg * (1 - f) : seg;
  }
  return s;
}

/** Timetable slots of direction 0 as epoch ms on the Moscow date of `nowMs`. */
function slotTimes(slots, nowMs) {
  const day = 86400e3, off = MSK_OFFSET_S * 1000;
  const midnight = Math.floor((nowMs + off) / day) * day - off;
  return slots.map(([h, m]) => midnight + (h * 60 + m) * 60e3).sort((a, b) => a - b);
}

/**
 * Upcoming arrivals of bus 40 at the stop, earliest first, and recent departures that took the bypass.
 * arrivals: [{etaMs, kind: "moving"|"terminus"|"approach"|"schedule", plate?, departMs?, where?}]
 * skipped:  [{departMs, plate}]
 */
export function busArrivals(snapshot, nowMs, slots = snapshot?.slots) {
  const run = BUS.runCum, toStop = run[BUS.stopOrder] * 1000;
  const moving = [], ready = [], bypass = [];
  for (const bus of snapshot?.buses ?? []) {
    const c = classifyBus(bus, nowMs);
    if (!c) continue;
    if (c.kind === "moving") {
      const doneS = run[c.order] + c.f * (run[c.order + 1] - run[c.order]);
      moving.push({ etaMs: bus.posMs + toStop - doneS * 1000, departMs: bus.posMs - doneS * 1000, kind: "moving", plate: bus.plate, where: DIR0[c.order][0] });
    } else if (c.kind === "terminus") {
      ready.push({ readyMs: bus.posMs, plate: bus.plate, kind: "terminus", frozen: nowMs - bus.posMs > 120e3 });
    } else if (c.kind === "approach") {
      ready.push({ readyMs: bus.posMs + (toTerminusS(c.order, c.f) + BUS.layoverS) * 1000, plate: bus.plate, kind: "approach", where: DIR1[c.order][0] });
    } else {
      bypass.push({ plate: bus.plate, posMs: bus.posMs });
    }
  }
  const terminusEta = snapshot?.predictedMs?.[TERMINUS_ARRIVAL_ENTRY];
  if (terminusEta) {
    const nearest = ready.filter((r) => r.kind === "approach").sort((a, b) => a.readyMs - b.readyMs)[0];
    if (nearest) nearest.readyMs = Math.min(nearest.readyMs, terminusEta + BUS.layoverS * 1000);
  }

  const times = slots?.length
    ? slotTimes(slots, nowMs).filter((t) => t >= nowMs - 20 * 60e3 && t <= nowMs + BUS.horizonS * 1000)
    : [];
  const used = new Set();
  // A bus that already left took the slot nearest its departure; a bypassing one, the latest slot before it was seen.
  for (const m of moving) {
    let best = -1;
    times.forEach((t, i) => {
      if (!used.has(i) && Math.abs(t - m.departMs) <= 6 * 60e3 && (best < 0 || Math.abs(t - m.departMs) < Math.abs(times[best] - m.departMs))) best = i;
    });
    if (best >= 0) used.add(best);
  }
  const skipped = [];
  for (const b of bypass) {
    let best = -1;
    times.forEach((t, i) => {
      if (!used.has(i) && t <= b.posMs && b.posMs - t <= 15 * 60e3) best = i;
    });
    if (best >= 0) {
      used.add(best);
      skipped.push({ departMs: times[best], plate: b.plate });
    }
  }

  const out = [...moving];
  // A bus whose reports froze at the terminus takes the first slot after it arrived; once that slot is past,
  // it most likely left with its tracker silent, so it does not claim a later one.
  for (const b of ready) {
    if (!b.frozen) continue;
    const first = times.find((t) => t >= b.readyMs + BUS.layoverS * 1000);
    if (first === undefined || first < nowMs - BUS.slotGraceS * 1000) b.gone = true;
  }
  const live = ready.filter((b) => !b.gone).sort((a, b) => a.readyMs - b.readyMs);
  let r = 0;
  times.forEach((slot, i) => {
    if (used.has(i) || slot < nowMs - BUS.slotGraceS * 1000) return;
    const bus = live[r];
    if (bus && bus.readyMs <= slot + 3 * 60e3) {
      const depart = Math.max(slot, bus.readyMs);
      out.push({ etaMs: depart + toStop, kind: bus.kind, plate: bus.plate, departMs: depart, where: bus.where });
      r++;
    } else if (slot >= nowMs) {
      out.push({ etaMs: slot + toStop, kind: "schedule", departMs: slot });
    }
  });
  return {
    arrivals: out.filter((a) => a.etaMs > nowMs - 30e3 && a.etaMs - nowMs < BUS.horizonS * 1000).sort((a, b) => a.etaMs - b.etaMs),
    skipped: skipped.sort((a, b) => b.departMs - a.departMs),
  };
}
