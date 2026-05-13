const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");

const PORT = Number(process.env.PORT || 5177);

const state = {
  sessionId: crypto.randomBytes(3).toString("hex"),
  updatedAt: Date.now(),
  notes: [],
  teams: [],
};

const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".wasm": "application/wasm",
};

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(body);
}

function json(res, value) {
  send(res, 200, JSON.stringify(value));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => {
      body += chunk;
      if (body.length > 15 * 1024 * 1024) {
        req.destroy();
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

function normalizeTeam(team, idx) {
  const id = team.id || `team-${idx + 1}`;
  const groupCount = Math.max(1, Math.min(8, Number(team.groupCount || 4)));
  const placements = team.placements || {};
  const groupNames = Array.from({ length: groupCount }, (_, i) => (team.groupNames && team.groupNames[i]) || `${i + 1}그룹`);
  return { id, name: team.name || `${idx + 1}조`, groupCount, placements, groupNames, updatedAt: Date.now() };
}

function touch() {
  state.updatedAt = Date.now();
}

async function handleApi(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/state") {
    return json(res, state);
  }

  if (req.method === "POST" && url.pathname === "/api/reset") {
    state.notes = [];
    state.teams = [];
    state.sessionId = crypto.randomBytes(3).toString("hex");
    touch();
    return json(res, state);
  }

  if (req.method === "POST" && url.pathname === "/api/teacher") {
    const data = JSON.parse(await readBody(req) || "{}");
    if (Array.isArray(data.notes)) {
      state.notes = data.notes.map((note, idx) => ({
        id: note.id || `note-${idx + 1}`,
        text: String(note.text || "").slice(0, 120),
        color: note.color || ["#dff0ff", "#fff1c8", "#dff7e8", "#ffe1eb", "#ece6ff", "#d5f3f1"][idx % 6],
      })).filter(n => n.text.trim());
    }
    if (Array.isArray(data.teams)) {
      const old = new Map(state.teams.map(t => [t.id, t]));
      state.teams = data.teams.map((team, idx) => {
        const prev = old.get(team.id || `team-${idx + 1}`);
        return normalizeTeam({ ...prev, ...team }, idx);
      });
    }
    touch();
    return json(res, state);
  }

  if (req.method === "POST" && url.pathname.startsWith("/api/team/")) {
    const id = decodeURIComponent(url.pathname.split("/").pop());
    const data = JSON.parse(await readBody(req) || "{}");
    const team = state.teams.find(t => t.id === id);
    if (!team) return send(res, 404, JSON.stringify({ error: "team not found" }));
    if (Number.isFinite(Number(data.groupCount))) {
      team.groupCount = Math.max(1, Math.min(8, Number(data.groupCount)));
      team.groupNames = Array.from({ length: team.groupCount }, (_, i) => team.groupNames[i] || `${i + 1}그룹`);
      for (const [noteId, group] of Object.entries(team.placements)) {
        if (group !== null && group >= team.groupCount) team.placements[noteId] = null;
      }
    }
    if (data.placements && typeof data.placements === "object") team.placements = data.placements;
    if (Array.isArray(data.groupNames)) team.groupNames = data.groupNames.map(name => String(name || "").slice(0, 20));
    team.updatedAt = Date.now();
    touch();
    return json(res, team);
  }

  return false;
}

function serveStatic(req, res, url) {
  let file;
  if (url.pathname === "/") file = path.join(PUBLIC, "index.html");
  else file = path.join(PUBLIC, decodeURIComponent(url.pathname));

  if (!file.startsWith(PUBLIC)) {
    return send(res, 403, "forbidden", "text/plain; charset=utf-8");
  }
  fs.readFile(file, (err, buf) => {
    if (err) return send(res, 404, "not found", "text/plain; charset=utf-8");
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { "Content-Type": mime[ext] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      const handled = await handleApi(req, res, url);
      if (handled !== false) return;
    }
    serveStatic(req, res, url);
  } catch (err) {
    console.error(err);
    send(res, 500, JSON.stringify({ error: err.message }));
  }
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Post-it grouper running at http://localhost:${PORT}`);
});
