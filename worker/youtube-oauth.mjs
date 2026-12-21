import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { chmod, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadLocalEnv } from "../lib/env.js";

loadLocalEnv();

const clientId = (process.env.YOUTUBE_CLIENT_ID || "").trim();
const clientSecret = (process.env.YOUTUBE_CLIENT_SECRET || "").trim();
const port = Number(process.env.YOUTUBE_OAUTH_PORT || 8765);
const redirect = `http://127.0.0.1:${port}/callback`;

if (!clientId || !clientSecret || !Number.isInteger(port)) {
  console.error("Set YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET, then run this again.");
  process.exit(1);
}

const state = randomBytes(16).toString("hex");
const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
auth.searchParams.set("client_id", clientId);
auth.searchParams.set("redirect_uri", redirect);
auth.searchParams.set("response_type", "code");
// youtube.upload uploads videos; youtube lets the worker find and fill the "Preview" playlist.
auth.searchParams.set("scope", "https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube");
auth.searchParams.set("access_type", "offline");
auth.searchParams.set("prompt", "consent");
auth.searchParams.set("state", state);

console.log("Open this URL in a browser signed in as the @TheShopNotes channel:\n");
console.log(auth.toString());
console.log(`\nWaiting on ${redirect}`);
console.log("Add http://127.0.0.1:" + port + "/callback as an authorized redirect on the OAuth client.");

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", redirect);
  if (url.pathname !== "/callback") {
    res.writeHead(404);
    res.end("Not found");
    return;
  }
  const code = url.searchParams.get("code");
  const returned = url.searchParams.get("state");
  if (!code || returned !== state) {
    res.writeHead(400);
    res.end("The sign-in response did not match this session.");
    return;
  }
  try {
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirect,
        grant_type: "authorization_code",
      }),
    });
    const data = await tokenResponse.json();
    if (!tokenResponse.ok || !data.refresh_token) {
      res.writeHead(400);
      res.end("Google did not return a refresh token. Try again and accept every prompt.");
      console.error("Token exchange failed.");
      server.close();
      process.exitCode = 1;
      return;
    }
    const file = resolve("worker/youtube-token.json");
    await writeFile(file, `${JSON.stringify({ refreshToken: data.refresh_token }, null, 2)}\n`, {
      mode: 0o600,
    });
    await chmod(file, 0o600);
    console.log("\nRefresh token saved to worker/youtube-token.json");
    console.log("Put that value in YOUTUBE_REFRESH_TOKEN on the worker. Do not commit the file.");
    console.log("\nUnverified Google Cloud projects can only upload private videos until YouTube approves an audit.");
    console.log("If the upload lands as private, change it in YouTube Studio.");
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Refresh token saved. You can close this tab.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    res.writeHead(500);
    res.end("Token exchange failed.");
    process.exitCode = 1;
  } finally {
    server.close();
  }
});

server.listen(port, "127.0.0.1");
