// Run with:  node test/run-tests.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildFixture, startMock, TOKEN, POST_ID, PAGE_ID } from "./mock-graph.mjs";
import { publicName, tally, drawWinner, normName, GOAL } from "../scripts/count-comments.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
let pass = 0, fail = 0;
async function t(name, fn) { try { await fn(); pass++; console.log("PASS  " + name); } catch (e) { fail++; console.log("FAIL  " + name + "\n      " + (e.message || e).split("\n")[0]); } }

function runScript({ url, file, runId, token = TOKEN, postId = POST_ID }) {
  return new Promise((resolve) => {
    const env = { ...process.env, GRAPH_BASE: url, COUNT_FILE: file, GITHUB_RUN_ID: String(runId), FB_PAGE_TOKEN: token, FB_POST_ID: postId };
    if (!token) delete env.FB_PAGE_TOKEN;
    const p = spawn("node", [path.join(root, "scripts/count-comments.mjs")], { env });
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    p.on("close", (code) => resolve({ code, out, err }));
  });
}
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "fbc-")), "count.json");
const seed0 = { count: 0, goal: 100, updated_at: "2026-12-14T20:00:00.000Z", status: "open", winner: null };
const write = (f, o) => fs.writeFileSync(f, JSON.stringify(o, null, 2) + "\n");
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

// ---- unit tests ----
await t("publicName: first name + last initial", () => {
  assert.equal(publicName("Jane Smith"), "Jane S.");
  assert.equal(publicName("  jose   garc\u00eda "), "Jose G.");
  assert.equal(publicName("Mary Ann van der Berg"), "Mary B.");
  assert.equal(publicName("Cher"), "Cher");
  assert.equal(publicName("Ana-Maria O'Neil"), "Ana-Maria O.");
  assert.equal(publicName("\ud83d\ude00 Bob Lee"), "Bob L.");
  assert.equal(publicName(""), "Winner");
});
await t("normName ignores case, accents, extra spaces", () => {
  assert.equal(normName("Zo\u00eb  M\u00fcller"), normName("zoe muller"));
});

// ---- fixture facts (computed independently of the script) ----
const big = buildFixture({ uniq: 120 });
const small = buildFixture({ uniq: 36 }); // 36 real people with ids + 1 name-only person = 37 unique
const expectedBig = 120 + big.extraUnique;   // 121 unique people in total
const firstHundredIds = new Set(big.people.slice(0, 100).map((p) => "id:" + p.id)); // people are added in time order, but zoe (name-only) sits at minute 32 so she is inside the first 100

await t("fixture sanity: 120 people, repeats, replies, page comments, unattributed, name-only", () => {
  assert.ok(big.comments.length > 140);
  assert.ok(big.comments.some((c) => c.parent), "has replies");
  assert.ok(big.comments.some((c) => c.from && c.from.id === PAGE_ID), "has Page self-comments");
  assert.ok(big.comments.some((c) => !c.from), "has comment without from");
  assert.ok(big.comments.some((c) => c.from && !c.from.id), "has name-only commenter");
});

await t("tally(): dedupes by id, falls back to normalized name, ignores Page", () => {
  const r = tally(small.comments, PAGE_ID);
  assert.equal(r.uniqueTotal, 37, "36 ids + 1 name-only (Zo\u00eb twice) = 37");
  assert.ok(r.pageOwn >= 2);
  assert.equal(r.unattributed, 1);
  assert.ok(!r.entrants.some((e) => e.key === "id:" + PAGE_ID));
});

// ---- end-to-end against the mock Graph API ----
const state = { comments: small.comments, pageSize: 25 };
const { server, url } = await startMock(state);

