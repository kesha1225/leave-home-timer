// Classify every bus in the capture message nearest to a given MSK time.
// Usage: node dev/classify-at.mjs capture.jsonl HH:MM:SS
import { readFileSync } from "node:fs";
import { normalizeFeed, classifyBus } from "../core.js";
const [file, hhmmss] = process.argv.slice(2);
const lines = readFileSync(file, "utf8").trim().split("\n").map((l) => JSON.parse(l));
const fmt = (ms) => new Date(ms + 3 * 3600e3).toISOString().slice(11, 19);
const target = lines.filter((l) => fmt(l.now * 1000) <= hhmmss && (l.kind === "rpc" ? l.data[0] : l.data?.[1])?.bdata_mode10).at(-1);
const payload = target.kind === "rpc" ? target.data[0] : target.data[1];
const snap = normalizeFeed(payload, target.now * 1000);
for (const b of snap.buses) console.log(b.plate, fmt(b.posMs), b.speed, "h" + b.heading, b.lon.toFixed(5), b.lat.toFixed(5), JSON.stringify(classifyBus(b, target.now * 1000)));
