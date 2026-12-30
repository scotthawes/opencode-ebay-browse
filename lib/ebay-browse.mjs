// eBay Browse API helper for OpenCode.
//
// Credentials: EBAY_CLIENT_ID / EBAY_CLIENT_SECRET env vars, or the macOS
// Keychain generic-password item service "opencode-ebay-browse".
// Production accounts: "client-id" / "client-secret".
// Sandbox accounts: "sandbox-client-id" / "sandbox-client-secret".
// Choose the environment with EBAY_ENV=sandbox or an explicit { env: "sandbox" }.
// Never log credentials or access tokens.

import { execFileSync } from "node:child_process";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";

const ENVIRONMENTS = {
  production: {
    label: "Production",
    tokenUrl: "https://api.ebay.com/identity/v1/oauth2/token",
    apiBase: "https://api.ebay.com/buy/browse/v1",
    keychain: { clientId: "client-id", clientSecret: "client-secret" },
  },
  sandbox: {
    label: "Sandbox",
    tokenUrl: "https://api.sandbox.ebay.com/identity/v1/oauth2/token",
    apiBase: "https://api.sandbox.ebay.com/buy/browse/v1",
    keychain: { clientId: "sandbox-client-id", clientSecret: "sandbox-client-secret" },
  },
};
const MARKETPLACE = "EBAY_GB";
const SCOPE = "https://api.ebay.com/oauth/api_scope";
const KEYCHAIN_SERVICE = "opencode-ebay-browse";
const SORTS = new Set(["price", "-price", "newlyListed", "endingSoonest"]);

let cachedToken = null;
let pendingToken = null; // { cacheKey, promise } — one in-flight token POST per cache key

export function resolveEnvironment(value) {
  const name =
    String(value ?? process.env.EBAY_ENV ?? "production").trim().toLowerCase() || "production";
  if (!ENVIRONMENTS[name]) {
    throw new Error(`env must be one of: ${Object.keys(ENVIRONMENTS).join(", ")}`);
  }
  return name;
}

function envConfig(value) {
  const name = resolveEnvironment(value);
  return { name, ...ENVIRONMENTS[name] };
}

