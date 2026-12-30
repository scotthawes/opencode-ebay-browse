import { test, expect } from "bun:test";
import {
  ebaySearch,
  ebayGetItem,
  ebayStatus,
  credentialStatus,
} from "../lib/ebay-browse.mjs";

process.env.EBAY_CLIENT_ID = "dummy-client";
process.env.EBAY_CLIENT_SECRET = "dummy-secret";
process.env.EBAY_ENV = "production";

const calls = [];
let tokenDelayMs = 0;
let badJsonSearch = false;
let searchOverride = null; // {status, body}
let tokenOverride = null; // {status, body}
let browse401Mode = null; // "once" | "always" — stateful 401 stub for retry-path tests
let browse401Count = 0;

globalThis.fetch = async (url, init = {}) => {
  const target = String(url);
  calls.push({
    url: target,
    method: init.method || "GET",
    body: init.body ? String(init.body) : null,
  });

  if (target.includes("/identity/v1/oauth2/token")) {
    if (tokenOverride) return new Response(tokenOverride.body, { status: tokenOverride.status });
    if (tokenDelayMs) await new Promise((r) => setTimeout(r, tokenDelayMs));
    expect(init.method).toBe("POST");
    expect(String(init.headers.Authorization)).toMatch(/^Basic /);
    expect(String(init.body)).toContain("grant_type=client_credentials");
    return new Response(JSON.stringify({ access_token: "fake-token", expires_in: 7200 }), {
      status: 200,
    });
  }

  if (target.includes("/item_summary/search")) {
    if (browse401Mode === "always" || (browse401Mode === "once" && browse401Count++ === 0)) {
      return new Response(
        JSON.stringify({ errors: [{ message: "Invalid access token (revoked)" }] }),
        { status: 401 },
      );
    }
    if (searchOverride) return new Response(searchOverride.body, { status: searchOverride.status });
    if (badJsonSearch) return new Response("<html>not json</html>", { status: 200 });
    expect(init.headers["X-EBAY-C-MARKETPLACE-ID"]).toBe("EBAY_GB");
    expect(target).toContain("itemLocationCountry%3AGB");
    return new Response(
      JSON.stringify({
        total: 2,
        itemSummaries: [
          {
            itemId: "v1|111|0",
            title: "Test Mini PC",
            itemWebUrl: "https://www.ebay.co.uk/itm/111",
            price: { value: 200, currency: "GBP" },
            shippingOptions: [
              { shippingCost: { value: 5, currency: "GBP" }, type: "STANDARD" },
            ],
            buyingOptions: ["AUCTION"],
            bidCount: 4,
            itemEndDate: new Date(Date.now() + 3_600_000).toISOString(),
            condition: "Used",
            itemLocation: { postalCode: "SW1", country: "GB" },
            seller: { username: "seller1", feedbackPercentage: "99.5", feedbackScore: 100 },
          },
          {
            itemId: "v1|222|0",
            title: "Just over budget after postage",
            itemWebUrl: "https://www.ebay.co.uk/itm/222",
            price: { value: 249, currency: "GBP" },
            shippingOptions: [
              { shippingCost: { value: 6, currency: "GBP" }, type: "STANDARD" },
            ],
            buyingOptions: ["FIXED_PRICE"],
            itemEndDate: null,
            bidCount: null,
            condition: "Used",
          },
        ],
      }),
      { status: 200 },
    );
  }

  if (target.includes("/item/")) {
    if (searchOverride) return new Response(searchOverride.body, { status: searchOverride.status });
    return new Response(
      JSON.stringify({
        itemId: "v1|111|0",
        title: "Test Mini PC",
        description: "<p>PSU included</p>",
        localizedAspects: [{ name: "Processor", value: "i7-8700T" }],
        price: { value: 200, currency: "GBP" },
      }),
      { status: 200 },
    );
  }

  return new Response("not found", { status: 404 });
};

