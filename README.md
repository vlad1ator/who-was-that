# Who Was That?

Talk for 15 seconds with the person you just met. Hand them your phone to type their email. By the time they hand it back, a short follow-up is written and goes out from your Gmail before you say goodbye.

- **Together**: record the recap out loud with them ("I'll intro you to two buyers by Wednesday, you'll send me the beta link"). Claude turns it into a short email that reads like a note from you: one specific detail they said, both sides' promises in plain sentences, your about line, an ask that fits your goals, your signature. Every fact appears once.
- **Note to self**: after they walk away, record your honest read. Claude scores them against your goals (priority 1 to 3) and saves it to their card. It never reaches the email.
- **Ask Claude later**: an MCP connector lets Claude answer "Who did I meet today and what do I owe them?"
- **People**: search by name, company, event or topic; combine the chips (This event + I owe); tap a selfie to open it full screen (pinch, double-tap, drag, swipe down to close); **Save to Contacts** downloads a vCard with the photo.
- **Visitors** (anyone else at the hackathon) can use it too. Their contacts stay on their phone and their email opens in their own Mail app.

Stack: Next.js 16 on Vercel, Deepgram nova-3 for speech, Claude Sonnet 5.5 for drafts and Haiku 5.5 for private notes, Gmail API for sending, Supabase for contacts, MCP for Claude.

## What works, what is mocked

Everything runs end to end in **demo mode** with no keys: fake transcripts, a heuristic draft, a simulated send, fictional people in memory. The e2e test drives the whole flow on an iPhone-sized screen with a fake microphone and real touch gestures (23 checks), the MCP smoke test calls every tool over HTTP, and 107 unit tests cover email assembly, tiers, dates, privacy, auth, MCP, photos, vCards, People search, and the Claude, Deepgram and Gmail calls against stand-in servers.

Not yet run against the real services (no keys in the development environment): Deepgram, Claude, Gmail, Supabase (tables and the selfies Storage bucket). The Claude, Deepgram and Gmail calls are tested against stand-in servers, each service has a fallback, and **Settings > Check my setup** tests the real ones in about 20 seconds once your keys are in. Safari on a real iPhone is also untested: do step 4 early.

## Setup checklist (about 30 minutes)

### 1. Supabase: where your contacts live (5 min)

1. supabase.com > New project (any name, any region near you, save the database password somewhere).
2. SQL Editor > New query > paste all of `supabase/schema.sql` > Run. It makes the tables and a **private** Storage bucket `selfies` for full-size photos. Safe to run again: after an update, re-run it to pick up new columns.
3. Project Settings > API (or API Keys): copy the **Project URL**, the **publishable** key (`sb_publishable_...`) and the **secret** key (`sb_secret_...`, or the legacy `service_role` key). The secret key goes only in server env vars, never in a `NEXT_PUBLIC_` one.

Without Supabase the app still works, but contacts live in server memory and Vercel can drop them between requests. The MCP demo needs Supabase.

**Already set up before Dec 6, 2026?** Run `supabase/schema.sql` once more (or just its last two statements: the `selfie_path` column and the `selfies` bucket), then **Check my setup** should show "Supabase (full-size photos): Private bucket ready". If you skip it, photos still save (the server creates the bucket on the first upload) but the column stays missing and Check my setup flags it.

### 2. Gmail: send from your personal Gmail (10 min)

