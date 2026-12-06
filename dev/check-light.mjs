// Checks the light model against the onsets measured from videos.
// Usage: node dev/check-light.mjs
import assert from "node:assert/strict";
import { LIGHT, lightAt, leaveFor, leaveForBus, phaseAt, planAt, planFromPhase, isMeasured, phaseFromTap } from "../core.js";

const msk = (s) => Date.parse(s + "+03:00");
const fmt = (ms) => new Date(ms + 3 * 3600e3).toISOString().slice(11, 21);

const measured = [
  ["2026-12-04T09:32:55.9", "Fri morning video"],
  ["2026-12-03T14:44:09.7", "Thu day video"],
  ["2026-12-04T16:07:30.9", "Fri evening video (phase 50.9)"],
];
for (const [onset, label] of measured) {
  const t = msk(onset);
  const { phase } = phaseAt(t - 30e3, null);
  const l = lightAt(t - 30e3, phase - LIGHT.pedLagS); // measured onsets are of the countdown car light
  const err = (l.onsetMs - t) / 1000;
  console.log(`${label}: measured ${onset.slice(11)}, predicted ${fmt(l.onsetMs)}, error ${err.toFixed(1)} s`);
  assert.equal(l.state, "red");
  assert.ok(Math.abs(err) <= 1.5, `${label} off by ${err}`);
}

// Monday 08:59:00: morning plan, pedestrian green at 09:01:18 (car light 09:01:16), leave at 09:00:03.
{
  const t = msk("2026-12-07T08:59:00");
  assert.equal(planAt(t), "morning");
  const { phase } = phaseAt(t, null);
  const lv = leaveFor(t, phase);
  console.log("Mon 08:59:00 → leave", fmt(t + lv.inS * 1000), "for green", fmt(lv.onsetMs));
  assert.equal(lv.mode, "wait");
  assert.equal(fmt(lv.onsetMs), "09:01:18.0");
  assert.equal(fmt(lv.leaveAtMs), "09:00:03.0");
}
// Leaving 8 s late still counts as "now".
{
  const t = msk("2026-12-07T09:00:09");
  const lv = leaveFor(t, phaseAt(t, null).phase);
  assert.equal(lv.mode, "now");
  console.log("Mon 09:00:09 → leave now,", lv.leftS.toFixed(0), "s left, green", fmt(lv.onsetMs));
}
// Plan boundaries and measured windows.
assert.equal(planAt(msk("2026-12-07T06:59:59")), "day");
assert.equal(planAt(msk("2026-12-07T10:00:00")), "day");
assert.equal(planAt(msk("2026-12-05T09:00:00")), "day"); // Saturday
assert.equal(isMeasured(msk("2026-12-07T09:32:00")), true);
assert.equal(isMeasured(msk("2026-12-07T09:00:00")), false);
// A tap one second after a pedestrian green at 09:01:18 gives phase 78.
assert.equal(Math.round(phaseFromTap(msk("2026-12-07T09:01:19"))), 78);
// Bus at 09:12:00: last green that leaves 60 s at the stop.
{
  const t = msk("2026-12-07T09:00:00");
  const r = leaveForBus(t, msk("2026-12-07T09:12:00"), 76);
  console.log("bus 09:12:00 → leave", fmt(r.leaveAtMs), "green", fmt(r.onsetMs));
  assert.ok(r.ok && r.onsetMs / 1000 + 60 <= msk("2026-12-07T09:11:00") / 1000);
}
// A tap tells the plans apart: 78 is the morning pedestrian phase, 52 the day one, 65 neither.
assert.equal(planFromPhase(78.4).plan, "morning");
assert.equal(planFromPhase(53).plan, "day");
assert.equal(planFromPhase(65).plan, null);
// A sync holds for an hour whatever plan the clock assumes.
{
  const tap = msk("2026-12-07T10:05:00");
  const sync = { phase: 78, atMs: tap, plan: "morning" };
  assert.equal(phaseAt(tap + 30 * 60e3, sync).phase, 78);
  assert.equal(phaseAt(tap + 61 * 60e3, sync).synced, false);
}
console.log("ok");