test("status, search normalization and item lookup", async () => {
  calls.length = 0;
  const status = await ebayStatus();
  expect(status.ok).toBe(true);
  expect(status.environment).toBe("production");
  expect(status.credentialsSource).toBe("environment");
  expect(status.apiBase).toBe("https://api.ebay.com/buy/browse/v1");
  expect(status.tokenExpiresInSeconds).toBeGreaterThan(0);

  const search = await ebaySearch({
    query: "mini pc",
    max_price: 250,
    max_total: 250,
    buying_options: "both",
    sort: "endingSoonest",
    limit: 10,
  });

  expect(search.apiReturned).toBe(2);
  expect(search.returned).toBe(1);
  expect(search.items[0].allIn).toEqual({ value: 205, currency: "GBP" });
  expect(search.items[0].bidCount).toBe(4);
  expect(search.filter).toContain("price:[0..250]");
  expect(search.filter).toContain("buyingOptions:{AUCTION|FIXED_PRICE|BEST_OFFER}");

  const item = await ebayGetItem("v1|111|0");
  expect(item.descriptionText).toBe("PSU included");
  expect(item.itemSpecifics).toEqual([{ name: "Processor", value: "i7-8700T" }]);

  // One token request was cached for the search and item calls.
  expect(calls.filter((call) => call.url.includes("/oauth2/token"))).toHaveLength(1);
  expect(calls.filter((call) => call.url.includes("/item_summary/search"))).toHaveLength(1);
});

test("sandbox environment targets sandbox endpoints", async () => {
  calls.length = 0;
  const status = await ebayStatus({ env: "sandbox" });
  expect(status.ok).toBe(true);
  expect(status.environment).toBe("sandbox");
  expect(status.apiBase).toBe("https://api.sandbox.ebay.com/buy/browse/v1");
  expect(status.credentialsSource).toBe("environment");

  const search = await ebaySearch(
    { query: "mini pc", limit: 10, max_total: 250 },
    { env: "sandbox" },
  );
  expect(search.environment).toBe("sandbox");
  expect(search.returned).toBe(1);

  const tokenCalls = calls.filter((call) => call.url.includes("/oauth2/token"));
  expect(tokenCalls).toHaveLength(1);
  expect(tokenCalls[0].url).toBe("https://api.sandbox.ebay.com/identity/v1/oauth2/token");
  const apiCalls = calls.filter((call) => call.url.includes("/item_summary/search"));
  expect(apiCalls).toHaveLength(1);
  expect(apiCalls[0].url.startsWith("https://api.sandbox.ebay.com/buy/browse/v1/")).toBe(true);

  // The production token was cached earlier; sandbox must not reuse it.
  await expect(ebayStatus({ env: "staging" })).rejects.toThrow(/env must be one of/);
});

test("missing bidCount normalizes to null, not 0", async () => {
  const search = await ebaySearch({ query: "mini pc", limit: 10 });
  expect(search.items[1].bidCount).toBeNull();
  expect(search.items[0].bidCount).toBe(4);
});

test("concurrent token requests share one in-flight POST", async () => {
  const prevId = process.env.EBAY_CLIENT_ID;
  process.env.EBAY_CLIENT_ID = "concurrent-client"; // fresh cache key
  calls.length = 0;
  tokenDelayMs = 50;
  try {
    const results = await Promise.all([ebayStatus(), ebayStatus(), ebayStatus()]);
    expect(results.every((r) => r.ok)).toBe(true);
    expect(calls.filter((c) => c.url.includes("/oauth2/token"))).toHaveLength(1);
  } finally {
    tokenDelayMs = 0;
    process.env.EBAY_CLIENT_ID = prevId;
  }
});

test("keychain failure is surfaced, not reported as 'not configured'", async () => {
  const prevId = process.env.EBAY_CLIENT_ID;
  const prevSecret = process.env.EBAY_CLIENT_SECRET;
  delete process.env.EBAY_CLIENT_ID;
  delete process.env.EBAY_CLIENT_SECRET;
  try {
    const status = credentialStatus();
    if (process.platform === "darwin") return; // security exists; not-found is 'not configured'
    expect(status.configured).toBe(false);
    // On this host /usr/bin/security is absent, so the error must name the
    // keychain/security failure rather than the blanket 'not configured' hint.
    expect(status.error).toMatch(/keychain|security/i);
    expect(status.error).not.toMatch(/credentials are not configured/i);
  } finally {
    process.env.EBAY_CLIENT_ID = prevId;
    process.env.EBAY_CLIENT_SECRET = prevSecret;
  }
});

