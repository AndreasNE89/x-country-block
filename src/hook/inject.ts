// MAIN-world hook: reads the GraphQL responses X's own requests receive, performs optional
// rate-limited AboutAccountQuery lookups for uncached timeline accounts, and posts parsed
// records to the content script.
import { isGraphqlUrl, requestUrl } from "../shared/graphql-url.ts";
import { parseGraphQL } from "../shared/parse-graphql.ts";
import {
  HOOK_ACK,
  HOOK_INSTALLED,
  HOOK_LOOKUP,
  HOOK_READY,
  HOOK_SOURCE,
  HOOK_VERSION,
  type HookMessage,
} from "../shared/types.ts";
import { AboutLookupQueue, discoverQueryIdFromChunks } from "./about-lookup.ts";

type Send = (payload: unknown, url?: string) => void;
const MAX_BUFFERED = 50;

export type HookOptions = {
  aboutMinIntervalMs?: number;
};

export type HookWindow = {
  fetch: typeof fetch;
  XMLHttpRequest: typeof XMLHttpRequest;
  postMessage: (message: unknown, targetOrigin: string, transfer?: Transferable[]) => void;
  location: { origin: string };
  document?: {
    cookie?: string;
    visibilityState?: string;
    addEventListener?: (type: string, listener: () => void) => void;
    removeEventListener?: (type: string, listener: () => void) => void;
  };
  addEventListener?: (type: "message", listener: (event: MessageEvent) => void) => void;
  MessageChannel?: typeof MessageChannel;
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
};

const installed = new WeakSet<object>();

export function publish(
  win: HookWindow,
  payload: unknown,
  port?: MessagePort | null,
  url?: string,
): void {
  try {
    const parsed = parseGraphQL(payload, url);
    if (parsed.tweets.length === 0 && parsed.users.length === 0) return;
    const message: HookMessage = { source: HOOK_SOURCE, type: "graphql", v: HOOK_VERSION, ...parsed };
    if (port) {
      port.postMessage(message);
      return;
    }
    // Same-origin only: never delivered to a frame of another origin.
    win.postMessage(message, win.location.origin);
  } catch {
    // fail open
  }
}

function readFetch(response: Response, send: Send, url: string): void {
  try {
    const type = response.headers.get("content-type") ?? "";
    if (!type.includes("json")) return;
    // Clone before X's own handler (registered after this one) reads the body.
    response
      .clone()
      .json()
      .then(
        (payload) => send(payload, url),
        () => {
          // not JSON after all
        },
      );
  } catch {
    // fail open
  }
}

function hasByteLength(value: unknown): value is ArrayBuffer {
  return !!value && typeof value === "object" && typeof (value as ArrayBuffer).byteLength === "number";
}

function hasText(value: unknown): value is Blob {
  return !!value && typeof value === "object" && typeof (value as Blob).text === "function";
}

/** The JSON body of a finished XHR, whatever responseType X asked for. */
export function readXhr(xhr: XMLHttpRequest, send: Send, url?: string): void {
  try {
    const type = xhr.getResponseHeader("content-type") ?? "";
    if (!type.includes("json")) return;
    switch (xhr.responseType) {
      case "json":
        send(xhr.response, url);
        return;
      case "":
      case "text": {
        const text = xhr.responseText;
        if (text) send(JSON.parse(text), url);
        return;
      }
      case "arraybuffer":
        if (hasByteLength(xhr.response)) send(JSON.parse(new TextDecoder().decode(xhr.response)), url);
        return;
      case "blob":
        if (hasText(xhr.response)) {
          xhr.response.text().then(
            (text) => send(JSON.parse(text), url),
            () => {
              // unreadable body
            },
          );
        }
        return;
      default:
        // "document" never holds JSON
        return;
    }
  } catch {
    // fail open
  }
}

type HookBridge = {
  superseded: () => boolean;
  deliver: (payload: unknown, url?: string) => void;
};