function keychainRead(account) {
  let out;
  try {
    out = execFileSync(
      "/usr/bin/security",
      ["find-generic-password", "-a", account, "-s", KEYCHAIN_SERVICE, "-w"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
  } catch (error) {
    // security exits 44 (errSecItemNotFound) when the entry simply does not
    // exist — that is the plain 'not configured' case. Anything else (binary
    // missing, locked keychain, permission) is a real failure: surface it
    // instead of masking it as 'not configured'.
    if (error && error.status === 44) return "";
    if (error && error.code === "ENOENT") {
      throw new Error(
        `macOS Keychain unavailable: /usr/bin/security not found (service ${KEYCHAIN_SERVICE}).`,
      );
    }
    const detail = String(error?.stderr ?? "").trim().split("\n").pop() || error?.message || "unknown error";
    throw new Error(`macOS Keychain read failed for account ${account}: ${detail}`);
  }
  // Strip only the trailing newline security prints; never trim the secret
  // itself (leading/trailing whitespace could be significant).
  return String(out).replace(/[\r\n]+$/, "");
}

function getCredentials(envName) {
  const env = ENVIRONMENTS[resolveEnvironment(envName)];
  const envId = (process.env.EBAY_CLIENT_ID || "").trim();
  const envSecret = (process.env.EBAY_CLIENT_SECRET || "").trim();
  if (envId && envSecret) {
    return { clientId: envId, clientSecret: envSecret, source: "environment" };
  }
  if (envId || envSecret) {
    throw new Error(
      "Set both EBAY_CLIENT_ID and EBAY_CLIENT_SECRET, or neither (use Keychain instead).",
    );
  }

  const clientId = keychainRead(env.keychain.clientId);
  const clientSecret = keychainRead(env.keychain.clientSecret);
  if (clientId && clientSecret) {
    return { clientId, clientSecret, source: "keychain" };
  }

  throw new Error(
    envName === "sandbox"
      ? "eBay sandbox credentials are not configured. Run sh ~/projects/opencode-ebay-browse/scripts/ebay-browse-auth.sh --sandbox in your own Terminal, or set EBAY_CLIENT_ID and EBAY_CLIENT_SECRET with EBAY_ENV=sandbox."
      : "eBay credentials are not configured. Run sh ~/projects/opencode-ebay-browse/scripts/ebay-browse-auth.sh in your own Terminal, or set EBAY_CLIENT_ID and EBAY_CLIENT_SECRET.",
  );
}

function tokenErrorMessage(status, bodyText) {
  let detail = "";
  try {
    const parsed = JSON.parse(bodyText);
    detail = parsed.error_description || parsed.error || "";
  } catch {
    detail = bodyText.slice(0, 200);
  }
  const base = `eBay OAuth token request failed (${status})${detail ? `: ${detail}` : ""}`;
  if (status === 401) {
    return `${base}. Check the App ID/Cert ID pair and the environment; for a new Production keyset, confirm it is active on the Application Keys page — a keyset marked Non-Compliant/disabled needs the Marketplace Account Deletion requirement resolved (or the 'not persisting eBay data' opt-out).`;
  }
  return base;
}

async function acquireToken({ force = false, signal, env } = {}) {
  const cfg = envConfig(env);
  const { clientId, clientSecret } = getCredentials(cfg.name);
  // Key the cache on a hash of the secret (never the secret itself) so a
  // rotated Cert ID under the same App ID cannot reuse a stale token.
  const secretHash = createHash("sha256").update(clientSecret).digest("hex").slice(0, 16);
  const cacheKey = `${cfg.name}:${clientId}:${secretHash}`;
  if (
    !force &&
    cachedToken &&
    cachedToken.cacheKey === cacheKey &&
    cachedToken.expiresAt > Date.now() + 60_000
  ) {
    return cachedToken;
  }
  // Share one in-flight token POST per cache key so concurrent callers do
  // not each mint a token (and cannot race a just-cleared cache entry).
  if (pendingToken && pendingToken.cacheKey === cacheKey) return pendingToken.promise;
  const promise = fetchToken(cfg, clientId, clientSecret, cacheKey, signal).finally(() => {
    if (pendingToken && pendingToken.promise === promise) pendingToken = null;
  });
  pendingToken = { cacheKey, promise };
  return promise;
}

export async function getAccessToken(options = {}) {
  return (await acquireToken(options)).accessToken;
}

async function fetchToken(cfg, clientId, clientSecret, cacheKey, signal) {
  const basic = Buffer.from(`${clientId}:${clientSecret}`, "utf8").toString("base64");
  const response = await fetch(cfg.tokenUrl, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      scope: SCOPE,
    }),
    signal,
  });
  const bodyText = await response.text();
  if (!response.ok) throw new Error(tokenErrorMessage(response.status, bodyText));

  let data;
  try {
    data = JSON.parse(bodyText);
  } catch {
    throw new Error("eBay OAuth returned invalid JSON.");
  }
  if (!data.access_token) throw new Error("eBay OAuth response did not include an access token.");

  const expiresIn = Number(data.expires_in) || 7200;
  cachedToken = {
    cacheKey,
    accessToken: data.access_token,
    expiresAt: Date.now() + expiresIn * 1000,
  };
  return cachedToken;
}

function apiErrorDetail(bodyText) {
  try {
    const data = bodyText ? JSON.parse(bodyText) : {};
    const msgs = Array.isArray(data.errors)
      ? data.errors.map((e) => e?.message || e?.longMessage).filter(Boolean).join("; ")
      : "";
    return msgs || data.message || bodyText.slice(0, 300);
  } catch {
    return bodyText.slice(0, 300);
  }
}

async function apiRequest(path, params = {}, { signal, env } = {}) {
  const cfg = envConfig(env);
  let last401Detail = "";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await getAccessToken({ force: attempt > 0, signal, env: cfg.name });
    const url = new URL(cfg.apiBase + path);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== "") {
        url.searchParams.set(key, String(value));
      }
    }
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        "X-EBAY-C-MARKETPLACE-ID": MARKETPLACE,
        Accept: "application/json",
      },
      signal,
    });

    if (response.status === 401 && attempt === 0) {
      // Consume the body (frees the connection) and keep its detail for the
      // fallback error if the retry also fails authentication.
      last401Detail = apiErrorDetail(await response.text());
      cachedToken = null;
      pendingToken = null;
      continue;
    }

    const bodyText = await response.text();
    let data;
    try {
      data = bodyText ? JSON.parse(bodyText) : {};
    } catch {
      if (response.ok) {
        throw new Error(
          `eBay Browse API returned invalid JSON (${response.status}): ${bodyText.slice(0, 200)}`,
        );
      }
      data = {};
    }
    if (!response.ok) {
      const detail = apiErrorDetail(bodyText);
      throw new Error(`eBay Browse API request failed (${response.status})${detail ? `: ${detail}` : ""}`);
    }
    return data;
  }
  throw new Error(
    `eBay Browse API authentication failed (401)${last401Detail ? `: ${last401Detail}` : ""}`,
  );
}

