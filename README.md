# opencode-ebay-browse

Read-only eBay UK search tools for OpenCode, built on the official eBay Browse API
(OAuth client-credentials / application token).

> **Status:** verified end-to-end against the eBay Production Browse API (UK marketplace) on
> 2026-12-27. Sandbox is supported for testing; Sandbox Browse API returns test data only.
> Requires a Production keyset made active by resolving eBay's Marketplace Account Deletion
> requirement (see Credentials / troubleshooting below).

## Install

```sh
git clone https://github.com/scotthawes/opencode-ebay-browse.git
```

Add the checkout path to the global plugin list in `~/.config/opencode/opencode.json`:

```json
"plugins": ["/absolute/path/to/opencode-ebay-browse"]
```

This registers the `ebay` tool namespace:

- `ebay.status({ env })` — check credentials and token expiry; prints no secrets.
- `ebay.search({ query, env, min_price, max_price, max_total, buying_options, sort, limit, offset, uk_only, category_id })`
  - `env`: `production` (default) or `sandbox`; defaults to `EBAY_ENV` when omitted.
  - `buying_options`: `both` (default), `auction`, `fixed`.
  - `sort`: `price` (default), `-price`, `newlyListed`, `endingSoonest`.
  - `max_price` filters the eBay item price (excludes postage); `max_total` post-filters by item + cheapest shipping.
  - `uk_only` defaults to true (`itemLocationCountry:GB`); marketplace is `EBAY_GB`.
- `ebay.get_item({ item_id, env })` — description, item specifics, seller, shipping, returns, bids and end time.

## Credentials

You need an eBay Developer Program account with a **Production** keyset for live listings.
Browse API access uses the client-credentials grant only; no redirect URL or user token is required.
A **Sandbox** keyset works for testing the integration, but Sandbox Browse API returns test/synthetic data — not live UK listings.

1. Sign in at <https://developer.ebay.com/my/keys>.
2. Copy the Production (or Sandbox) **App ID (Client ID)** and **Cert ID (Client Secret)**.
3. In your own Terminal, from this repo:

   ```sh
   sh scripts/ebay-browse-auth.sh              # Production keyset
   sh scripts/ebay-browse-auth.sh --sandbox    # Sandbox keyset
   ```

   The script stores the values in macOS Keychain under service `opencode-ebay-browse`:
   - Production: accounts `client-id` and `client-secret`
   - Sandbox: accounts `sandbox-client-id` and `sandbox-client-secret`

   It then checks the token without printing secrets.

Environment fallback: set both `EBAY_CLIENT_ID` and `EBAY_CLIENT_SECRET`, and optionally
`EBAY_ENV=sandbox` to target the sandbox endpoints (`api.sandbox.ebay.com`). Never commit secrets.

**Production token returns `401 invalid_client`?** For a new Production keyset this usually means the
keyset is disabled / **Non-Compliant** on the Application Keys page until eBay's Marketplace Account
Deletion/Closure Notifications requirement is resolved — either configure compliance or, if the app
does not persist eBay user data, opt out ("Not persisting eBay data"). Tokens start working shortly
after the keyset becomes active.

## CLI

```sh
bun scripts/ebay-browse.mjs status
bun scripts/ebay-browse.mjs status --env sandbox
bun scripts/ebay-browse.mjs search "OptiPlex 7060 Micro i7" --max-price 250 --max-total 250 --auction --limit 10
bun scripts/ebay-browse.mjs search "ThinkCentre M720q i7" --max-price 250 --fixed --sort newlyListed
bun scripts/ebay-browse.mjs get-item 'v1|1234567890|0'
```

## Tests

```sh
bun test
```

Tests mock `fetch`; they never call eBay and use dummy credentials.

## Limits and caveats

- Browse API returns active listings only (no sold-price history) and omits watcher counts.
- **Sandbox data is synthetic/test-only** and often empty for UK queries; use Production for real deal hunting.
- Newly listed items can take roughly 10–15 minutes to appear in the API.
- Search returns shipping estimates only when eBay has them; `allIn` is `null` when shipping is unknown.
- Tokens are cached in process memory until about two minutes before expiry; never logged.
- Read-only: this plugin cannot bid, buy, or modify eBay data.
- Default call quota is typically 5,000 calls/day per application; check your developer dashboard.

## License

MIT — see [LICENSE](LICENSE).
