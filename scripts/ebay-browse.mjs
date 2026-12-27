#!/usr/bin/env bun
// CLI for the eBay Browse API helper.
// Usage:
//   ebay-browse.mjs status [--env production|sandbox]
//   ebay-browse.mjs search "OptiPlex 7060 Micro i7" --max-price 250 --max-total 250 --auction --limit 10
//   ebay-browse.mjs get-item "v1|1234567890|0"
//
// Environment defaults to EBAY_ENV (production if unset).

import {
  ebaySearch,
  ebayGetItem,
  ebayStatus,
} from "../lib/ebay-browse.mjs";

function usage() {
  console.error(`Usage:
  ebay-browse.mjs status
  ebay-browse.mjs search "<query>" [options]
    --min-price N       minimum item price (GBP)
    --max-price N       maximum item price (GBP, excludes postage)
    --max-total N       maximum estimated all-in price (item + shipping)
    --auction           auctions only
    --fixed             Buy It Now / Best Offer only
    --both              auctions and fixed price (default)
    --sort S            price | -price | newlyListed | endingSoonest
    --limit N           1-100 (default 20)
    --offset N          multiple of limit
    --category ID       eBay category id (e.g. 179)
    --no-uk             do not restrict to UK-located items
  ebay-browse.mjs get-item "<item id>"
  Global option: --env production|sandbox  (default: EBAY_ENV or production)`);

  process.exit(2);
}

function parseSearchArgs(args) {
  const input = { query: args.shift() || "" };
  while (args.length) {
    const arg = args.shift();
    if (arg === "--auction") input.buying_options = "auction";
    else if (arg === "--fixed") input.buying_options = "fixed";
    else if (arg === "--both") input.buying_options = "both";
    else if (arg === "--no-uk") input.uk_only = false;
    else if (arg === "--min-price") input.min_price = Number(args.shift());
    else if (arg === "--max-price") input.max_price = Number(args.shift());
    else if (arg === "--max-total") input.max_total = Number(args.shift());
    else if (arg === "--sort") input.sort = args.shift();
    else if (arg === "--limit") input.limit = Number(args.shift());
    else if (arg === "--offset") input.offset = Number(args.shift());
    else if (arg === "--category") input.category_id = args.shift();
    else {
      console.error(`Unknown option: ${arg}`);
      usage();
    }
  }
  return input;
}

function takeEnv(args) {
  const idx = args.indexOf("--env");
  if (idx === -1) return undefined;
  const value = args[idx + 1];
  if (!value) {
    console.error("--env requires a value: production or sandbox");
    usage();
  }
  args.splice(idx, 2);
  return value;
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === "--help" || command === "-h") usage();
  const env = takeEnv(args);

  let result;
  if (command === "status") {
    result = await ebayStatus({ env });
  } else if (command === "search") {
    result = await ebaySearch(parseSearchArgs(args), { env });
  } else if (command === "get-item") {
    if (!args[0]) usage();
    result = await ebayGetItem(args[0], { env });
  } else {
    usage();
  }
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error(`ebay-browse: ${error.message}`);
  process.exit(1);
});
