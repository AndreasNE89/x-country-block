// Store and social compositions. Each returns a full HTML page of exactly
// width x height CSS px; text other than the outlined wordmark uses Inter
// from Google Fonts (INTER_LINK), which render-brand.mjs waits for.
import { INTER_LINK, glyphMarkup, wordmarkAt } from "./artwork.mjs";
import { COLORS } from "./icon.mjs";

const FIELD = { from: "#2F9096", to: COLORS.deep };
const r2 = (n) => Math.round(n * 100) / 100;

function page(width, height, body) {
  return `<!doctype html><html><head><meta charset="utf-8">${INTER_LINK}<style>
html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden}
svg{display:block}
text{font-family:Inter,sans-serif;font-kerning:normal}
</style></head><body><svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg></body></html>`;
}

function field(id, width, height) {
  return `<linearGradient id="${id}" x1="0" y1="0" x2="${width}" y2="${height}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${FIELD.from}"/><stop offset="1" stop-color="${FIELD.to}"/></linearGradient>
  <rect width="${width}" height="${height}" fill="url(#${id})"/>`;
}

/**
 * The promo motif: the globe and filter on the teal field, beside the white
 * wordmark with a marigold line under it. `gap` sets the scale (the lines are
 * 2 gaps tall, the glyph 14 gaps wide). Measure first with heroSize to centre it.
 */
export function heroSize(wm, gap) {
  const glyph = 14 * gap;
  const cap = 4.9 * gap;
  return { glyph, cap, width: glyph + 3 * gap + (wm.width * cap) / wm.capHeight };
}

export function heroMarkup(wm, { id, x, cy, gap, lineEnd, iconDataUri }) {
  const { glyph, cap } = heroSize(wm, gap);
  const rowH = 2 * gap;
  const top = cy - glyph / 2;
  const rowTop = (i) => top + i * 3 * gap;
  const word = wordmarkAt(wm, { x: x + glyph + 3 * gap, y: rowTop(2) - 1.1 * gap, cap, color: "#FFFFFF" });
  const art = iconDataUri
    ? `<image href="${iconDataUri}" x="${r2(x)}" y="${r2(top)}" width="${r2(glyph)}" height="${r2(glyph)}" style="filter:drop-shadow(0 ${r2(gap * 0.45)}px ${r2(gap * 1.1)}px rgba(8,36,40,0.38))"/>`
    : (() => {
        // The drawing fills 8..81 x 14..91 of its 96 unit box; scale that part up to `glyph`.
        const box = (glyph * 96) / 77;
        return glyphMarkup({ id, x: x - box * 0.083, y: top - box * 0.145, size: box });
      })();
  const underline = `<rect x="${r2(word.box.left)}" y="${r2(rowTop(2))}" width="${r2((lineEnd ?? word.box.right) - word.box.left)}" height="${r2(rowH)}" rx="${r2(gap)}" fill="${COLORS.marigold}"/>`;
  return {
    markup: `${art}${underline}${word.markup}`,
    textLeft: word.box.left,
    textRight: word.box.right,
    top,
    bottom: top + glyph,
    rowTop,
    rowH,
  };
}

const faintRows = (rows) =>
  rows
    .map(({ x, y, width, height }) => `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(width)}" height="${r2(height)}" rx="${r2(height / 2)}"/>`)
    .join("");

/** CWS small promo tile, 440x280: text-free apart from the wordmark. */
export function promoTile(wm, iconDataUri = null) {
  const width = 440;
  const height = 280;
  const gap = 10.5;
  const size = heroSize(wm, gap);
  const hero = heroMarkup(wm, { id: "promo", x: Math.round((width - size.width) / 2), cy: height / 2, gap, iconDataUri });
  // Faint feed rows below the marigold line.
  const rows = faintRows([
    { x: hero.textLeft, y: hero.rowTop(3), width: hero.textRight - hero.textLeft - 20, height: hero.rowH },
    { x: hero.textLeft, y: hero.rowTop(4), width: (hero.textRight - hero.textLeft) * 0.55, height: hero.rowH },
  ]);
  return {
    width,
    height,
    html: page(width, height, `${field("bg", width, height)}<g fill="#FFFFFF" fill-opacity=".07">${rows}</g>${hero.markup}`),
  };
}

/** CWS marquee and Edge large promo tile, 1400x560. */
export function marquee(wm, iconDataUri = null) {
  const width = 1400;
  const height = 560;
  const gap = 18;
  const x = 132;
  // A feed column on the right: faint rows above and below, and the kept
  // row running on from the underline straight through it.
  const feedX = 1000;
  const feedRight = 1300;
  const hero = heroMarkup(wm, { id: "marquee", x, cy: height / 2, gap, lineEnd: feedRight, iconDataUri });
  const keptTop = hero.rowTop(2);
  const feed = [0, 1, 3, 4]
    .map((i) => ({ x: feedX, y: hero.rowTop(i), width: [260, 300, 300, 210][[0, 1, 3, 4].indexOf(i)], height: hero.rowH }))
    .concat([
      { x: feedX, y: hero.rowTop(-1), width: 230, height: hero.rowH },
      { x: feedX, y: hero.rowTop(5), width: 280, height: hero.rowH },
    ]);
  const textX = r2(hero.textLeft + 2);
  const text = `<text x="${textX}" y="${r2(keptTop + hero.rowH + 62)}" fill="#FFFFFF" style="font-weight:600;font-size:40px;letter-spacing:-0.01em">Keep the posts you want.</text>
  <text x="${textX}" y="${r2(keptTop + hero.rowH + 104)}" fill="#FFFFFF" fill-opacity=".82" style="font-weight:500;font-size:24px">Country, region &amp; language filter for X</text>`;
  return {
    width,
    height,
    html: page(width, height, `${field("bg", width, height)}<g fill="#FFFFFF" fill-opacity=".07">${faintRows(feed)}</g>${hero.markup}${text}`),
  };
}

/** GitHub social preview, 1280x640: the promo motif plus the descriptor. */
export function socialPreview(wm, iconDataUri = null) {
  const width = 1280;
  const height = 640;
  const gap = 19;
  const size = heroSize(wm, gap);
  const hero = heroMarkup(wm, { id: "social", x: Math.round((width - size.width) / 2), cy: height / 2 - 8, gap, iconDataUri });
  const text = `<text x="${r2(hero.textLeft + 2)}" y="${r2(hero.rowTop(2) + hero.rowH + 50)}" fill="#FFFFFF" fill-opacity=".86" style="font-weight:500;font-size:27px">Country &amp; language filter for X</text>`;
  return { width, height, html: page(width, height, `${field("bg", width, height)}${hero.markup}${text}`) };
}

