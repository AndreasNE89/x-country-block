<picture>
  <source media="(prefers-color-scheme: dark)" srcset="store/lockup-dark.png" />
  <img alt="Tamis: country and language filter for X" src="store/lockup.png" width="420" />
</picture>

# Tamis: country & language filter for X

Tamis (formerly X Country Block) is a browser extension for Chrome, Edge
and Firefox that filters posts on x.com and twitter.com by the author's
country or region, or by the post's language. Matching posts are hidden,
or highlighted if you want to look first.

- [Chrome Web Store](https://chromewebstore.google.com/detail/gbealimmmdpllngehcjmgaifdmodijhm)
- [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/x-country-block/)
- [Privacy policy](https://andreasne89.github.io/x-country-block/privacy.html)

## What it does

Open the popup and tick countries, regions or languages. Changes apply
straight away, with no reload.

- **Hide** matching posts, or **highlight** them: an outline plus a short
  note inside the post that says why it matched, with a one-tap "Always
  show @handle". In Hide mode, reposts and quotes of a match are hidden
  too.
- 250 countries and territories, 20 regions and the 69 languages X
  detects, with search. A region covers every country in it.
- The toolbar badge shows how many posts on the page are filtered.
- Pause filtering with one switch; your picks are kept. Accounts you add
  to "Always show these accounts" are never hidden or highlighted.
- Works on the home timeline, search, profiles and notifications.
- **1-Click Starter Packs (Free)**: when nothing is ticked yet, apply
  "Keep only my language" (Hide mode) or "Preview with Highlight" in one tap,
  with 1-click Undo.
- **Tamis Pro** ($5.99 once, 7-day free trial, up to 3 devices):
  - **Focus mode (Only show)**: show only posts from the places and languages
    you tick and fold the rest to a clickable one-line "Tamis · Not in your
    Focus picks" row (click to peek or tap "Always show @handle").
  - **Auto-exempt following & Filter rules**: automatically keep posts from
    accounts you follow (read in memory on open X tabs only — never persisted
    to disk), choose which X feeds to filter (`Home`, `Replies`, `Search`,
    `Notifications`, `Profiles`), and toggle Hide-mode quote-tweet and repost
    filtering.
  - **VPN / inaccurate-location & bio-vs-X mismatch rules**: filter posts
    where X flags the author's country as possibly inaccurate (VPN/travel) or
    where bio location and X's "Account based in" resolve to different
    countries — works standalone even with zero country or language picks.
  - **Saved presets, Place + Language (AND) & Local JSON backup**: save
    separate Hide and Focus profiles for one-tap switching, require both a
    picked place and a picked language on the same post, and export/import
    settings locally as JSON.
  - Payment is a Stripe Payment Link; there is no Tamis account. Hide and
    Highlight modes stay free forever.

## How it decides

Tamis reads the posts and profiles X loads into your tab, and when
country or region filtering is active while signed in, makes rate-limited
requests directly from your tab to X's own About-this-account GraphQL
endpoint (`AboutAccountQuery`) for visible accounts that lack a cached
country signal (cached locally for 30 days, with automatic backoff on
rate limits).

- The post's language tag and the account's language.
- The "Account based in" or "Connected via" line from X's About this
  account. When X sends it, it wins.
- The profile location (`legacy.location`, or `location.location` in the
  2026 data), which fills the gap on the timeline: "Boston, MA" means the
  United States, not Morocco. Vanity text such as "Mar-a-Lago" does not
  invent a country.
- A post's place tag, and region words.

In Hide mode a post with no location signal stays visible. In Focus mode
only proven matches stay and everything else is set aside, including
posts with no signal; with nothing ticked, everything shows. A quote from
a ticked place does not keep a parent post from elsewhere.

X's location labels can be wrong, for example for people who use a VPN or
travel. Tamis passes them on as they are. It adds no flags or labels next
to anyone's name; Highlight mode adds a note inside matched posts, shown
only to you, saying why they matched.

## Privacy

Everything runs in your browser. Tamis has no analytics; its only server
checks a Focus mode purchase (worker/) when you buy or restore.
Your picks, filter rules, saved presets, Tamis Pro status and a cache of
public profile data for accounts already shown stay in `chrome.storage.local`
on your device, and uninstalling removes them. Following state (used only when
"Always show accounts I follow" is enabled) is read in memory on open X tabs
and is never saved to disk or written to the 30-day profile cache. Local JSON
export/import stays on your device. The cache keeps only accounts with a
location or location-accuracy signal, at most 5,000, each for 30 days; it is
trimmed every time you open X in a normal window, even while filtering is
paused, and the larger cache from 0.1.x is cleared on the first run. Private
windows add nothing to it.
See the [privacy policy](docs/privacy.html).

## Develop

Requires Node.js 22.

```bash
npm ci
npm test              # version check, then unit tests
npm run typecheck     # tsc --noEmit
npm run build         # development build of dist/ (Chrome, Edge)
npm run build:firefox # development build of dist-firefox/
```

Development builds are unminified and show a **Test unlock** button for
Focus mode. Never upload them.

### Load unpacked

- Chrome or Edge: `chrome://extensions`, turn on Developer mode, **Load
  unpacked**, select `dist/`.
- Firefox 140 or newer: `about:debugging#/runtime/this-firefox`, **Load
  Temporary Add-on**, select `dist-firefox/manifest.json`.

### Release packages

| Command | Output | Upload to |
|---------|--------|-----------|
| `npm run build:prod` | `release/x-country-block-0.7.0-chrome.zip` | Chrome Web Store, Edge Add-ons |
| `npm run build:firefox:prod` | `release/x-country-block-0.7.0-firefox.zip` | Firefox Add-ons |
| `npm run source:zip` | `release/x-country-block-0.7.0-source.zip` | Firefox Add-ons (source code) |

Mozilla reviewers: [BUILD.md](BUILD.md) explains how to rebuild the Firefox
package from the source archive.

To release a new version, update `package.json` and `package-lock.json`
(`npm version <x.y.z> --no-git-tag-version`), both manifests, the zip names
in this README, BUILD.md and `store/listing.md`, and add a CHANGELOG
heading. `npm run check-version` fails until they all agree, and so do the
tests and builds.

### Brand and store assets

`brand/` holds the logo masters and `store/` the store art and copy
(`store/listing.md`). `node scripts/render-brand.mjs` regenerates
`brand/`, `icons/` and `store/` images with headless Chrome; see
[brand/README.md](brand/README.md). `node scripts/store-screenshots.mjs`
renders the five store screenshots into `store/screenshots/`: 1, 3, 4 and
5 from the production popup, 2 from your capture of x.com.

Before updating the store listings, capture screenshot 2 on x.com and run
`node scripts/store-screenshots.mjs`, as described in
[store/screenshots/README.md](store/screenshots/README.md). All five
screenshots listed in `store/listing.md` must exist first.

## Layout

| Path | Purpose |
|------|---------|
| `src/hook/` | Runs in the page on x.com and reads the GraphQL responses X already receives |
| `src/content/` | Matches posts, hides or highlights them, reports the badge count |
| `src/background/` | Toolbar badge and the Focus mode unlock |
| `src/popup/` | Popup UI |
| `src/shared/` | Matching, settings, parsing, country, region and language data |
| `docs/privacy.html` | Privacy policy and Stripe success page. Source only: publish by copying it to `x-country-block/privacy.html` in `AndreasNE89/AndreasNE89.github.io` |
| `scripts/` | Build, packaging, version check, brand art and store screenshots |
| `test/`, `scripts/test/` | Unit tests (vitest) |

Tamis is not affiliated with or endorsed by X Corp.
