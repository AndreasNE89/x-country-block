// UI translation. Messages live in src/_locales/<lang>/messages.json; English is the source.
//
// `t()` asks the browser's i18n API first (which picks the user's language and falls back to
// `default_locale` per message), and otherwise uses the bundled English catalogue, so unit
// tests and any context without `chrome.i18n` still get real English text instead of keys.
//
// Not translated on purpose: the reason labels the content script writes on highlighted posts
// (built by match.ts from X's own wording, which the matcher reads in English), and handles.

import en from "../_locales/en/messages.json";

type Entry = { message: string; placeholders?: Record<string, { content: string }> };
type Catalogue = Record<string, Entry>;
const EN = en as Catalogue;

type I18nApi = { getMessage?: (key: string, subs?: string | string[]) => string; getUILanguage?: () => string };

function api(): I18nApi | undefined {
  try {
    return (globalThis as { chrome?: { i18n?: I18nApi } }).chrome?.i18n;
  } catch {
    return undefined;
  }
}

/** Chrome-style substitution for the English fallback: named placeholders filled from $1…$9. */
function substitute(entry: Entry, subs: string[]): string {
  let text = entry.message;
  for (const [name, ph] of Object.entries(entry.placeholders ?? {})) {
    const value = ph.content.replace(/\$(\d)/g, (_, n: string) => subs[Number(n) - 1] ?? "");
    text = text.split(`$${name.toUpperCase()}$`).join(value).split(`$${name}$`).join(value);
  }
  return text;
}

export function t(key: string, subs: string | number | Array<string | number> = []): string {
  const list = (Array.isArray(subs) ? subs : [subs]).map(String);
  try {
    const msg = api()?.getMessage?.(key, list);
    if (msg) return msg;
  } catch {
    // fall through to English
  }
  const entry = EN[key];
  return entry ? substitute(entry, list) : key;
}

/** The browser's UI language ("ja", "pt-BR"), or "en" when unknown. */
export function uiLanguage(): string {
  try {
    return api()?.getUILanguage?.() || "en";
  } catch {
    return "en";
  }
}

/**
 * Fill `data-i18n` (text), `data-i18n-aria` (aria-label), `data-i18n-title` and
 * `data-i18n-placeholder` in a document. The English stays in the markup, so a page that
 * loads without the API still reads correctly.
 */
export function localizeDom(root: ParentNode): void {
  const set = (attr: string, apply: (el: HTMLElement, text: string) => void) => {
    for (const el of root.querySelectorAll<HTMLElement>(`[${attr}]`)) {
      const key = el.getAttribute(attr);
      if (!key) continue;
      const text = t(key);
      if (text && text !== key) apply(el, text);
    }
  };
  set("data-i18n", (el, text) => {
    // Keep child elements (a PRO pill, a count) and replace only the leading text node.
    const first = el.firstChild;
    if (el.children.length === 0) el.textContent = text;
    else if (first && first.nodeType === 3) first.textContent = `${text} `;
  });
  set("data-i18n-aria", (el, text) => el.setAttribute("aria-label", text));
  set("data-i18n-title", (el, text) => el.setAttribute("title", text));
  set("data-i18n-placeholder", (el, text) => el.setAttribute("placeholder", text));
}