test("invalid search inputs are rejected, not silently ignored", async () => {
  await expect(ebaySearch({ query: "x", buying_options: "aucton" })).rejects.toThrow(
    /buying_options must be one of/,
  );
  await expect(ebaySearch({ query: "x", min_price: "abc" })).rejects.toThrow(
    /min_price must be a finite number >= 0/,
  );
  await expect(ebaySearch({ query: "x", max_price: -5 })).rejects.toThrow(
    /max_price must be a finite number >= 0/,
  );
  await expect(ebaySearch({ query: "x", max_total: Number.NaN })).rejects.toThrow(
    /max_total must be a finite number >= 0/,
  );
  await expect(ebaySearch({ query: "x", min_price: 300, max_price: 100 })).rejects.toThrow(
    /min_price must be <= max_price/,
  );
  await expect(ebaySearch({ query: "x", limit: 2.5 })).rejects.toThrow(/limit must be an integer/);
  await expect(ebaySearch({ query: "x", limit: 10, offset: 5.5 })).rejects.toThrow(
    /offset must be an integer/,
  );
});

test("non-JSON 2xx response throws instead of returning empty results", async () => {
  badJsonSearch = true;
  try {
    await expect(ebaySearch({ query: "mini pc", limit: 10 })).rejects.toThrow(/invalid JSON/i);
  } finally {
    badJsonSearch = false;
  }
});

test("rotating the client secret invalidates the cached token", async () => {
  const prevSecret = process.env.EBAY_CLIENT_SECRET;
  process.env.EBAY_CLIENT_ID = "dummy-client";
  process.env.EBAY_CLIENT_SECRET = prevSecret;
  await ebayStatus(); // warm cache for dummy-client + original secret
  calls.length = 0;
  process.env.EBAY_CLIENT_SECRET = "rotated-secret";
  try {
    await ebayStatus();
    expect(calls.filter((c) => c.url.includes("/oauth2/token"))).toHaveLength(1);
  } finally {
    process.env.EBAY_CLIENT_SECRET = prevSecret;
  }
});

test("CLI rejects surplus args, duplicate --env, and supports --env=<value>", async () => {
  const run = (args) =>
    Bun.spawnSync([process.execPath, "scripts/ebay-browse.mjs", ...args], {
      cwd: import.meta.dir + "/..",
      env: { ...process.env, EBAY_CLIENT_ID: "dummy", EBAY_CLIENT_SECRET: "dummy" },
    });
  const surplus = run(["status", "junk"]);
  expect(surplus.exitCode).toBe(2);
  expect(surplus.stderr.toString()).toMatch(/Usage:/);
  const surplusItem = run(["get-item", "v1|1|0", "extra"]);
  expect(surplusItem.exitCode).toBe(2);
  const dupEnv = run(["status", "--env", "sandbox", "--env", "production"]);
  expect(dupEnv.exitCode).toBe(2);
  const dupEnvEq = run(["status", "--env=sandbox", "--env=production"]);
  expect(dupEnvEq.exitCode).toBe(2);
  // --env=<value> is parsed (invalid value reaches env validation, exit 1, no network)
  const eqForm = run(["status", "--env=staging"]);
  expect(eqForm.exitCode).toBe(1);
  expect(eqForm.stderr.toString()).toMatch(/env must be one of/);
  // missing option value is a usage error, not a silent unfiltered search
  const missingVal = run(["search", "x", "--max-price"]);
  expect(missingVal.exitCode).toBe(2);
});

test("non-JSON variants: 201, get-item, 500 detail, token errors, empty 200", async () => {
  calls.length = 0;
  searchOverride = { status: 201, body: "not json" };
  await expect(ebaySearch({ query: "x", limit: 10 })).rejects.toThrow(
    /returned invalid JSON \(201\)/,
  );
  expect(calls.filter((c) => c.url.includes("/item_summary/search"))).toHaveLength(1);

  await expect(ebayGetItem("v1|1|0")).rejects.toThrow(/returned invalid JSON \(201\)/);

  searchOverride = { status: 500, body: "not json at all" };
  await expect(ebaySearch({ query: "x", limit: 10 })).rejects.toThrow(
    /request failed \(500\): not json at all/,
  );
  searchOverride = null;

  const prevId = process.env.EBAY_CLIENT_ID;
  process.env.EBAY_CLIENT_ID = "token-err-client";
  tokenOverride = { status: 200, body: "not json" };
  await expect(ebayStatus()).rejects.toThrow(/eBay OAuth returned invalid JSON/);
  tokenOverride = { status: 200, body: JSON.stringify({ expires_in: 7200 }) };
  await expect(ebayStatus()).rejects.toThrow(/did not include an access token/);
  tokenOverride = null;
  process.env.EBAY_CLIENT_ID = prevId;

  searchOverride = { status: 200, body: "" };
  const empty = await ebaySearch({ query: "x", limit: 10 });
  expect(empty.apiReturned).toBe(0);
  expect(empty.returned).toBe(0);
  searchOverride = null;
});

