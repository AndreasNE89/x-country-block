# Tamis store listings, December 2026 (search-focused draft)

A new listing package for the Chrome Web Store, Firefox Add-ons (AMO) and
Microsoft Edge Add-ons. It is meant to make Tamis show up in store search.
`store/listing.md` stays the source for the privacy-practices fields,
reviewer notes, screenshots and brand assets. This file only replaces the
name, summary, description, category, tags and search terms.

Status: draft, written 1 Dec 2026. Nothing has been pasted yet.

Shipped in the package (0.3.1, built 1 Dec 2026, not uploaded yet):

- Section 1 Name and Summary are the `manifest.json` `name` and
  `description`. The Chrome zip is also the Edge zip, so section 3 Name
  and Short description ship with it (the 65-character name, not the
  45-character fallback).
- Section 2 Name is the `manifest.firefox.json` `name`. The Firefox
  manifest `description` is the section 1 Summary (prerequisite 2). The
  section 2 AMO Summary (240 characters) is a Developer Hub field and is
  not in the package.
- Not shipped: section 4 translations and prerequisite 3 (`_locales/`,
  `__MSG_` keys). They wait for native review and a later release.
- Dashboard-only, still to paste: every Description, Category, AMO tags
  and summary, and the Edge search terms.

Why now, from the market check of 1 Dec 2026:

- Tamis has 10 Chrome users and ranks #80 for "country". It has 4 daily
  users on Firefox.
- The title has no "Twitter", "hide" or "location". The leading titles do.
- The live AMO listing still reads "X Country Block" with the summary
  "Block posts on X from countries, regions, and languages you choose."
  (AMO API, 1 Dec 2026). The rebrand never reached AMO. It has no tags.
- Not on Edge yet. English only, while a competitor with 1,000 users ships
  17 languages.

Rules this copy follows:

- The repo voice from `store/listing.md`: filter, focus, highlight, pause,
  show only. Never "block", "ban", "foreign", "clean" or "sanitize".
  "Hide" is allowed because the shipped popup and the current description
  already use it.
- X/Twitter appears only as "for X (Twitter)" or "on X (formerly
  Twitter)", together with the existing "Not affiliated with or endorsed by
  X Corp." line.
- No competitor names, no "best", "#1" or "official", no keyword lists and
  no review incentives.
- Every feature claim was checked against the 0.3.0 source:
  - 250 countries in `src/shared/countries.ts`.
  - 20 regions in `src/shared/regions.ts`.
  - 69 X language codes in `src/shared/languages.ts`.
  - Own posts skipped in `src/shared/hide-dom.ts`.
  - $5.99 and the 7-day trial in `src/shared/license.ts`.
  - Home, search, profiles and notifications in `hide-dom.ts`.
- Privacy lines are taken word for word from the summary at the top of
  `docs/privacy.html`, effective 28 Nov 2026. The "up to 3 devices" line
  comes from the same policy.
- Not claimed, because it is not shipped: skipping accounts you follow
  automatically, any "maintained / updated within days" promise, and a
  localized interface. The popup is English only and there is no
  `_locales/`.

Character counts are Unicode characters, counted with Node
(`[...text].length`). Each count is for the text inside its code block,
without a trailing newline.

---

## 1. Chrome Web Store

Item `gbealimmmdpllngehcjmgaifdmodijhm`.

> **Important:** on the Chrome Web Store, the title and summary are read
> from the package. They come from the `name` and `description` fields in
> `manifest.json` and cannot be edited in the dashboard. To use the name
> and summary below, change the manifest and upload a new version. Edge
> reads the same zip, so it changes too. This file does not touch the
> manifest. See the paste checklist.

### Name (manifest `name`, limit 75)

```
Tamis: Hide Posts by Country, Location & Language for X (Twitter)
```

65 characters.

### Summary (manifest `description`, limit 132)

```
Filter X (Twitter) by account location, country, region or language. Hide or highlight matching tweets, or show only your picks.
```

128 characters. "Show only your picks" is Focus mode, the paid feature with a 7-day free
trial. The current summary says the same.

### Description (dashboard "Description" field)