/**
 * Establish a private MessageChannel to the content script (when supported) and stand down when a
 * newer hook replaces us. Early GraphQL batches arriving before content.js ACKs the port are
 * buffered (bounded) and flushed as soon as content.js finishes booting, eliminating the
 * document_start race where MAIN-world hook.js runs before ISOLATED-world content.js.
 */
function createBridge(
  win: HookWindow,
  onLookup: (screenName: string) => void,
  onSupersede: () => void,
): HookBridge {
  let superseded = false;
  let port: MessagePort | null = null;
  let confirmed = false;
  const pending = new Set<MessagePort>();
  const buffer: HookMessage[] = [];
  const token = `${Date.now().toString(36)}.${Math.random().toString(36).slice(2)}`;
  const useChannel = typeof win.MessageChannel === "function";

  const closePort = (p: MessagePort): void => {
    try {
      p.close();
    } catch {
      // ignore closed port
    }
  };

  const flushBuffer = (): void => {
    if (!port || !confirmed || superseded) return;
    while (buffer.length > 0) {
      const next = buffer.shift()!;
      try {
        port.postMessage(next);
      } catch {
        break;
      }
    }
  };

  const openPort = (): void => {
    if (!useChannel || superseded || confirmed || pending.size >= 5) return;
    try {
      const channel = new win.MessageChannel!();
      const current = channel.port1;
      pending.add(current);
      current.onmessage = (event) => {
        const msg = event.data as { type?: unknown; screenName?: unknown } | null;
        if (msg?.type === "hook-supersede") {
          if (confirmed && port !== current) return;
          superseded = true;
          confirmed = false;
          buffer.length = 0;
          closePort(current);
          for (const p of pending) closePort(p);
          pending.clear();
          port = null;
          onSupersede();
          return;
        }
        if (msg?.type === HOOK_ACK && !confirmed && !superseded) {
          port = current;
          confirmed = true;
          for (const p of pending) {
            if (p !== current) closePort(p);
          }
          pending.clear();
          flushBuffer();
          return;
        }
        if (msg?.type === HOOK_LOOKUP && confirmed && port === current && typeof msg.screenName === "string") {
          onLookup(msg.screenName);
        }
      };
      win.postMessage({ source: HOOK_SOURCE, type: HOOK_INSTALLED, token }, win.location.origin, [channel.port2]);
    } catch {
      // fail open
    }
  };

  try {
    win.addEventListener?.("message", (event) => {
      if (superseded || event.source !== (win as unknown)) return;
      const data = event.data as { source?: unknown; type?: unknown; token?: unknown } | null;
      if (data?.source !== HOOK_SOURCE) return;
      if (useChannel) {
        if (data.type === HOOK_READY && !confirmed) openPort();
        return;
      }
      if (data.type === HOOK_INSTALLED && data.token !== token) {
        superseded = true;
        onSupersede();
      }
    });
    if (useChannel) openPort();
    else win.postMessage({ source: HOOK_SOURCE, type: HOOK_INSTALLED, token }, win.location.origin);
  } catch {
    // fail open: keep working as the only hook
  }

  const deliver: Send = (payload, url) => {
    if (superseded) return;
    if (!useChannel || (!port && pending.size === 0)) {
      publish(win, payload, null, url);
      return;
    }
    try {
      const parsed = parseGraphQL(payload, url);
      if (parsed.tweets.length === 0 && parsed.users.length === 0) return;
      const message: HookMessage = { source: HOOK_SOURCE, type: "graphql", v: HOOK_VERSION, ...parsed };
      if (confirmed && port) {
        port.postMessage(message);
      } else {
        if (buffer.length >= MAX_BUFFERED) buffer.shift();
        buffer.push(message);
      }
    } catch {
      // fail open
    }
  };

  return { superseded: () => superseded, deliver };
}

function fetchHeadersFromArgs(args: Parameters<typeof fetch>): HeadersInit | null {
  if (args[1]?.headers) return args[1].headers;
  const input = args[0];
  if (typeof Request !== "undefined" && input instanceof Request) return input.headers;
  return null;
}

