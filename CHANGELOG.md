# Changelog

All notable changes to Tamis (formerly X Country Block). Versions match
`package.json` and both manifests; `npm run check-version` enforces this.

## 0.7.0 - 2027-01-01

Standalone VPN / bio-mismatch rules (Pro), free 1-click Starter Packs, and refreshed studio icons & store visuals ($5.99 one-time unchanged, zero new permissions).

- **VPN / location-accuracy & bio-vs-X mismatch rules (Pro).** Filter posts where X flags the author's country as possibly inaccurate (`location_accurate === false`, VPN/travel) or where the profile location and X's "Account based in" resolve unambiguously to different countries (vanity text ignored). Works standalone even with zero country/region/language picks, overrides Focus inclusion unless exempted via `Always show` or `Accounts I follow`, persists `location_accurate === false` in the 30-day local cache, round-trips in saved presets & JSON backup, and shows live locked preview counts per tab.
- **1-Click Starter Packs (Free).** Empty-state quick start offers "Keep only my language" (free Hide mode tailored to your browser language) and "Preview with Highlight" (free Highlight mode across broad regions), both with 1-click Undo.
- **Refreshed studio icons & store visuals.** Updated extension icons, store promo tiles, marquee, GitHub social preview, and `1280x800` screenshots, plus tightened popup vertical spacing so Focus trial controls fit cleanly within `340x520px`.
- **Translations & privacy policy.** Updated all 7 UI locales with full key parity and documented `location_accurate` local caching in `docs/privacy.html`.

## 0.6.0 - 2026-12-30

Unified Tamis Pro ($5.99 one-time, 7-day free trial, up to 3 devices — same price, zero new permissions; Hide and Highlight stay free forever).

- **Auto-exempt accounts you follow (Pro).** One switch keeps posts and quotes from accounts you follow visible, using X's passive in-memory GraphQL relationship flag (never saved to disk or written to the 30-day profile cache) and skipping `AboutAccountQuery` lookups for followed accounts.
- **Per-surface & quote/repost filter rules (Pro).** Choose which X feeds Tamis filters (`Home`, `Replies`, `Search`, `Notifications`, `Profiles`) and toggle Hide-mode quote-tweet and repost cascading independently.
- **Click-to-Peek on Focus slim rows.** Collapsed Focus-mode rows are now clickable to temporarily inspect a set-aside post, tap "Always show @handle", or fold it back into a slim row.
- **Saved filter presets & local JSON backup (Pro).** Save separate Hide and Focus profiles for one-tap switching without overwriting picks, plus export/import settings locally as JSON (never exporting license codes, install IDs, or profile cache).
- **Place + Language (AND) matching (Pro).** Require both a ticked place and a ticked language on the same post when both are selected, with live preview-while-locked counts on the active X tab.
- **Unified 7-day Pro trial & translations.** Starting the 7-day trial from Hide-side Pro features preserves Hide mode instead of switching to Only show; all 7 UI locales updated with full parity.

## 0.5.1 - 2026-12-28

Reliability fixes for country filtering on X.

- **Fixed startup hook race (Brave, Chrome, Firefox).** The page hook and
  content script now complete a bidirectional MessageChannel handshake with
  early-batch buffering so GraphQL responses are never silently dropped when
  the hook runs before the content script finishes initializing.
- **Rate-limited About-this-account lookup.** Because X omits `about_profile`
  ("Account based in") from timeline responses, Tamis now queries X's own
  `AboutAccountQuery` directly from your tab (strictly sequential, rate-limited,
  backing off on 429, and cached locally for 30 days) for visible accounts
  lacking a cached country signal when country or region filters are active.
- **Hardened GraphQL & About-sheet parsing.** Decodes base64 user IDs with
  whitespace, resolves `screenName` from `AboutAccountQuery` URLs, caches
  visited About sheets even for previously uncached handles, and matches
  `[role="article"]` post containers.