```
Tamis filters your feed on X (formerly Twitter) by where accounts are based and which language they post in. Hide tweets from the countries, regions or languages you pick, highlight them so you can look first, or show only your picks.

Tick countries, regions or languages in the popup. Tamis checks each post against the "Account based in" line from X's About this account, the profile location and the post's language tag. Matching posts on x.com and twitter.com are hidden or highlighted straight away, with no reload.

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
• One-time payment through Stripe. No subscription and no Tamis account. One purchase unlocks up to 3 devices.
• Hide and Highlight stay free.

HOW IT DECIDES
Tamis only uses information already loaded on the page: the post's language tag, the account's language, the "Account based in" or "Connected via" line from X's About this account, the profile location, and a post's place tag. Ticking a region covers every country in it. In Hide mode a post with no location signal stays visible; in Focus mode it is set aside.
Location labels can be wrong, for example for people who use a VPN or travel. Tamis passes them on as they are.

PRIVATE BY DESIGN
• Tamis runs in your browser, with no analytics and no account. Its only server checks Focus mode purchases, and only when you buy or restore.
• The optional feedback page and uninstall survey receive only what you choose to send, plus the extension name, version and language. No identifiers.
• When country or region filtering is active, Tamis also makes rate-limited requests directly from your tab to X's own About-this-account endpoint for visible accounts without a cached country signal (cached locally for 30 days). Nothing is sent to Tamis or third parties.
• Everything it stores stays on your device and is removed when you uninstall it.
• No flags or labels next to anyone's name. Highlight mode adds a short note inside matched posts, shown only to you, saying why they matched.

Tamis was previously called X Country Block. Not affiliated with or endorsed by X Corp.
```

2,794 characters.

### Category

**Social Networking**, unchanged.

Tamis only works on one social site. People who browse for X tools look in
this category, and that is where the leading competitor sits. "Functionality
& UI" would also be accurate, but it holds general browser tweaks, not tools
for one site.

### Search terms this copy targets (for your information only; do not paste anywhere)

CWS has no keyword field. Search matches the title first, then the summary,
then the description. Each term below appears there as normal words in a
sentence, never as a list:

| Search term | Where it appears |
|---|---|
| hide tweets by country / hide posts by country | title ("Hide Posts by Country"), description ("Hide tweets from the countries") |
| twitter country filter / x country filter | title ("Country", "X (Twitter)"), summary ("Filter X (Twitter) ... country") |
| x location filter / twitter location | title ("Location"), summary ("account location") |
| language filter twitter / hide posts by language | title ("Language"), summary, description |
| account based in | description, twice |
| region filter | summary, description ("20 regions") |
| highlight tweets | summary, description |
| x country block (old name) | description, last line |

---

## 2. Firefox Add-ons (AMO)

Listing: https://addons.mozilla.org/firefox/addon/x-country-block/ (the
slug stays). On AMO, the name, summary, description, categories and tags
are all edited in the Developer Hub, under Edit Product Page.

### Name (limit 45 in every locale)

```
Tamis: Hide Posts by Country for X (Twitter)
```

44 characters. The CWS name does not fit in 45, so "Location & Language"
moves into the summary and the tags.

### Summary (limit 250)

```
Filter X (Twitter) by account location, country, region or post language, using X’s “Account based in” label. Hide or highlight matching tweets for free. Focus mode (show only your picks) is a $5.99 one-time upgrade with a 7-day free trial.
```

240 characters.

### Description

This is the CWS description plus one Firefox line in the privacy section,
taken from the policy's Firefox paragraph.

```
Tamis filters your feed on X (formerly Twitter) by where accounts are based and which language they post in. Hide tweets from the countries, regions or languages you pick, highlight them so you can look first, or show only your picks.

Tick countries, regions or languages in the popup. Tamis checks each post against the "Account based in" line from X's About this account, the profile location and the post's language tag. Matching posts on x.com and twitter.com are hidden or highlighted straight away, with no reload.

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
• One-time payment through Stripe. No subscription and no Tamis account. One purchase unlocks up to 3 devices.
• Hide and Highlight stay free.

HOW IT DECIDES
Tamis only uses information already loaded on the page: the post's language tag, the account's language, the "Account based in" or "Connected via" line from X's About this account, the profile location, and a post's place tag. Ticking a region covers every country in it. In Hide mode a post with no location signal stays visible; in Focus mode it is set aside.
Location labels can be wrong, for example for people who use a VPN or travel. Tamis passes them on as they are.

PRIVATE BY DESIGN
• Tamis runs in your browser, with no analytics and no account. Its only server checks Focus mode purchases, and only when you buy or restore.
• The optional feedback page and uninstall survey receive only what you choose to send, plus the extension name, version and language. No identifiers.
• When country or region filtering is active, Tamis also makes rate-limited requests directly from your tab to X's own About-this-account endpoint for visible accounts without a cached country signal (cached locally for 30 days). Nothing is sent to Tamis or third parties.
• Everything it stores stays on your device and is removed when you uninstall it.
• In Firefox, the purchase code is only sent after you allow it in the popup.
• No flags or labels next to anyone's name. Highlight mode adds a short note inside matched posts, shown only to you, saying why they matched.

Tamis was previously called X Country Block. Not affiliated with or endorsed by X Corp.
```

