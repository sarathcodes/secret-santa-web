#!/usr/bin/env node
/**
 * Secret Santa Server (Zero-dependency Node.js >= 18)
 *
 * - Generates one canonical, family-safe Secret Santa draw on the server
 * - Persists assignments & claimed status to data/state.json
 * - Never exposes anyone else's match in public API responses
 * - Friends identify themselves, unwrap their match privately, and their
 *   turn is saved on the server for all devices.
 */

const fs = require("fs");
const http = require("http");
const path = require("path");

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY || "santa2026";
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const STATE_FILE = path.join(DATA_DIR, "state.json");
const REDIS_URL = (process.env.UPSTASH_REDIS_REST_URL || "").replace(/\/+$/, "");
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || "";
const REDIS_KEY = "secret_santa_state_v1";
const USE_REDIS = Boolean(REDIS_URL && REDIS_TOKEN);

const EXCHANGE_TITLE = "Holiday Secret Santa";
const GIFT_BUDGET = "£10";

const FAMILIES = [
  { id: "fam_1", name: "Family 1", color: "#164232" },
  { id: "fam_2", name: "Family 2", color: "#b8292b" },
  { id: "fam_3", name: "Family 3", color: "#25567b" },
  { id: "fam_4", name: "Family 4", color: "#8e4b20" },
  { id: "fam_5", name: "Family 5", color: "#5b4275" },
];

const FRIENDS = [
  { id: "f_neil", name: "Neil", familyId: "fam_1", code: "jingle-belly" },
  { id: "f_suttu", name: "Suttu", familyId: "fam_1", code: "eggnog-ninja" },
  { id: "f_echu", name: "Echu", familyId: "fam_1", code: "elf-espresso" },
  { id: "f_lexu", name: "Lexu", familyId: "fam_2", code: "frosty-toes" },
  { id: "f_meenu", name: "Meenu", familyId: "fam_2", code: "santa-snooze" },
  { id: "f_thakittu", name: "Thakittu", familyId: "fam_2", code: "reindeer-disco" },
  { id: "f_pachu", name: "Pachu", familyId: "fam_3", code: "tinsel-tornado" },
  { id: "f_vandu", name: "Vandu", familyId: "fam_3", code: "gingerbread-boss" },
  { id: "f_piku", name: "Piku", familyId: "fam_3", code: "mistletoe-magic" },
  { id: "f_nakul", name: "Nakul", familyId: "fam_4", code: "snowball-wizard" },
  { id: "f_badu", name: "Badu", familyId: "fam_4", code: "rudolph-rocket" },
  { id: "f_kani", name: "Kani", familyId: "fam_4", code: "candy-cane-king" },
  { id: "f_thomman", name: "Thomman", familyId: "fam_5", code: "holly-jolly-ham" },
  { id: "f_jessy", name: "Jessy", familyId: "fam_5", code: "plum-pudding-pro" },
  { id: "f_niyo", name: "Niyo", familyId: "fam_5", code: "sleigh-sloth" },
];

const FRIEND_BY_ID = Object.fromEntries(FRIENDS.map((f) => [f.id, f]));
const FRIEND_BY_CODE = Object.fromEntries(FRIENDS.map((f) => [f.code.toLowerCase(), f]));
const FAMILY_BY_ID = Object.fromEntries(FAMILIES.map((f) => [f.id, f]));

// ---------------------------------------------------------------------------
// Guaranteed Cross-Family Matching Solver
// ---------------------------------------------------------------------------

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function generateFamilySafeDraw() {
  const givers = shuffle(FRIENDS);
  const adj = new Map();
  for (const g of givers) {
    adj.set(
      g.id,
      shuffle(FRIENDS.filter((r) => r.familyId !== g.familyId)).map((r) => r.id)
    );
  }

  const matchR = new Map();
  function dfs(giverId, visited) {
    for (const recId of adj.get(giverId)) {
      if (visited.has(recId)) continue;
      visited.add(recId);
      if (!matchR.has(recId) || dfs(matchR.get(recId), visited)) {
        matchR.set(recId, giverId);
        return true;
      }
    }
    return false;
  }

  for (const g of givers) {
    if (!dfs(g.id, new Set())) {
      throw new Error("Failed to generate cross-family draw");
    }
  }

  const assignments = {};
  for (const [recId, giverId] of matchR.entries()) {
    assignments[giverId] = recId;
  }
  return assignments;
}

// ---------------------------------------------------------------------------
// Persistent Store (Upstash Redis REST when configured, else local JSON file)
// ---------------------------------------------------------------------------

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

async function redisCommand(commandArgs) {
  const res = await fetch(REDIS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commandArgs),
  });
  if (!res.ok) throw new Error(`Redis HTTP ${res.status}`);
  return res.json();
}

async function saveState(state) {
  if (USE_REDIS) {
    await redisCommand(["SET", REDIS_KEY, JSON.stringify(state)]);
    return;
  }
  ensureDataDir();
  const tmp = STATE_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tmp, STATE_FILE);
}

async function loadOrCreateState() {
  if (USE_REDIS) {
    try {
      const data = await redisCommand(["GET", REDIS_KEY]);
      if (data && typeof data.result === "string") {
        const parsed = JSON.parse(data.result);
        if (parsed && parsed.assignments && Object.keys(parsed.assignments).length === FRIENDS.length) {
          return parsed;
        }
      }
    } catch (err) {
      console.error("Redis load warning:", err.message);
    }
  } else {
    ensureDataDir();
    if (fs.existsSync(STATE_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));
        if (parsed && parsed.assignments && Object.keys(parsed.assignments).length === FRIENDS.length) {
          return parsed;
        }
      } catch (_) {}
    }
  }

  const fresh = {
    createdAt: new Date().toISOString(),
    assignments: generateFamilySafeDraw(),
    claimed: {},
  };
  await saveState(fresh);
  return fresh;
}

