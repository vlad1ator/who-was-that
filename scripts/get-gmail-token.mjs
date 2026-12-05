// Gets a Gmail refresh token for the server. Scope: gmail.send only (it can't read your mail).
//
// Needs an OAuth client of type "Desktop app" from Google Cloud (README, Gmail steps).
//   GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... npm run gmail:token
// or put both in .env.local and run: npm run gmail:token
//
// It opens Google sign-in in your browser. Sign in with the Gmail you send from.
// Google warns the app isn't verified: click Advanced, then "Go to ... (unsafe)". It's your own app.
// Copy the printed GMAIL_REFRESH_TOKEN into Vercel.

import { exec } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";

for (const f of [".env.local", ".env"]) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith("#") && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first (Desktop app OAuth client).");
  process.exit(1);
}

const b64url = (buf) => buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const verifier = b64url(crypto.randomBytes(32));
const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
const state = b64url(crypto.randomBytes(16));
const port = Number(process.env.OAUTH_PORT || 53682);
const redirectUri = `http://127.0.0.1:${port}`;

const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
auth.search = new URLSearchParams({
  client_id: clientId,
  redirect_uri: redirectUri,
  response_type: "code",
  scope: "https://www.googleapis.com/auth/gmail.send",
  access_type: "offline",
  prompt: "consent",
  code_challenge: challenge,
  code_challenge_method: "S256",
  state,
  ...(process.env.OWNER_FROM_EMAIL ? { login_hint: process.env.OWNER_FROM_EMAIL } : {}),
}).toString();

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", redirectUri);
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");
  if (!code && !error) {
    res.writeHead(404).end();
    return;
  }
  if (error || url.searchParams.get("state") !== state) {
    res.writeHead(400, { "Content-Type": "text/plain" }).end(`Sign-in failed: ${error || "state mismatch"}. Close this tab and try again.`);
    console.error(`Sign-in failed: ${error || "state mismatch"}`);
    server.close();
    process.exitCode = 1;
    return;
  }
  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: verifier,
      }),
    });
    const data = await tokenRes.json();
    if (!data.refresh_token) throw new Error(data.error_description || data.error || "No refresh token in the answer");
    res.writeHead(200, { "Content-Type": "text/plain" }).end("Done. Go back to the terminal and copy the token.");
    console.log("\nGMAIL_REFRESH_TOKEN=" + data.refresh_token + "\n");
    console.log("Scopes granted:", data.scope);
    console.log("Paste it into Vercel > Settings > Environment Variables, then redeploy.");
    console.log("Note: while the Google app is in Testing, this token stops working after 7 days.");
  } catch (e) {
    res.writeHead(500, { "Content-Type": "text/plain" }).end("Token exchange failed. See the terminal.");
    console.error("Token exchange failed:", e.message);
    process.exitCode = 1;
  } finally {
    server.close();
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log("Opening Google sign-in. If nothing opens, paste this into your browser:\n\n" + auth.toString() + "\n");
  const opener = process.platform === "darwin" ? "open" : process.platform === "win32" ? "start" : "xdg-open";
  exec(`${opener} "${auth.toString()}"`, () => {});
});