2,872 characters.

### Categories

- **Social & Communication** (keep).
- **Feeds, News & Blogging**: Tamis filters a news feed.
- Remove **Privacy & Security**. The live listing has it, but Tamis
  doesn't protect privacy or security, and that category is crowded with
  real blockers.

If the form allows only one category, keep Social & Communication.

### Tags

AMO tags come from a fixed list, checked against `/api/v5/addons/tags/` on
1 Dec 2026. Only two of them honestly describe Tamis:

```
twitter
social media
```

There is one optional third tag, `content blocker`. It is accurate in
function, since Tamis hides content, and people do search for "block".
But the tag name shows on the listing and uses a word the brand voice
avoids. Add it only if you accept that.

Do not add `translate`, because Tamis filters by language and does not
translate. Do not add `privacy`, because privacy is not what the extension
does.

---

## 3. Microsoft Edge Add-ons

New listing. Upload the same Chrome zip. Per Microsoft's Partner Center
docs (updated 23 Nov 2026), **Extension name** and **Short description**
are read-only and come from the manifest `name` and `description`. So Edge
shows the CWS name and summary from section 1 once the manifest is
updated. With today's 0.3.0 zip it shows the current name and summary.

### Name (from the manifest)

```
Tamis: Hide Posts by Country, Location & Language for X (Twitter)
```

65 characters. Microsoft's docs give no length limit for the name.
**Unsure:** if Partner Center rejects it, use this ≤45 variant in the
manifest instead. It is the same as the AMO name:

```
Tamis: Hide Posts by Country for X (Twitter)
```

44 characters.

### Short description (from the manifest)

```
Filter X (Twitter) by account location, country, region or language. Hide or highlight matching tweets, or show only your picks.
```

128 characters.

### Description (250 to 10,000 characters)

Use the **CWS description** from section 1 (2,794 characters) unchanged.

### Category

**Social**.

### Search terms (max 7 terms, 21 words in total, 30 characters each)

```
twitter country filter
hide tweets by country
x location filter
account based in
language filter
region filter
twitter feed filter
```

7 terms, 20 words. The longest term, "twitter country filter", has 22
characters. These replace the terms in `store/listing.md`: "country
filter", "hide posts" and "x feed filter" become more specific phrases
that people are likely to type.

---

## 4. Translations (name and summary)

**Every block in this section needs native review.**

- **Repo translations reused:** none. The repo has no `_locales/`, the
  popup is English only, and `store/listing.md` has no translated copy.
  Everything below is new.
- **Full descriptions:** not translated, because the repo ships no UI or
  listing translations. Each translated listing falls back to the English
  description.
- **Language choice:** the market report doesn't say which languages
  competitors win in. It only says a competitor ships 17 languages. These
  six are my guess at the largest non-English X audiences that would use a
  place or language filter: Japanese, Spanish, Brazilian Portuguese,
  French, German and Turkish.
- **Voice in every language:**
  - "Hide" words only: 非表示, ocultar, masquer, ausblenden, gizlemek.
  - Never the local word for "block": ブロック, bloquear, bloquer,
    blockieren, engellemek.
  - X is named as in local usage: "X（旧Twitter）" in Japanese, "X (Twitter)"
    elsewhere.
- **Where each block goes:**
  - **CWS/Edge name** goes in `_locales/<lang>/messages.json`. Limit 75.
  - **CWS/Edge summary** goes there too. Limit 132.
  - **AMO name** is set per locale in the Developer Hub. Limit 45.
  - **AMO summary:** use the CWS/Edge summary of the same language. All
    are well under 250.

### Japanese (ja), needs native review