test("validation rejects before any fetch (query/sort/pagination/item_id)", async () => {
  const cases = [
    () => ebaySearch({ query: "" }),
    () => ebaySearch({ query: "   " }),
    () => ebaySearch({}),
    () => ebaySearch({ query: "x", sort: "cheapest" }),
    () => ebaySearch({ query: "x", limit: 10, offset: 15 }),
    () => ebaySearch({ query: "x", limit: "abc" }),
    () => ebaySearch({ query: "x", min_price: Infinity }),
    () => ebayGetItem(""),
    () => ebayGetItem("   "),
    () => ebayGetItem(),
  ];
  for (const runCase of cases) {
    calls.length = 0;
    await expect(runCase()).rejects.toThrow();
    expect(calls).toHaveLength(0);
  }
  await expect(ebaySearch({ query: "x", sort: "cheapest" })).rejects.toThrow(
    /sort must be one of/,
  );
  await expect(ebaySearch({ query: "x", limit: 10, offset: 15 })).rejects.toThrow(
    /offset must be a multiple of limit/,
  );
  await expect(ebayGetItem("")).rejects.toThrow(/item_id is required/);
});

test("401 once: token refreshed and request retried successfully", async () => {
  const prevId = process.env.EBAY_CLIENT_ID;
  process.env.EBAY_CLIENT_ID = "issue5-once-client";
  calls.length = 0;
  browse401Mode = "once";
  browse401Count = 0;
  try {
    const search = await ebaySearch({ query: "mini pc", limit: 10 });
    expect(search.returned).toBe(2);
    expect(calls.filter((c) => c.url.includes("/oauth2/token"))).toHaveLength(2);
    expect(calls.filter((c) => c.url.includes("/item_summary/search"))).toHaveLength(2);
  } finally {
    browse401Mode = null;
    process.env.EBAY_CLIENT_ID = prevId;
  }
});

test("persistent 401: rejects with server detail, bounded retries", async () => {
  const prevId = process.env.EBAY_CLIENT_ID;
  process.env.EBAY_CLIENT_ID = "issue5-always-client";
  calls.length = 0;
  browse401Mode = "always";
  try {
    await expect(ebaySearch({ query: "mini pc", limit: 10 })).rejects.toThrow(
      /401.*Invalid access token \(revoked\)/,
    );
    expect(calls.filter((c) => c.url.includes("/oauth2/token"))).toHaveLength(2);
    expect(calls.filter((c) => c.url.includes("/item_summary/search"))).toHaveLength(2);
  } finally {
    browse401Mode = null;
    process.env.EBAY_CLIENT_ID = prevId;
  }
});

test("CLI argv edge cases are usage errors (exit 2)", async () => {
  const run = (args) =>
    Bun.spawnSync([process.execPath, "scripts/ebay-browse.mjs", ...args], {
      cwd: import.meta.dir + "/..",
      env: { ...process.env, EBAY_CLIENT_ID: "dummy", EBAY_CLIENT_SECRET: "dummy" },
    });
  const cases = [
    ["status", "--env"],
    ["status", "--env="],
    ["status", "--env", "--auction"],
    ["status", "--env", "sandbox", "--env=production"],
    ["search", "x", "--limit"],
    ["search", "x", "--sort", "--limit", "5"],
    ["search", "x", "extra-positional"],
    ["search", "x", "--bogus"],
    ["get-item"],
    ["status", "--env", "sandbox", "junk"],
    ["--env", "sandbox", "status"],
  ];
  for (const args of cases) {
    const res = run(args);
    expect([args.join(" "), res.exitCode]).toEqual([args.join(" "), 2]);
    expect(res.stderr.toString()).toMatch(/Usage:/);
  }
  expect(run(["status", "--env"]).stderr.toString()).toMatch(/--env requires a value/);
  expect(run(["status", "--env", "sandbox", "--env=production"]).stderr.toString()).toMatch(
    /Duplicate --env/,
  );
  expect(run(["search", "x", "extra-positional"]).stderr.toString()).toMatch(
    /Unknown option: extra-positional/,
  );
});
