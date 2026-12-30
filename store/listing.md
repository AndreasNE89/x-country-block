# Tamis store listings

Copy for the Chrome Web Store, Firefox Add-ons (AMO) and Microsoft Edge
Add-ons. Tamis was previously called X Country Block; the store item IDs,
the AMO slug `x-country-block` and the privacy-policy URL stay the same.

The package names below carry the release version. `npm run check-version`
fails until they match `package.json`, so update them with every bump.

Voice: plain and factual. Filter, focus, highlight, pause, show only. Never
"block", "ban", "foreign", "clean" or "sanitize". Demo examples stay
neutral (Japanese + Portuguese, Norway + Norwegian, Europe); never a single
targeted country.

---

## Shared text

### Name (from the manifest)

Chrome Web Store and Edge (`manifest.json`):

```
Tamis: Hide Posts by Country, Location & Language for X (Twitter)
```

65 characters (CWS limit 75). Since 0.3.1, from `store/LISTING-2026-12.md`.

Firefox Add-ons (`manifest.firefox.json`):

```
Tamis: Hide Posts by Country for X (Twitter)
```

44 characters (AMO limit 45). The CWS name does not fit on AMO.

### Summary (from the manifest; CWS and Edge short description)

```
Filter X (Twitter) by account location, country, region or language. Hide or highlight matching tweets, or show only your picks.
```

128 characters (limit 132). The same in both manifests.

### Long description (CWS detailed description, Edge description, AMO description)

```
Tamis filters your X feed by place and language, so you see more of the posts you want.

Tick countries, regions or languages in the popup. Matching posts on x.com and twitter.com are hidden, or highlighted if you would rather look first. Changes apply straight away, with no reload.

FREE
• Hide posts in languages you don't read, or from places you pick.
• Highlight instead of hide: matches get an outline and a short line saying why they matched, with a one-tap "Always show" for that account.
• 250 countries and territories, 20 regions (Europe, South Asia, Latin America & Caribbean and more) and the 69 languages X detects, with search.
• The toolbar badge shows how many posts on the page are currently filtered.
• Works on the home timeline, search, profiles and notifications. In Hide mode, reposts and quotes of a match are hidden too.
• Pause filtering with one switch. Your picks are kept.
• Always show the accounts you choose, whatever they match. Your own posts are never hidden.

PRO: FOCUS MODE ($5.99 once, 7-day free trial)
• Only show: keep what comes from the places and languages you tick, and set the rest aside. Useful for local news, match day, or reading only in your own languages.
• One-time payment through Stripe. No subscription and no Tamis account.
• Hide and Highlight stay free.

HOW IT DECIDES
Tamis only uses information already loaded on the page: the post's language tag, the account's language, the "Account based in" or "Connected via" line from X's About this account, the profile location, and a post's place tag. Ticking a region covers every country in it. In Hide mode a post with no location signal stays visible; in Focus mode it is set aside.
Location labels can be wrong, for example for people who use a VPN or travel. Tamis passes them on as they are.

PRIVATE BY DESIGN
• Runs in your browser with no analytics and no account. When country or region filters are active, Tamis also makes rate-limited checks against X's own About-this-account endpoint from your tab for accounts without a cached country signal (cached locally for 30 days). The only Tamis server checks Focus mode purchases when you buy or restore.
• Your picks, your Focus mode status and a cache of account locations you have already been shown stay on this device. Uninstalling removes them.
• No flags or labels next to anyone's name. Highlight mode adds a short note inside matched posts, shown only to you, saying why they matched.

Tamis was previously called X Country Block. Not affiliated with or endorsed by X Corp.
```

### Privacy policy URL (all three stores)

```
https://andreasne89.github.io/x-country-block/privacy.html
```

Served by GitHub Pages from the site repo `AndreasNE89/AndreasNE89.github.io`,
file `x-country-block/privacy.html` (this repo has Pages turned off).
`docs/privacy.html` here is the source: copy it there whenever it changes,
and before submitting a release whose disclosures changed. Keep the path: it
is also the Stripe success page (redirect
`https://andreasne89.github.io/x-country-block/privacy.html?session_id={CHECKOUT_SESSION_ID}`)
where Tamis picks up the purchase code to verify.

