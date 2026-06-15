# Deploying Community Watch

One Node service serves **both** the app and the API from the same web address.
There are no dependencies to install and nothing to hand-edit after deploy — once
the page is served over HTTPS, the app automatically talks to its own `/api`.

The files that make this work: `server.js` (app + API), `package.json` (start
command + Node version), `render.yaml` (optional one-click config), `.gitignore`.

---

## What you need
- A free **GitHub** account (to hold the code).
- A hosting account. Steps below use **Render** because the dashboard is simple,
  but any Node host works (Railway, Fly.io, a small VPS).

---

## Step 1 — Put the code on GitHub
1. Create a new **private** repository, e.g. `community-watch`.
2. Upload every file from this folder **except** `db.json` / `db.backup.json`
   (the `.gitignore` already excludes them). Include at least:
   `server.js`, `package.json`, `render.yaml`, `community-watch.html`,
   `admin.html`, `manifest.json`, `sw.js`.

## Step 2 — Deploy on Render
1. Go to **render.com** → sign in with GitHub.
2. **New → Blueprint**, pick the repo. Render reads `render.yaml` and proposes
   the service, the `ADMIN_TOKEN` secret, and a 1 GB disk. Click **Apply**.
   - No `render.yaml`? Use **New → Web Service** instead and set:
     Build = `npm install`, Start = `node server.js`, and add the env vars from
     Step 3 manually.
3. Wait for the first deploy. You'll get a URL like
   `https://community-watch.onrender.com`.

## Step 3 — Environment variables (the Blueprint sets these for you)
- `ADMIN_TOKEN` — the moderator password. Render can generate it; copy it from
  the dashboard. You'll paste it into the admin page. **Keep it private.**
- `DATA_DIR` = `/var/data` — where `db.json` lives (the mounted disk).
- `CORS_ORIGIN` = `*` — fine for same-origin hosting. Only change it if you serve
  the app from a different domain than the API.

## Step 4 — Try it
- Open your Render URL → the map loads and reports now sync across **all** devices.
- Moderator dashboard: open `https://<your-url>/admin`, paste the `ADMIN_TOKEN`.

## Step 5 — (Optional) Your own domain
In Render → the service → **Settings → Custom Domains**, add e.g.
`watch.207drivingschool.com` and add the CNAME record Render shows you at your
DNS provider. HTTPS is issued automatically. Nothing in the code changes.

---

## Important: data persistence and cost (read this)
- The app stores everything in a single `db.json` file. Reports auto-expire after
  24 hours by design (stale enforcement info is dangerous), so this is not a
  long-term database — but it must survive normal restarts.
- **Render free tier has no persistent disk and spins down after ~15 min idle.**
  On spin-down or redeploy, `db.json` is wiped and the next visitor triggers a
  cold start. Fine for a quick demo; **not** fine for real community use.
- The `render.yaml` here uses the **Starter** plan (~$7/mo) with a **1 GB disk**
  (a few cents/mo) so data survives. This is the recommended setup for launch.
- Cheaper/alternative routes with persistence: **Railway** (hobby plan, attach a
  volume, no idle spin-down) or a small **VPS** ($4–6/mo) running `node server.js`
  behind a reverse proxy.

## Hosting the app and API separately (only if you want to)
If you'd rather keep the app on your existing site (e.g. WordPress) and run only
the API on Render:
1. In `community-watch.html` set `const API_BASE = "https://<your-render-url>";`
2. In Render set `CORS_ORIGIN` to your site's exact origin, e.g.
   `https://207drivingschool.com`.
Otherwise leave `API_BASE = ""` and let one service do both (simplest).

## Backups
The server writes an hourly copy to `db.backup.json` next to `db.json` on the
disk. To pull data off the box, you can add a small admin export later — say the
word and I'll wire a `GET /api/admin/export` behind the token.

## Local test (optional, on your computer)
```
DATA_DIR=./data ADMIN_TOKEN=pick-something node server.js
# then open http://localhost:3000
```

---

### Before you let the public in
- A lawyer should look at `TERMS.md` / `PRIVACY.md` and the operator-liability
  question — still the one blocking item before a public launch.
- Get the Somali and Arabic *Know Your Rights* text spot-checked by a native
  speaker (that block tells people their legal rights).
- Add `icon-192.png` and `icon-512.png` to the repo so the PWA installs with a
  proper icon (`manifest.json` already references them; the server serves them
  automatically if present).
