// Cross-promotion: the developer's other extensions, for one quiet line on the
// thank-you page after a purchase (never the popup).
// Only those that fit an X reader, and on Firefox only those with a Firefox listing.
import { t } from "./i18n.ts";

export type Sibling = { name: string; msg: string; chromeId: string; amoSlug: string | null };

export const SIBLINGS: readonly Sibling[] = [
  { name: "StampStack", msg: "siblingStampStack", chromeId: "hfioggmggaefiiaehnfoiaajcdodnkkd", amoSlug: null },
  { name: "TagSentry", msg: "siblingTagSentry", chromeId: "okhpllfgdakpjmdmgeejdeljdhfgdknp", amoSlug: null },
  { name: "Brolly", msg: "siblingBrolly", chromeId: "naanpnmchlfaineojmdeeaellpmjdhom", amoSlug: "brolly" },
  { name: "Clipwell", msg: "siblingClipwell", chromeId: "cjbmpaclmclcofabjbolkbdgphjhndfc", amoSlug: "clipwell" },
];

export type SiblingLink = { name: string; url: string; title: string };

export function siblingLinks(firefox: boolean): SiblingLink[] {
  return SIBLINGS.flatMap((s) => {
    if (firefox && !s.amoSlug) return [];
    const url = firefox
      ? `https://addons.mozilla.org/firefox/addon/${s.amoSlug}/`
      : `https://chromewebstore.google.com/detail/${s.chromeId}`;
    return [{ name: s.name, url, title: t(s.msg) }];
  });
}
