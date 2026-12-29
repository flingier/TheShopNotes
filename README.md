# The Shop Notes

Engineering and making notes for [The Shop Notes](https://theshopnotes.com). The site is a Vite + React app. `npm run build` writes static files to `dist`, and Vercel serves that folder. Sign-in is handled by Node.js functions in `api/`.

## Scripts

- `npm run dev` — site and API locally
- `npm run build` — production build
- `npm test` — login, password change, projects, render, and hash-page tests
- `npm run worker` — poll for render jobs (home server)
- `npm run youtube-oauth` — one-time YouTube refresh token

## Admin login

The owner signs in at `/login`. `/admin` shows the signed-in name and a log-out button. Anyone who is not signed in is sent to `/login`.

Set these environment variables in the Vercel project (**Settings → Environment Variables**) for Production. Add the same values to Preview if preview deployments should accept the login. Do not commit them. Changing a variable requires a new deployment before the functions see it. A password saved from Profile is stored outside `ADMIN_PASSWORD_HASH` and applies on the next sign-in without a redeploy.

| Variable | Purpose |
| --- | --- |
| `ADMIN_USERNAME` | Sign-in name. Defaults to `admin` when unset. |
| `ADMIN_PASSWORD_HASH` | scrypt hash of the admin password, from the script below. Login uses this until Profile saves a replacement. |
| `SESSION_SECRET` | Secret used to sign the session cookie. At least 32 characters. |

### Generate `ADMIN_PASSWORD_HASH`

From the repo root, run:

```bash
node scripts/hash-password.mjs
```

Type the password at the prompt. The script prints one line and nothing else on standard output:

```text
scrypt$16384$8$1$<salt>$<key>
```

That whole line is the hash. It uses Node.js `crypto.scrypt` with cost `16384`, block size `8`, parallelization `1`, a random 16-byte salt, and a 32-byte key. Salt and key are base64url. Paste the line into `ADMIN_PASSWORD_HASH`.

Passing the password as an argument also works. It can land in shell history, so the prompt is the better option:

```bash
node scripts/hash-password.mjs 'a long password'
```

If a password manager can only fill the new password on this site, open `/password-hash`. That page is not linked from the navigation. The username field is there so the manager can fill the form; the server ignores it. Choose **Generate hash**, then copy the hash into `ADMIN_PASSWORD_HASH`. The page does not read or change the current login. Passwords shorter than 12 characters, or longer than 256, are rejected. Requests are limited per IP with the same window as sign-in, on a separate counter, so hashing cannot lock someone out of `/login`.

### Generate `SESSION_SECRET`

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

### Local sign-in

Create a gitignored `.env.local` in the repo root:

```text
ADMIN_USERNAME=admin
ADMIN_PASSWORD_HASH=scrypt$16384$8$1$...
SESSION_SECRET=paste-the-secret-here
```

Leave the hash unquoted, or wrap the whole value in double quotes. The dev server reads this file without expanding `$`, which a shell would otherwise treat as variables. Then run `npm run dev` and open `/login`.

The session cookie is named `sn_session`. It is `HttpOnly` and `SameSite=Lax`, lasts 7 days, and is also `Secure` on HTTPS. Vercel production and preview always set `Secure`. Plain `http://localhost` omits `Secure` so the browser will store the cookie during local development.

A wrong username and a wrong password return the same message. After 5 failures from the same IP, further attempts are paused for 15 minutes. That counter lives in memory on each server instance; restarting `npm run dev` clears a local lockout. Logging out clears the cookie. Changing `SESSION_SECRET` or the effective password hash invalidates other sessions. The browser that saved a new password receives a fresh cookie and stays signed in.

### Change the password

Signed-in pages show an **Admin** menu. It lists **Projects** (the project desk at `/admin`), **Profile**, and **Log out**. The menu is not rendered while logged out. **Log out** sends `POST /api/logout` (same-origin, same as the button on `/admin`), clears the session, and returns to the home page. If that request fails, the menu stays open and shows the error. The top-navigation **Projects** link to `/projects` is rendered only when the session is ready and the admin is signed in, so it does not flash for visitors while the session loads. Logged-out navigation is Notes, The bench, Log in, and Watch on YouTube. The home-page Projects button uses the same rule. A missing project sends visitors back to The Bench instead of the project index. Footer links do not point at `/projects`.

Profile opens a change-password dialog with the current password, the new password, and a confirmation. The new password must be at least 8 characters and at most 256, and the two new fields must match. The current password is checked with the same scrypt verify as sign-in. Five wrong current passwords from one IP pause `/api/change-password` for 15 minutes. That counter is separate from sign-in and from `/password-hash`, so a lockout on one route does not lock the others. The route requires the session cookie and the same origin check as login.

Only the scrypt hash is stored. The plaintext password is never written, logged, or returned.

On Vercel the hash is a private Blob at `auth/admin-password.json`, in the same store as the project videos. Login reads it with caching disabled, so the new password works immediately. The store is the one selected by `BLOB_READ_WRITE_TOKEN` when `BLOB_ACCESS=private`, or by `BLOB_STORE_ID` together with the deployment's `VERCEL_OIDC_TOKEN`. If that object is missing, login keeps using `ADMIN_PASSWORD_HASH`. If neither credential is set, Profile says the password was not changed. `BLOB_ACCESS=public` is refused so the hash is not published.

To return to the env hash, delete the blob `auth/admin-password.json`. Do not commit the token or the hash.

Locally, with neither `BLOB_STORE_ID` nor `BLOB_READ_WRITE_TOKEN` set, `npm run dev` writes the override to `.data/admin-password.json`. That file is gitignored and mode `0600`. Delete it to use `ADMIN_PASSWORD_HASH` again. If a blob credential is present in `.env.local`, local saves go to that store instead of the file.

`/password-hash` is unchanged. It still requires 12 characters, and it does not change the live password. Profile allows 8 or more.

## Projects

Each project has a status. **Private** is visible only to the signed-in admin. **Preview** appears as a card on The Bench (cover image, title, and description) and the detail page returns “not available” to everyone else. Visitors get no link on a Preview card. **Public** is that card plus an **Open** link to the project page. **Edit** is shown on Bench cards only after the admin session is ready, and it goes to the editor. The bench payload stays the card fields only: id, title, description, status, and cover. Older rows that stored `visibility: private` or `visibility: public` are rewritten to Private or Public the next time they are read. `/admin` creates projects. `/admin/projects/<id>` edits the status, cover image, intro, ending, and steps. The Bench loads Preview and Public projects from storage. The first database connection creates the tables, then inserts four Preview projects — Ekranoplan, High-pivot mountain bike, Jetboard, and Lawn robot — with the drawings in `/bench`. That insert is recorded in `schema_seeds` as `bench-starter-projects` and does not run again, so a later edit or delete stays as the owner left it. If the bench request fails, or storage has no Preview or Public projects, the page still shows those four drawings.

Each step can have a title and a description. Those become a generated title card: the title in bold Barlow Condensed, a gold rule, then the description in Barlow, wrapped over as many lines as it needs (line breaks typed in the editor are kept). Long text gets a smaller size so it stays on screen. A step with no title and no description is just its video. The API and stored data still call the description field `subtitle`. The render is intro, then each step (title card when present, then the step video), then the ending video if one was uploaded, then the shared end screen. The ending video is optional. ffmpeg scales every piece to 1920×1080, 30 fps, stereo AAC at 48 kHz, so mixed phone and camera files can be joined.

**Generate intro video** on the project editor queues an intro job. The worker builds a 5 second, 1920×1080, silent H.264 opener. The opening is the logo on the navy field and is the same for every project. The ending is that project's cover drawing with its name underneath. When the job is done, the file is saved as the intro video, replacing whatever was there, and the editor plays it. The signed-in admin is the only one who can queue it.

**Preview videos.** Each step has an **Include in preview** checkbox. **Render preview video**, next to **Render final video**, renders the intro, only the checked steps (with their title cards), the ending video if there is one, and the end screen. Every frame of a preview video carries a red **PREVIEW** ribbon across the top-right corner, so it cannot be mistaken for the final cut. It needs videos only for the checked steps, and it is kept separately from the final render, so it never replaces the cut waiting for approval. While a project's status is **Preview**, its Bench card shows a **Watch preview** button that opens the finished preview video in a popup, and `/api/media` serves that one file to visitors. Switching the project to Public or Private takes the video off the Bench. Changing the checked steps marks the preview as out of date until it is rendered again. **Approve & publish preview** uploads the finished preview to YouTube with "(preview)" after the project name, using the same token as the final upload, and shows the preview's YouTube link in the editor. To also add previews to a playlist, set `YOUTUBE_PREVIEW_PLAYLIST=Preview` in the worker env; the playlist is created if the channel has none. That needs the broader `youtube` scope: run `npm run youtube-oauth` again once and put the new refresh token in `YOUTUBE_REFRESH_TOKEN`. If the playlist step fails, the upload is kept and the editor shows why.

The owner clicks **Render final video**, previews the cut on the project, then **Approve & publish**. The home-server worker uploads that file to the YouTube channel. The YouTube id and URL are stored on the project. The public page embeds the video after a real upload. A mocked upload is shown to the admin and is not embedded publicly.

### What to provision

Two Vercel stores, both attached to the `the-shop-notes` project so the env vars arrive on their own:

1. **Neon Postgres** (Marketplace). The site stores projects as JSON documents. It reads `DATABASE_URL`, then `POSTGRES_URL`.
2. **Vercel Blob**, preferably a **private** store (`vercel blob create-store shop-notes-video --access private`, or the dashboard). Public stores also work; set `BLOB_ACCESS` to match the store. A private store does not hand out permanent public URLs. The site redirects a signed-in admin, or the worker, to a short-lived URL instead of streaming the file through a function.

Local `npm run dev` does not need either store. It writes `./.data/projects.json` and `./.data/blobs/`. Those paths are gitignored. On Vercel, a missing database returns “Projects storage is not configured.” A missing Blob token returns “Blob storage is not configured.” when an upload is requested.

### Environment variables on Vercel

Set these for Production. Add the same values to Preview if preview deployments should accept login and renders. Do not commit them. Redeploy after changing them.

| Variable | Purpose |
| --- | --- |
| `ADMIN_USERNAME` | Sign-in name. Defaults to `admin` when unset. |
| `ADMIN_PASSWORD_HASH` | scrypt hash from `scripts/hash-password.mjs`. |
| `SESSION_SECRET` | Signs the session cookie and local upload tickets. At least 32 characters. |
| `DATABASE_URL` | Neon connection string. `POSTGRES_URL` is accepted if `DATABASE_URL` is empty. Injected by the Neon integration. |
| `BLOB_READ_WRITE_TOKEN` | Blob read/write token. On Vercel a connected store can use `BLOB_STORE_ID` with OIDC instead. |
| `BLOB_ACCESS` | `private` or `public`. Must match the store. Defaults to `public`. |
| `WORKER_TOKEN` | Shared secret for the render worker. At least 32 characters. The same value goes on the home server. |
| `RENDER_STALE_MS` | Optional. How long a claimed job may sit before another poll can take it. Default 30 minutes. |

Generate `WORKER_TOKEN` the same way as `SESSION_SECRET`:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"
```

### Local project editing

Add the worker token to `.env.local` next to the login variables:

```text
WORKER_TOKEN=paste-a-long-random-value
```

`npm run dev` then sign in at `/login`. Create a project, add the intro, one or more steps, and the ending. The browser uploads each file straight to local disk (or to Blob, when `BLOB_READ_WRITE_TOKEN` is set) using a short-lived token from `POST /api/upload`. The video bytes do not pass through the JSON API.

### Render worker on the home server

Rendering does not run on Vercel. The worker runs on the owner's Linux machine at `192.168.3.209`. It only makes outbound connections: it polls `https://www.theshopnotes.com`, downloads sources, uploads the finished file to Blob, and calls the YouTube API. Do not open an inbound port for it.

Install Node.js 22, ffmpeg, and DejaVu fonts, then clone the repo:

```bash
sudo apt-get update
sudo apt-get install -y nodejs ffmpeg fonts-dejavu-core
sudo mkdir -p /opt/the-shop-notes
sudo git clone https://github.com/flingier/TheShopNotes.git /opt/the-shop-notes
sudo chown -R "$USER" /opt/the-shop-notes
cd /opt/the-shop-notes
npm ci
```

If the distro Node is older than 20, install Node 22 from NodeSource or use the Docker image below instead.

Copy `worker/env.example` to `/etc/shop-notes-worker.env` and fill it in. `chmod 600` that file. `SITE_URL` is `https://www.theshopnotes.com`. It must be the final canonical origin: `https://theshopnotes.com` returns a 308 redirect to the `www` host, and Node's `fetch` drops the `Authorization` header on that cross-origin redirect, so the worker gets 401. `WORKER_TOKEN` matches Vercel. `BLOB_READ_WRITE_TOKEN` and `BLOB_ACCESS` match the store. Leave `YOUTUBE_MOCK` unset on the real server.

Install the service:

```bash
sudo cp worker/shop-notes-render.service /etc/systemd/system/shop-notes-render.service
sudo systemctl daemon-reload
sudo systemctl enable --now shop-notes-render.service
sudo systemctl status shop-notes-render.service
journalctl -u shop-notes-render.service -f
```

The worker checks for jobs once an hour, so a queued render, intro, or publish can wait up to an hour to start. Once it finds one, it works through the whole queue before waiting again. `POLL_INTERVAL_MS` in `/etc/shop-notes-worker.env` sets the wait and overrides the default. To check right away, run `sudo systemctl restart shop-notes-render.service`. If a render is running, the restart waits for it to finish.

The unit waits up to 6 hours on stop so a render can finish. Logs go to the journal. A job left in `rendering` or `publishing` for `RENDER_STALE_MS` can be claimed again after a crash.

Docker, from the repo root, is the same process:

```bash
docker build -f worker/Dockerfile -t shop-notes-render .
docker run -d --name shop-notes-render --env-file /etc/shop-notes-worker.env --restart unless-stopped shop-notes-render
```

The image includes ffmpeg and DejaVu. The container has no published ports.

#### Intro videos

The same service claims jobs with `kind` `intro`. Rendering uses ffmpeg, which is already installed above. The project name is set in Barlow Condensed, shipped at `worker/fonts/BarlowCondensed-SemiBold.ttf` under the SIL Open Font License (`worker/fonts/OFL.txt`). Step title cards use `worker/fonts/BarlowCondensed-Bold.ttf` and `worker/fonts/Barlow-Regular.ttf` from the same family and license. No extra apt package is required. If that file is missing, the title falls back to DejaVu Sans Bold from `fonts-dejavu-core`.

The opening does not read the project title or the cover. The worker caches that segment and reuses it. Only the ending card changes.

Every full render also ends with the same 3 second end screen: the logo, “Thanks for watching”, `@TheShopNotes`, and a subscribe line, on the navy grid. `renderEndScreen()` in `worker/intro.mjs` builds it once and caches it next to the intro opening. The concat copy expects AAC on every piece, so the worker adds a silent stereo track to that clip before joining it. No extra package.

From the repo root, with ffmpeg installed:

```bash
node worker/intro.mjs --end-screen
```

That prints the path of the cached MP4.

Each project has a **Final step** pinned last. New projects get it immediately. Existing projects get it from a one-time `schema_seeds` row, `final-step`, the first time the database connects after this deploy. It cannot be renamed, moved, or deleted. Adding a step inserts that step before it. The finished video plays the end screen after the ending, in place of a video on Final step.

The logo has to be on disk at `public/logo.jpg`. A git checkout has it. The Docker image copies it in, so rebuild the image after pulling this version.

On the home server, after the site deploy that includes this API:

```bash
cd /opt/the-shop-notes
git pull
sudo systemctl restart shop-notes-render.service
sudo systemctl status shop-notes-render.service
```

`npm ci` is not required for the intro or the end screen. The unit file did not change, so `daemon-reload` is not required. Docker instead:

```bash
docker build -f worker/Dockerfile -t shop-notes-render .
docker rm -f shop-notes-render
docker run -d --name shop-notes-render --env-file /etc/shop-notes-worker.env --restart unless-stopped shop-notes-render
```

#### YouTube OAuth

In Google Cloud, create a project, enable **YouTube Data API v3**, and create an OAuth client. Use a Web or Desktop client whose authorized redirect URI is `http://127.0.0.1:8765/callback`. On the consent screen, add the Google account that owns `@TheShopNotes` as a test user while the app is in testing.

On the home server, with `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET` already in the environment:

```bash
cd /opt/the-shop-notes
npm run youtube-oauth
```

If port 8765 is already in use, set `YOUTUBE_OAUTH_PORT` to another port for that command:

```bash
YOUTUBE_OAUTH_PORT=8766 npm run youtube-oauth
```

Desktop-app OAuth clients accept any loopback port, so the redirect URI does not have to be registered again. A Web client must list the same `http://127.0.0.1:<port>/callback` as an authorized redirect URI.

Open the printed URL on a machine that can reach `127.0.0.1` on that port (the home server itself, or an SSH tunnel). Sign in as the channel owner and accept the upload and YouTube account scopes (the second is for the Preview playlist). The script writes `worker/youtube-token.json` and prints the refresh token. Put that value in `YOUTUBE_REFRESH_TOKEN`. Do not commit the json file.

Without an SSH tunnel, the browser cannot reach the listener on the server. After you approve access, copy the `http://127.0.0.1:<port>/callback?...` URL from the browser's address bar and request it on the server:

```bash
curl 'http://127.0.0.1:8765/callback?code=...&state=...'
```

Use the port the script printed. The query string is the one Google put on the callback URL. Do not share that URL; it contains the one-time authorization code.

`YOUTUBE_PRIVACY_STATUS` defaults to `public`. `YOUTUBE_CATEGORY_ID` defaults to `28` (Science & Technology). An unverified Google Cloud project is forced to upload as **private** until Google finishes a YouTube API audit, even when this worker asks for public. When that happens, the video id is still saved and the public page embeds it, but the watch page stays private until you flip it in YouTube Studio.

A laptop dry run sets `YOUTUBE_MOCK=1`. The worker then records a fake video id and does not call Google.

#### Prove a render on the laptop

With ffmpeg installed and the dev server running:

```bash
npm run dev
```

In another shell, from the repo root, with the same `WORKER_TOKEN` and `YOUTUBE_MOCK=1`:

```bash
SITE_URL=http://127.0.0.1:5173 WORKER_TOKEN=the-same-token YOUTUBE_MOCK=1 npm run worker
```

Create a project in the browser, upload a short intro, a step, and an ending, then click **Render final video**. The worker downloads the files from the dev server, writes a 1920×1080 preview, and the editor plays it. **Approve & publish** stores a mock YouTube id. `npm test` does this with generated clips.
