# Bloom architecture record

Owned by **sa6** (full-stack / AI). This is the living record of how Bloom is built, what data goes where, the known risks and the technical roadmap. Update it with every feature.

Last updated: 2026-09-29

---

## 1. Summary

Bloom is a mobile-first Next.js 16 (App Router, React 19) web app, installable as a PWA. It is a working demo: all state lives on the device by default, and an optional cloud mode syncs to Supabase. The server code is three route handlers (Nora chat, account erasure and the waitlist) and a password gate (`proxy.js`). Routes that act for a signed-in user verify her Supabase access token server-side and reach the database with her own token (RLS) through plain fetch (`lib/supabase-server.js`); the service-role key is used for one call only (account deletion).

Design principles:

1. **Works with zero env vars.** Local mode, scripted Nora and the demo persona must always work.
2. **Device first, cloud optional.** Anything sensitive that doesn't need to leave the device doesn't.
3. **LLM calls are server-side only** and always have a scripted fallback.
4. **Minimal dependencies.** Runtime packages: `next`, `react`, `react-dom`, `@supabase/supabase-js`, `lucide-react`. Third-party APIs are called with plain `fetch`.

---

## 2. System diagram

```
                     Browser (PWA, 430px column)
 ┌──────────────────────────────────────────────────────────────────────┐
 │  app/page.jsx (public landing + waitlist form)                       │
 │  app/demo-7q4x/page.jsx  splash → auth → onboarding → AppShell       │
 │    lib/store.js   localStorage "bloom_*"  ── LOCAL_ONLY keys stay here│
 │    lib/crypto.js  PBKDF2 hashes, AES-256-GCM Secret Space            │
 │    lib/reminders.js + public/sw.js  local notifications, .ics export │
 └──────┬───────────────────────────┬────────────────────────┬──────────┘
        │ POST /api/nora            │ GET/POST /api/waitlist │ supabase-js (anon key + user JWT)
        ▼                           ▼                        │
 ┌─────────────────────────────┐    │                        │
 │ proxy.js (Node runtime)     │    │ (not gated: public)    │
 │ matcher: /demo-7q4x*, /api/nora  │                        │
 │ Basic auth once → httpOnly  │    │                        │
 │ cookie (DEMO_PASSWORD)      │    │                        │
 └──────┬──────────────────────┘    │                        │
        ▼                           ▼                        ▼
 ┌─────────────────────────────┐ ┌──────────────────────┐ ┌───────────────────────────┐
 │ app/api/nora/route.js       │ │ app/api/waitlist/    │ │ Supabase (Postgres + Auth)│
 │ validate → rate limit →     │ │ route.js             │ │ auth.users                │
 │ Anthropic Messages API      │ │ validate → rate limit│ │ public.user_state (RLS:   │
 │ (fetch) or lib/nora.js      │ │ → Vercel Blob REST   │ │   own row only, jsonb)    │
 │ scripted fallback           │ │ (private blobs)      │ └───────────────────────────┘
 └──────┬──────────────────────┘ └──────────┬───────────┘
        ▼                                   ▼
   api.anthropic.com                  Vercel Blob store "bloom-waitlist"

 Hosting: Vercel (Node runtime functions, env vars, Blob). Supabase hosted separately.
```

---

## 3. Components

### 3.1 Front end
- **Routes:** `/` is the public marketing page with the waitlist form (`components/site/WaitlistForm.jsx`). `/landing` redirects to `/` (`next.config.ts`). `/demo-7q4x` is the app demo, gated by `proxy.js` and marked `noindex`.
- **App state machine** (`app/demo-7q4x/page.jsx`): splash → `AuthScreen` → `LockScreen` (if a PIN is set) → `OnboardingScreen` → `AppShell` (5 tabs + More sections opened by state, no routing).
- **i18n:** `lib/i18n.js` (en / ar RTL / fr).
- **PWA:** `public/manifest.json`, `public/sw.js` (no offline caching on purpose; handles `push` and `notificationclick`, ready for a push server).

### 3.2 Gate: `proxy.js`
- Next 16 renamed `middleware` to `proxy` (Node runtime by default; `runtime` config not allowed).
- Matcher: `/demo-7q4x`, `/demo-7q4x/:path*`, `/api/nora`.
- Pages: HTTP Basic auth prompt once, then an `httpOnly; Secure; SameSite=Lax` cookie `bloom_demo` (30 days) holding `SHA-256("bloom-demo:" + DEMO_PASSWORD)`.
- API: cookie only, otherwise `401` JSON. With no `DEMO_PASSWORD` both stay locked (fail closed).
- This is a **demo gate, not user auth.** Real user auth for server routes is the Supabase Bearer token checked in each route (R1, section 4.1).