```
Tamis: 国・地域・言語でポストを非表示 – X（旧Twitter）用
```

CWS/Edge name, 37 characters.

```
X（旧Twitter）をアカウントの所在地・国・地域・言語でフィルター。該当するポストを非表示またはハイライト、または選んだものだけを表示します。
```

Summary, 73 characters.

```
Tamis: 国・言語でポストを非表示（X用）
```

AMO name, 23 characters.

### Spanish (es), needs native review

```
Tamis: Ocultar publicaciones por país, ubicación e idioma en X (Twitter)
```

CWS/Edge name, 72 characters.

```
Filtra X (Twitter) por ubicación de la cuenta, país, región o idioma. Oculta o resalta publicaciones, o muestra solo lo que elijas.
```

Summary, 131 characters.

```
Tamis: Filtro de país e idioma para X
```

AMO name, 37 characters.

### Portuguese, Brazil (pt_BR), needs native review

```
Tamis: Ocultar posts por país, localização e idioma no X (Twitter)
```

CWS/Edge name, 66 characters.

```
Filtre o X (Twitter) por localização da conta, país, região ou idioma. Oculte ou destaque posts, ou mostre só o que você escolher.
```

Summary, 130 characters.

```
Tamis: Filtro de país e idioma para o X
```

AMO name, 39 characters.

### French (fr), needs native review

```
Tamis : masquer des posts par pays, lieu et langue sur X (Twitter)
```

CWS/Edge name, 66 characters.

```
Filtrez X (Twitter) par lieu du compte, pays, région ou langue. Masquez ou surlignez les posts, ou n’affichez que vos choix.
```

Summary, 124 characters.

```
Tamis : filtre par pays et langue pour X
```

AMO name, 40 characters.

### German (de), needs native review

```
Tamis: Posts nach Land, Standort & Sprache ausblenden für X (Twitter)
```

CWS/Edge name, 69 characters.

```
Filtere X (Twitter) nach Kontostandort, Land, Region oder Sprache. Posts ausblenden, hervorheben oder nur deine Auswahl zeigen.
```

Summary, 127 characters.

```
Tamis: Länder- & Sprachfilter für X
```

AMO name, 35 characters.

### Turkish (tr), needs native review

```
Tamis: X (Twitter) için ülke, konum ve dile göre gönderi gizleme
```

CWS/Edge name, 64 characters.

```
X’i (Twitter) konum, ülke, bölge veya dile göre filtreleyin. Gönderileri gizleyin, vurgulayın veya yalnızca seçtiklerinizi görün.
```

Summary, 129 characters.

```
Tamis: X için ülke ve dil filtresi
```

AMO name, 34 characters.

---

## 5. What changed vs the current listing, and why

| Field | Current | New | Why |
|---|---|---|---|
| CWS/Edge name | Tamis: Country & Language Filter for X (38) | Tamis: Hide Posts by Country, Location & Language for X (Twitter) (65) | The title is the strongest search signal. It was missing "Twitter", "hide" and "location", which the leading titles carry. Tamis ranks #80 for "country". It is still one readable phrase, not a keyword list. |
| CWS/Edge summary | Filter your X feed by country, region, or post language via X's "Account based in" label… (131) | Filter X (Twitter) by account location, country, region or language… tweets… (128) | Adds "Twitter", "location" and "tweets". The "Account based in" phrase moves to the description, where it appears twice. |
| Description, opening | "Tamis filters your X feed by place and language…" | "…your feed on X (formerly Twitter) by where accounts are based…" plus a sentence that names "Account based in", profile location and language tag | The first lines show in search previews and carry the most weight. "Formerly Twitter" and "tweets" match what people type. |
| Description, privacy | "The only server is a purchase check…", "Your picks… stay on this device" | Sentences taken word for word from the privacy policy summary, including its bullet on the optional feedback page and uninstall survey | Keeps the listing identical to the published policy. 0.3.0 opens the uninstall survey on removal and the rate card links to the same feedback server, so "Its only server checks Focus mode purchases" would overclaim without that bullet. |
| Description, Pro | No device count | "One purchase unlocks up to 3 devices" | True per the policy and CHANGELOG 0.3.0. Answers a question buyers ask. |
| AMO name and summary | Live: "X Country Block", "Block posts on X…" | Tamis name (44) and summary (240) | The rebrand never reached AMO, and the live summary uses "block", which the brand voice avoids. |
| AMO categories | Privacy & Security, Social & Communication | Social & Communication, Feeds, News & Blogging | Privacy & Security doesn't describe what Tamis does. |
| AMO tags | None | twitter, social media (content blocker optional) | Tags feed AMO search and browsing. Only real tags from AMO's fixed list are used. |
| Edge search terms | country filter, language filter, account based in, region filter, hide posts, x feed filter, twitter filter | twitter country filter, hide tweets by country, x location filter, account based in, language filter, region filter, twitter feed filter | More specific phrases people actually type. Within the limits of 7 terms and 21 words. |
| Edge | Not listed | Full package above | Edge is less crowded. The copy was ready. |
| Languages | English only | Name and summary in ja, es, pt_BR, fr, de, tr | A competitor with 1,000 users ships 17 languages. On CWS and Edge this needs `_locales/` in the package, so it waits for a code change. AMO can take them now. |

