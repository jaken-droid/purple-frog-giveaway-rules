// A tiny fake of the Facebook Graph API comments edge, used only for local tests.
import http from "node:http";

export const TOKEN = "EAAFAKE_TEST_TOKEN_do_not_leak_123456";
export const PAGE_ID = "111222333444555";
export const POST_ID = PAGE_ID + "_999888777666555";

const FIRST = ["Jane","Bob","Amy","Carl","Dina","Eli","Fay","Gus","Hana","Ivan","Jo","Kira","Leo","Mia","Ned","Ona","Pat","Quin","Rae","Sam"];
const LAST = ["Smith","Jones","Lee","Dee","Ortiz","Nguyen","Brown","Patel","Kim","Clark","Young","Hill"];

// Build a fixture. uniq = number of different real people (all with ids) who commented.
export function buildFixture({ uniq = 120, extra = true } = {}) {
  const t0 = Date.parse("2026-12-13T15:00:00Z");
  const people = [];
  for (let i = 0; i < uniq; i++) {
    people.push({ id: String(100000000000000 + i), name: FIRST[i % FIRST.length] + " " + LAST[Math.floor(i / FIRST.length) % LAST.length] + (i >= 240 ? " " + i : "") });
  }
  // make names unique-ish but allow a deliberate same-name different-id pair (two real people named alike)
  const comments = [];
  let n = 0;
  const add = (who, minute, parent) => {
    const c = { id: PAGE_ID + "_c" + (++n), created_time: new Date(t0 + minute * 60000).toISOString().replace(".000Z", "+0000"), from: who };
    if (parent) c.parent = { id: parent };
    comments.push(c);
    return c;
  };
  people.forEach((p, i) => { const c = add(p, i * 5); if (extra && i % 9 === 0) add(p, i * 5 + 1); });
  if (extra) {
    // repeats by one person, spread over time (person 3 comments 4 more times; person 50 comes back at the very end)
    for (let k = 1; k <= 4; k++) add(people[3], 3 * 5 + k * 40);
    if (uniq > 50) add(people[50], uniq * 5 + 500);
    // replies (all-level comments): by existing people and by someone whose only comment is a reply
    const top = comments[0];
    add(people[1], 70, top.id);
    add(people[2], 71, top.id);
    // Page's own comments and replies (must be ignored)
    add({ id: PAGE_ID, name: "Purple Frog Roofing" }, 12);
    add({ id: PAGE_ID, name: "Purple Frog Roofing" }, 33, top.id);
    // comment with no commenter info at all (not counted)
    comments.push({ id: PAGE_ID + "_c" + (++n), created_time: new Date(t0 + 2 * 60000).toISOString().replace(".000Z", "+0000") });
    // name-only fallback commenters (no id): same person twice with different capitals/accents/spacing
    if (uniq >= 20) {
      add({ name: "Zo\u00eb  M\u00fcller" }, 6 * 5 + 2);
      add({ name: "zoe muller" }, 9 * 5 + 2);
    }
  }
  // Shuffle response order a little so the script has to sort by time itself
  const out = comments.slice();
  for (let i = 0; i + 7 < out.length; i += 7) { const tmp = out[i]; out[i] = out[i + 6]; out[i + 6] = tmp; }
  return { people, comments: out, extraUnique: extra && uniq >= 20 ? 1 : 0 };
}

// Start the mock. state = { comments, pageSize, requests: [], tokenSeen: [] }
export function startMock(state) {
  state.requests = []; state.pageSize = state.pageSize || 40;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    state.requests.push(req.url);
    const send = (code, obj) => { res.statusCode = code; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(obj)); };
    if (req.headers.authorization !== "Bearer " + TOKEN) {
      return send(400, { error: { message: "Invalid OAuth access token - Cannot parse access token", type: "OAuthException", code: 190 } });
    }
    if (u.searchParams.get("access_token")) return send(400, { error: { message: "token must not be in the URL", code: 100 } });
    const m = u.pathname.match(/^\/(v\d+\.\d+)\/([^/]+)\/comments$/);
    if (!m) return send(404, { error: { message: "Unknown path", code: 100 } });
    if (m[2] !== POST_ID) return send(400, { error: { message: "Unsupported get request. Object with ID '" + m[2] + "' does not exist", code: 100 } });
    if (u.searchParams.get("filter") !== "stream") return send(400, { error: { message: "filter=stream required to include replies", code: 100 } });
    if (!/from\{id,name\}/.test(u.searchParams.get("fields") || "")) return send(400, { error: { message: "from field required", code: 100 } });
    const offset = u.searchParams.has("after") ? Number(Buffer.from(u.searchParams.get("after"), "base64").toString()) : 0;
    const size = Math.min(Number(u.searchParams.get("limit") || 25), state.pageSize);
    const slice = state.comments.slice(offset, offset + size);
    const body = { data: slice };
    if (offset + size < state.comments.length) {
      const after = Buffer.from(String(offset + size)).toString("base64");
      // like the real API, paging.next contains the access token in its URL: the script must NOT use it
      body.paging = { cursors: { before: "x", after }, next: "http://" + req.headers.host + u.pathname + "?access_token=" + TOKEN + "&after=" + after };
    } else body.paging = { cursors: { before: "x", after: "end" } };
    send(200, body);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, url: "http://127.0.0.1:" + server.address().port })));
}
