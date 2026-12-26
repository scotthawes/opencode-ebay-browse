# opencode-ebay-browse

Read-only eBay UK search tools for OpenCode, built on the official eBay Browse API
(OAuth client-credentials / application token).

## Install in OpenCode

Add this directory to the global plugin list in `~/.config/opencode/opencode.json`:

```json
"plugins": ["/Users/Scott/projects/opencode-ebay-browse"]
```

This registers the `ebay` tool namespace:

- `ebay.status()` — check credentials and token expiry; prints no secrets.
- `ebay.search({ query, min_price, max_price, max_total, buying_options, sort, limit, offset, uk_only, category_id })`
  - `buying_options`: `both` (default), `auction`, `fixed`.
  - `sort`: `price` (default), `-price`, `newlyListed`, `endingSoonest`.
  - `max_price` filters the eBay item price (excludes postage); `max_total` post-filters by item + cheapest shipping.
  - `uk_only` defaults to true (`itemLocationCountry:GB`); marketplace is `EBAY_GB`.
- `ebay.get_item({ item_id })` — description, item specifics, seller, shipping, returns, bids and end time.

## Credentials

1. Sign in at <https://developer.ebay.com/my/keys> and create or select a **Production** keyset.
2. Copy the **App ID (Client ID)** and **Cert ID (Client Secret)**. No redirect URL or user token is needed for Browse API.
3. In your own Terminal, from this repo:

   ```sh
   sh scripts/ebay-browse-auth.sh
   ```

   The script stores the values in macOS Keychain under service `opencode-ebay-browse`
   (accounts `client-id` and `client-secret`) and checks the token without printing secrets.

Environment fallback: set both `EBAY_CLIENT_ID` and `EBAY_CLIENT_SECRET`. Never commit secrets.

## CLI

```sh
bun scripts/ebay-browse.mjs status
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
- Newly listed items can take roughly 10–15 minutes to appear in the API.
- Search returns shipping estimates only when eBay has them; `allIn` is `null` when shipping is unknown.
- Tokens are cached in process memory until about two minutes before expiry; never logged.
- Read-only: this plugin cannot bid, buy, or modify eBay data.
- Default call quota is typically 5,000 calls/day per application; check your developer dashboard.