await t("E2E 37 commenters: count 37, open, no winner, paging used, token never in a URL or in output", async () => {
  const f = tmpFile(); write(f, seed0);
  const r = await runScript({ url, file: f, runId: 1001 });
  assert.equal(r.code, 0, r.err);
  const j = read(f);
  assert.deepEqual(Object.keys(j).sort(), ["count", "goal", "status", "updated_at", "winner"]);
  assert.equal(j.count, 37); assert.equal(j.goal, 100); assert.equal(j.status, "open"); assert.equal(j.winner, null);
  assert.ok(!Number.isNaN(Date.parse(j.updated_at)));
  assert.ok(state.requests.length >= 3, "followed paging: " + state.requests.length + " requests");
  assert.ok(state.requests.every((u) => !u.includes("access_token")), "token only in header");
  assert.ok(state.requests.every((u) => u.includes("filter=stream")), "stream filter = replies included");
  assert.ok(!(r.out + r.err).includes(TOKEN), "token not printed");
  const raw = fs.readFileSync(f, "utf8");
  for (const p of small.people) assert.ok(!raw.includes(p.name), "no commenter names in count.json");
  assert.ok(!raw.includes("Zo"), "no names");
});

await t("E2E no change: second run leaves the file byte-for-byte alone", async () => {
  const f = tmpFile(); write(f, seed0);
  await runScript({ url, file: f, runId: 1002 });
  const before = fs.readFileSync(f, "utf8");
  const r = await runScript({ url, file: f, runId: 1003 });
  assert.equal(r.code, 0); assert.match(r.out, /No change/);
  assert.equal(fs.readFileSync(f, "utf8"), before);
});

await t("E2E boundary: 99 unique stays open, 100th makes it close", async () => {
  const f99 = buildFixture({ uniq: 99, extra: false });
  state.comments = f99.comments;
  const f = tmpFile(); write(f, seed0);
  let r = await runScript({ url, file: f, runId: 2001 });
  assert.equal(read(f).count, 99); assert.equal(read(f).status, "open"); assert.equal(read(f).winner, null);
  state.comments = buildFixture({ uniq: 100, extra: false }).comments;
  r = await runScript({ url, file: f, runId: 2002 });
  assert.equal(r.code, 0, r.err);
  assert.equal(read(f).count, 100); assert.equal(read(f).status, "closed"); assert.match(read(f).winner, /^\S+ [A-Z]\.$/);
});

await t("E2E 121 unique people: cutoff at 100, closes, winner is public-format and from the first 100 only", async () => {
  state.comments = big.comments; state.requests = [];
  const f = tmpFile(); write(f, seed0);
  const r = await runScript({ url, file: f, runId: 3001 });
  assert.equal(r.code, 0, r.err);
  const j = read(f);
  assert.equal(j.count, 100); assert.equal(j.status, "closed");
  assert.match(j.winner, /^[A-Z][^\s]* [A-Z]\.$/, "winner format: " + j.winner);
  assert.ok(expectedBig === 121);
  assert.match(r.out, /Unique commenters: 121/);
  // independent recomputation of the draw from the log line
  const m = r.out.match(/DRAW seed=([0-9a-f]{64}) run_id=3001 entrants=100 index=(\d+)/);
  assert.ok(m, "seed logged");
  const entrantKeys = tally(big.comments, PAGE_ID).entrants.map((e) => e.key);
  assert.equal(entrantKeys.length, 100);
  // entrants must be exactly the first 100 by time: zoe (name-only) is inside, people #96..#99 may be displaced by her
  const sorted = entrantKeys.slice().sort();
  const seed = crypto.createHash("sha256").update(sorted.join("\n") + "|3001").digest("hex");
  assert.equal(seed, m[1], "seed matches independent sha256");
  const idx = Number(BigInt("0x" + seed) % 100n);
  assert.equal(idx, Number(m[2]));
  const winnerKey = sorted[idx];
  const person = big.people.find((p) => "id:" + p.id === winnerKey) || { name: "Zo\u00eb M\u00fcller" };
  assert.equal(j.winner, publicName(person.name), "winner = sorted[index]");
  // nobody after the 100th is an entrant
  const late = big.people.slice(100).map((p) => "id:" + p.id);
  assert.ok(late.every((k) => !entrantKeys.includes(k)), "late commenters ignored");
  assert.ok(entrantKeys.includes("name:zoe muller"), "name-only fallback commenter is an entrant");
  assert.ok(!entrantKeys.includes("id:" + big.people[99].id), "the 101st unique person by time (person #99, pushed out by Zoe) is not an entrant");
  assert.ok(entrantKeys.includes("id:" + big.people[98].id), "the 99th person is an entrant");
  assert.ok(!(r.out + r.err).includes(TOKEN));
  // log must not list commenter ids/names other than the public winner form
  for (const p of big.people) assert.ok(!r.out.includes(p.id), "no commenter id in log");
});

