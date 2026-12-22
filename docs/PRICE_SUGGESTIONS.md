# Price suggestions (phase 1)

**Dashboard → Price suggestions** (admin and super_admin) compares our selling
prices with what competitors charge for the same products, and suggests a
price that stays above a minimum margin. Prices change only when staff press
**Apply**.

## Recording competitor prices

Record the shelf selling price for the **same pack** we sell. For example, a
50kg bag of BUA rice, not a price per kg and not a different brand. Supplier
costs do not go here; they stay on the product as its cost.

- **One price:** open **Prices** on a product row and use *Add a competitor price*.
- **Many prices:** *Import competitor prices from a spreadsheet (CSV)*. Download
  the template, fill one row per price, save as CSV and upload. Columns:
  `sku,source_name,source_type,price_naira,observed_on,source_url,location,note`.
  `source_type` is `online`, `market` or `wholesale`; dates are `YYYY-MM-DD`.
  Every row is checked first. If one row is wrong (unknown SKU, future date,
  bad price), nothing is saved and every problem is listed by line.
- A wrong entry can be deleted from the product's price list.

Useful sources: online shops (OjaOba, Jumia, Supermart, CBN Coop Mall),
wholesale apps (TradeDepot, Omnibiz, Sabi) and open markets (for example
Mile 12 or Dawanau) visited by staff.

## How the suggestion is calculated

```
minimum   = cost × (1 + minimum margin), plus catalog insurance
market    = median of the latest price from each source, within the age limit
target    = market × "price vs market"
suggested = target rounded to the nearest step, never below the minimum
```

Only the latest price from each source counts, so one shop entered many times
cannot outweigh the others. Prices older than the age limit, or dated in the
future, are ignored. Dates use the Lagos calendar day.

Defaults: 5% minimum margin, 100% of market, 14 days, 2 sources, round to ₦50.
**Suggestion rules** sets the default and optional per-category rules, such as
97% for rice so we sit 3% below the market on items customers compare.

Warnings on each row:

| Warning | Meaning |
| --- | --- |
| No recent prices | No competitor price within the age limit, so there is no suggestion. |
| Few sources | Fewer sources than the rule asks for. |
| Market below our minimum | Matching the market would break the minimum margin. The suggestion is held at the minimum; look for a better supplier price. |
| Big change | The suggestion moves the price by 10% or more. |
| No cost | No supplier cost on the product, so the minimum cannot be checked. |

## Applying a suggestion

**Apply** asks for confirmation, then sets the product's selling price to the
suggestion. The server recalculates first and refuses with “Reload and review”
if the suggestion changed since the page loaded. Applying:

- switches a *Cost + markup + insurance* product to a manual price (the cost
  is kept, so the minimum keeps working);
- removes any discount on the product;
- leaves existing orders at the prices they were placed at. Saved carts
  refresh prices as they already do.

## Activation

Apply migration `0037_price_observations` through the normal release process.
It adds the `price_observations` table and the `price_suggestion_policy`
config row with the defaults above. Deploy the API and web changes together.

Admin endpoints (admin/super_admin):

- `GET /v1/admin/catalog/price-suggestions`
- `GET|PUT /v1/admin/catalog/price-suggestions/policy`
- `POST /v1/admin/catalog/price-suggestions/:productId/apply` with `{ expectedPriceNaira }`
- `POST /v1/admin/catalog/price-observations`
- `POST /v1/admin/catalog/price-observations/import` with `{ rows: [...] }` (at most 1,000)
- `DELETE /v1/admin/catalog/price-observations/:id`

## Not in phase 1

Automatic collection from online shops, market-trend alerts from World Bank
and NBS food price data, and learning from our own sales how customers respond
to price changes.