/**
 * Wrap fetch and XMLHttpRequest. The wrappers are Proxies of the originals, so they keep their
 * native name, length and toString; request URLs and headers live in WeakMaps, not on XHR objects.
 */
export function installHook(win: HookWindow, options: HookOptions = {}): void {
  if (installed.has(win)) return;
  installed.add(win);
  const rawFetch = win.fetch.bind(win);
  const doc = win.document ?? (typeof document !== "undefined" ? document : undefined);
  let bridge!: HookBridge;
  const aboutQueue = new AboutLookupQueue({
    rawFetch,
    origin: win.location.origin,
    minIntervalMs: options.aboutMinIntervalMs,
    discoverQueryId: () => discoverQueryIdFromChunks(win),
    getCookie: () => doc?.cookie ?? "",
    isVisible: () => (doc?.visibilityState ?? "visible") !== "hidden",
    onPayload: (payload, url) => bridge.deliver(payload, url),
    setTimer: win.setTimeout ? (fn, ms) => win.setTimeout!(fn, ms) : undefined,
    clearTimer: win.clearTimeout ? (h) => win.clearTimeout!(h as ReturnType<typeof setTimeout>) : undefined,
  });
  const onVis = () => aboutQueue.kick();
  try {
    doc?.addEventListener?.("visibilitychange", onVis);
  } catch {
    // ignore
  }
  bridge = createBridge(
    win,
    (screenName) => aboutQueue.enqueue(screenName),
    () => {
      aboutQueue.stop();
      try {
        doc?.removeEventListener?.("visibilitychange", onVis);
      } catch {
        // ignore
      }
    },
  );
  const send: Send = (payload, url) => bridge.deliver(payload, url);

  win.fetch = new Proxy(win.fetch, {
    apply(target, thisArg, args: Parameters<typeof fetch>) {
      const pending = Reflect.apply(target, thisArg, args) as Promise<Response>;
      try {
        const url = requestUrl(args[0]);
        if (!bridge.superseded() && isGraphqlUrl(url)) {
          aboutQueue.captureRequest(url, fetchHeadersFromArgs(args));
          pending.then(
            (response) => readFetch(response, send, url),
            () => {
              // X handles its own failed requests
            },
          );
        }
      } catch {
        // fail open
      }
      return pending;
    },
  });

  const urls = new WeakMap<object, string>();
  const xhrHeaders = new WeakMap<object, Map<string, string>>();
  const proto = win.XMLHttpRequest.prototype;
  proto.open = new Proxy(proto.open, {
    apply(target, thisArg, args: unknown[]) {
      try {
        urls.set(thisArg as object, String(args[1]));
        xhrHeaders.set(thisArg as object, new Map());
      } catch {
        // not an XHR
      }
      return Reflect.apply(target, thisArg, args);
    },
  });
  if (typeof proto.setRequestHeader === "function") {
    proto.setRequestHeader = new Proxy(proto.setRequestHeader, {
      apply(target, thisArg, args: unknown[]) {
        try {
          const map = xhrHeaders.get(thisArg as object);
          if (map && typeof args[0] === "string" && typeof args[1] === "string") {
            map.set(args[0].toLowerCase(), args[1]);
          }
        } catch {
          // ignore
        }
        return Reflect.apply(target, thisArg, args);
      },
    });
  }
  proto.send = new Proxy(proto.send, {
    apply(target, thisArg, args: unknown[]) {
      try {
        const xhr = thisArg as XMLHttpRequest;
        const url = urls.get(xhr) ?? "";
        if (!bridge.superseded() && isGraphqlUrl(url)) {
          aboutQueue.captureRequest(url, xhrHeaders.get(xhr) ?? null);
          xhr.addEventListener("load", () => readXhr(xhr, send, url), { once: true });
        }
      } catch {
        // fail open
      }
      return Reflect.apply(target, thisArg, args);
    },
  });
}

if (typeof window !== "undefined" && typeof XMLHttpRequest !== "undefined") {
  installHook(window);
}
