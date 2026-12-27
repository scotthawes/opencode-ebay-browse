// Read-only eBay UK Browse API tools for OpenCode.
// Uses the shared helper in ../lib/ebay-browse.mjs (Keychain or env credentials).

import { ebaySearch, ebayGetItem, ebayStatus } from "./lib/ebay-browse.mjs";

export default {
  id: "ebay-browse",

  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      editor.namespace({
        name: "ebay",
        description: "Read-only eBay UK Browse API search and item lookup",
      });

      editor.add({
        name: "status",
        description:
          "Check that eBay Browse API credentials are configured and a client-credentials token can be obtained. Prints no secrets.",
        input: {
          type: "object",
          properties: {
            env: {
              type: "string",
              enum: ["production", "sandbox"],
              description: "eBay environment. Default: EBAY_ENV or production.",
            },
          },
          additionalProperties: false,
        },
        options: { namespace: "ebay", codemode: true },
        execute: async (input, context) => ({
          content: JSON.stringify(
            await ebayStatus({ env: input?.env, signal: context?.signal }),
            null,
            2,
          ),
        }),
      });

      editor.add({
        name: "search",
        description:
          "Search live eBay UK listings through the official Browse API. Returns compact JSON with item price, minimum shipping, all-in estimate, bids, end time, condition, location and seller feedback. Defaults to UK sellers and both auctions and Buy It Now.",
        input: {
          type: "object",
          properties: {
            query: { type: "string", description: "eBay search keywords." },
            env: {
              type: "string",
              enum: ["production", "sandbox"],
              description: "eBay environment. Default: EBAY_ENV or production.",
            },
            min_price: {
              type: "number",
              description: "Minimum item price in GBP (excludes postage).",
            },
            max_price: {
              type: "number",
              description: "Maximum item price in GBP (excludes postage).",
            },
            max_total: {
              type: "number",
              description:
                "Maximum estimated all-in price in GBP (item + cheapest shipping), applied after the API search.",
            },
            buying_options: {
              type: "string",
              enum: ["both", "auction", "fixed"],
              description: "Listing format filter. Default: both.",
            },
            sort: {
              type: "string",
              enum: ["price", "-price", "newlyListed", "endingSoonest"],
              description: "Sort order. Default: price (lowest first).",
            },
            limit: {
              type: "integer",
              minimum: 1,
              maximum: 100,
              description: "Results per page. Default 20, maximum 100.",
            },
            offset: {
              type: "integer",
              minimum: 0,
              description: "Result offset; must be a multiple of limit.",
            },
            uk_only: {
              type: "boolean",
              description: "Restrict to items located in the UK. Default: true.",
            },
            category_id: {
              type: "string",
              description: "Optional eBay category id, e.g. 179 for PC Desktops & All-in-Ones.",
            },
          },
          required: ["query"],
          additionalProperties: false,
        },
        options: { namespace: "ebay", codemode: true },
        execute: async (input, context) => ({
          content: JSON.stringify(
            await ebaySearch(input, { env: input.env, signal: context?.signal }),
            null,
            2,
          ),
        }),
      });

      editor.add({
        name: "get_item",
        description:
          "Fetch full details for one eBay listing via the Browse API, including description text, item specifics, seller, shipping, returns and bid/end status.",
        input: {
          type: "object",
          properties: {
            item_id: {
              type: "string",
              description: "eBay Browse API item id, e.g. v1|1234567890|0.",
            },
            env: {
              type: "string",
              enum: ["production", "sandbox"],
              description: "eBay environment. Default: EBAY_ENV or production.",
            },
          },
          required: ["item_id"],
          additionalProperties: false,
        },
        options: { namespace: "ebay", codemode: true },
        execute: async (input, context) => ({
          content: JSON.stringify(
            await ebayGetItem(input.item_id, { env: input.env, signal: context?.signal }),
            null,
            2,
          ),
        }),
      });
    });
  },
};