1. console.cloud.google.com > create a project "Who Was That".
2. APIs & Services > Library > **Gmail API** > Enable.
3. Google Auth Platform (older name: OAuth consent screen):
   - Branding: app name "Who Was That", your email as support and developer contact.
   - Audience: **External**, leave it in **Testing**, add **your Gmail address** as a test user.
   - Data Access: add the scope `https://www.googleapis.com/auth/gmail.send` (send only, it can't read mail).
4. Get a refresh token. Easiest, all in the browser:
   - Clients > Create client > **Web application**. Authorized redirect URI: `https://developers.google.com/oauthplayground`. Copy the client ID and secret.
   - Open developers.google.com/oauthplayground > gear icon (top right) > tick **Use your own OAuth credentials** > paste ID and secret.
   - In "Input your own scopes" paste `https://www.googleapis.com/auth/gmail.send` > Authorize APIs > sign in with that Gmail > "Google hasn't verified this app" > Continue > Allow.
   - Click **Exchange authorization code for tokens** > copy the **Refresh token**.
   - Alternative from a terminal: make a **Desktop app** client instead and run `npm run gmail:token`.
5. Keep: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`.

While the Google app is in Testing, the refresh token expires after 7 days. Fine for the hackathon.

### 3. Vercel (8 min)

1. vercel.com > Add New > Project > import `vlad1ator/who-was-that` > Deploy. Vercel deploys `main` to production, and every push to `main` redeploys.
2. Settings > Environment Variables, add these for Production (`.env.example` explains each):

| Name | Value |
| --- | --- |
| `OWNER_PASSCODE` | 8+ characters you can type on the phone |
| `SESSION_SECRET` | 32+ random characters (`openssl rand -hex 32`) |
| `OWNER_FROM_EMAIL` | your Gmail address (kept out of the repo on purpose) |
| `DEEPGRAM_API_KEY` | from the Deepgram console |
| `ANTHROPIC_API_KEY` | from the Claude Console |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN` | from step 2 |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | from step 1 (Project URL, publishable key) |
| `SUPABASE_SERVICE_ROLE_KEY` | from step 1 (secret key, server only) |
| `MCP_API_KEY` | 32+ random characters, for the Claude connector |

3. Deployments > latest > Redeploy (env changes need a redeploy).

### 4. iPhone test (5 min)

1. Open your Vercel URL in **Safari** > Settings (gear, top right) > type the passcode > Unlock.
2. **Check my setup**: every line should be green. Each red line says what to fix.
3. **Send a test email to myself**: it should land in your Gmail inbox.
4. Share > **Add to Home Screen**, then open it from the icon (full screen, no Safari bars). The Home Screen app has its own storage, so unlock with the passcode once more there.
5. Real run: Together > hold the coral button > say a recap (or tap once to start and once to stop) > Hand over the phone > type a second email address of yours > Done > read the draft > Send.
6. Note to self > record "Strong fit, priority one, intro by Wednesday" > it lands on that person's card. Check People.

If the mic is blocked: Safari aA menu > Website Settings > Microphone > Allow.

### 5. Claude connector (3 min)

claude.ai > Settings > Connectors > **Add custom connector**:
- URL: `https://<your-app>.vercel.app/api/mcp`
- No sign-in (OAuth) needed. Add the request header `Authorization: Bearer <MCP_API_KEY>`.
- If your Claude app has no header field, use `https://<your-app>.vercel.app/api/mcp?key=<MCP_API_KEY>` as the URL instead.

Then ask: "Who did I meet today, and what do I owe them?" or use the **evening_digest** prompt. From a terminal: `MCP_URL=https://<your-app>.vercel.app/api/mcp MCP_API_KEY=<key> npm run test:mcp`.

### 6. Stage setup

- Lightning cable to the Mac, QuickTime Player > File > New Movie Recording > pick the iPhone as camera (mirrors the screen).
- Focus mode on (no notifications), brightness up, Low Power Mode off.
- Record one throwaway note right before you go up, so Safari has already asked for the microphone.
- Plan B if the Wi-Fi dies: Settings > **Demo mode** gives fake transcripts and a simulated send, so the flow still shows.

## 90-second demo script

1. "Every event, I meet 30 people and follow up with 3. Here's the fix." Open the app, coral button.
2. With a volunteer: hold to talk. "This is Sam, building voice agents for dentists. I'll send you the Deepgram keyterm trick tonight, you'll send me your demo video." Release.
3. "Now I hand her the phone." She types her email. While she types, Claude drafts.
4. Back to you: show the draft (her words, my promise, her promise, my signature). Send. Her phone buzzes on stage.
5. Note to self: "Strong fit, priority one, intro her to the AI House voice track." Card shows Priority 1.
6. Switch to Claude: "Who did I meet today and what do I owe them?" Claude answers from the MCP server.

## Local development

```bash
npm install
npm run dev            # http://localhost:3000, demo mode with no .env.local
cp .env.example .env.local   # add keys to go live locally
```

| Command | What it does |
| --- | --- |
| `npm test` | 107 unit tests (email, MIME, tiers, dates, privacy, auth, MCP tools, photos, vCard, People search, live API calls against stand-ins) |
| `npm run build && npm run test:e2e` | iPhone-sized browser run with a fake mic and real touch gestures, screenshots in `e2e/screenshots/` (`CHROME_PATH=/usr/bin/google-chrome` if Playwright has no browser) |
| `npm run test:mcp` | MCP over HTTP with the official SDK client (local, or `MCP_URL` for the deployed app) |
| `npm run eval` | 13 tricky transcripts through the real Claude prompt (needs `ANTHROPIC_API_KEY`); `-- --mock` without it |
| `npm run check:setup` | the same live key check as Settings, from your terminal with `.env.local` |
| `npm run gmail:token` | Gmail refresh token through a Desktop OAuth client |
| `npm run typecheck`, `npm run lint` | |

## How it works

```
iPhone Safari ──► /api/transcribe ──► Deepgram nova-3 (keyterms: WorthStop, AI House, Claude...)
      │
      ├────────► /api/draft (Together only) ──► Claude Sonnet 5.5, structured output
      │             writes hook + commitments + ask; a quality check removes repeats; Haiku rewrites if anything is left;
      │             code adds greeting, about line, signature
      ├────────► /api/send (owner) ──► Gmail API (inline selfie), or mailto: for visitors
      ├────────► /api/private-card (Note to self) ──► Claude Haiku 5.5: priority, reason, next action
      ├────────► /api/contacts ──► Supabase (RLS on, server key only)
      └────────► /api/contacts/:id/photo ──► Supabase Storage, private bucket "selfies" (signed URLs, 1 hour)
Claude ◄──── /api/mcp (MCP, Bearer key): search_contacts, get_contact, list_promises, add_note, mark_done
```

- **Accents**: Deepgram keyterms, then your own dictionary (`CORRECTIONS` in `src/lib/config/owner.ts`: "worse stop" becomes WorthStop, "Auckland" becomes Oakland, "ansropic" becomes Anthropic), then a Claude clean-up pass, an editable draft, and Re-record. Add a line to `CORRECTIONS` whenever you spot a new mishearing.
- **Speed**: the draft starts the moment you stop recording, while they type their email. Sonnet runs at low effort with a 15 second timeout per try (two tries at most); if Claude fails, a simple template appears with a warning.
- **Privacy**: the draft route only accepts the Together transcript (a test checks this). Visitors' data never leaves their phone except for transcription and drafting. Selfies are re-encoded (no GPS metadata). Owner pages need the passcode cookie; MCP needs its key; Supabase has RLS on with no public access.
- **Photos**: each selfie is saved twice: a 320 px thumbnail on the contact row (lists, cards) and a 1200 px JPEG for the full-screen viewer and the vCard. Yours go to the private `selfies` bucket (the phone keeps a copy until the upload lands, and People retries quietly); visitors' stay in IndexedDB on their phone. Contacts from before Dec 6 only have the thumbnail, and the viewer shows that.
- **Email quality**: each sentence has one job and every fact appears once. Claude writes three parts (a specific hook, the promises as sentences, a short ask) and sees the whole email layout, with good and bad examples. Then `src/lib/email/quality.ts` drops any closing sentence that repeats a promise, the opener's topic, a feeling word like "love" or the about-me names, and re-adds any promise Claude left out. If something is still off (a generic opener, "love" twice), one fast Haiku pass rewrites the three parts, and the result is kept only if it's better. `CLAUDE_REWRITE=0` turns that pass off.
- **Your goals** live in `src/lib/config/owner.ts`: tiers, the ask for each goal, warm lines, keyterms, signature.

See `DECISIONS.md` for the decisions behind the build.