---

## 6. Paste checklist

### Prerequisite: a package change (not done here; this file changes nothing else)

The CWS and Edge name and summary, and every translation on CWS and Edge,
come from the package. You need a version bump, for example 0.3.1, with
these changes:

1. **`manifest.json`**
   - `name`: the CWS name from section 1.
   - `description`: the CWS summary from section 1.
   - Keep `short_name: "Tamis"`.
2. **`manifest.firefox.json`**
   - `name`: the AMO name from section 2. Then a later upload can't bring
     back a different name.
   - `description`: the CWS summary.
3. **Translations (optional, same release or a later one)**
   - Add `default_locale: "en"`.
   - Set `name` to `__MSG_extName__` and `description` to
     `__MSG_extDescription__`.
   - Add `_locales/en/messages.json` plus one `messages.json` per language
     in section 4, after native review.
   - Update `scripts/build.mjs` to copy `_locales/**` into `dist/` and
     `dist-firefox/` and to count them as expected files in the
     referenced-file check. Then confirm the zip contains
     `_locales/en/messages.json` before upload.
   - In the Firefox manifest, every locale's name must also fit in 45. So
     use the AMO names from section 4 as `extName` in the Firefox build, or
     keep the Firefox manifest unlocalized and set the AMO names in the
     Developer Hub.
4. **Version bump in the usual places:**
   - `package.json` and its lock file.
   - Both manifests.
   - README, BUILD.md, `store/listing.md` and CHANGELOG.
   - Run `npm run check-version`.

### Chrome Web Store (dashboard, item `gbealimmmdpllngehcjmgaifdmodijhm`)

| Dashboard field | Paste |
|---|---|
| Package | The new zip with the updated manifest. The title and summary update from it. |
| Store listing → Description (English) | Section 1, Description |
| Store listing → Category | Social Networking (no change) |
| Store listing → other languages | Only appear once `_locales/` ships. Then they use the section 4 names and summaries through `messages.json`. The description stays English unless you translate it. |
| Privacy practices tab | No change. Keep `store/listing.md`. |

### Firefox Add-ons (Developer Hub → Edit Product Page)

| Field | Paste |
|---|---|
| Name (en-US) | Section 2, Name |
| Summary (en-US) | Section 2, Summary |
| Description (en-US) | Section 2, Description |
| Categories | Social & Communication, Feeds, News & Blogging. Untick Privacy & Security. |
| Tags | twitter, social media (content blocker optional) |
| Other locales (locale switcher at the top of the form) | For ja, es, pt-BR, fr, de, tr, after native review: Name gets the section 4 AMO name, Summary gets the section 4 summary. The description falls back to English. |

You can do this now, without a new version. Also set the Firefox manifest
name in the next release so the package and the listing agree.

### Microsoft Edge Add-ons (Partner Center)

| Partner Center field | Paste |
|---|---|
| Package | The same new Chrome zip. Name and Short description come from it and are read-only. |
| Properties → Category | Social |
| Store listings → English → Description | Section 1, Description |
| Store listings → English → Search terms | Section 3, Search terms, one per line or as the form asks |
| Everything else (privacy, logo, tiles, screenshots, website, support) | As in `store/listing.md` |
| Other languages | Only appear once `_locales/` ships, the same as CWS. |

You could publish Edge with today's 0.3.0 zip. It would then show the old
name and summary until the next package.
