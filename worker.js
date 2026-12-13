/**
 * Cloudflare Worker for Secret Santa Web App
 * Serves API routes backed by Upstash Redis REST and falls back to static ASSETS.
 */

const REDIS_KEY = "secret_santa_state_v1";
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

async function redisCommand(env, commandArgs) {
  const url = (env.UPSTASH_REDIS_REST_URL || "").replace(/\/+$/, "");
  const token = env.UPSTASH_REDIS_REST_TOKEN || "";
  if (!url || !token) {
    throw new Error("Missing UPSTASH_REDIS_REST_URL or UPSTASH_REDIS_REST_TOKEN");
  }
  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commandArgs),
  });
  if (!res.ok) throw new Error(`Redis HTTP ${res.status}`);
  return res.json();
}

async function saveState(env, state) {
  await redisCommand(env, ["SET", REDIS_KEY, JSON.stringify(state)]);
}

async function loadOrCreateState(env) {
  const data = await redisCommand(env, ["GET", REDIS_KEY]);
  if (data && typeof data.result === "string") {
    const parsed = JSON.parse(data.result);
    if (parsed && parsed.assignments && Object.keys(parsed.assignments).length === FRIENDS.length) {
      return parsed;
    }
  }
  const fresh = {
    createdAt: new Date().toISOString(),
    assignments: generateFamilySafeDraw(),
    claimed: {},
  };
  await saveState(env, fresh);
  return fresh;
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname;
    const adminKey = env.ADMIN_KEY || "santa2026";

    if (request.method === "GET" && pathname === "/healthz") {
      return jsonResponse({ ok: true, storage: "upstash-redis", runtime: "cloudflare-worker" });
    }

    if (request.method === "GET" && pathname === "/api/state") {
      const state = await loadOrCreateState(env);
      return jsonResponse({
        title: EXCHANGE_TITLE,
        budget: GIFT_BUDGET,
        families: FAMILIES,
        friends: FRIENDS.map((f) => ({
          id: f.id,
          name: f.name,
          familyId: f.familyId,
          familyName: FAMILY_BY_ID[f.familyId].name,
          color: FAMILY_BY_ID[f.familyId].color,
          claimed: Boolean(state.claimed[f.id]),
        })),
      });
    }

    if (request.method === "POST" && pathname === "/api/reveal") {
      try {
        const body = await request.json();
        const rawCode = typeof body?.code === "string" ? body.code.trim().toLowerCase() : "";
        if (!rawCode) {
          return jsonResponse({ error: "Please enter your Christmas code." }, 400);
        }

        const friendId = body && body.friendId;
        const giver = friendId ? FRIEND_BY_ID[friendId] : FRIEND_BY_CODE[rawCode];
        if (!giver) {
          return jsonResponse({ error: "Invalid Christmas code. Try again!" }, 401);
        }
        if (giver.code.toLowerCase() !== rawCode) {
          return jsonResponse({ error: `That code doesn't match ${giver.name}. Try again!` }, 401);
        }

        const state = await loadOrCreateState(env);
        if (state.claimed[giver.id]) {
          return jsonResponse({ error: `${giver.name} has already unwrapped their Secret Santa!` }, 409);
        }

        const recipientId = state.assignments[giver.id];
        const recipient = FRIEND_BY_ID[recipientId];
        const recFamily = FAMILY_BY_ID[recipient.familyId];

        state.claimed[giver.id] = new Date().toISOString();
        await saveState(env, state);

        return jsonResponse({
          giverId: giver.id,
          giverName: giver.name,
          recipientName: recipient.name,
          recipientFamily: recFamily.name,
          budget: GIFT_BUDGET,
        });
      } catch (_) {
        return jsonResponse({ error: "Invalid request." }, 400);
      }
    }

    if (request.method === "POST" && pathname === "/api/admin/reshuffle") {
      try {
        const body = await request.json();
        if (!body || body.adminKey !== adminKey) {
          return jsonResponse({ error: "Invalid organizer password." }, 403);
        }
        const fresh = {
          createdAt: new Date().toISOString(),
          assignments: generateFamilySafeDraw(),
          claimed: {},
        };
        await saveState(env, fresh);
        return jsonResponse({ ok: true });
      } catch (_) {
        return jsonResponse({ error: "Invalid request." }, 400);
      }
    }

    return env.ASSETS.fetch(request);
  },
};
