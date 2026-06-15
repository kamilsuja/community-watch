// ============================================================
// Community Watch — backend API (zero dependencies, Node 18+)
// Stores reports + area chat messages in a shared db.json file so
// EVERYONE sees the same data. Run: `node server.js`
// ============================================================
const http = require("http");
const fs   = require("fs");
const path = require("path");

const PORT     = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || __dirname;   // point at a mounted disk in production
try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (e) {}
const DB_FILE  = path.join(DATA_DIR, "db.json");
const BACKUP_FILE = path.join(DATA_DIR, "db.backup.json");
const ORIGIN   = process.env.CORS_ORIGIN || "*";   // set to "https://207drivingschool.com" in production
const FLAG_THRESHOLD = 3;                            // hide an item after this many flags
const REPORT_TTL_MS  = 24 * 3600 * 1000;            // reports auto-expire after 24h (stale enforcement info is dangerous)
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || "change-me-admin-token"; // set a strong value in production

// ---- privacy posture ------------------------------------------------
// We deliberately DO NOT log requests, and we NEVER persist IP addresses.
// The rate-limit map below lives only in memory and is wiped on restart,
// so there is no stored record that could tie a person to a report.

// ---- load / persist -------------------------------------------------
let db = { reports: [], messages: [], audit: [] };
try { db = Object.assign({ reports: [], messages: [], audit: [] }, JSON.parse(fs.readFileSync(DB_FILE, "utf8"))); } catch (e) {}
let dirty = false;
const markDirty = () => { dirty = true; };

// Drop reports older than the TTL. Chat messages are kept (history is intentional).
function pruneExpired() {
  const cutoff = Date.now() - REPORT_TTL_MS;
  const before = db.reports.length;
  db.reports = db.reports.filter(r => (r.ts || 0) >= cutoff);
  if (db.reports.length !== before) markDirty();
}
pruneExpired();
setInterval(pruneExpired, 10 * 60 * 1000);          // prune every 10 min

setInterval(() => { if (dirty) { dirty = false; fs.writeFile(DB_FILE, JSON.stringify(db), () => {}); } }, 1000);
setInterval(() => { fs.copyFile(DB_FILE, BACKUP_FILE, () => {}); }, 3600 * 1000); // hourly backup
process.on("SIGINT", () => { fs.writeFileSync(DB_FILE, JSON.stringify(db)); process.exit(0); });

function audit(action, kind, id) {
  db.audit.unshift({ action, kind, id, ts: Date.now() });
  if (db.audit.length > 2000) db.audit.length = 2000;
  markDirty();
}

// ---- helpers --------------------------------------------------------
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const visible = x => (x.flags || 0) < FLAG_THRESHOLD;
const clean = (s, n) => String(s == null ? "" : s).replace(/[<>]/g, "").slice(0, n).trim();
const VALID_TYPES = ["ice_check","ice_patrol","ice_foot","ice_raid","traffic","police",
                     "crash","hazard","closure","blocked","weather","gas","roadside","other"];

// naive rate limit: 30 writes / 5 min / IP
const hits = {};
function rateLimited(ip) {
  const now = Date.now();
  const w = hits[ip] || (hits[ip] = []);
  while (w.length && w[0] < now - 300000) w.shift();
  if (w.length >= 30) return true;
  w.push(now); return false;
}
function isAdmin(req, url) {
  return (req.headers["x-admin-token"] || url.searchParams.get("token")) === ADMIN_TOKEN;
}

function send(res, code, obj) {
  res.writeHead(code, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": ORIGIN,
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS"
  });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let d = "";
    req.on("data", c => { d += c; if (d.length > 100000) req.destroy(); });
    req.on("end", () => { try { resolve(d ? JSON.parse(d) : {}); } catch (e) { reject(e); } });
  });
}

