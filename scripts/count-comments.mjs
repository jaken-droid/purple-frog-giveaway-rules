// Counts unique commenters on one Facebook Page post and writes data/count.json.
// Runs inside GitHub Actions (Node 20+, no dependencies). The Page token is only ever
// sent in an Authorization header and is never printed or written to any file.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";

export const GOAL = 100;

// ---------- pure helpers (unit tested) ----------
export function normName(s) {
  const t = String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim();
  return t;
}

// Returns a stable key for one commenter, or null when the comment has no commenter info.
export function commenterKey(from) {
  if (!from) return null;
  if (from.id) return "id:" + String(from.id);
  const n = normName(from.name);
  return n ? "name:" + n : null;
}

// "Jane Smith" -> "Jane S."   "Cher" -> "Cher"   (the only form of a name ever made public)
export function publicName(full) {
  let toks = String(full || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().split(/\s+/).filter(Boolean);
  toks = toks.map((t) => t.replace(/^[^\p{L}\p{N}]+/u, "")).filter(Boolean);
  if (!toks.length) return "Winner";
  const cap = (w) => { const c = Array.from(w); c[0] = c[0].toUpperCase(); return c.join(""); };
  const first = cap(toks[0]).slice(0, 30);
  if (toks.length === 1) return first;
  const last = Array.from(toks[toks.length - 1])[0].toUpperCase();
  return first + " " + last + ".";
}

// comments: [{id, created_time, from:{id,name}|undefined}]
// Returns entrants in order of first comment time, capped at GOAL, plus stats.
export function tally(comments, pageId) {
  const sorted = comments.slice().sort((a, b) => {
    const ta = Date.parse(a.created_time) || 0, tb = Date.parse(b.created_time) || 0;
    return ta - tb || String(a.id).localeCompare(String(b.id));
  });
  const seen = new Map(); // key -> {key, name, commentId, time}
  let pageOwn = 0, unattributed = 0;
  for (const c of sorted) {
    if (c.from && pageId && String(c.from.id) === String(pageId)) { pageOwn++; continue; }
    const key = commenterKey(c.from);
    if (!key) { unattributed++; continue; }
    if (!seen.has(key)) seen.set(key, { key, name: (c.from && c.from.name) || "", commentId: c.id, time: c.created_time });
  }
  const all = Array.from(seen.values());
  return { uniqueTotal: all.length, entrants: all.slice(0, GOAL), pageOwn, unattributed, comments: comments.length };
}

// Verifiable draw: seed = sha256( sorted entrant keys joined by newline + "|" + run id ).
// index = seed (as a big number) mod number of entrants, applied to the SORTED key list.
export function drawWinner(entrants, runId) {
  const keys = entrants.map((e) => e.key).sort();
  const seed = crypto.createHash("sha256").update(keys.join("\n") + "|" + String(runId)).digest("hex");
  const index = Number(BigInt("0x" + seed) % BigInt(keys.length));
  const winnerKey = keys[index];
  const winner = entrants.find((e) => e.key === winnerKey);
  return { seed, index, winner };
}

// ---------- Graph API ----------
function scrub(text, token) {
  let s = String(text);
  if (token) s = s.split(token).join("***");
  return s.replace(/access_token=[^&\s"]+/g, "access_token=***");
}

async function graphGet(url, token, attempt = 1) {
  let res, body;
  try {
    res = await fetch(url, { headers: { Authorization: "Bearer " + token, Accept: "application/json" } });
    body = await res.json().catch(() => ({}));
  } catch (e) {
    if (attempt < 4) { await sleep(1000 * attempt); return graphGet(url, token, attempt + 1); }
    throw new Error("Network error talking to Facebook: " + scrub(e.message, token));
  }
  if (res.ok && !body.error) return body;
  const err = body.error || {};
  const transient = res.status >= 500 || [1, 2, 4, 17, 32, 341, 613, 80001].includes(err.code);
  if (transient && attempt < 4) { await sleep(2000 * attempt); return graphGet(url, token, attempt + 1); }
  const hint = err.code === 190 ? " (the Page token is invalid or expired: make a new one and update the FB_PAGE_TOKEN secret)"
    : err.code === 10 || err.code === 200 || err.code === 283 ? " (the token is missing a permission or the Page role: see SETUP.md)"
    : err.code === 100 ? " (check FB_POST_ID: it must look like 123456789_987654321)" : "";
  throw new Error("Facebook said HTTP " + res.status + ", code " + err.code + ": " + scrub(err.message || "unknown error", token) + hint);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Reads every comment AND reply on the post, following paging with our own cursor requests
// (we never follow paging.next because that URL has the access token inside it).
export async function fetchAllComments({ base, version, postId, token }) {
  const out = [];
  let after = null, pages = 0;
  for (;;) {
    const p = new URLSearchParams({ filter: "stream", order: "chronological", limit: "100", fields: "id,created_time,from{id,name}" });
    if (after) p.set("after", after);
    const body = await graphGet(base + "/" + version + "/" + encodeURIComponent(postId) + "/comments?" + p, token);
    for (const c of body.data || []) out.push({ id: c.id, created_time: c.created_time, from: c.from });
    pages++;
    const paging = body.paging || {};
    let next = paging.cursors && paging.cursors.after;
    if (!next && paging.next) { try { next = new URL(paging.next).searchParams.get("after"); } catch { /* ignore */ } }
    if (!paging.next || !next || next === after) break;
    after = next;
    if (pages >= 1000) throw new Error("Stopped after 1000 pages of comments (safety limit).");
  }
  return { comments: out, pages };
}

// ---------- main ----------
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } }

export async function main(env = process.env, log = console.log) {
  const file = env.COUNT_FILE || "data/count.json";
  const runId = env.GITHUB_RUN_ID || env.RUN_ID || "local-" + Date.now();
  const existing = readJson(file);

  // Freeze: once closed with a winner, nothing ever changes again (and we don't even call Facebook).
  if (existing && existing.status === "closed" && existing.winner) {
    log("Contest is already closed (winner " + existing.winner + "). Frozen; nothing to do.");
    return { changed: false, frozen: true };
  }

  const token = env.FB_PAGE_TOKEN, postId = env.FB_POST_ID;
  if (!token) throw new Error("FB_PAGE_TOKEN secret is not set. See SETUP.md step 6.");
  if (!postId || !/^\d+_\d+$/.test(postId.trim())) throw new Error("FB_POST_ID variable is missing or not in the form pageid_postid. See SETUP.md step 5.");
  const pageId = postId.trim().split("_")[0];

  const base = env.GRAPH_BASE || "https://graph.facebook.com";
  const version = env.GRAPH_VERSION || "v27.0";
  const { comments, pages } = await fetchAllComments({ base, version, postId: postId.trim(), token });
  const t = tally(comments, pageId);
  log("Read " + t.comments + " comments/replies in " + pages + " page(s). Unique commenters: " + t.uniqueTotal +
      ". Ignored: " + t.pageOwn + " from the Page itself, " + t.unattributed + " with no commenter info.");
  if (t.comments > 0 && t.unattributed === t.comments) {
    throw new Error("Facebook returned comments but hid every commenter's name/id. Check that the token is a PAGE token with pages_read_user_content (SETUP.md).");
  }

  const closing = t.uniqueTotal >= GOAL;
  const count = Math.min(t.uniqueTotal, GOAL);
  let winner = null;
  if (closing) {
    const d = drawWinner(t.entrants, runId);
    winner = publicName(d.winner.name);
    // The seed is a hash. It does not reveal any commenter id. Entrants = first 100 unique commenters by comment time.
    log("DRAW seed=" + d.seed + " run_id=" + runId + " entrants=" + t.entrants.length + " index=" + d.index);
    log("DRAW rule: sort the 100 entrant keys, seed = sha256(keys joined by newline + '|' + run_id), winner = sorted[seed mod 100].");
    log("DRAW winner (public) = " + winner + "; winning comment id = " + d.winner.commentId + " at " + d.winner.time + " (open the post on Facebook to find this person).");
  }
  const next = { count, goal: GOAL, updated_at: new Date().toISOString(), status: closing ? "closed" : "open", winner };

  const same = existing && existing.count === next.count && existing.status === next.status && (existing.winner || null) === next.winner && existing.goal === next.goal;
  if (same) { log("No change (" + count + " of " + GOAL + "). File left as is."); return { changed: false, next }; }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + "\n");
  log("Wrote " + file + ": " + JSON.stringify(next));
  return { changed: true, next };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error("ERROR: " + e.message); process.exit(1); });
}