let serverState = null;

// ---------------------------------------------------------------------------
// HTTP Helpers
// ---------------------------------------------------------------------------

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1e5) {
        reject(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function serveStatic(res, reqPath) {
  const safePath = reqPath === "/" ? "/index.html" : reqPath;
  const fullPath = path.normalize(path.join(__dirname, safePath));
  if (!fullPath.startsWith(__dirname) || fullPath.startsWith(DATA_DIR) || fullPath.endsWith("server.js")) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(content);
  });
}

// ---------------------------------------------------------------------------
// Request Handler
// ---------------------------------------------------------------------------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  if (req.method === "GET" && pathname === "/healthz") {
    return sendJson(res, 200, { ok: true, storage: USE_REDIS ? "upstash-redis" : "local-json" });
  }

  // GET /api/state — Public board state (NEVER includes assignments)
  if (req.method === "GET" && pathname === "/api/state") {
    return sendJson(res, 200, {
      title: EXCHANGE_TITLE,
      budget: GIFT_BUDGET,
      families: FAMILIES,
      friends: FRIENDS.map((f) => ({
        id: f.id,
        name: f.name,
        familyId: f.familyId,
        familyName: FAMILY_BY_ID[f.familyId].name,
        color: FAMILY_BY_ID[f.familyId].color,
        claimed: Boolean(serverState.claimed[f.id]),
      })),
    });
  }

  // POST /api/reveal — Friend identifies themselves with their Christmas code and unwraps their match
  if (req.method === "POST" && pathname === "/api/reveal") {
    try {
      const body = await readJsonBody(req);
      const rawCode = typeof body?.code === "string" ? body.code.trim().toLowerCase() : "";
      if (!rawCode) {
        return sendJson(res, 400, { error: "Please enter your Christmas code." });
      }

      const friendId = body && body.friendId;
      const giver = friendId ? FRIEND_BY_ID[friendId] : FRIEND_BY_CODE[rawCode];
      if (!giver) {
        return sendJson(res, 401, { error: "Invalid Christmas code. Try again!" });
      }
      if (giver.code.toLowerCase() !== rawCode) {
        return sendJson(res, 401, { error: `That code doesn't match ${giver.name}. Try again!` });
      }
      if (serverState.claimed[giver.id]) {
        return sendJson(res, 409, {
          error: `${giver.name} has already unwrapped their Secret Santa!`,
        });
      }

      const recipientId = serverState.assignments[giver.id];
      const recipient = FRIEND_BY_ID[recipientId];
      const recFamily = FAMILY_BY_ID[recipient.familyId];

      serverState.claimed[giver.id] = new Date().toISOString();
      await saveState(serverState);

      return sendJson(res, 200, {
        giverId: giver.id,
        giverName: giver.name,
        recipientName: recipient.name,
        recipientFamily: recFamily.name,
        budget: GIFT_BUDGET,
      });
    } catch (_) {
      return sendJson(res, 400, { error: "Invalid request." });
    }
  }

  // POST /api/admin/status — Organizer-only status (who selected, without revealing matches)
  if (req.method === "POST" && pathname === "/api/admin/status") {
    try {
      const body = await readJsonBody(req);
      if (!body || body.adminKey !== ADMIN_KEY) {
        return sendJson(res, 403, { error: "Invalid organizer password." });
      }
      const friendsStatus = FRIENDS.map((f) => ({
        id: f.id,
        name: f.name,
        familyName: FAMILY_BY_ID[f.familyId].name,
        color: FAMILY_BY_ID[f.familyId].color,
        code: f.code,
        claimed: Boolean(serverState.claimed[f.id]),
        claimedAt: serverState.claimed[f.id] || null,
      }));
      return sendJson(res, 200, {
        createdAt: serverState.createdAt,
        total: FRIENDS.length,
        claimedCount: friendsStatus.filter((f) => f.claimed).length,
        friends: friendsStatus,
      });
    } catch (_) {
      return sendJson(res, 400, { error: "Invalid request." });
    }
  }

  // POST /api/admin/reshuffle — Organizer-only reset
  if (req.method === "POST" && pathname === "/api/admin/reshuffle") {
    try {
      const body = await readJsonBody(req);
      if (!body || body.adminKey !== ADMIN_KEY) {
        return sendJson(res, 403, { error: "Invalid organizer password." });
      }
      serverState = {
        createdAt: new Date().toISOString(),
        assignments: generateFamilySafeDraw(),
        claimed: {},
      };
      await saveState(serverState);
      return sendJson(res, 200, { ok: true });
    } catch (_) {
      return sendJson(res, 400, { error: "Invalid request." });
    }
  }

  // Static frontend files
  if (req.method === "GET") {
    return serveStatic(res, pathname);
  }

  res.writeHead(405);
  res.end("Method Not Allowed");
});

loadOrCreateState()
  .then((loaded) => {
    serverState = loaded;
    server.listen(PORT, () => {
      console.log(`Secret Santa server running on http://localhost:${PORT}`);
      console.log(`Storage: ${USE_REDIS ? "Upstash Redis REST" : STATE_FILE}`);
    });
  })
  .catch((err) => {
    console.error("Failed to initialize Secret Santa server:", err);
    process.exit(1);
  });
