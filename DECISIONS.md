# Decisions log

What was decided, by whom, and why. "Vlad" means decided in the planning chat; "build" means a call made while building, open to change.

## Product (Vlad)

- Name "Who Was That?", Coral `#F26B4F`, clean light design.
- Two layers per contact: **Together** (recorded with them, becomes the email) and **Note to self** (private, scored against goals, never emailed).
- Sends from personal Gmail through the Gmail API. Work email (Google Workspace) is out of scope; the sender is one env var (`OWNER_FROM_EMAIL`) plus one OAuth token, so a second sender is a small change later.
- Email shape (revised Dec 5 evening, after real emails repeated themselves): "Hi {first}," / a specific hook / both sides' promises as plain sentences / the about-me sentence / a short ask / signature. No section labels ("What I'll do:", "About me:"): they made it read like a form. Every fact appears once. No P.S. English only. Subject: "{first} + Vlad: Claude hackathon follow-up".
- About me: "I run AI House, a founder community in Palo Alto and San Francisco, and I'm a co-founder of WorthStop."
- Signature: Vlad Kuznetsov / linkedin.com/in/vladkuznetsov / calendly.com/vladiator.
- Tiers: WorthStop investors (any location), Voice AI leaders and WorthStop partners (fleets, EV charging, fuel, travel) are tier 1; AI PM leaders tier 2; Bay Area AI builders tier 3; everyone else no tier. Non-investors outside the Bay Area drop one tier. Asks per goal: investors "Quick call next week?", partners "Intro call next week?", builders coffee plus "Which hackathon next?", everyone else in the Bay Area "Coffee when we're both in SF or Palo Alto?".
- Warm lines, one per part of the email: hook "Your point about {detail} stuck with me."; commitments, only when nobody promised anything, "Send me anything good you're reading on it, and I'll do the same."; ask "If you're at {next event}, let's find each other." ("I'd love to keep going on {topic}" was dropped Dec 5: it echoed the opener.)
- Accent handling: Deepgram keyterms, Claude clean-up, editable draft, Re-record.
- Speech to text: Deepgram nova-3 behind an adapter.
- Visitors: data only on their phone (localStorage), send via `mailto:`.
- Selfie stays (optional, inline in the email). LinkedIn snapshot removed.
- Models: Sonnet 5.5 drafts, Haiku 5.5 scores private notes.
- All work goes straight to `main`; Vercel deploys `main` to production.

## Architecture (build)

