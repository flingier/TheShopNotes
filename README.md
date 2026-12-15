# The Shop Notes

Engineering and making notes for [The Shop Notes](https://theshopnotes.com). The site is a Vite + React app. `npm run build` writes static files to `dist`, and Vercel serves that folder. Sign-in is handled by Node.js functions in `api/`.

## Scripts

- `npm run dev` — site and login API locally
- `npm run build` — production build
- `npm test` — password, session, login, and hash-page tests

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

Signed-in pages show an **Admin** menu. **Profile** is the submenu item, and it is not rendered while logged out. `/admin` and its log-out button are unchanged.

Profile opens a change-password dialog with the current password, the new password, and a confirmation. The new password must be at least 8 characters and at most 256, and the two new fields must match. The current password is checked with the same scrypt verify as sign-in. Five wrong current passwords from one IP pause `/api/change-password` for 15 minutes. That counter is separate from sign-in and from `/password-hash`, so a lockout on one route does not lock the others. The route requires the session cookie and the same origin check as login.

Only the scrypt hash is stored. The plaintext password is never written, logged, or returned.

On Vercel the hash is a private Blob at `auth/admin-password.json`. Login reads it with caching disabled, so the new password works immediately. If that object is missing, login keeps using `ADMIN_PASSWORD_HASH`. Connect a **private** Blob store to the project for Production and Preview before expecting a save to succeed. Profile states that the password was not changed when the store is missing. A public store is rejected the same way.

| Name | What to provision |
| --- | --- |
| `BLOB_STORE_ID` | Set by Vercel when the private Blob store is connected. Required for a save on Vercel. |
| `VERCEL_OIDC_TOKEN` | Issued by Vercel on each deployment. Do not create or paste this yourself. |
| `BLOB_READ_WRITE_TOKEN` | Optional. Use it when the store connection is token-based, or locally after `vercel env pull`, to write to the same store. |

To return to the env hash, delete the blob `auth/admin-password.json`. Do not commit the token or the hash.

Locally, with neither `BLOB_STORE_ID` nor `BLOB_READ_WRITE_TOKEN` set, `npm run dev` writes the override to `.data/admin-password.json`. That file is gitignored and mode `0600`. Delete it to use `ADMIN_PASSWORD_HASH` again. If a blob credential is present in `.env.local`, local saves go to that store instead of the file.

`/password-hash` is unchanged. It still requires 12 characters, and it does not change the live password. Profile allows 8 or more.