function asMoney(value) {
  if (!value || value.value === undefined || value.value === null) return null;
  const n = Number(value.value);
  if (!Number.isFinite(n)) return null;
  return { value: n, currency: value.currency || null };
}

function daysHoursLeft(iso) {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - Date.now();
  if (!Number.isFinite(ms)) return null;
  return Math.round((ms / 3_600_000) * 10) / 10;
}

function shippingSummary(item) {
  const options = Array.isArray(item.shippingOptions) ? item.shippingOptions : [];
  let min = null;
  for (const opt of options) {
    const cost = asMoney(opt?.shippingCost);
    if (!cost) continue;
    if (!min || cost.value < min.minCost) {
      min = {
        minCost: cost.value,
        currency: cost.currency,
        type: opt.type || opt.shippingCostType || null,
        service: opt.shippingServiceCode || null,
        carrier: opt.shippingCarrierCode || null,
      };
    }
  }
  return min;
}

function sellerSummary(seller) {
  if (!seller) return null;
  return {
    username: seller.username || null,
    feedbackPercentage: seller.feedbackPercentage ?? null,
    feedbackScore: seller.feedbackScore ?? null,
    accountType: seller.sellerAccountType || null,
  };
}

function locationSummary(loc) {
  if (!loc) return null;
  return {
    postalCode: loc.postalCode || null,
    country: loc.country || null,
  };
}

function allInPrice(price, shipping) {
  if (!price || !shipping) return null;
  if (shipping.currency && price.currency && shipping.currency !== price.currency) return null;
  return Math.round((price.value + shipping.minCost) * 100) / 100;
}