- **Next.js 16.5 App Router on Vercel**, Cache Components on (the create-next-app default). Pages are static shells; all data loads client-side, so the app opens instantly on stage Wi-Fi.
- **Claude writes three parts, code checks and assembles.** Claude writes the hook, the commitments (every promise once, as sentences) and the ask, seeing the full email layout and good and bad examples. Code then removes repetition it can remove safely (`src/lib/email/quality.ts`: a closing sentence that repeats a promise, the topic, a feeling word or the about-me names; a duplicate promise sentence), re-adds any promise Claude left out, and adds the greeting, about line and signature, so links and structure are always exact. If issues remain (generic opener, "love" twice, too long), one Haiku rewrite runs within the time budget (only if the first draft took under 12 s, 8 s timeout, no retries) and is kept only if it has fewer issues.
- **Asks are topic-free.** Each goal has a fixed ask ("Quick call next week?", "Intro call next week?", "Coffee when we're both in SF or Palo Alto?", for voice AI and AI PM leaders "Want to keep the conversation going over coffee in SF or Palo Alto?"). The old rule "plus one warm line about the topic" and the warm line "I'd love to keep going on {topic}" caused the echo, so they are gone.
- **Structured output** via `messages.parse` + zod; if the API rejects an option it retries without it, then falls back to plain JSON, then to a template with a visible warning.
- **Draft effort "low"** by default (`CLAUDE_DRAFT_EFFORT`), 15 s timeout per try (`CLAUDE_TIMEOUT_MS`), one retry, so the template fallback shows within about 30 s, before the phone's own 40 s limit. The request shape only changes after a 400 or an unparseable answer, never after a timeout. The draft starts while the other person types their email, which hides most of the latency.
- **First tap on iPhone**: if the finger lifts while Safari is still asking for the microphone, the start is cancelled cleanly instead of recording by surprise. Re-record keeps the name, email and selfie already typed.
- **Owner auth** is a passcode that sets a signed httpOnly cookie for 30 days. No accounts. Visitors need nothing.
- **Owner email address lives only in env**, not in the public repo.
- **Supabase** is used only from the server with the secret key; RLS is on with no policies, so the public key can read nothing. Without Supabase, a memory store (seeded with fictional people) keeps demo mode working.
- **MCP** is a stateless Streamable HTTP endpoint at `/api/mcp` using the official SDK's web-standard transport (no extra adapter package; `mcp-handler` needed a peer version that didn't exist yet). Auth: `Authorization: Bearer`, `X-API-Key`, or `?key=` as a fallback for clients that can't set headers.
- **Five MCP tools**: search_contacts, get_contact, list_promises, add_note, mark_done, plus an evening_digest prompt. Private notes are visible to Claude through MCP (it's your own assistant) and labeled "never shared".
- **"Today" uses the owner's timezone** (`OWNER_TZ`, default America/Los_Angeles). Vercel runs in UTC, so without this an evening demo would miss the morning's contacts.
- **Mock mode** per service when its keys are missing, globally with `MOCK_MODE=1`, or per phone with Settings > Demo mode (sends an `x-wwt-mock` header).
- **Rate limits** for visitors: 30 calls per endpoint per 10 minutes per IP (`VISITOR_LIMIT`), in memory. Generous because a whole venue can share one Wi-Fi IP; it only stops runaway loops. `VISITOR_MODE=0` turns visitors off entirely if costs worry you.

## Phone UX (build)

- The record button works both ways: hold to talk (release stops), or tap to start and tap to stop. 20 second cap.
- "Type instead" everywhere the mic could fail.
- Handoff screen is a clean white page with only name and email, autofill off so the owner's own saved addresses don't pop up for the other person.
- If the owner's contact save fails after the email went out, the contact is kept on the phone and People offers "Retry sync".
- A private note goes to the person you just met (within 45 minutes); otherwise it asks "Who is this about?" with the last 8 people, or "Someone new".
- Location stamp (rounded to about 10 m) is on by default and can be turned off in Settings.
- Two-tap confirm for delete and clear, instead of browser dialogs.
- Selfie re-encoded to 1200 px JPEG (drops GPS metadata), plus a 320 px thumbnail for the card. Visitors can keep the selfie on their card, but `mailto:` can't attach it. Since Dec 6 the 1200 px version is kept too (see Photos below).
- Settings has **Check my setup** (live test of every key) and **Send a test email to myself**, so setup can be verified on the phone without a laptop.

## Photos, contacts card, search (build, Dec 6)

- **Two sizes per selfie.** The 320 px thumbnail stays on the contact row (fast lists, old contacts keep working). The 1200 px JPEG is saved separately: owner contacts in a **private** Supabase Storage bucket `selfies`, one object per contact (`<contact id>.jpg`), handed to the phone as a signed URL that lasts 1 hour; phone-only contacts (visitors, or an owner save that failed) in **IndexedDB** on the phone (localStorage is too small for photos). Demo mode keeps them in server memory.
- **Upload after the save, never blocking it.** The contact saves first, then the photo goes up with a separate `PUT /api/contacts/:id/photo` (raw JPEG, 3 MB cap, JPEG magic bytes checked). The phone writes the photo to IndexedDB *before* uploading and deletes it after, so a dropped connection or a reload never loses it; People retries pending uploads quietly, and the viewer shows the phone's copy meanwhile. A sync retry moves a phone-only photo to the new server contact.
- **Forgiving setup.** `selfie_path` column + bucket come from re-running `supabase/schema.sql`. If the bucket is missing, the server creates it (private) on the first upload; if the column is missing, the photo still saves under its fixed path and the viewer still finds it. Check my setup reports both. Deleting a contact deletes its photo.
- **Photo viewer: no library.** Pointer Events and one CSS transform written straight to the image (no React render per frame): pinch around the fingers, double-tap to 2.5x at the tap point and back, pan with rubber-band edges and a short flick, swipe down (not up) to close, X, Escape and trackpad/wheel zoom on a computer. Max zoom is 2x the photo's real pixels (at least 2.5x). Opens on the thumbnail at once and swaps in the full photo. While open: body `position: fixed` (the only thing that reliably stops iOS scrolling the page behind), `touch-action: none`, Safari `gesturestart` cancelled so the page never zooms, safe-area padding for the X. Rendered in a portal. The e2e drives it with real multi-touch events through the DevTools protocol.
- **Save to Contacts is a vCard 3.0** (iPhone, Mac and Google all read it): name, company, role, email, LinkedIn if a link to linkedin.com/in/... appears in a typed note or the recap (never from a private note), "Met at {event} on {date}", and the photo (full size, else the thumbnail). Owner contacts: `GET /api/contacts/:id/vcard` served `text/vcard` inline, which iPhone Safari shows as a contact sheet. Phone-only contacts: built on the phone and downloaded, so visitor data never touches the server. **Not yet tried on a real iPhone**: if Safari shows a download prompt instead of the contact sheet, tap the file in Downloads; switching to `Content-Disposition: attachment` is a one-line change.
- **Search** covers name, email, company, role, event, what they're building, location, topics and interests; every word must match, in any order, accents ignored ("voice oakland"). Transcripts and private notes are left out on purpose: they made matches noisy (MCP `search_contacts` still searches everything).
- **Chips combine** (they used to be one at a time): All, Today, This event, Priority 1, I owe. "This event" means the event in Settings (else the default event). With I owe on, the soonest due comes first. Search and chips survive opening a person and coming back (sessionStorage, this tab only).

## Things cut or deferred

- LinkedIn snapshot (Vlad).
- Work email sender (Vlad; hook only).
- Haptics: Safari on iPhone doesn't support the Vibration API.
- HubSpot sync: Claude can do it by combining this connector with HubSpot's own connector (needs a paid Claude plan), so no code here.
- Offline queue for recordings: if the network is down, the error says so and "Type instead" still works; the email needs the network anyway.

## Open questions

- Live latency of Sonnet 5.5 at low effort for the draft. If it's slow on stage Wi-Fi, set `CLAUDE_DRAFT_MODEL=claude-haiku-5-5`.
- Deepgram keyterm support on your plan: the code retries without keyterms if Deepgram rejects them, and Check my setup reports which happened.
