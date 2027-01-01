# Esergo

© 2026–2027 Miro Matton. All rights reserved. This is not open source: see LICENSE.

Scan coins with your phone, get the identification, condition grade and an estimated value, keep them in a catalog by year, and buy and sell them with other members. It runs on GitHub Pages and Supabase, with your own PC reading the coins (free, no limit) and Numista supplying details and prices. Nothing in it uses Claude.

## Setup (do this on a computer)

### 1. Get a free key
- **Numista:** make an account on en.numista.com, then request a key at en.numista.com/api. The free plan allows 2,000 requests a month.
- **Gemini (optional):** a backup for scanning while your PC is off. Get a key at aistudio.google.com. Its free tier is limited and Google requires you to be 18 or older.

### 2. Supabase
1. Create a free project at supabase.com.
2. **Authentication > Users > Add user:** create your own email and password, and tick auto-confirm. The first account becomes the owner.
3. **SQL Editor:** run all of `supabase/schema.sql`, `supabase/market.sql`, `supabase/grading.sql` and `supabase/recovery.sql`, in that order.
4. **Authentication > Sign In / Providers:** turn off new sign-ups.
5. **Edge Functions > Deploy a new function > Via editor:** name it exactly `scan`, replace the sample with `supabase/functions/scan/index.ts`, and deploy. Leave JWT verification on. Do the same for `valuer` and `members`, with JWT verification off: they check the caller themselves.
6. **Edge Functions > Secrets**, add:

   | Name | Value |
   |---|---|
   | `NUMISTA_API_KEY` | your Numista key |
   | `GEMINI_API_KEY` | optional, reads the owner's coins for free |
   | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_AI_TOKEN` | optional, reads members' coins with Gemma, 10,000 free units a day (very roughly 150 coins) |
   | `GEMINI_BILLING` | set to `on` once billing is on for the Gemini key; then Gemini reads for members too |

7. **Project Settings > API Keys:** copy the project URL and the **publishable** key.

### 3. GitHub
1. Create a **public** repository (free GitHub Pages needs that) and upload the contents of this folder.
2. The website is the `gh-pages` branch, a copy of `docs/`. After changing `docs/`, update it with `git subtree push --prefix docs origin gh-pages`.
3. After a minute the app is at `https://YOURNAME.github.io/REPO/`. Esergo itself is at https://esergo.pages.dev (Cloudflare Pages, which follows the gh-pages branch).

### 4. PC scanner (this is the unlimited part)
1. Install Node.js (version 22 or newer) from nodejs.org if you don't have it.
2. Install LM Studio with a model that can read images, such as Gemma 4 26B. The scanner starts its server for you.
3. Double-click `pc/Start scanner.bat`. The first time it asks for your app login. The password is not saved.
4. Leave the window open while you scan. Your phone can be anywhere with internet.

### 5. Phone
Open that address in Chrome and sign in. In Chrome's menu choose "Add to Home screen". The app asks for the camera (needed to scan) and notifications (optional, for finished scans).

Never put the Gemini, Numista or Supabase **secret** keys in GitHub. The publishable key is safe to share: the database rules only show coins to the account that owns them.

## Scanning tips
- Use soft, even light and a plain, coloured background such as a dark cloth. Silver coins on white paper are the hardest to find. Glare hides wear.
- With "Auto on" you can keep moving. The scanning agent (`docs/js/agent.js`) follows the coin on every video frame, keeps the sharpest view of each side, and notices when you turn it over or show the next one. Finished coins are read in the background.
- Scanning a coin you already have adds to its count.
- For many coins, keep space between them and flip each one in its own place.
- For a coin worth real money, scan it alone. Close-ups give a better grade.
- If a video won't open, turn off HEVC in the camera settings or use a photo.

## What is unlimited, and what isn't
- **Reading and grading coins:** unlimited while the PC scanner runs. The phone finds the coins by itself.
- **Catalogue lookups:** Numista allows 2,000 free requests a month for the whole app. A scan uses 4 or 5. The app stops at 1,950 and keeps reading coins without the catalogue.
- **Scans:** 25 a month per tester. Change `scan_limit` in the `members` table for one person.
- **Storage:** free Supabase holds 1 GB of photos, roughly 3,000 coins. Graded and listed coins use extra copies.

## Values
- Numista's answers are shown live and never stored, because its licence doesn't allow that for a public app. Only catalogue numbers are kept.
- A new coin starts with a rough AI estimate. Three finished sales in a similar condition replace it. Silver and gold coins are never worth less than their metal.
- `supabase/functions/valuer` runs every night at 03:17 UTC and when a coin is saved. It makes no Numista lookups.
- Everything drawn dashed is an estimate. It is not financial advice.

## The Esergo Grade
- Checklist, blind looks, public record: see `docs/grading.html`. The rules are `grade_rule` and `grade_look` in `supabase/grading.sql`.
- Graded coins are photos with a known name, year and condition, shared with consent. They are the start of a training set for a recogniser of your own.

## Members and the market
- The owner makes invitation links in Menu > Invite testers, up to 20. Google allows only its paid tier for other people in the EU, so members' coins are never sent to a free Gemini key. Without another reader they type what the coin is and the catalogue finds it.
- Passwords are reset without email: with the recovery code shown when joining (Menu > New recovery code makes another), or with a one-day link from Menu > Invite testers > Reset password.
- All market rules are database functions in `supabase/market.sql`. A sale becomes a price only when the buyer confirms the coin has arrived.
- The app handles no payments. Members settle directly.
- `docs/privacy.html` holds the privacy page and market rules. Put your own name and address there.

## Good to know
- To force a certain LM Studio model, put its name in `model` in `pc/coin_scanner.json`. Keep that file private: it keeps you signed in.
- Grades go G, VG, F, VF, XF, AU, UNC. They are estimates from photos. Tap another grade and the price follows.
- If the exact grade has no price, the nearest priced grade is used. Spendable euro coins count for at least face value.
- Photos read by your PC go only through your own Supabase. If the Gemini backup is used, they also go to Google. If you open the app to other people in the EU, Google requires the paid tier.
- Free Supabase projects pause when unused for about a week. Open the Supabase dashboard to resume.
- To change the Gemini model, add a secret `GEMINI_MODELS`, for example `gemini-3.8-flash,gemini-3.5-flash-lite`. The second is used when the first hits its limit.

## Tests
The services are simulated. `node --test tests/*.test.mjs` and `deno test --no-check --allow-env --allow-read tests/`

Database rules: `tests/market.sql` and `tests/grading.sql`, on a local Postgres.