## 0.5.0 - 2026-12-23

A new popup and a new icon. Filtering, prices and permissions are unchanged.

- **See what is hidden at a glance.** A teal band at the top of the popup says
  what Tamis is hiding or showing, how many posts that is on this tab, and holds
  your picks and the mode switch.
- **More room for the list.** Languages, countries and regions get more of the
  popup, and "Highlight instead of hide" has moved below the list.
- **A new icon**, a globe with a filter, drawn so the counter does not cover it.

## 0.4.1 - 2026-12-18

Resilience and clarity fixes across X filtering and the Focus mode popup.

- **More resilient X/Twitter DOM handling.** Post scanning, badge counting and
  Focus mode placeholders now guard against DOM structure changes and observer
  errors without stalling or breaking the timeline.
- **Clearer post-trial state.** When the 7-day Focus mode trial ends, the popup
  plainly states what stays free forever (Hide & Highlight) versus what Focus mode
  unlocks, with zero blank or blocking screens.
- **Feedback & sister extensions.** The popup footer now links directly to Send
  feedback alongside Tamis's sister extensions (including TagSentry), and the
  storage, payment-verification and security checks were hardened.

## 0.4.0 - 2026-12-15

Six new languages and a short recap when the trial ends.

- Tamis now speaks Japanese, Spanish, Brazilian Portuguese, French, German and
  Turkish, including its store name and description. Country and language
  names come from the browser in your language. The new translations were
  machine-written.
- When the Focus mode trial ends, the popup says on how many days you used
  Focus mode during it. Tamis keeps that count on your device only.
- After a confirmed Focus mode purchase, the thank-you page names the
  developer's other extensions in one line.
- The privacy policy mentions the trial day count.

## 0.3.3 - 2026-12-15

Fixes for "Rate it" on Edge and for buyers who reach the device limit.

- "Rate it" (popup rate card and thank-you page) on Edge now opens the Chrome
  Web Store review page when Tamis was installed from the Chrome Web Store.
  Edge keeps that store's id, and Edge Add-ons has no page for it. Installs
  from Edge Add-ons still go to Edge Add-ons.
- The popup's 3-device-limit message now says to email hakka_kanon@live.no
  with the purchase code to move Focus mode, like the thank-you page.
- The thank-you page's device-limit and unpaid messages, the privacy policy
  contact and the store support email are now hakka_kanon@live.no.

## 0.3.2 - 2026-12-01

A rating line on the thank-you page, a clearer price line, and popup fixes.

- Thank-you page: once Tamis confirms the payment, a line under the unlock
  note says "Enjoying Tamis? A quick rating helps other people find it."
  with "Rate it" and "Something's off?" side by side. Either link marks the
  popup's rate card done. The line is not shown for any other result, or to
  someone who already rated, sent feedback or said Not now twice. It is added
  by the extension's content script; `docs/privacy.html` is unchanged.
- Focus mode price line: "$5.99 once · up to 3 devices · no subscription".
- The popup rate card now waits for an X tab where Tamis has set something
  aside (its other rules are unchanged). This is decided once, when the popup
  opens, so the card never appears or disappears while the popup is open.
- After Restore (or Retry / Confirm your purchase) unlocks Focus mode, the
  popup shows "Focus mode unlocked." with a × until dismissed, instead of
  only announcing it to screen readers.

## 0.3.1 - 2026-12-01

New name in the store; nothing else changed.

- Chrome Web Store and Edge name (`manifest.json`): "Tamis: Hide Posts
  by Country, Location & Language for X (Twitter)".
- Firefox Add-ons name (`manifest.firefox.json`): "Tamis: Hide Posts by
  Country for X (Twitter)", since AMO allows 45 characters.
- Summary in both manifests: "Filter X (Twitter) by account location,
  country, region or language. Hide or highlight matching tweets, or show
  only your picks."
