// Support tool for Tamis Focus mode Stripe Checkout Sessions.
// Usage:
//   STRIPE_KEY=rk_live_... node scripts/tamis-support.mjs show <cs_...>
//   STRIPE_KEY=rk_live_... node scripts/tamis-support.mjs bump <cs_...>
//   STRIPE_KEY=rk_live_... node scripts/tamis-support.mjs revoke <cs_...>

import { SESSION_ID_PATTERN, DEVICES_KEY, REV_KEY, REVOKED_KEY, isPaidSession } from "../src/verify.ts";

const [, , action, sessionId] = process.argv;
const key = process.env.STRIPE_KEY?.trim() ?? "";

if (!key || !action || !sessionId || !SESSION_ID_PATTERN.test(sessionId)) {
  console.error("Usage: STRIPE_KEY=... node scripts/tamis-support.mjs <show|bump|revoke> <cs_...>");
  process.exit(1);
}

const url = `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`;
const res = await fetch(`${url}?expand[]=payment_intent.latest_charge`, {
  headers: { authorization: `Bearer ${key}` },
});
if (!res.ok) {
  console.error(`Stripe GET failed: ${res.status}`);
  process.exit(1);
}
const session = await res.json();

if (action === "show") {
  console.log(JSON.stringify({ id: session.id, status: session.status, payment_status: session.payment_status, metadata: session.metadata }, null, 2));
} else if (action === "bump") {
  const rev = Number(session.metadata?.[REV_KEY] || "0");
  if (!Number.isSafeInteger(rev)) {
    console.error("Invalid tamis_rev metadata:", session.metadata?.[REV_KEY]);
    process.exit(1);
  }
  const body = new URLSearchParams();
  body.set(`metadata[${DEVICES_KEY}]`, String(session.metadata?.[DEVICES_KEY] ?? ""));
  body.set(`metadata[${REV_KEY}]`, String(rev + 1));
  const up = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!up.ok) {
    console.error(`Stripe bump POST failed: ${up.status}`);
    process.exit(1);
  }
  console.log(`Bumped ${REV_KEY} to ${rev + 1} on ${sessionId}`);
} else if (action === "revoke") {
  const body = new URLSearchParams();
  body.set(`metadata[${REVOKED_KEY}]`, "1");
  const up = await fetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!up.ok) {
    console.error(`Stripe revoke POST failed: ${up.status}`);
    process.exit(1);
  }
  console.log(`Set ${REVOKED_KEY}=1 on ${sessionId}`);
} else {
  console.error(`Unknown action: ${action}`);
  process.exit(1);
}
