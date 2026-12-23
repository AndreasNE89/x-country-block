// Brand masters as SVG strings: the tile mark, the 24 px inline mark and the
// lockup, plus the Inter web-font link that render-brand.mjs waits for when
// a page sets text in Inter.
import { BOX, COLORS, glyphShapes, markShapes } from "./icon.mjs";

export const INTER_LINK =
  '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>' +
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@500;600&display=block">';
export const INTER_FONTS = ["600 20px Inter", "500 20px Inter"];

const r2 = (n) => Math.round(n * 100) / 100;

/** Reads the outlined wordmark master back into its parts. */
export function parseWordmark(svg) {
  const view = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  const cap = /data-cap-height="([\d.]+)"/.exec(svg);
  const path = /<path[^>]* d="([^"]+)"/.exec(svg);
  const bar = /<rect[^>]* x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/.exec(svg);
  if (!view || !cap || !path || !bar) throw new Error("brand/wordmark.svg is not in the expected shape");
  return {
    width: Number(view[1]),
    height: Number(view[2]),
    capHeight: Number(cap[1]),
    d: path[1],
    bar: { x: Number(bar[1]), y: Number(bar[2]), width: Number(bar[3]), height: Number(bar[4]) },
  };
}

/**
 * The wordmark scaled so its cap height is `cap` px, with its ink starting
 * at x and its baseline at y. Returns SVG markup and the box it covers.
 */
export function wordmarkAt(wm, { x, y, cap, color, dot = COLORS.marigold }) {
  const scale = cap / wm.capHeight;
  const top = y - cap;
  const box = { left: x, top, right: x + wm.width * scale, bottom: top + wm.height * scale };
  const markup = `<g transform="translate(${r2(x)} ${r2(top)}) scale(${r2(scale * 10000) / 10000})">
    <path fill="${color}" d="${wm.d}"/>
    <rect x="${wm.bar.x}" y="${wm.bar.y}" width="${wm.bar.width}" height="${wm.bar.height}" rx="${wm.bar.height / 2}" fill="${dot}"/>
  </g>`;
  return { markup, box };
}

/** The globe and filter without a tile, for teal fields. `size` is the 96 unit box in px. */
export function glyphMarkup({ id, x, y, size }) {
  return `<svg x="${r2(x)}" y="${r2(y)}" width="${r2(size)}" height="${r2(size)}" viewBox="0 0 ${BOX} ${BOX}" overflow="visible">${glyphShapes(id)}</svg>`;
}

/** The tile mark at any position and size. */
export function tileMarkup({ id, x, y, size }) {
  return `<svg x="${r2(x)}" y="${r2(y)}" width="${r2(size)}" height="${r2(size)}" viewBox="0 0 ${BOX} ${BOX}">${markShapes(id)}</svg>`;
}

/** The mark for inline use (popup header, privacy page): the toolbar drawing with its own ids. */
export function markSvg(icon16) {
  return icon16
    .replaceAll("tamis16-", "tamis-mark-")
    .replace(/<!--[\s\S]*?-->/, "<!-- Tamis mark for small inline use. Generated from icon-16.svg by scripts/render-brand.mjs. -->")
    .replace(/width="32" height="32"/, 'width="24" height="24"');
}

/** Horizontal lockup: tile mark, wordmark, descriptor. Cropped to 24 px padding. */
export function lockupSvg(wm, descriptor, { dark }) {
  const pad = 24;
  const tile = 104;
  const textX = pad + tile + 28;
  const baseline = pad + 60;
  const word = wordmarkAt(wm, {
    x: textX,
    y: baseline,
    cap: 48,
    color: dark ? "#E8EFEF" : COLORS.ink,
    dot: dark ? COLORS.marigoldDark : COLORS.marigold,
  });
  const descScale = 19 / descriptor.size;
  const descX = textX + 2;
  const descY = baseline + 32;
  const width = Math.ceil(Math.max(word.box.right, descX + descriptor.width * descScale) + pad);
  const height = pad * 2 + tile;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">
  <!-- Tamis lockup for ${dark ? "dark surfaces (#15191C and darker)" : "light surfaces"}. Text is outlined Inter; no fonts needed. -->
  ${tileMarkup({ id: dark ? "lkd" : "lk", x: pad, y: pad, size: tile })}
  ${word.markup}
  <path fill="${dark ? "#9DB2B3" : COLORS.muted}" transform="translate(${descX} ${descY}) scale(${r2(descScale * 10000) / 10000})" d="${descriptor.d}"/>
</svg>
`;
}