### Support

- Email: hakka_kanon@live.no
- Website / homepage: https://github.com/AndreasNE89/x-country-block

---

## Chrome Web Store

Dashboard: item `gbealimmmdpllngehcjmgaifdmodijhm`.

### Package

`release/x-country-block-0.6.0-chrome.zip`, built by `npm run build:prod`.
`manifest.json` is at the zip root.

### Store listing tab

| Field | Value |
|-------|-------|
| Title | From the manifest (see Shared text) |
| Summary | From the manifest (see Shared text) |
| Description | Long description (see Shared text) |
| Category | Social Networking |
| Language | English |
| Store icon | `store/cws-icon-128.png` (96 px artwork, 16 px transparent padding) |
| Screenshots | The five 1280x800 images, in order (see "Screenshots" below). Remove the old screenshot. |
| Small promo tile | `store/promo-440x280.png` |
| Marquee promo tile | `store/marquee-1400x560.png` |
| Official URL | None |
| Homepage URL | https://github.com/AndreasNE89/x-country-block |

### Privacy practices tab

Replace every existing field with the text below.

**Single purpose**

```
Filter posts on x.com and twitter.com by the countries, regions and languages the user picks: hide them, highlight them, or show only them.
```

**Permission justification: storage**

```
Saves the user's picks (countries, regions, languages), the filter mode, the highlight and pause settings, the accounts the user chooses to always show, Focus mode purchase and trial status (including the Stripe purchase code and a random install ID used for the purchase check), and on-device counters for a one-time "rate this extension" card (install date, number of days the filter acted, whether the card was answered). Also keeps a local cache of public profile data (handle, profile location, "Account based in" or "Connected via", language) for accounts whose posts were already shown, so matching keeps working while scrolling. Everything stays in chrome.storage.local on the device. Only the purchase code and the random install ID are ever sent, to the developer's purchase-check service, when the user buys or restores Focus mode.
```

**Permission justification: host permissions**

```
x.com and twitter.com: the extension's only job is to filter posts on these sites. Its scripts read the posts and profile data X loads into the page, and when country or region filtering is active while signed in, make strictly rate-limited requests directly to x.com's AboutAccountQuery GraphQL endpoint for visible accounts lacking a cached "Account based in" signal (cached locally for 30 days, backing off on 429). It compares these with the user's picks and hides or outlines matching posts. No browsing or profile data is ever sent to Tamis or any third party.

andreasne89.github.io/x-country-block/privacy.html: a small script runs only on this one page, which is the developer's privacy policy and also the page Stripe returns buyers to after a Focus mode purchase. When the page is opened with a Stripe Checkout Session ID in its address, the script shows that purchase code to the buyer and passes it to the extension's background script, which confirms it with the developer's purchase-check service (tamis-verify.andreas-nelvik-engebretsen.workers.dev) before unlocking Focus mode on this device. It reads nothing else and runs on no other page. The purchase-check service needs no host permission: it answers with CORS headers for extension origins.
```

**Are you using remote code?**

No, I am not using remote code.

```
All JavaScript ships inside the package. The extension loads no remote scripts and uses no eval. Its only network request is a JSON POST to the developer's purchase-check service (tamis-verify.andreas-nelvik-engebretsen.workers.dev) when the user buys or restores Focus mode; the answer is a status word, never code. Focus mode checkout is a Stripe Payment Link opened in a normal browser tab.
```

**Data usage**

Tick only **Website content**, and describe it as:

```
The extension reads the content of x.com and twitter.com pages (posts, their language and place tags, and the public profile fields X shows for their authors) to decide which posts to hide or highlight. This processing happens only on the user's device. A cache of public profile fields is kept in local extension storage to speed up matching; it is never transmitted, sold or shared.
```

Also tick **Financial and payment information**, and describe it as:

```
Only when the user buys or restores Focus mode: the Stripe Checkout Session ID (a purchase code, not card or account details) and a random install ID are sent to the developer's purchase-check service at tamis-verify.andreas-nelvik-engebretsen.workers.dev, which asks Stripe whether that checkout was paid and records the install ID on the purchase so one purchase unlocks at most 3 devices. No name, email, browsing data or picks are sent. The service keeps no logs and stores no IP addresses.
```

Leave every other data category unticked. Payment happens on Stripe's own
page, not in the extension; the privacy policy covers what Stripe collects.

Tick all three certifications:

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL**: see Shared text.

---

## Firefox Add-ons (AMO)

Listing: https://addons.mozilla.org/firefox/addon/x-country-block/ (the
slug stays).

### Files

- Add-on: `release/x-country-block-0.6.0-firefox.zip`, built by
  `npm run build:firefox:prod`.
- Source code: `release/x-country-block-0.6.0-source.zip`, built by
  `npm run source:zip`. Rebuild steps are in `BUILD.md`.

### Listing fields

| Field | Value |
|-------|-------|
| Name | From the manifest (44 of 45 characters) |
| Summary | See below (232 of 250 characters) |
| Description | Long description (see Shared text) |
| Categories | Social & Communication |
| This add-on requires payment | Yes (Focus mode, $5.99 one-time; Hide and Highlight are free) |
| Icon | From the package (`icons/icon64.png` / `icon128.png`) |
| Screenshots | The same five 1280x800 images as the Chrome Web Store, in the same order (see "Screenshots" below) |
| Support email | hakka_kanon@live.no |
| Homepage | https://github.com/AndreasNE89/x-country-block |
| Privacy policy | Link to the URL in Shared text |

**Summary**

```
Filter posts on X by country, region, or post language, using X's "Account based in" label and language tags. Hide or highlight matches for free. Focus mode (show only your picks) is a $5.99 one-time upgrade with a 7-day free trial.
```

**Data collection**: the manifest declares
`data_collection_permissions` with `required: ["none"]` and
`optional: ["financialAndPaymentInfo"]`. Only the Focus mode purchase check
leaves the device (the Checkout Session ID and a random install ID), and on
Firefox only after the user grants that optional permission from the popup's
"Confirm your purchase" or Restore button; see the reviewer notes.

**Notes to reviewer**

```
Tamis (formerly X Country Block) filters posts on x.com by country, region and language. When country or region filtering is active while signed in, the MAIN-world hook also makes strictly rate-limited, sequential requests directly to x.com's AboutAccountQuery endpoint (using the active session cookies and headers observed from X's own GraphQL traffic, backing off on 429, cached locally for 30 days) for visible authors without a cached "Account based in" signal. The only non-X network request is the Focus mode purchase check described below.

Build: see BUILD.md in the source archive (npm ci, then npm run build:firefox:prod). With Node.js 22.23.2, the version in BUILD.md, the zip rebuilds byte-for-byte. With another Node.js version the extracted files are identical, but the compressed bytes can differ (see BUILD.md step 5).

Focus mode is a one-time Stripe payment. After checkout Stripe redirects to https://andreasne89.github.io/x-country-block/privacy.html?session_id={CHECKOUT_SESSION_ID}. The paid-page.js content script passes that Checkout Session ID to the background script, which POSTs it with a random install ID to https://tamis-verify.andreas-nelvik-engebretsen.workers.dev/verify (source in worker/ of the repo). Focus mode unlocks only when that service, after checking the session with Stripe, answers "paid". No host permission is used for it; the service sends CORS headers for extension origins. The popup's "Already bought? Restore Focus mode" sends a pasted session ID through the same check. Firefox data consent: the manifest declares required ["none"] and optional ["financialAndPaymentInfo"]. Until that permission is granted nothing is sent: the background script only stores the session ID and the popup shows "Confirm your purchase", which calls browser.permissions.request({ data_collection: ["financialAndPaymentInfo"] }) from the click (Restore does the same). If it is already granted (permissions.contains) there is no prompt; if it is declined, the popup explains that Focus mode can't be confirmed without sending the purchase code. To test Focus mode without paying, start the free 7-day trial from the popup.

Feedback: after a week and 5 days on which the filter acted, the popup shows a one-time card with "Rate it" (opens this store's review page) and "Something's off?" (opens https://ext-feedback.andreas-nelvik-engebretsen.workers.dev/feedback in a new tab). The uninstall URL is https://ext-feedback.andreas-nelvik-engebretsen.workers.dev/bye. Since 0.3.2 the card also needs the popup to open on an x.com tab where Tamis has filtered something, and after a confirmed payment the paid-page.js content script adds the same pair of links ("Rate it" and "Something's off?", always together) under the unlock note on the thank-you page; either link only marks the card done in local storage. Both URLs carry only the extension name, version and UI language; the counters behind the card stay in local storage and are never sent.
```

