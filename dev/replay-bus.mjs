// Replays a recorded Bustime feed (JSON lines from a WebSocket capture) through the bus logic.
// Prints when buses left the terminus and reached the stop, and what the page predicted beforehand.
// Usage: node dev/replay-bus.mjs capture.jsonl
import { readFileSync } from "node:fs";
import { normalizeFeed, busArrivals, matchLine, BUS } from "../core.js";
import { DIR0 } from "../route40.js";

const lines = readFileSync(process.argv[2], "utf8").trim().split("\n").map((l) => JSON.parse(l));
const fmt = (ms) => new Date(ms + 3 * 3600e3).toISOString().slice(11, 19);

let slots = null;
const track = new Map(); // plate → [{posMs, lon, lat, speed, heading}]
const predictions = []; // {atMs, etaMs, kind, plate}
const skippedSeen = new Set();
let lastMinute = "";
for (const { now, kind, data } of lines) {
  const payload = kind === "rpc" ? data[0] : Array.isArray(data) ? data[1] : null;
  if (!payload?.bdata_mode10) continue;
  const snap = normalizeFeed(payload, now * 1000);
  slots = snap.slots ?? slots;
  snap.slots = slots;
  for (const b of snap.buses) {
    const t = track.get(b.plate) ?? [];
    const prev = t[t.length - 1];
    if (!prev || prev.posMs !== b.posMs) t.push({ posMs: b.posMs, lon: b.lon, lat: b.lat, speed: b.speed, heading: b.heading });
    track.set(b.plate, t);
  }
  const res = busArrivals(snap, now * 1000);
  for (const a of res.arrivals.slice(0, 3)) predictions.push({ atMs: now * 1000, ...a });
  for (const k of res.skipped) if (!skippedSeen.has(k.departMs)) {
    skippedSeen.add(k.departMs);
    console.log(`${fmt(now * 1000)} bypass: ${k.plate} took the ${fmt(k.departMs)} departure past the stop`);
  }
  const minute = fmt(now * 1000).slice(0, 5);
  if (minute !== lastMinute) {
    lastMinute = minute;
    console.log(`${fmt(now * 1000)} page shows: ` + res.arrivals.slice(0, 2).map((a) => `${a.kind}${a.plate ? " " + a.plate : ""} dep ${a.departMs ? fmt(a.departMs) : "-"} ≈${fmt(a.etaMs)}`).join(" | "));
  }
}

console.log(`feed ${fmt(lines[0].now * 1000)} – ${fmt(lines.at(-1).now * 1000)}, ${lines.length} messages`);
console.log("timetable from the terminus:", (slots ?? []).map(([h, m]) => `${h}:${String(m).padStart(2, "0")}`).join(" "));

// Actual passages, from geometry: progress along direction 0 (metres from the terminus), interpolated at the stop.
const kx = (lat) => 111320 * Math.cos((lat * Math.PI) / 180);
const cum = [0];
for (let k = 1; k < DIR0.length; k++) cum.push(cum[k - 1] + Math.hypot((DIR0[k][1] - DIR0[k - 1][1]) * kx(DIR0[k][2]), (DIR0[k][2] - DIR0[k - 1][2]) * 110540));
const stopAt = cum[BUS.stopOrder];
const arrivals = [];
for (const [plate, t] of track) {
  const prog = [];
  for (const p of t) {
    const m = matchLine({ lon: p.lon, lat: p.lat, heading: p.heading }, DIR0, 0, BUS.stopOrder + 3);
    if (m) prog.push({ posMs: p.posMs, m: cum[m.order] + m.f * (cum[m.order + 1] - cum[m.order]), speed: p.speed });
  }
  if (!prog.length) continue;
  console.log(`\n${plate}: ` + prog.map((p) => `${fmt(p.posMs)} ${Math.round(p.m)}m ${p.speed}km/h`).join(", "));
  for (let i = 1; i < prog.length; i++) {
    const a = prog[i - 1], b = prog[i];
    if (a.m < stopAt && b.m >= stopAt && b.posMs - a.posMs < 5 * 60e3) {
      const ms = a.posMs + ((stopAt - a.m) / (b.m - a.m)) * (b.posMs - a.posMs);
      console.log(`  passed «${DIR0[BUS.stopOrder][0]}» ≈${fmt(ms)}`);
      arrivals.push({ plate, ms });
    }
  }
}

console.log("\nprediction error (predicted − actual), by lead time:");
for (const arr of arrivals) {
  const near = predictions.filter((p) => Math.abs(p.etaMs - arr.ms) < 12 * 60e3 && p.atMs < arr.ms);
  const rows = [];
  for (const lead of [20, 15, 10, 7, 5, 3, 1]) {
    const at = arr.ms - lead * 60e3;
    const p = near.filter((q) => q.atMs <= at).at(-1);
    if (p) rows.push(`${lead} min before: ${((p.etaMs - arr.ms) / 1000).toFixed(0)} s (${p.kind})`);
  }
  console.log(`  ${arr.plate} at ${fmt(arr.ms)}: ${rows.join("; ") || "no prediction"}`);
}