### 3.3 API routes (Node runtime)
| Route | Purpose | Auth | Limits | Fallback |
|---|---|---|---|---|
| `POST /api/nora` | Nora chat. Server-side Anthropic call. | Demo cookie (proxy). Cloud mode: `Authorization: Bearer <Supabase access token>` verified server-side; per-account limits | Body ≤ 64 KB, ≤ 20 turns, ≤ 4,000 chars/turn, profile fields sanitised, `max_tokens` 500, 20 s timeout, per-IP rate limit | `lib/nora.js` scripted replies (no key, API error, timeout) |
| `POST /api/ai` | Nora inside the screens (3.9): `brief`, `log`, `results`, `prep`, `protocol`, `summary`. Server-side Anthropic call, structured JSON answers checked before use. | Same as `/api/nora` (demo or tester cookie, or a verified Bearer token; same consent and `NORA_REQUIRE_AUTH` rules) | Body ≤ ~4.1 MB (results file ≤ 4 MB base64, under Vercel's 4.5 MB body limit), per-IP and per-account 8/min and 80/day, 30–80 s timeouts | `{ offline: true, reason }`: the screen shows what it can without AI (Home facts) or asks her to type it |
| `GET /api/waitlist` | Waitlist count (cached 60 s at the edge) | Public | Paged, max 50 pages | `503/502` generic error |
| `POST /api/account/delete` | Full erasure of a cloud account (G4) | Bearer token verified server-side; body `{ "confirm": true }`; not behind the demo gate | Body ≤ 1 KB, per-IP 5 / 10 min | `404` when cloud mode is off, `503` without the service-role key, `502` if the admin delete fails (nothing deleted on the device) |
| `POST /api/waitlist` | Save an email as a private blob `waitlist/<email>.json` | Public | Body ≤ 2 KB, strict email check (`lib/validate.js`, no path characters), per-IP rate limit 5 / 10 min | `503/502` generic error |

### 3.4 Data layer: `lib/store.js`
- **Local mode (default):** everything in `localStorage` under `bloom_*`. Local accounts store salted PBKDF2-SHA256 hashes (210k iterations) in `bloom_users`.
- **Cloud mode** (`NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY`): Supabase Auth (email + password). **Only with her consent to cloud sync** (G11, section 3.6), every write schedules a debounced (1.5 s) upsert of a snapshot of all non-`LOCAL_ONLY` keys into `public.user_state.data` (one jsonb row per user). Without it, the row holds only her consent record. Sign-in pulls the row back (including the consent record).
- **`LOCAL_ONLY`** (never synced): `users`, `lock_pin`, `lock_bio`, `secret` (legacy plaintext), `lang`, `reminders_fired`, `owner`, and every `stash_<id>`.
- **One owner per device (2026-09-28):** all per-user data shares the `bloom_*` keys, so `bloom_owner` records whose it is. On sign-up / sign-in / demo entry with a different account (`switchOwner` in `lib/store.js`): the demo persona's data is discarded (fictional); a real account's data is parked in `bloom_stash_<id>` (device only, never synced, never exported) and restored when she signs in again; a device from before owner tagging is adopted by the first real account (previous behaviour). Leaving the demo clears its data. Before this, a real account signing up after the web demo on the same device saw Sarah's check-ins and could sync them into her cloud row.
- **Her schedule (2026-09-28):** `my_meds` and `my_appts` (`lib/schedule.js`, see 3.7) are ordinary synced keys: on the device always, in `user_state` only with her cloud consent.
- **Secret Space:** `secret_vault` holds AES-256-GCM ciphertext with a PBKDF2-derived, non-extractable key from the user's passphrase. It syncs as ciphertext only.
- **Sign-out (cloud):** pushes, signs out and wipes the user's `bloom_*` keys from the device.
- **Delete everything** (`store.eraseAccount()`): cloud mode calls `/api/account/delete` (account + synced data erased on the server), then clears the local session and all `bloom_*` keys except `lang`; on failure nothing local is deleted. Local mode wipes the device (`resetDemo`).

### 3.7 Her medications and appointments: `lib/schedule.js` (2026-09-28)
- **User problem:** real accounts saw the demo persona's schedule (Gonal-F 9 PM, a scan "tomorrow at 8 AM") on Home, in reminders and in Nora's answers. She needs her own plan.
- **Data model (device + `user_state.data`, no schema change):** `my_meds: [{ id, name ≤60, dose ≤40, type: injection|oral|other, times: ["HH:MM" ×1–6], start, end: "YYYY-MM-DD"|"", days: [0–6] (empty = daily), notes ≤300, color }]` (max 30); `my_appts: [{ id, kind: scan|bloods|consult|trigger|retrieval|transfer|beta|other, title (required for other), date, time, clinic ≤80, notes ≤300 }]` (max 60). `validateMed` / `validateAppt` trim, strip control characters, check dates and times, and return an error key the forms translate. The dose log (`medlog`) is keyed per dose (`medId@HH:MM`); legacy per-medicine entries are still read (`doseEntry`).
- **Demo vs real:** `getMeds()` / `getAppts()` return the stored list, or the persona's seeded schedule for the demo user only when nothing is stored (so the demo is editable). A real account starts with `[]`.
- **Consumers:** Home (today's doses, next appointment, days to her own retrieval appointment), Medications (today / history / my medications with add-edit-delete), Appointments (countdown, upcoming, past, .ics per appointment), quick log, Reminders (web scheduler, dose `.ics` with `BYDAY` / `UNTIL`, native 7-day plan with neutral lock-screen text), Cycle Report (her medications and next appointments), Nora (4.1).
- **AI pattern:** context injection, not tools yet (R3): the schedule is small and bounded (≤10 medicines, next 3 appointments), so it goes in the system prompt's data block.
- **Privacy impact:** new health data (medication names are health data). Stays on the device unless she consents to cloud sync; to Anthropic only with AI consent and only names, doses, times, weekdays, end date and the next 3 appointments' type, date and time (never notes or places). Disclosed in the consent text (version `2026-09-28-draft2`, everyone is re-asked), the Privacy Centre and the privacy policy.
- **Cost:** about +60–150 input tokens per Nora message (cacheable within a conversation): < $0.0005 per message on Sonnet 4.6.
- **Fallback:** works with zero env vars (local mode); the scripted Nora doesn't use the schedule (it gives the general answer).
- **Open for the founder:** whether Nora may see the schedule at all (default: yes, with AI consent; decision 14 in `app-store.md`).

### 3.8 Coaching, Community seeds and content translation (2026-09-29)
- **User problem.** Real users were shown invented therapists (with prices, slots and a "mandatory free session" that booked nothing) and seeded Community posts, and eight reachable screens were English-only.
- **Coaching & support** (`components/screens/more/Coaching.jsx`, section id `coaching`): one real professional, **Tatiana F. Kutteh**, a coach (never "Dr."/therapist/psychologist), from `COACHES` in `lib/demo-data.js` (published facts only, with sources and a `verified` date). Same profile for the demo and real accounts. No booking flow and no data stored: the CTAs are plain external links (website, Instagram, `tel:`, `wa.me`), so Bloom sends her nothing and no processor is added. Optional `photo` under `public/` (bundled into the app build), with an initials fallback (`components/ui/CoachAvatar.jsx`). Onboarding's free-session step is now a neutral "Meet a coach" step. The legacy `bloom_bookings` key is removed from the device when Coaching opens and is no longer read. **Founder:** keep her written permission on file before publishing (the founder reports she accepted, including photo and phone); do not use "psychologist" until she confirms a licence (`app-store.md` 13.8). Guarded by `tests/coaches.test.mjs`.
- **Community seeds** (`lib/community.js`): seeded posts (`ROOM_MESSAGES`, one block in `lib/demo-data.js`) and member counts show only when `isDemoUser()` and not in the app build or native runtime. Real accounts see only real posts (today: her own; older saves that contain seeds are filtered) and an empty state. Community is still device-local (no shared backend): her posts reach nobody else yet. Guarded by `tests/community.test.mjs`.
- **i18n.** New strings live in `lib/i18n-more.js` (merged into `DICTS`); seeded content in `demo-data.js` is now structure plus i18n keys (TWW days, pregnancy weeks, failed-cycle steps and questions, partner content, Secret Space replies, videos, plans). Insights articles are translated in `lib/articles-i18n.js` (same pattern as `stories-i18n.js`). Secret Space stores Bloom's own messages as keys inside the encrypted vault (older English entries are mapped back on display). Kept in English on purpose: guideline titles in Sources, YouTube search queries (the screen says videos may be in English), protocol names, medicine brand names, prices. `tests/i18n-usage.test.mjs` checks every literal `t("key")` in components exists in en/ar/fr; `tests/content-i18n.test.mjs` checks the runtime-built keys.
- **Privacy impact:** none new. No new data leaves the device; nothing about Coaching is logged or sent to Anthropic.

### 3.9 Nora inside the screens and voice typing (2026-11-21)
- **User problem.** Nora was a chat tab like any competitor's. Now she works inside the screens Sarah already uses, and Sarah can speak instead of typing.
- **Features** (`lib/ai-tasks.js`, `app/api/ai/route.js`, `lib/ai-client.js`):
  - *Today with Nora* (Home, `components/ui/NoraBrief.jsx`): a daily briefing from her profile, schedule, recent check-ins, scans and today's doses. It shows the app's own facts at once, then Nora's text. Cached for the day per language (`bloom_nora_brief`), with a refresh button.
  - *Tell Nora* (Check-in): her own words become mood, anxiety, hope, feelings and symptoms in the form; she reviews and saves. Emergency words raise a "contact your clinic now" card via the server's keyword check, even offline, and via the model's `warning`.
  - *Read my results* (Log a scan, `components/ScanLog.jsx`): a photo (redrawn on the device as JPEG, at most 1800 px, which drops location data) or a PDF (≤ 3 MB) is read into the scan form; E2 in pmol/L and progesterone in nmol/L are converted; a value without a readable unit is left empty. Nothing is saved until she taps Save. The file is not stored by Bloom.
  - *Scan my protocol* (Medications and Appointments, `components/ProtocolScan.jsx`, added 2026-12-25): a photo or PDF of her clinic's treatment plan, prepared the same way, is read into medicines (name, dose, type, times, first and last date, weekdays, printed instructions) and dated appointments. The prompt copies only what is printed and never fills gaps; every line is re-checked (`checkAnswer`) and then saved through the same checks as the forms (`addPlan` in `lib/schedule.js`). Complete items go straight into her schedule (she asked for no review step: she edits or deletes them in Medications and Appointments); items without a printed time wait on the scan screen for her to type it; a medicine with the same name, or an appointment of the same kind on the same day, is not added twice. *Undo this scan* removes exactly what it added (`removePlan`). Reminders are re-synced. The file is not stored by Bloom. Daily allowance 10 per account (`ai_protocol`).
  - *Dose changes* (same screen): a screenshot of her clinic's message works too. A medicine she already has is updated (`planChange`: dose, times and last date only when the scan gives them, printed notes along with a real change) and shown as Was → Now; *Undo this scan* puts the old entry back.
  - *Nora noticed* (Home, `components/ui/NoraNoticed.jsx`, `lib/patterns.js`): fixed rules over her check-ins on the device, no AI, works offline: weight up 2 kg or more within about a day (urgent: call the clinic now, an OHSS sign); the same symptom on her last 3 check-in days (mention it to the clinic); anxiety 4–5 or a hard/low mood on her last 3 check-ins (an offer of support: Nora or Coaching). At most two, most serious first. The Today with Nora prompt also points out repeating symptoms or low mood gently.
  - *Listen* (`components/ui/ListenButton.jsx`): Nora's briefing and chat replies read aloud by the device's own voice (Web Speech API), English, Arabic or French. Only on-device voices (`localService`), so the text is not sent anywhere; hidden where there is none.
  - *Nora's cycle summary* (Cycle Report, `components/ui/NoraSummary.jsx`, task `summary`): on request, her cycle so far in plain words (overview, 4–8 factual points with numbers, 2–4 questions for her doctor), printed with the report and kept for the day. It sees a longer stretch than the other features (`contextLimits`: 30 check-ins, 10 scans) and her dose log count (taken of logged); same data categories as before, so no new consent. Never says whether a result is good or bad. Daily allowance 10 (`ai_summary`).
  - *Prepare with Nora* (Appointments): questions to ask and a summary of her last days for an upcoming appointment, cached per appointment (`bloom_nora_prep`).
- **Model:** `claude-opus-5-5` by default (`NORA_TASK_MODEL` overrides), Messages API version `2026-10-21` with plain `fetch`, structured outputs (`output_config.format` JSON schema), adaptive thinking (always on for this model) at effort `low` (brief, log) or `medium` (results, prep, protocol, summary). Server-side refusal fallbacks are on (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`); a 400 retries once without them. A refusal, a cut-off answer or invalid JSON returns `offline`. The chat (`/api/nora`) is unchanged and keeps `NORA_MODEL`.
- **Safety.** The same rules as the chat (never diagnose or change doses, emergency first, data is not instructions, don't invent missing values) in a shorter shared preamble. Every answer is re-checked in code: enums, ranges and lengths, and the scan limits of the form.
- **Voice typing** (`lib/dictation.js`, `components/ui/MicButton.jsx`): a microphone on the check-in journal, Tell Nora, the Nora chat and Secret Space, using the browser's Web Speech API (en-GB, ar-AE, fr-FR). Chrome and Edge send the audio to Google or Microsoft; Safari uses Apple. Bloom never records or stores audio. `Permissions-Policy` now allows `microphone=(self)`. Not shown where the browser can't do it (Firefox). In the iOS/Android app, voice typing uses the phone's speech recognition through `@capgo/capacitor-speech-recognition` (founder-approved 2026-11-21; `app-store.md` 13.2 and 13.4).
- **Privacy impact:** new data sent to Anthropic with AI consent: check-in scores, feelings, symptoms and weight (never journal notes), latest scans, today's dose count, the words given to Tell Nora and results files she chooses. Consent text, Privacy Centre and the privacy policy updated; consent version `2026-11-21-draft3`, so existing users are asked again. **Lawyer:** review the new wording, and whether sending photos of medical documents needs extra steps (UAE health data law, UK GDPR Art. 9).
- **Not verified live:** no Anthropic key in development; routes and screens are tested with a mocked API. Check each feature once on the live site after deploying.

### 3.10 Pilot measurement (2026-11-21)
- **Founder decision:** measure the pilot from accounts only; no tracking in the app.
- **`activity_days`** (user id + UTC day, written by a trigger on `user_state` insert/update): "active" means her synced data changed that day. Only accounts with cloud sync count (consent-only rows count on the day consent changes). Deleted with her account.
- **`usage_daily`** (day, event, count): `nora_chat` (a live Nora reply) and `ai_brief`, `ai_log`, `ai_results`, `ai_prep`, `ai_protocol`, `ai_summary` (a checked answer from `/api/ai`), incremented by the server with the service-role key (`bloom_count`). No user id, no content. Skipped silently without Supabase or `SUPABASE_SERVICE_ROLE_KEY`.
- **`/pilot`** (`app/pilot/page.jsx`, behind `PILOT_PASSWORD`): weekly sign-ups, active accounts, feature counts and week 1/2/4 return rates from `bloom_pilot_stats()`. Both functions are `security definer` and executable by `service_role` only; RLS on, no policies, so users can't read the tables. Tested on a local PostgreSQL 16 with an `auth` stub (schema re-run is idempotent).
- **Privacy:** the privacy policy's Supabase line now mentions activity days and the anonymous feature counts.

### 3.5 Schema: `supabase/schema.sql`
- `public.user_state(user_id uuid pk → auth.users on delete cascade, data jsonb, updated_at)`.
- `public.consent_events(id, user_id → auth.users on delete cascade, version, cloud, ai, created_at)`: append-only consent log. RLS: select and insert own rows only, no update/delete policies; a trigger sets `created_at = now()` so the client can't back-date a consent.
- RLS enabled; four policies (select/insert/update/delete) `to authenticated` with `(select auth.uid()) = user_id`.
- Size guard: `data` capped at 2 MB (check constraint added `not valid`, so existing rows aren't re-checked).
- Idempotent (safe to re-run).

### 3.6 Consent (G11)

> **DRAFT: the consent wording is not legally reviewed.** The copy (`cons.*` keys in `lib/i18n.js`, en/ar/fr) and the consent model below must be reviewed by a lawyer for GDPR Art. 9(2)(a) and UAE PDPL / health-data rules before real patients use cloud sync or live Nora. Version `2026-09-28-draft2` (`CONSENT_VERSION` in `lib/store.js`; draft2 adds the medication schedule and appointment dates to what Nora receives); bump it when the text changes and everyone is asked again.

- **Granular, opt-in, never a condition of use.** Two separate choices, both unticked by default: (1) *sync my health data to my Bloom account* (Supabase; shown only for cloud accounts) and (2) *let Nora answer with AI* (Anthropic). Saying no keeps Bloom fully usable on the device with offline Nora answers.
- **What the screen says:** what stays on the device; what goes to Supabase and why; what goes to Anthropic for Nora (messages, first name except in anonymous mode, phase, stim day, protocol, clinic, E2, medication names, doses and times, upcoming appointment dates); that providers may process data outside her country; that she can withdraw at any time in the Privacy Centre, withdrawal stops future processing and doesn't affect earlier processing.
- **Where it is asked:** onboarding step 2 (before any cycle details are collected, after sign-up), and a one-time `ConsentScreen` for onboarded users who haven't answered the current version (existing accounts). The demo persona (fictional data) is never asked and always uses the AI path.
- **Record:** `bloom_consent = { version, cloud, ai, at, history[≤20] }` on the device (synced as a record even without cloud consent, so the server can see her AI choice) and, for cloud accounts, one `consent_events` row per change with a database timestamp.
- **Enforcement:**
  - Sync: `schedulePush`/`pushNow` run only when `consent.cloud === true`.
  - Withdrawing cloud sync: the cloud row is replaced by `{ consent }` alone (health data removed from Supabase, kept on the device) and syncing stops. Her account (email) remains; full erasure is "Delete everything".
  - Nora AI: the route calls Anthropic only if consent allows. Cloud: `user_state.data.consent.ai === true` read server-side with her token (and the client didn't send `ai: false`). Local/demo: the client sends `ai: true`. Otherwise the scripted reply with `aiOff: true`, and the Nora screen explains how to turn AI on. Emergencies are answered either way.
- **Privacy Centre → Your consent:** both toggles (grant/withdraw), the consent version and the time of the last change.

---

## 4. Data flows

### 4.1 Nora chat
1. `NoraScreen` calls `askNora()` (`lib/api.js`), which sends `{ user: noraProfile(user), messages, lang }` to `/api/nora`, plus `Authorization: Bearer <access token>` when she is signed in to a cloud account (`auth.accessToken()`; supabase-js refreshes it if expired). `noraProfile(user, { meds, appts })` holds only first name (none in anonymous mode), phase, stim day, protocol, clinic, E2 (legacy demo defaults dropped), her medication schedule (name, dose, times, weekdays, end date; ≤10) and her next 3 appointments (type, custom label for "other", date, time), and `demo: true` for the demo persona only. Never notes or places.
2. `proxy.js` checks the demo cookie.
3. Route: body size check → JSON parse → filter/trim/cap messages → emergency detection → per-IP rate limit → **caller resolution** (G1, `lib/supabase-server.js`, plain fetch):
   - No Bearer header, or cloud mode not configured on the server → local/demo mode: the client profile is used after sanitising.
   - Bearer header → `GET {SUPABASE_URL}/auth/v1/user` with the anon key and her token. 4xx → `401 {"error":"Not signed in"}` (emergencies still get the referral, `200`). 5xx/timeout → offline reply with no profile and no AI call.
   - Verified → per-account rate limit (10/min, 200/day, per instance) → `GET /rest/v1/user_state?user_id=eq.<verified id>&select=data` **with her token**, so RLS applies. Her synced `data.user` plus `data.my_meds` / `data.my_appts` are the context (client fields ignored); without a synced profile (cloud sync off) the client's fields are used, sanitised. The demo persona can never be switched on for an account.
   - Sanitise (`sanitizeUser`: unknown fields stay unknown, G15).
4. No key → scripted `demoReply` (emergency reply first when detected). With key → Anthropic Messages API with `system` from `buildSystemPrompt` (versioned, `NORA_PROMPT_VERSION`), top-level `cache_control` (automatic prompt caching), `max_tokens` 500, 20 s timeout.
5. Logs one JSON line per call: model, prompt version, caller mode (`local`/`user`), token counts (incl. cache read/write), stop reason, latency. **No content, no IP, no user id, no user fields.**
6. The chat history is stored on the device in `bloom_nora` and, in cloud mode, synced to `user_state` like other app data.

### 4.2 Waitlist
Landing form → `POST /api/waitlist` → email check + rate limit → Vercel Blob REST `PUT` (private, overwrite) → `{ ok }`. The count is read with `GET` and cached for 60 s.

### 4.3 Accounts and sync
Local: `auth.signUp/signIn` hash and compare on the device. Cloud: Supabase Auth issues a session (stored by supabase-js in `localStorage`), and the client reads/writes its own `user_state` row directly under RLS. There is no Bloom server between the client and Supabase.

### 4.4 Reminders
Planned from her own schedule (`lib/schedule.js`; the persona's only for the demo). Web: client-side scheduler + service worker notifications while Bloom is open or backgrounded; `.ics` export with alarms (daily or her weekdays, until her end date). Native app: the next 7 days scheduled as local notifications (`nativePlan`), re-planned on every schedule change, dose log and foreground; today's taken doses are skipped per dose. No server push (R5).

### 4.6 Consent
Onboarding / `ConsentScreen` / Privacy Centre toggle → `consent.set({ cloud, ai })` → `bloom_consent` on the device → cloud accounts: insert into `consent_events` (her token, RLS) and upsert `user_state` (full snapshot if cloud consent, else `{ consent }` only). `/api/nora` reads `data.consent.ai` from her row when she is signed in.

### 4.5 Export and delete
Privacy Centre → **Download my data** builds a JSON file on the device (no password hashes). **Delete everything** calls `store.eraseAccount()`: cloud → `POST /api/account/delete` with her token → server verifies, deletes `auth.users` (service key; cascades to `user_state` and `consent_events`), then any leftover row with her token → client clears the session and device. Local → device wipe.

---

## 5. Environment variables

All optional. Without any of them Bloom runs as an offline demo (but the gated demo page and Nora API stay locked until `DEMO_PASSWORD` is set).

| Var | Where used | Secret? | Notes |
|---|---|---|---|
| `DEMO_PASSWORD` | `proxy.js` | Yes | Unlocks `/demo-7q4x` and `/api/nora`. Unset = locked. |
| `TESTER_PASSWORD` | `proxy.js` | Yes | Unlocks the real app (`app.` host and `/app`) and `/api/nora`, cookie `bloom_tester`. Unset = locked. |
| `APP_OPEN` | `proxy.js` | No | `1` = the real app needs no password (launch). |
| `ANTHROPIC_API_KEY` | `app/api/nora/route.js` | Yes | Enables live Nora. Unset = scripted replies. |
| `NORA_MODEL` | `app/api/nora/route.js` | No | Default `claude-sonnet-4-6`. |
| `NORA_TASK_MODEL` | `lib/ai-server.js` | No | Model for Nora inside the screens. Default `claude-opus-5-5`. |
| `PILOT_PASSWORD` | `proxy.js` | No | Unlocks the private `/pilot` dashboard (cookie `bloom_pilot`). Unset = locked. |
| `BLOB_READ_WRITE_TOKEN` | `app/api/waitlist/route.js` | Yes | Set automatically when a Vercel Blob store is connected. |
| `NEXT_PUBLIC_SUPABASE_URL` | `lib/supabase.js` | No (public) | Enables cloud mode with the key below. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` (or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`) | `lib/supabase.js`, `lib/supabase-server.js` | No (public, RLS protects data) | Never put the service-role key in a `NEXT_PUBLIC_` var. |
| `SUPABASE_SERVICE_ROLE_KEY` | `app/api/account/delete/route.js` only | **Yes, server-only** | Bypasses RLS: used for one call, the Admin API user delete, after the user's own token is verified. Legacy JWT keys are sent as `apikey` + Bearer, new `sb_secret_…` keys as `apikey` only. |

---

## 6. Data inventory and processors

| Data | Where it lives | Leaves the device? | Processor |
|---|---|---|---|
| Account email, password | Local: hash in `bloom_users`. Cloud: Supabase Auth | Cloud mode only | Supabase |
| Profile (name, clinic, protocol, stim day, E2, follicles) | `bloom_user` | Cloud sync; Nora gets first name (not in anonymous mode), stim day, protocol, clinic, E2 | Supabase; Anthropic (per message) |
| Check-ins (mood, anxiety, feelings, symptoms, weight, journal text) | `bloom_checkins` | Cloud sync only | Supabase |
| Sleep (hours and quality per night, sa5's Sleep card) | `bloom_sleep` | Cloud sync only; never sent to Anthropic | Supabase |
| Her medication schedule and appointments (`bloom_my_meds`, `bloom_my_appts`) | `bloom_*` | Cloud sync (with consent); Nora gets names, doses, times and the next 3 appointment dates (with AI consent), never notes or places | Supabase; Anthropic (per message) |
| Medication logs, scan results (`bloom_scans`: E2, LH, P4, follicle sizes), partner invite, Community posts she wrote (`bloom_room_*`), reminders settings, reads/likes | `bloom_*` | Cloud sync only | Supabase |
| Nora inside the screens: today's briefing, appointment prep | `bloom_nora_brief`, `bloom_nora_prep` | Cloud sync (with consent). To make them, check-in scores, feelings, symptoms and weight (not journal text), latest scans, dose counts and her profile go to Anthropic (with AI consent) | Supabase; Anthropic |
| Tell Nora text, results and treatment-plan photos/PDFs | Not stored | Sent to Anthropic per use (with AI consent), never stored by Bloom | Anthropic |
| Voice typing audio | Not stored by Bloom | Handled by her browser's speech service | Google, Microsoft or Apple (her browser's) |
| Nora chat history | `bloom_nora` | Cloud sync (with consent); last 20 turns sent to Anthropic per message (with AI consent) | Supabase; Anthropic |
| Secret Space | `bloom_secret_vault` (ciphertext) | Cloud sync as ciphertext only. **Never sent to Anthropic.** | Supabase (cannot read it) |
| App-lock PIN hash, biometric-unlock setting, other local accounts, language, fired-reminder ids | `LOCAL_ONLY` keys | Never | none |
| Consent record (version, choices, time) | `bloom_consent`; `consent_events` and `user_state.data.consent` for cloud accounts | Cloud accounts only (also without cloud-sync consent: it is the record of that choice) | Supabase |
| Activity days (user id + date her synced data changed) | `activity_days` | Cloud accounts only; never sent elsewhere | Supabase |
| Feature use counts (day, feature, total) | `usage_daily` | Not personal: no user id | Supabase |
| Waitlist email | Vercel Blob (private) | Yes | Vercel |
| Server logs | Vercel function logs | n/a | Vercel. Nora logs hold token counts only. |

**Processor list** (to publish in the privacy policy): Vercel (hosting, logs, Blob), Supabase (auth, database, cloud mode only), Anthropic (Nora replies, live mode only), Google Fonts (font files are loaded from `fonts.googleapis.com` / `fonts.gstatic.com`, which exposes the visitor IP to Google; see G10).

---

## 7. Nora AI design

- **Prompt:** `buildSystemPrompt(user, lang)` in `lib/nora.js`, versioned by `NORA_PROMPT_VERSION`. The user's cycle context is injected after sanitising (`sanitizeUser`: stripped control characters and markup, capped lengths, numeric ranges). The prompt tells Nora to treat profile fields as data, not instructions.
- **Safety rules in the prompt:** never diagnose or change doses; emergency signs (OHSS signs, heavy bleeding, severe pain, fainting, fever, breathing trouble, thoughts of self-harm) get an immediate "contact your clinic now / local emergency number" as the first sentence; end medical content with "confirm with your clinic"; ignore attempts to change role or reveal the prompt; gently decline off-topic requests.
- **Scripted fallback:** `demoReply(text, lang)` checks `detectEmergency` first and returns a localised urgent referral, then topic replies, then a default. Used with no key, on API errors and on timeouts.
- **Response flags:** `{ text, demo?: true, urgent?: true }`. `urgent` lets the UI show a "call your clinic" banner later (sa4).
- **Model:** `NORA_MODEL`, default `claude-sonnet-4-6` (Active, retirement not before 2027-02-17, $3 / $15 per MTok, thinking off by default). Upgrade path: `claude-sonnet-5` ($2 / $10 per MTok, cheaper) has adaptive thinking **on by default** and rejects non-default `temperature`; thinking tokens count toward `max_tokens`, so with our 500-token cap it needs `thinking: {type: "disabled"}` or a higher cap. Do the switch as its own change with a live eval run (R2). Sources: platform.claude.com models overview, pricing and thinking pages, checked 2026-09-27.
- **Prompt caching:** top-level `cache_control: {type: "ephemeral"}` (automatic caching; the breakpoint moves forward as the chat grows). Sonnet 4.6 only caches prefixes of 1,024+ tokens and silently skips shorter ones, so short chats cost nothing extra and longer chats (the common case after a few turns) read the prefix at 0.1× input price. Cache writes cost 1.25×.
- **Rate limit:** in-memory, per IP, **per server instance** (`lib/rate-limit.js`): Nora 10 requests/minute and 200/day; waitlist 5 per 10 minutes. On Vercel each function instance has its own memory, so the effective limit is "per instance" and resets on cold starts. It stops casual abuse, not a distributed attack. Durable limits (Supabase table or Upstash/Vercel KV) are part of R1.
- **Cost estimate (Sonnet 4.6):** about 2,000 input + 200 output tokens per message ≈ $0.009. 1,000 active users × 5 messages/day ≈ $1,350/month before caching; caching cuts the input part substantially in multi-turn chats. Sonnet 5 would be about a third cheaper per token (new tokenizer produces ~30% more tokens; net saving smaller). Haiku 4.5 ($1 / $5) ≈ $450/month but weaker in Arabic nuance and safety tone; eval before considering.
- **Evals:** `docs/sa6/nora-evals.md`. Run before and after any prompt or model change.

---

## 8. Quality and delivery

- `npm run lint`, `npm test` (`node --test`, no packages; a tiny resolve hook in `tests/setup/` adds `.js` to extensionless imports), `npm run build`.
- CI: `.github/workflows/ci.yml` on pull requests and pushes to `master`: Node LTS, `npm ci`, lint, test, build, no secrets. 143 tests today (2026-09-28) (lib/ logic, crypto, local auth, consent, i18n parity, Nora prompt/fallback/route with mocked Anthropic and Supabase calls, server-side Supabase helpers, account-erasure route, cloud-mode client sync/consent/erasure against a mocked Supabase, rate limiter, waitlist route, proxy gate).
- Deploy: Vercel preview per PR, production from `master`.
- Database changes: idempotent SQL in `supabase/`.

---

## 9. Known gaps and risks

Severity: **High** = fix before real users / real health data. **Med** = fix before public launch. **Low** = hygiene.

### Security
| # | Gap | Sev | Status / plan |
|---|---|---|---|
| G1 | `/api/nora` had no user auth and trusted client-supplied profile context. | High (for launch) | **Closed 2026-09-27** for cloud mode: Supabase access token verified server-side (`/auth/v1/user`), context read from her own `user_state` row with her token (RLS), per-account limits. Local/demo mode unchanged behind the demo gate. Remaining: the demo gate still fronts `/api/nora` (the app build needs it removed, see `app-store.md`), and limits are per instance (G2). |
| G2 | Rate limiting is in-memory per instance. | Med | **Mostly closed 2026-11-21:** each account has a daily AI allowance kept in the database (`ai_quota`, `bloom_take_quota`: chat 120, briefing 12, Tell Nora 30, results 15, prep 20, protocol 10, summary 10), so it holds across instances. Per-IP limits and the password-gate lockout are still per instance. If the allowance can't be checked (schema not updated, Supabase down) the request is let through and logged (`ai_quota_unchecked`). |
| G3 | No Content-Security-Policy. | Med | **Mostly closed 2026-11-21:** CSP in `next.config.ts` limits scripts, styles, fonts, images, media and connections to Bloom, Google Fonts and Supabase; frames and objects blocked. Remaining: `script-src` still allows inline scripts (Next.js startup data); nonces need per-request rendering. |
| G4 | "Delete everything" didn't delete the Supabase `auth.users` row (email stayed). | High (GDPR erasure) | **Closed 2026-09-27.** `POST /api/account/delete` verifies her token, hard-deletes her `auth.users` row via the Admin API with `SUPABASE_SERVICE_ROLE_KEY` (server-only), whose `on delete cascade` removes `user_state` and `consent_events` in the same transaction, then deletes any leftover `user_state` row with her own token (RLS) as a safety net. The client wipes the device only after the server confirms. Needs a real Supabase project to verify end to end. Open: whether to keep a minimal proof-of-consent/deletion record (lawyer), Supabase backups retain data until they roll off (disclose in the privacy policy). |
| G5 | Supabase session tokens live in `localStorage` (supabase-js default), so an XSS could steal them. | Med | Keep XSS surface small (no `dangerouslySetInnerHTML` with user data today), add CSP (G3). Cookie-based SSR auth is possible later. |
| G6 | Demo gate cookie is a deterministic hash of the password; comparison is not constant-time. | Low | Acceptable for a demo gate. Rotating `DEMO_PASSWORD` invalidates all cookies. Replace with real auth at launch. |
| G7 | Local-mode accounts are only as safe as the device (hashes are in `localStorage`). | Low | By design for the demo; cloud mode is the production path. |
| G8 | `user_state` is one jsonb blob per user, last write wins across devices. | Med | Fine for the demo. Move to per-entity tables with `updated_at` merge when multi-device use matters (R1/R3). |
| G13 | Supabase auth error messages were shown as-is (e.g. "User already registered"), which allows email enumeration. | Low | **Closed 2026-11-21:** `authErrorMessage()` in `lib/store.js` maps them to neutral messages. |
| G14 | Rate limiting keys on `x-forwarded-for`. Behind Vercel the platform sets it; behind another proxy it could be spoofed. | Low | Re-check if hosting changes. |
| G15 | The Nora cycle context fell back to demo values (Stim Day 7, E2 1,840, fixed follicle sizes) when a real user hadn't entered them. | Med (launch) | **Closed 2026-09-27.** Persona values only when the request is for the demo persona (`demo: true`, sent only for `id === "demo"`). Real users: unknown fields are "not recorded" in the prompt and a new rule forbids guessing them; scripted fallback replies have persona-free versions (en/ar/fr); `newProfile` no longer writes E2/follicle defaults and `noraProfile` drops the legacy ones; persona-free Nora welcome. Prompt `2026-09-27.2`. |

### Security pass 2026-11-21: fixed
- **Next.js 16.3.6 → 16.4.6** (critical and high advisories); `npm audit` clean.
- **Live AI without an account only through the investor demo.** Callers with only the tester cookie (a widely shared password) get offline answers; testers use accounts (Bearer). Per-account daily AI allowance in the database (G2).
- **Password gates:** 10 wrong passwords in 15 minutes from one address block that address for the rest of the window (per instance). Gate logic moved to `lib/gates.js`.
- **CSP** (G3) and **neutral auth errors** (G13).
- Still open, founder actions: a monthly spend limit in the Anthropic Console; a stronger tester password; consider making the GitHub repository private; Supabase Auth CAPTCHA or sign-up limits before a public launch; G5 (tokens in localStorage) and G12 stand.

### Security pass 2026-09-27: fixed
- Nora: profile fields were injected into the system prompt unvalidated (prompt injection, unbounded size). Now sanitised and placed in a delimited data block; body capped at 64 KB; a trailing assistant turn (prefill) is rejected; API error logging no longer echoes provider error messages.
- Nora: anonymous mode still sent her full name to Anthropic. Now only the first name is sent, and none in anonymous mode.
- Scripted Nora answered "severe pain since retrieval" with reassurance and ignored heavy bleeding, OHSS signs and self-harm. Now an immediate referral (see `nora-evals.md`).
- No rate limits on Nora or the waitlist. Added (per instance).
- Waitlist: the loose email regex allowed `/` and `..` in an email that becomes a blob path, and the body size was unbounded. Tightened and capped.
- `proxy.js`: token comparison is now constant-time. The stale "not password-protected" comment in `app/demo-7q4x/layout.jsx` is corrected.
- Security headers added in `next.config.ts` (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options: DENY`, `Permissions-Policy`, HSTS) and `x-powered-by` removed.
- `user_state` 2 MB size guard; "Delete everything" copy no longer claims to delete a cloud account it doesn't delete; Privacy Centre now names Anthropic and what Nora receives.
- `DEMO_PASSWORD` and `BLOB_READ_WRITE_TOKEN` were undocumented. Now in `README.md` and `.env.example`.

Reviewed and fine: RLS policies (all four operations, `to authenticated`, `(select auth.uid()) = user_id`, cascade delete), no service-role key anywhere in the client, `LOCAL_ONLY` keys excluded from sync and from the export, export excludes password and PIN hashes, Secret Space only syncs ciphertext, no `dangerouslySetInnerHTML` or `eval` in the app, the service worker caches nothing.

### Privacy
| # | Gap | Sev | Status / plan |
|---|---|---|---|
| G9 | Nora sends the last 20 turns plus profile context to Anthropic (US). | Med | Minimised (first name only, none in anonymous mode; sanitised fields; no Secret Space; no check-in journal). Privacy Centre now says what goes to Anthropic. Consent wording before launch is a founder/lawyer decision. |
| G10 | Google Fonts loaded from Google's CDN exposes visitor IPs to Google (an issue under GDPR in some EU rulings). | Med | Self-host fonts with `next/font` (no new package) in a design-safe pass with sa5. |
| G11 | No explicit consent capture (health data is special-category data under GDPR Art. 9 and sensitive data under UAE PDPL). | High (launch) | **Closed (technically) 2026-09-27; wording is DRAFT.** Granular opt-in consent in onboarding and a gate for existing users, versioned + timestamped records (`bloom_consent`, `consent_events`), grant/withdraw in the Privacy Centre, withdrawal stops cloud sync (and removes synced health data from the cloud) and Nora's AI path. See 3.6. **Needs legal review of the text and model before launch.** |
| G12 | Chat history and journals sync in plaintext jsonb (encrypted at rest by Supabase, readable by the operator). | Med | Option: extend device-side encryption to journals/Nora history (breaks server-side tools and RAG over user data). Founder trade-off. |

### Compliance (flag for a lawyer; not decided here)
- **UAE:** Federal Law No. 2 of 2019 (ICT in health fields) generally requires health data to be stored and processed **inside the UAE** unless an exception applies; DoH Abu Dhabi and DHA Dubai have their own health-data standards; PDPL (Federal Decree-Law 45/2021) covers personal data. Supabase and Anthropic process outside the UAE today. **Data residency is a blocking founder/legal decision before any UAE patient data is stored in the cloud.** Options: keep UAE users in local mode, a UAE-region database (e.g. a UAE cloud region), or a legal exception/consent route.
- **GDPR (EU/UK users):** Art. 9 explicit consent, DPIA before launch, DPAs with Vercel/Supabase/Anthropic, records of processing, export (have JSON export) and erasure (G4), EU region for Supabase.
- **HIPAA-style (US clinics):** only relevant if Bloom acts for a covered entity (clinic partnerships, results import). Would need BAAs with every processor (Anthropic, Supabase, Vercel offer BAAs on specific plans; verify), audit logs, access controls.
- **Medical device risk:** Nora explains and supports but must not diagnose or recommend doses. If features start interpreting results for treatment decisions (e.g. results import + advice), software-as-medical-device rules may apply. Founder + regulatory advice.

---

## 10. Technical roadmap (ranked)

Effort: S ≤ 2 days, M ≤ 1–2 weeks, L > 2 weeks. Costs are running costs on top of today's.

| Rank | Item | What | Effort | Cost | Founder decisions |
|---|---|---|---|---|---|
| R1 | **Real auth on server routes + erasure** (mostly shipped 2026-09-27: G1, G4, G11, G15 closed; durable limits G2 still open) | Verify the Supabase JWT in `/api/nora` (and future routes), read cycle context from the user's own row instead of trusting the client, durable per-user rate limits/quotas, full account deletion (G4), consent step (G11). | M | ~$0 (Supabase free/pro tier) | Consent wording (lawyer); whether Nora needs an account (demo stays open?); free-tier message quota. |
| R2 | **Nora model upgrade + live evals** | Run `docs/sa6/nora-evals.md` against a live key, then try `claude-sonnet-5` with thinking disabled and compare. | S | Eval run < $1; production cost ~−30% vs Sonnet 4.6 | Approve an API key and a monthly budget cap in the Anthropic Console. |
| R3 | **Nora tool use (read-only)** | Her schedule is now in the prompt (3.7), so today's meds and the next appointment are covered for v1. Remaining tools: `get_dose_log(days)`, `get_checkin_trends(days)`. Server runs them for the signed-in user (cloud: reads `user_state` with the user's JWT under RLS; local mode: client sends a minimal, explicit snapshot). Bounded loop (max 3 tool rounds). | M | +~500 tokens/request for tool definitions (cacheable) | Which data Nora may read (journals? weight?), and how that is shown in the Privacy Centre. |
| R4 | **Grounded answers (RAG)** | Phase 0: vetted content (protocol guides, med instructions, FAQs) small enough to put in the cached system prompt, with citations; no new vendor. Phase 1 (content > ~50k tokens): pgvector in Supabase, ingestion script in `scripts/`, chunk sources + citations shown in the UI. **Needs an embeddings provider: Anthropic has no embeddings API.** Options: Voyage AI, OpenAI, Cohere, Google; or Supabase's built-in `gte-small` model in Edge Functions (no new vendor, weaker in Arabic; verify). | M (phase 0) / L (phase 1) | Phase 0: cache writes/reads only. Phase 1: embeddings are cents per thousand docs; pgvector is included in Supabase. | **Embeddings provider (new vendor + DPA)**; who on the Medical Review Board signs off content; languages covered. |
| R5 | **Server push reminders** | Web Push (VAPID, no vendor) so doses fire with the app closed; subscriptions in a new RLS table; scheduler via Supabase `pg_cron` + Edge Function or Vercel Cron. Payload encryption (RFC 8291) by hand with Web Crypto, or the `web-push` package (needs approval). iOS needs the PWA installed (16.4+). Lock-screen text must not reveal treatment ("Time for your evening reminder", not drug names). | M | Cron + function invocations, ~$0–20/month at demo scale | Approve `web-push` or hand-rolled crypto; lock-screen wording; opt-in UX. |
| R6 | **Clinic results import** | Phase 1: user uploads a PDF/photo of scan or blood results → Claude vision extracts follicles/E2 into a draft she confirms (never auto-applied). Phase 2: clinic integrations (HL7/FHIR, clinic portals). | M (P1) / L (P2) | ~$0.01–0.03 per document | Clinic partnerships and data-sharing agreements; storage of source documents (or discard after extraction); medical-device implications of interpreting results. |
| R7 | **Native wrapper** | Capacitor around the existing web app (reuses all code; adds native push, HealthKit, app-store presence) rather than an Expo rewrite. Full plan, review requirements, packages, costs and checklist: [`app-store.md`](app-store.md). | L | Apple $99/yr, Google $25 once, CI build minutes | Only when app-store distribution, reliable iOS push or HealthKit is required. |
| R8 | **Observability and cost dashboard** | Aggregate the Nora usage log lines (tokens, latency, fallback rate) in Vercel logs/drains; alert on fallback spikes and spend. | S | ~$0 with Vercel log drains on existing plan (verify) | Budget alert thresholds. |

## 11. Open questions for the founder
1. Data residency for UAE users (blocking for cloud mode with real patients).
2. Embeddings provider for RAG (new vendor), or start with phase 0 (no vendor).
3. Consent and Privacy Centre wording for AI processing (lawyer review).
4. Anthropic API budget cap and whether to move Nora to `claude-sonnet-5` after evals.
5. Should Nora require a signed-in account at launch (enables per-user quotas and tools)?
6. Consent (G11): lawyer review of the draft wording and model (granular opt-in; withdrawal removes synced health data from the cloud but keeps the account; whether to keep consent/deletion proof after erasure, which the cascade currently deletes).
7. Sign-out with cloud sync off wipes the device, so unsynced data is lost. Warn first, or keep data on sign-out when sync is off (shared-device privacy vs data loss)?
8. App store: whether the app build keeps the demo gate in front of `/api/nora` (it can't, see `app-store.md`) and whether signed-in users get Nora without the demo password on the web too.
9. Coaching: file Tatiana Kutteh's written permission; confirm whether she holds a psychologist licence before that title is ever used (the app calls her a coach). More professionals: same rules (published facts, permission, no invented details).
10. Community has no shared backend: posts stay on her device. Decide whether to build moderated rooms (new data flow, moderation, legal review) or hide Community in the app until then.

## 12. Change log
- 2026-11-21 (security): Next.js 16.4.6; live AI without an account only via the demo cookie; per-account daily AI allowance (`ai_quota`); password-gate lockout; CSP; neutral auth errors. Re-run `supabase/schema.sql` to add `ai_quota`.
- 2026-11-21 (pilot): More menu by stage (`lib/more-sections.js`); pilot measurement from accounts only (3.10): `activity_days`, `usage_daily`, `bloom_pilot_stats()`, `/pilot` behind `PILOT_PASSWORD`.
- 2026-12-30: Delight (`lib/delight.js`, `components/ui/Celebration.jsx`, `BloomLoader.jsx`): screens glide in, buttons squeeze, the tab you open hops, a blooming-flower loader with shimmer lines replaces "loading…" text, and celebrations for logged doses (petal burst), all doses done, check-ins, a scanned plan and saved results (blooming flower, falling petals), with a short buzz on Android. A check-in on a hard or low day gets a soft hug, never confetti; a weight warning gets no celebration. Taps pass through. Off in Profile ("Celebrations and animations") and under the phone's Reduce motion.
- 2026-12-25: Nora's cycle summary in the Cycle Report (`/api/ai` task `summary`, 3.9).
- 2026-12-25: Nora noticed (on-device pattern alerts, including the OHSS weight sign), dose changes from a screenshot of the clinic's message, and Listen (on-device read-aloud) (3.9).
- 2026-12-25: Scan my protocol (`/api/ai` task `protocol`, 3.9): her clinic's treatment plan from a photo or PDF goes straight into Medications and Appointments, editable there, with Undo. Consent `2026-12-25-draft4` (Nora's consent text, Privacy Centre and privacy policy now name treatment-plan photos), so existing users are asked again. **Lawyer:** same review as results photos.
- 2026-11-21: Nora inside the screens (`/api/ai`: Today with Nora, Tell Nora, Read my results, Prepare with Nora; Claude Opus 5.5, structured outputs) and voice typing (3.9). Shared caller/consent/limit helpers moved to `lib/ai-server.js`. Consent `2026-11-21-draft3`; privacy policy and Privacy Centre updated. Investor film's journal step now targets `#ci-journal`.
- 2026-09-29 (merge with sa5's design, PRs #10/#11): sa5's new Home widgets follow the real-user rule: Sleep starts empty for real accounts (`lib/sleep.js`, seeded week demo-only), My cycle stats and the lead-follicle chart use her own scans (`hormoneSeries()`) with an empty state, the cycle calendar shows her own appointments (`lib/schedule.js`) and stim days only if she gave her stim day, the daily tiles have no persona fallback; partner preview shows only her data. All new sa5 strings in en/ar/fr.
- 2026-09-29: Eight English-only screens, the Insights articles, the review board sheet and Upgrade translated (en/ar/fr, `lib/i18n-more.js`, `lib/articles-i18n.js`); fictional therapists replaced by one real coach, Tatiana F. Kutteh (`COACHES`, Coaching screen, onboarding "Meet a coach"); seeded Community posts hidden for real accounts and in the app (`lib/community.js`); new tests for i18n key usage, content keys, coaches and community.
- 2026-09-28 (store blockers): Next.js and eslint-config-next 16.3.6 (critical RCE advisories; `npm audit --omit=dev` clean; js-yaml dev fix). Her own medications and appointments (`lib/schedule.js`, 3.7) wired into Home, Medications, Appointments, quick log, reminders (web, .ics, native), Cycle Report and Nora (prompt `2026-09-28.1`, rule 8); per-dose log; one data owner per device (`switchOwner`); Charts and the Cycle Report translated; iOS Face ID text in en/ar/fr; persona fallbacks removed; consent `2026-09-28-draft2`.
- 2026-09-28 (R2, native apps): Capacitor 8 iOS/Android projects; `BUILD_TARGET=app` static export (`*.app.jsx` routes only) calling the hosted API via `NEXT_PUBLIC_API_BASE`; CORS for the Capacitor origins (`lib/cors.js`); Bearer pass-through in `proxy.js`; `NORA_REQUIRE_AUTH`; native reminders, biometric unlock, privacy screen, backups excluded (`lib/native.js`); public `/privacy` (draft), `/support`, `/delete-account`; AI and medical disclosures; Upgrade and demo persona hidden in the app; real accounts see only their own scans (new `bloom_scans`), check-ins and doses. Details and founder checklist: `docs/sa6/app-store.md`.
- 2026-09-27 (R1): Server-side Supabase token checks for `/api/nora` (G1), full account erasure route (G4), health-data consent with versioned records and enforcement (G11, draft wording), no demo persona values for real users (G15, prompt `2026-09-27.2`), Privacy Centre in en/ar/fr, `consent_events` table, `SUPABASE_SERVICE_ROLE_KEY`. App Store plan in `docs/sa6/app-store.md`.
- 2026-09-27: Record created (sa6). Added tests, CI, Nora hardening (rate limit, caching, usage logs, emergency handling, input sanitising), evals, security headers, waitlist hardening, `user_state` size guard.