**Release notes** (the version's "What's new" field)

```
Tamis Pro expansion ($5.99 one-time, 7-day free trial — Hide and Highlight stay free):

• Auto-exempt followed accounts (Pro): keep posts from accounts you follow visible using passive in-memory GraphQL signals (never saved to disk), also reducing About-this-account lookups.
• Per-surface & quote/repost rules (Pro): choose which X feeds to filter (Home, Replies, Search, Notifications, Profiles) and toggle Hide-mode quote and repost filtering.
• Click-to-Peek on Focus mode rows: click any collapsed Focus row to peek at the post, tap "Always show @handle", or collapse it again.
• Saved filter presets, Place + Language (AND) matching, and local JSON backup (Pro): keep separate Hide and Focus profiles and transfer settings across devices with zero accounts.
```

---

## Microsoft Edge Add-ons

New listing. Upload the Chrome package: `release/x-country-block-0.6.0-chrome.zip`.

| Field | Value |
|-------|-------|
| Name, short description | From the manifest |
| Description | Long description (see Shared text), 250 to 10,000 characters |
| Category | Social |
| Extension logo | `store/edge-logo-300.png` |
| Small promo tile | `store/promo-440x280.png` |
| Large promo tile | `store/marquee-1400x560.png` |
| Screenshots | The same five 1280x800 images, in the same order (see "Screenshots" below) |
| Privacy policy URL | See Shared text |
| Website | https://github.com/AndreasNE89/x-country-block |
| Support contact | hakka_kanon@live.no |

**Search terms** (7 terms, 16 words, each at most 30 characters)

```
country filter
language filter
account based in
region filter
hide posts
x feed filter
twitter filter
```

---

## Screenshots

The same five 1280x800 images go to all three stores, in this order. All
five are made by `node scripts/store-screenshots.mjs` in one layout;
screenshot 2 also needs the owner's capture of x.com. Make sure all five
files exist and are current before editing any listing.

| # | File | Right-hand side |
|---|------|-----------------|
| 1 | `store/screenshots/screenshot-1-languages-1280x800.png` | Popup, generated |
| 2 | `store/screenshots/screenshot-2-highlight-1280x800.png` | Owner capture, `store/screenshots/highlight-capture.png` |
| 3 | `store/screenshots/screenshot-3-focus-1280x800.png` | Popup, generated |
| 4 | `store/screenshots/screenshot-4-regions-1280x800.png` | Popup, generated |
| 5 | `store/screenshots/screenshot-5-privacy-1280x800.png` | Popup, generated |

How to capture screenshot 2, and what each shot shows, is in
`store/screenshots/README.md`.

---

## Brand assets

| File | Size | Use |
|------|------|-----|
| `store/cws-icon-128.png` | 128x128 | CWS store icon |
| `store/edge-logo-300.png` | 300x300 | Edge logo |
| `store/promo-440x280.png` | 440x280 | CWS small promo tile, Edge small tile |
| `store/marquee-1400x560.png` | 1400x560 | CWS marquee, Edge large tile |
| `store/github-social-1280x640.png` | 1280x640 | GitHub repository social preview |
| `store/lockup.png`, `store/lockup-dark.png` | 1280 wide | README, press |

All are generated by `node scripts/render-brand.mjs` from `brand/`. The
screenshots are listed under "Screenshots" above.