function stripHtml(value) {
  if (!value) return "";
  return String(value)
    .replace(/<(script|style)[^>]*>.*?<\/\1>/gis, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function bidCountOf(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeSummary(item) {
  const priceObj = asMoney(item.currentBidPrice || item.price);
  const shipping = shippingSummary(item);
  const allIn = allInPrice(priceObj, shipping);
  const bidCount = bidCountOf(item.bidCount);
  return {
    itemId: item.itemId || null,
    legacyItemId: item.legacyItemId || null,
    title: item.title || null,
    url: item.itemWebUrl || null,
    buyingOptions: Array.isArray(item.buyingOptions) ? item.buyingOptions : [],
    price: priceObj,
    shipping,
    allIn: allIn === null ? null : { value: allIn, currency: priceObj.currency },
    bidCount,
    endsAt: item.itemEndDate || null,
    hoursLeft: daysHoursLeft(item.itemEndDate),
    condition: item.condition || null,
    conditionId: item.conditionId || null,
    location: locationSummary(item.itemLocation),
    seller: sellerSummary(item.seller),
    image: item.image?.imageUrl || item.thumbnailImages?.[0]?.imageUrl || null,
    shortDescription: item.shortDescription
      ? stripHtml(item.shortDescription).slice(0, 600)
      : null,
  };
}

function normalizeDetail(item) {
  const price = asMoney(item.price);
  const currentBidPrice = asMoney(item.currentBidPrice);
  const effectivePrice = currentBidPrice || price;
  const shipping = shippingSummary(item);
  const allIn = allInPrice(effectivePrice, shipping);
  const descriptionText = stripHtml(item.description || item.shortDescription || "");
  const aspects = Array.isArray(item.localizedAspects)
    ? item.localizedAspects
    : Array.isArray(item.itemSpecifics)
      ? item.itemSpecifics
      : [];

  return {
    itemId: item.itemId || null,
    legacyItemId: item.legacyItemId || null,
    title: item.title || null,
    subtitle: item.subtitle || null,
    url: item.itemWebUrl || null,
    buyingOptions: Array.isArray(item.buyingOptions) ? item.buyingOptions : [],
    price,
    currentBidPrice,
    bidCount: bidCountOf(item.bidCount),
    shipping,
    allIn: allIn === null ? null : { value: allIn, currency: effectivePrice.currency },
    endsAt: item.itemEndDate || null,
    hoursLeft: daysHoursLeft(item.itemEndDate),
    condition: item.condition || null,
    conditionId: item.conditionId || null,
    conditionDescription: item.conditionDescription || null,
    location: locationSummary(item.itemLocation),
    seller: sellerSummary(item.seller),
    returns: item.returns || null,
    itemSpecifics: aspects
      .map((a) => ({ name: a?.name ?? null, value: a?.value ?? null }))
      .filter((a) => a.name || a.value),
    descriptionText: descriptionText.slice(0, 6000),
    descriptionTruncated: descriptionText.length > 6000,
    images: Array.isArray(item.additionalImages)
      ? [item.image, ...item.additionalImages]
          .filter(Boolean)
          .map((img) => img.imageUrl || img.url)
          .filter(Boolean)
          .slice(0, 8)
      : item.image?.imageUrl
        ? [item.image.imageUrl]
        : [],
  };
}

export function credentialStatus(env) {
  try {
    const cfg = envConfig(env);
    const creds = getCredentials(cfg.name);
    return { configured: true, environment: cfg.name, source: creds.source };
  } catch (error) {
    return { configured: false, error: error.message };
  }
}

export async function ebayStatus({ env, signal } = {}) {
  const cfg = envConfig(env);
  const creds = getCredentials(cfg.name);
  const token = await acquireToken({ signal, env: cfg.name });
  return {
    ok: true,
    environment: cfg.name,
    credentialsSource: creds.source,
    marketplace: MARKETPLACE,
    apiBase: cfg.apiBase,
    tokenExpiresInSeconds: Math.max(0, Math.round((token.expiresAt - Date.now()) / 1000)),
  };
}

export async function ebaySearch(input = {}, { env, signal } = {}) {
  const environment = resolveEnvironment(env ?? input.env);
  const query = String(input.query ?? "").trim();
  if (!query) throw new Error("query is required.");

  if (input.limit !== undefined && input.limit !== null && input.limit !== "") {
    if (!Number.isInteger(Number(input.limit))) throw new Error("limit must be an integer.");
  }
  if (input.offset !== undefined && input.offset !== null && input.offset !== "") {
    if (!Number.isInteger(Number(input.offset))) throw new Error("offset must be an integer.");
  }
  const limit = Math.min(Math.max(Number(input.limit) || 20, 1), 100);
  const offset = Math.max(Number(input.offset) || 0, 0);
  if (offset % limit !== 0) {
    throw new Error("offset must be a multiple of limit (eBay Browse API pagination rule).");
  }

  const sort = input.sort || "price";
  if (!SORTS.has(sort)) {
    throw new Error(`sort must be one of: ${[...SORTS].join(", ")}`);
  }

  const buying = input.buying_options || "both";
  if (!["both", "auction", "fixed"].includes(buying)) {
    throw new Error("buying_options must be one of: both, auction, fixed");
  }
  const buyingFilter =
    buying === "auction"
      ? "buyingOptions:{AUCTION}"
      : buying === "fixed"
        ? "buyingOptions:{FIXED_PRICE|BEST_OFFER}"
        : "buyingOptions:{AUCTION|FIXED_PRICE|BEST_OFFER}";

  const filters = [];
  const priceArg = (name, value) => {
    if (value === undefined || value === null || value === "") return null;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) {
      throw new Error(`${name} must be a finite number >= 0.`);
    }
    return n;
  };
  const minPrice = priceArg("min_price", input.min_price);
  const maxPrice = priceArg("max_price", input.max_price);
  if (minPrice !== null && maxPrice !== null && minPrice > maxPrice) {
    throw new Error("min_price must be <= max_price.");
  }
  if (minPrice !== null || maxPrice !== null) {
    const lo = minPrice !== null ? minPrice : 0;
    const hi = maxPrice !== null ? `..${maxPrice}` : "..";
    filters.push(`price:[${lo}${hi}]`, "priceCurrency:GBP");
  }
  if (input.uk_only !== false) filters.push("itemLocationCountry:GB");
  filters.push(buyingFilter);
  const filter = filters.join(",");

  const params = { q: query, limit, sort, filter };
  if (offset) params.offset = offset;
  if (input.category_id) params.category_ids = String(input.category_id);

  const data = await apiRequest("/item_summary/search", params, { signal, env: environment });
  const apiCount = Array.isArray(data.itemSummaries) ? data.itemSummaries.length : 0;
  let items = (data.itemSummaries || []).map(normalizeSummary);

  const maxTotal = priceArg("max_total", input.max_total);
  if (maxTotal !== null) {
    items = items.filter((item) => {
      if (item.allIn) return item.allIn.value <= maxTotal;
      if (item.price) return item.price.value <= maxTotal;
      return true;
    });
  }

  return {
    environment,
    query,
    filter,
    sort,
    limit,
    offset,
    apiReturned: apiCount,
    returned: items.length,
    totalReported: data.total ?? null,
    warnings: data.warnings || [],
    items,
  };
}

export async function ebayGetItem(itemId, { env, signal } = {}) {
  const environment = resolveEnvironment(env);
  const id = String(itemId ?? "").trim();
  if (!id) throw new Error("item_id is required.");
  const data = await apiRequest(`/item/${encodeURIComponent(id)}`, {}, { signal, env: environment });
  return { environment, ...normalizeDetail(data) };
}
