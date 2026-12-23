# Tamis brand masters

The mark is a globe with a marigold filter in front of it: the globe is the
countries, the filter is what Tamis does. There are no flags, pins, slashes
or X marks anywhere in the artwork.

| File | Use | Source |
|------|-----|--------|
| `icon-16.svg` | Toolbar icon at 16 and 32 px (simpler, lines on whole pixels) | Drawn by hand. Edit this file. |
| `icon.svg` | App icon master, 128 artboard, 112 px tile | Generated |
| `mark.svg` | Inline mark (popup header, privacy page) | Generated from `icon-16.svg` |
| `wordmark.svg` | "Tamis" in Inter SemiBold, outlined; the i's dot is a marigold bar | Generated |
| `lockup.svg`, `lockup-dark.svg` | Mark, wordmark and descriptor for light and dark surfaces | Generated |

Generated files, `icons/*.png` and `store/*.png` all come from
`node scripts/render-brand.mjs`. Change the code in `scripts/brand/`, not
the output. The script needs Chrome (set `CHROME_PATH` if it is not in a
usual place) and network access to Google Fonts for Inter. Pass
`--check sheet.png` to also get the 16/32 px icon on light and dark
toolbars, with and without a badge.

The five store screenshots (`store/screenshots/*.png`) come from
`node scripts/store-screenshots.mjs`, which captures the production popup
(or, for screenshot 2, takes your capture of x.com) and places it on the
same canvas, palette, mark and wordmark. It has the same needs. See
`store/screenshots/README.md`.

Sizes: 16 and 32 come from `icon-16.svg`. 48, 64, 96 and 512 use the master. `icons/icon128.png` and
`store/cws-icon-128.png` are 96 px artwork with 16 px of transparent padding,
as the Chrome Web Store asks. The Edge logo fills its 300 px frame.

## Palette

| Token | Hex | Use |
|-------|-----|-----|
| Tile teal | `#2FA9A8` to `#0F5560` | The icon's tile, top to bottom |
| Brand teal | `#33959A` | Focus ring (light) |
| Primary teal | `#1C676D` | Buttons, checkboxes |
| Deep teal | `#155257` | Hover, end of the promo gradient |
| Marigold | `#FFB638` | Filter, PRO pill, badge |
| Marigold (dark UI) | `#FFC45C` | Accent fills on dark surfaces |
| Highlight on x.com | `#B86E00` | Outline on matched posts, all X themes |
| Ink | `#14201F` | Text, wordmark |
| Muted | `#56686A` | Secondary text |
| Surface | `#F3F6F6` | Cards, screenshot canvas |

Type: Inter 600 for the wordmark and headlines, Inter 500 for sub-lines,
system UI fonts inside the extension.

Voice: plain and factual. Filter, focus, highlight, pause, show only. Never
"block", "ban", "foreign", "clean" or "sanitize".