- Copy from `store/LISTING-2026-12.md`. English only: the translated names
  and summaries wait for `_locales/` and a native review.

## 0.3.0 - 2026-11-28

### Focus mode purchases are checked

- A Focus mode purchase now unlocks only after the tamis-verify Worker
  (`worker/`) confirms the Stripe Checkout Session: paid, the Focus mode
  Payment Link, at most 3 devices per purchase. Before, the `?paid=1`
  success URL alone unlocked it.
- Stripe now returns buyers to `privacy.html?session_id={CHECKOUT_SESSION_ID}`;
  the page shows the purchase code and passes it to the background script.
- Restore purchase: "Already bought? Restore Focus mode" takes a pasted
  purchase code and runs the same check.
- Firefox: the purchase code is sent only after the optional
  `financialAndPaymentInfo` data permission is granted from the popup.
- Existing paid users keep Focus mode; nothing to redo.

### Rate card and feedback

- After a week and 5 days on which the filter hid or highlighted a post, the
  popup shows a small "Enjoying Tamis?" card once, with "Rate it" (the
  store's review page) and "Something's off?" (the feedback page). "Not now"
  asks again in 30 days; a second "Not now" ends it. It never shows next to
  the Focus mode offer, a payment message or a page warning. The counters
  stay in `chrome.storage.local` under `rateCard.v1`.
- An optional uninstall survey at ext-feedback.andreas-nelvik-engebretsen.workers.dev,
  set with `runtime.setUninstallURL` on install, update and startup. It and
  the feedback page get only the extension name, version and UI language.

## 0.2.0 - 2026-09-25

### Rebrand: X Country Block is now Tamis

- New name in both manifests: "Tamis: Country & Language Filter for X",
  short name "Tamis", toolbar title "Tamis". The summary no longer says
  "block"; the extension filters, highlights or shows only what you pick.
- New icon: a round sieve drawn as five feed rows on a teal tile, with the
  marigold row you keep. Hand-pixelled 16 and 32 px toolbar icons; the
  128 px icon has the 16 px transparent padding the Chrome Web Store asks
  for.
- New brand masters in `brand/` and store art in `store/`, all regenerated
  by `node scripts/render-brand.mjs`. The five store screenshots share one
  layout and come from `node scripts/store-screenshots.mjs`: 1, 3, 4 and 5
  from the production popup, 2 from a capture of x.com
  (`store/screenshots/README.md`).
- Privacy policy rewritten for Tamis, with a full disclosure of the local
  settings, the local cache of public profile data and Stripe payments.
  Same URL.
- Store copy for the Chrome Web Store, Firefox Add-ons and a new Microsoft
  Edge listing in `store/listing.md`.
- Unchanged on purpose: storage keys, the Firefox add-on ID, the AMO slug,
  the privacy-policy and Stripe success URL, and internal identifiers.

### Build and release

- Builds start from an empty output folder and fail if it holds a file the
  manifest and popup do not reference, so no leftover bundle can ship.
- Deterministic zips: sorted entries and one fixed, valid timestamp. The
  Firefox zip rebuilds byte-for-byte from the source archive with the same
  Node.js release (22.23.2); other releases give the same files, but the
  compressed bytes can differ.
- The Chrome package is now `x-country-block-0.2.0-chrome.zip`.
- The source archive holds only what is needed to rebuild and test.
- Version check across package files, manifests, README, BUILD, this
  changelog and the store listing's package names, run before tests and
  builds.
- The Chrome manifest declares `minimum_chrome_version` 120 and no longer
  carries stray Firefox-only settings.
- GitHub Actions CI: tests, type check, `npm audit`, both packages and the
  source-archive rebuild check. Test dependencies upgraded past known
  advisories.

### Fixes and features

New in the popup:

- Redesigned popup in light and dark: Filtering switch (pause without losing
  your picks), one-line status with the count on the current tab, Hide /
  Only show control, "Highlight instead of hide", a tray of your picks with
  Clear all, tab counts, and a privacy footer.
- "Always show these accounts": accounts you add are never hidden or
  highlighted. Highlighted posts offer a one-tap "Always show @handle".
- Search ignores accents and knows common other names ("usa", "uk",
  "turkiye", "ivory coast", "latam", "farsi", "bokmal").
- The language list shows the 69 languages X tags posts with; Norwegian is
  one row (X tags all Norwegian as `no`; older nb/nn picks move to it).
- Tells you when a tab needs a reload, when you are not on x.com, and when
  Firefox has not granted access to x.com, with a button for each.
- Focus mode (Pro): tapping Only show while locked opens an explanation card
  instead of jumping to checkout; a "Trial · N days left" chip; buying stays
  possible during the trial; an "Already bought? Restore Focus mode" link;
  a trial start in the future no longer unlocks.
- When the trial ends, filtering pauses and the popup says so. Before, the
  saved Only-show list silently turned into a hide list.
- The Stripe success page now confirms the unlock instead of closing.
  Leftover ExtensionPay data from 0.1.0 is removed on update.

Matching:

- Profile locations are read far more accurately: ordinary words are never
  country codes ("In the clouds" is no longer India, "LA" is Los Angeles),
  "City, ST" reads as a US town unless the code belongs to the city's own
  country ("Jaipur, IN" is India), phrases are not re-read ("Rio de Janeiro"),
  US state names beat same-named countries after a place ("Atlanta,
  Georgia"), and "South America" is no longer the United States.
- Accents fold instead of being deleted; flag emoji and native-language
  country names are recognised; cities for every country above about one
  million people.
- New regions: North America, Latin America & Caribbean, Caribbean, Central
  America, South America, Middle East, North Africa, Sub-Saharan Africa,
  European Union, Antarctica. Every country sits in at least one region.
- X's language codes are normalised (in, iw, ckb, zh-CN, hi-Latn, pt-BR,
  nb/nn), so Indonesian, Hebrew, Kurdish and Chinese can be filtered.
  Photo, link and emoji posts are not set aside when only languages are
  ticked in Only show.
- Reasons are plain words ("Tamis · Post language: Portuguese",
  "Account based in: Japan (as shown by X)").
- About 500 times faster per post.

On the page:

- Matching posts below the screen are hidden before you reach them, so the
  feed no longer jumps while you read; the last reply or search result is
  filtered too.
- Your own posts and the post you opened directly are never hidden.
- The "About this account" reader only reads X's real About sheet, so reply
  text can no longer set someone's country.
- Reposts are judged by the original author; like and repost notifications
  by the account that acted; quotes referenced by id are read.
- Account lists (Who to follow, followers) are filtered.
- The toolbar badge counts distinct posts on the page and uses marigold.
- Much lighter on storage and CPU: the profile cache is saved at most every
  few seconds, merged across tabs, keeps only accounts with a location (at
  most 5,000), expires after 30 days, and caches no new accounts in private
  windows or while no filter is active. No full re-scan on every scroll.
- The stored profile cache is trimmed to those limits every time X opens in
  a normal (non-private) window, even while filtering is paused or nothing
  is ticked. The larger 0.1.x cache (up to 10,000 accounts, with or without
  a location) is cleared the first time 0.2.0 runs.
- Page messages are checked for origin and shape, and an extension update
  no longer leaves old tabs half-working.

## 0.1.2 - 2026-09-24

- Focus mode checkout moved from ExtensionPay to a Stripe Payment Link.

## 0.1.1 - 2026-09-03

- Focus mode ("Only show") checkout through ExtensionPay (Stripe).
- Reads the 2026 location fields in X's data, so country filters and Only
  show work on the current feed.

## 0.1.0 - 2026-08-31

- First release as X Country Block: filter posts on x.com and twitter.com by
  country, region and language, from data X already loaded. Chrome and
  Firefox builds.
