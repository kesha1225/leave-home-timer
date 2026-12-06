// Connect to Bustime socket.io (EIO=3) over a raw WebSocket, log bus-40 updates as JSON lines.
// Usage: node dev/record-feed.mjs SECONDS OUT.jsonl  (e.g. 3600 captures/2026-12-07-0830.jsonl)
import { writeFileSync, appendFileSync } from "node:fs";
const secs = Number(process.argv[2] ?? 60);
const out = process.argv[3] ?? "ws-log.jsonl";
writeFileSync(out, "");
const BUS = "18973";
const ws = new WebSocket("wss://ru.busti.me/socket.io/?EIO=3&transport=websocket", { headers: { Origin: "https://example.org" } });
let ping;
ws.onopen = () => console.log("open");
ws.onmessage = (ev) => {
  const m = String(ev.data);
  const now = Date.now() / 1000;
  if (m.startsWith("0")) {
    const hs = JSON.parse(m.slice(1));
    ping = setInterval(() => ws.send("2"), hs.pingInterval);
    return;
  }
  if (m === "40") {
    ws.send('42["authentication",{"username":0,"password":"","os":"web"}]');
    ws.send(`42["join","ru.bustime.bus_mode10__${BUS}"]`);
    ws.send(`420["rpc_bdata",{"bus_id":"${BUS}","mode":10,"mobile":0}]`);
    return;
  }
  if (m === "3") return;
  const kind = m.startsWith("430") ? "rpc" : m.startsWith("42") ? "push" : "other";
  const body = m.replace(/^\d+/, "");
  let data;
  try { data = JSON.parse(body); } catch { data = body; }
  appendFileSync(out, JSON.stringify({ now, kind, data }) + "\n");
  console.log(new Date().toISOString(), kind, body.length);
};
ws.onerror = (e) => console.log("error", e.message ?? e);
ws.onclose = (e) => { console.log("close", e.code, e.reason); clearInterval(ping); };
setTimeout(() => { ws.close(); process.exit(0); }, secs * 1000);
