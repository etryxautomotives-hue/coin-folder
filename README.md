# Esergo

Scan coins with your phone, get the identification, condition grade and estimated price, and keep them in a catalog by year. It runs on GitHub Pages and Supabase, with your own PC reading the coins (free, no limit) and Numista supplying details and prices. Nothing in it uses Claude.

## Setup (do this on a computer)

### 1. Get a free key
- **Numista:** make an account on en.numista.com, then request a key at en.numista.com/api. The free plan allows 2,000 requests a month.
- **Gemini (optional):** a backup for scanning while your PC is off. Get a key at aistudio.google.com. Its free tier is limited and Google requires you to be 18 or older.

### 2. Supabase
1. Create a free project at supabase.com.
2. **SQL Editor:** paste all of `supabase/schema.sql` and press Run.
3. **Authentication > Users > Add user:** create your own email and password, and tick auto-confirm.
4. **Authentication > Sign In / Providers:** turn off new sign-ups.
5. **Edge Functions > Deploy a new function > Via editor:** name it exactly `scan`, replace the sample with `supabase/functions/scan/index.ts`, and deploy. Leave JWT verification on.
6. **Edge Functions > Secrets**, add:

   | Name | Value |
   |---|---|
   | `NUMISTA_API_KEY` | your Numista key |
   | `ALLOWED_EMAIL` | the email from step 3 (or put your user id in `OWNER_ID` in the function) |
   | `GEMINI_API_KEY` | optional, your Gemini key |

7. **Project Settings > API Keys:** copy the project URL and the **publishable** key.

### 3. GitHub
1. Create a **public** repository (free GitHub Pages needs that) and upload the contents of this folder.
2. The website is the `gh-pages` branch, a copy of `docs/`. After changing `docs/`, update it with `git subtree push --prefix docs origin gh-pages`.
3. After a minute the app is at `https://YOURNAME.github.io/REPO/`.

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
- **Prices:** Numista allows 2,000 free lookups a month. A coin type seen for the first time uses about 4, another year of it about 1, a repeat 0. If they run out, save the coins anyway and press "Get missing prices" the next month.
- **Storage:** free Supabase holds 1 GB of photos, roughly 10,000 coins.

## Value over time
- `supabase/functions/valuer` is a separate agent. It runs every night at 03:17 UTC (schedule at the end of `schema.sql`) and whenever you save a coin.
- It stores only real figures: a coin's face value in the year it came out, converted to euros, and Numista prices from the day you added it. It refreshes at most 25 prices a night.
- Everything between and after those points is an estimate made in the app, drawn dashed. The ten-year range starts from the coin's own growth, limited to between -2% and 5% a year, plus a margin. It is not financial advice.
- Deploy it with JWT verification off: it checks the caller itself.

## Good to know
- To force a certain LM Studio model, put its name in `model` in `pc/coin_scanner.json`. Keep that file private: it keeps you signed in.
- Grades go G, VG, F, VF, XF, AU, UNC. They are estimates from photos. Tap another grade and the price follows.
- If the exact grade has no price, the nearest priced grade is used. If the year has no price, the app says "No price". Spendable euro coins count for at least face value.
- Saved Numista answers are reused (prices for 90 days), so repeat coins use little of your quota. Check Numista's API terms before sharing the app.
- Photos read by your PC go only through your own Supabase. If the Gemini backup is used, they also go to Google. If you open the app to other people in the EU, Google requires the paid tier.
- Free Supabase projects pause when unused for about a week. Open the Supabase dashboard to resume.
- To change the Gemini model, add a secret `GEMINI_MODELS`, for example `gemini-3.8-flash,gemini-3.5-flash-lite`. The second is used when the first hits its limit.

## Tests
The services are simulated. `node --test tests/*.test.mjs` and `deno test --no-check --allow-env --allow-read tests/`
