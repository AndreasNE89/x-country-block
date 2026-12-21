# tamis-verify

Cloudflare Worker that confirms Tamis Focus mode purchases. The extension
unlocks Focus mode only when this Worker answers `paid`.

URL: `https://tamis-verify.andreas-nelvik-engebretsen.workers.dev`

## API

`POST /verify` with JSON `{"session_id": "cs_live_...", "install_id": "<16-64 of A-Z a-z 0-9 _ ->"}`

Answer: `{"status": "paid" | "unpaid" | "limit" | "retry"}`

| status | meaning | HTTP |
| --- | --- | --- |
| `paid` | The session is a complete, paid checkout from our Payment Link, and this install holds one of its 3 slots | 200 |
| `unpaid` | Unknown session, not paid, another Payment Link, revoked, or malformed input | 200 / 400 |
| `limit` | All 3 slots are taken by other installs | 200 |
| `retry` | Stripe unreachable, a claim race that did not settle, rate-limited, or the Worker is not configured | 503 / 429 |

- CORS: only `chrome-extension://` and `moz-extension://` origins, plus the
  `OPTIONS` preflight. Requests without such an origin get 403.
- Rate limit: 20 requests per minute per IP, per isolate, in memory only
  (best effort). The IP is hashed for the bucket key and never stored.
- Workers Logs are off (`observability.enabled: false`) because the privacy
  policy says the service keeps no logs.

## How a slot is claimed

The install ids live in the Checkout Session's own metadata (`tamis_devices`,
comma-separated) with a claim counter (`tamis_rev`). Each claim writes the new
list with the idempotency key `tamis-pro-v1-<session>-r<rev>`, so two installs
racing for the last slot use the same key and Stripe lets only one write land;
the other re-reads and sees `limit`. A replayed (`Idempotent-Replayed: true`)
answer never grants: the Worker re-reads first. Ported from Clipwell's
`plus-redeem.ts`.

Support, in the Stripe dashboard (Payments > Checkout session > metadata):

- Free a slot: remove an id from `tamis_devices` and raise `tamis_rev` by 1.
- Revoke after a refund: set `tamis_revoked` to `1`. Installs already unlocked
  stay unlocked (the extension never re-checks); new installs are refused.

## Deploy

1. Stripe dashboard > Developers > API keys > Create restricted key, name
   `tamis-verify`, permissions **Checkout Sessions: Write** (`checkout_session_write`,
   includes read), **Payment Intents: Read** (`payment_intent_read`) and
   **Charges and Refunds: Read** (`charge_read`). Search by the code if a label
   differs. Everything else None.
   Without the two read permissions the Worker cannot see refunds: it still
   unlocks, accepts refunded buyers, and logs "refund check skipped"
   (`npx wrangler tail` shows it).
2. Stripe dashboard > Payment links > the Focus mode link
   (`https://buy.stripe.com/5kQ28q1YCgfp2xjeR63VC00`):
   - copy its id (`plink_...`) into `PAYMENT_LINK_ID` in `wrangler.jsonc`;
   - After payment > Don't show confirmation page > Redirect to
     `https://andreasne89.github.io/x-country-block/privacy.html?session_id={CHECKOUT_SESSION_ID}`
3. From this folder:

   ```bash
   npm install
   npx wrangler login
   npx wrangler secret put STRIPE_KEY   # paste the rk_live_... key
   npm run check
   npx wrangler deploy
   ```

4. Check it answers (should print `{"status":"unpaid"}`):

   ```bash
   curl -s -X POST https://tamis-verify.andreas-nelvik-engebretsen.workers.dev/verify \
     -H "origin: chrome-extension://test" -H "content-type: application/json" \
     -d '{"session_id":"cs_live_doesnotexist","install_id":"test-install-0000000"}'
   ```

While `PAYMENT_LINK_ID` is still `plink_REPLACE` or `STRIPE_KEY` is missing,
every request answers `retry`, so a half-configured deploy never unlocks
anything.

## Develop

`npm test` (vitest) and `npm run typecheck`. They also run with the parent
project's `node_modules` without installing here:
`../node_modules/.bin/vitest run` and `../node_modules/.bin/tsc -p .`.