await t("E2E the 50th person commenting again at the very end does not add an entrant or change order", () => {
  const r = tally(big.comments, PAGE_ID);
  const ids = r.entrants.map((e) => e.key);
  assert.equal(new Set(ids).size, 100);
  assert.equal(ids.filter((k) => k === "id:" + big.people[50].id).length, 1);
});

await t("E2E freeze: after closing, later runs (even with 30 new commenters) change nothing and call no API", async () => {
  const f = tmpFile(); write(f, seed0);
  state.comments = big.comments;
  await runScript({ url, file: f, runId: 4001 });
  const frozen = fs.readFileSync(f, "utf8");
  state.comments = buildFixture({ uniq: 150 }).comments; state.requests = [];
  const r = await runScript({ url, file: f, runId: 4002 });
  assert.equal(r.code, 0); assert.match(r.out, /already closed/i);
  assert.equal(fs.readFileSync(f, "utf8"), frozen, "file identical");
  assert.equal(state.requests.length, 0, "no calls to Facebook once frozen");
});

await t("E2E draw is repeatable: same entrants + same run id = same winner; different run id can differ", () => {
  const e = tally(big.comments, PAGE_ID).entrants;
  assert.equal(drawWinner(e, 7).winner.key, drawWinner(e.slice().reverse(), 7).winner.key);
  const winners = new Set(); for (let i = 0; i < 60; i++) winners.add(drawWinner(e, i).winner.key);
  assert.ok(winners.size > 20, "spread across entrants: " + winners.size);
  assert.ok(!winners.has("id:" + big.people[110].id), "never someone past the cutoff");
});

await t("E2E bad token: exits non-zero, file untouched, token not printed", async () => {
  const f = tmpFile(); write(f, seed0); const before = fs.readFileSync(f, "utf8");
  const r = await runScript({ url, file: f, runId: 5001, token: "EAAWRONGTOKEN987" });
  assert.notEqual(r.code, 0); assert.match(r.err, /code 190/); assert.match(r.err, /FB_PAGE_TOKEN/);
  assert.ok(!(r.out + r.err).includes("EAAWRONGTOKEN987"));
  assert.equal(fs.readFileSync(f, "utf8"), before);
});
await t("E2E missing token / bad post id: clear error, file untouched", async () => {
  const f = tmpFile(); write(f, seed0); const before = fs.readFileSync(f, "utf8");
  let r = await runScript({ url, file: f, runId: 5002, token: "" });
  assert.notEqual(r.code, 0); assert.match(r.err, /FB_PAGE_TOKEN/);
  r = await runScript({ url, file: f, runId: 5003, postId: "not-an-id" });
  assert.notEqual(r.code, 0); assert.match(r.err, /FB_POST_ID/);
  assert.equal(fs.readFileSync(f, "utf8"), before);
});
await t("E2E Facebook hides every commenter: fails loudly instead of writing a wrong 0", async () => {
  state.comments = small.comments.map((c) => ({ id: c.id, created_time: c.created_time }));
  const f = tmpFile(); write(f, { ...seed0, count: 5 }); const before = fs.readFileSync(f, "utf8");
  const r = await runScript({ url, file: f, runId: 5004 });
  assert.notEqual(r.code, 0); assert.match(r.err, /hid every commenter/);
  assert.equal(fs.readFileSync(f, "utf8"), before);
});

server.close();
console.log("\n" + pass + " passed, " + fail + " failed");
process.exit(fail ? 1 : 0);
