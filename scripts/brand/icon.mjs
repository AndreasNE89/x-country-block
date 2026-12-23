// The Tamis mark: a globe with a marigold filter in front of it, on a teal tile. The globe is
// the countries, the filter is what Tamis does. Drawn in a 96 unit box. Toolbar sizes have
// their own simpler drawing, brand/icon-16.svg. The filter is on the left because the count
// badge covers the bottom right corner of the toolbar icon.

export const COLORS = {
  tileTop: "#2FA9A8",
  tileBottom: "#0F5560",
  deep: "#155257",
  marigold: "#FFB638",
  marigoldDark: "#FFC45C",
  ink: "#14201F",
  muted: "#56686A",
  surface: "#F3F6F6",
  plate: "#0B3336",
};

/** The unit box the mark is drawn in. */
export const BOX = 96;

/** The teal tile alone. */
const tileShapes = (id) => `<defs>
  <linearGradient id="${id}-mt" x1="0.15" y1="0" x2="0.85" y2="1">
  <stop offset="0" stop-color="#2FA9A8"/>
  <stop offset="1" stop-color="#0F5560"/>
  </linearGradient>
  <radialGradient id="${id}-mg" cx=".28" cy=".1" r=".85">
  <stop offset="0" stop-color="#8CEBDD" stop-opacity=".75"/>
  <stop offset="1" stop-color="#8CEBDD" stop-opacity="0"/>
  </radialGradient>
  <linearGradient id="${id}-me" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#fff" stop-opacity=".5"/>
  <stop offset=".35" stop-color="#fff" stop-opacity="0"/>
  </linearGradient>
  </defs>
  <path d="M0 48C0 9 9 0 48 0S96 9 96 48 87 96 48 96 0 87 0 48Z" fill="url(#${id}-mt)"/>
  <path d="M0 48C0 9 9 0 48 0S96 9 96 48 87 96 48 96 0 87 0 48Z" fill="url(#${id}-mg)"/>
  <path d="M0 48C0 9 9 0 48 0S96 9 96 48 87 96 48 96 0 87 0 48Z" transform="translate(.6 .6) scale(.9875)" fill="none" stroke="url(#${id}-me)" stroke-width="1.2"/>`;

/** The globe and the filter alone, for use on a teal field. */
export const glyphShapes = (id) => `<defs>
  <linearGradient id="${id}-mw" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#FFFFFF"/>
  <stop offset="1" stop-color="#D5F1EE"/>
  </linearGradient>
  <linearGradient id="${id}-mf" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#FFD466"/>
  <stop offset="1" stop-color="#FF9E2C"/>
  </linearGradient>
  <filter id="${id}-ms" x="-30%" y="-30%" width="160%" height="170%">
  <feDropShadow dx="0" dy="3" stdDeviation="3" flood-color="#052E35" flood-opacity="0.35"/>
  </filter>
  <clipPath id="${id}-mc">
  <circle cx="43" cy="42" r="28"/>
  </clipPath>
  </defs>
  <g transform="translate(96 0) scale(-1 1)">
  <circle cx="43" cy="42" r="28" fill="url(#${id}-mw)" filter="url(#${id}-ms)"/>
  <g clip-path="url(#${id}-mc)" fill="none" stroke="#17747B" stroke-width="3.4">
  <ellipse cx="43" cy="42" rx="12.5" ry="29"/>
  <path d="M12 32H74M12 52H74"/>
  </g>
  <path d="M47 50H83Q88 50 85 54L72 69.5V82Q72 84 70 85.2L62 89.6Q58 91.5 58 87V69.5L45 54Q42 50 47 50Z" fill="#0F5A64" stroke="#0F5A64" stroke-width="8" stroke-linejoin="round"/>
  <path d="M47 50H83Q88 50 85 54L72 69.5V82Q72 84 70 85.2L62 89.6Q58 91.5 58 87V69.5L45 54Q42 50 47 50Z" fill="url(#${id}-mf)" transform="translate(0 -3)"/>
  </g>`;

/** The whole mark as SVG shapes in a 96 unit box. `id` must be unique in the document. */
export const markShapes = (id) => `${tileShapes(id)}\n  ${glyphShapes(id)}`;

/** An SVG string of the icon at `size` px, with `margin` px of transparent space around the tile. */
export function iconSvg(size, margin, { id = "tamis", comment = "" } = {}) {
  const unit = BOX / (size - 2 * margin);
  const pad = fmt(margin * unit);
  const view = fmt(size * unit);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${view} ${view}" width="${size}" height="${size}">
${comment ? `  <!-- ${comment} -->\n` : ""}  ${markShapes(id)}
</svg>
`;
}

function fmt(n) {
  return Math.round(n * 1000) / 1000;
}