// ---- server ---------------------------------------------------------
http.createServer(async (req, res) => {
  const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  if (req.method === "OPTIONS") return send(res, 204, {});
  const url = new URL(req.url, "http://localhost");

  try {
    // Everyone reads the same data. Client filters by state/city/recency.
    if (req.method === "GET" && url.pathname === "/api/data") {
      const fresh = Date.now() - REPORT_TTL_MS;
      return send(res, 200, {
        reports:  db.reports.filter(r => visible(r) && (r.ts || 0) >= fresh),
        messages: db.messages.filter(visible)
      });
    }

    if (req.method === "POST" && url.pathname === "/api/reports") {
      if (rateLimited(ip)) return send(res, 429, { error: "Too many submissions, slow down." });
      const b = await readBody(req);
      if (!VALID_TYPES.includes(b.type)) return send(res, 400, { error: "Invalid type" });
      const lat = +b.lat, lng = +b.lng;
      if (!isFinite(lat) || !isFinite(lng)) return send(res, 400, { error: "Invalid coordinates" });
      const r = {
        id: uid(), type: b.type,
        lat: Math.round(lat * 1000) / 1000,   // ~100m privacy rounding
        lng: Math.round(lng * 1000) / 1000,
        note: clean(b.note, 160), ts: Date.now(), flags: 0,
        state: clean(b.state, 4) || null, city: clean(b.city, 40) || null
      };
      db.reports.unshift(r);
      if (db.reports.length > 5000) db.reports.length = 5000;
      markDirty();
      return send(res, 200, r);
    }

    if (req.method === "POST" && url.pathname === "/api/messages") {
      if (rateLimited(ip)) return send(res, 429, { error: "Too many messages, slow down." });
      const b = await readBody(req);
      const text = clean(b.body, 500);
      if (!text) return send(res, 400, { error: "Empty message" });
      const m = {
        id: uid(), name: clean(b.name, 20), body: text, ts: Date.now(), flags: 0,
        state: clean(b.state, 4) || null, city: clean(b.city, 40) || null
      };
      db.messages.unshift(m);
      if (db.messages.length > 10000) db.messages.length = 10000;
      markDirty();
      return send(res, 200, m);
    }

    if (req.method === "GET" && url.pathname === "/api/trends") {
      const win = url.searchParams.get("window") || "7d";
      const ms = { "24h": 86400000, "7d": 604800000, "30d": 2592000000, "all": Infinity }[win] || 604800000;
      const cutoff = Date.now() - ms;
      const rs = db.reports.filter(r => visible(r) && r.ts >= cutoff);
      const tally = key => {
        const m = {};
        rs.forEach(r => { const k = r[key] || "—"; m[k] = (m[k] || 0) + 1; });
        return Object.entries(m).map(([k, v]) => ({ key: k, count: v })).sort((a, b) => b.count - a.count);
      };
      return send(res, 200, {
        window: win, total: rs.length, generatedAt: Date.now(),
        byState: tally("state"), byCity: tally("city"), byType: tally("type")
      });
    }

    if (req.method === "POST" && url.pathname === "/api/confirm") {
      const b = await readBody(req);
      const list = b.kind === "report" ? db.reports : db.messages;
      const it = list.find(x => x.id === b.id);
      if (it) { it.confirms = (it.confirms || 0) + 1; markDirty(); }
      return send(res, 200, { ok: true });
    }

    if (req.method === "POST" && url.pathname === "/api/flag") {
      const b = await readBody(req);
      const list = b.kind === "report" ? db.reports : db.messages;
      const it = list.find(x => x.id === b.id);
      if (it) { it.flags = (it.flags || 0) + 1; markDirty(); }
      return send(res, 200, { ok: true });
    }

    // ----- admin / moderation (token required) -----
    if (url.pathname.startsWith("/api/admin/")) {
      if (!isAdmin(req, url)) return send(res, 401, { error: "Unauthorized" });

      if (req.method === "GET" && url.pathname === "/api/admin/all") {
        return send(res, 200, { reports: db.reports, messages: db.messages });
      }
      if (req.method === "GET" && url.pathname === "/api/admin/stats") {
        const dayAgo = Date.now() - 86400000;
        const byType = {};
        db.reports.forEach(r => { byType[r.type] = (byType[r.type] || 0) + 1; });
        return send(res, 200, {
          reports: db.reports.length,
          messages: db.messages.length,
          hiddenReports: db.reports.filter(r => !visible(r)).length,
          hiddenMessages: db.messages.filter(m => !visible(m)).length,
          reports24h: db.reports.filter(r => r.ts >= dayAgo).length,
          messages24h: db.messages.filter(m => m.ts >= dayAgo).length,
          byType
        });
      }
      if (req.method === "POST" && url.pathname === "/api/admin/remove") {
        const b = await readBody(req);
        const key = b.kind === "report" ? "reports" : "messages";
        const before = db[key].length;
        db[key] = db[key].filter(x => x.id !== b.id);
        if (db[key].length !== before) { audit("remove", b.kind, b.id); markDirty(); }
        return send(res, 200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/api/admin/restore") {
        const b = await readBody(req);
        const list = b.kind === "report" ? db.reports : db.messages;
        const it = list.find(x => x.id === b.id);
        if (it) { it.flags = 0; audit("restore", b.kind, b.id); markDirty(); }
        return send(res, 200, { ok: true });
      }
      if (req.method === "GET" && url.pathname === "/api/admin/audit") {
        return send(res, 200, { audit: db.audit.slice(0, 200) });
      }
      if (req.method === "GET" && url.pathname === "/api/admin/export") {
        // Full backup dump: everything on the box, including hidden/flagged items
        // and the moderation audit log. Downloads as a timestamped JSON file.
        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Access-Control-Allow-Origin": ORIGIN,
          "Content-Disposition": `attachment; filename="community-watch-backup-${stamp}.json"`
        });
        return res.end(JSON.stringify({
          exportedAt: Date.now(),
          counts: { reports: db.reports.length, messages: db.messages.length, audit: db.audit.length },
          reports: db.reports, messages: db.messages, audit: db.audit
        }, null, 2));
      }
      return send(res, 404, { error: "Not found" });
    }

    // ----- static frontend (so one service serves both the app and the API) -----
    if (req.method === "GET") {
      const STATIC = {
        "/": "community-watch.html",
        "/index.html": "community-watch.html",
        "/community-watch.html": "community-watch.html",
        "/admin": "admin.html",
        "/admin.html": "admin.html",
        "/manifest.json": "manifest.json",
        "/sw.js": "sw.js"
      };
      let fileName = STATIC[url.pathname];
      // also serve PWA icons if present (e.g. icon-192.png, icon-512.png)
      if (!fileName && /^\/icon-[\w.-]+\.png$/.test(url.pathname)) fileName = url.pathname.slice(1);
      if (fileName) {
        return fs.readFile(path.join(__dirname, fileName), (err, data) => {
          if (err) return send(res, 404, { error: "Not found" });
          const ext = path.extname(fileName);
          const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
                          ".json": "application/json; charset=utf-8", ".png": "image/png" };
          const headers = { "Content-Type": types[ext] || "application/octet-stream" };
          if (ext === ".html" || fileName === "sw.js") headers["Cache-Control"] = "no-cache"; // roll out updates
          res.writeHead(200, headers);
          res.end(data);
        });
      }
    }

    send(res, 404, { error: "Not found" });
  } catch (e) {
    send(res, 500, { error: "Server error" });
  }
}).listen(PORT, () => console.log("Community Watch API listening on port " + PORT));
