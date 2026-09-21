I have a personal finance tracker with a Bills / Subscriptions feature. I want to add support for bills denominated in foreign currencies, starting with USD → MNT.

Please inspect the existing codebase first and follow its current architecture, patterns, naming conventions, database design, job scheduling approach, error handling, and testing style. Do not introduce a new framework or major dependency unless necessary.

## Goal

I should be able to create a subscription such as:

* Name: Netflix
* Amount: 7.99
* Currency: USD
* Billing currency / base currency: MNT

The backend should automatically calculate the approximate MNT amount using the latest relevant Golomt Bank exchange rate.

I do NOT want to manually calculate and enter the MNT amount.

## Exchange-rate source

Use Golomt Bank's exchange endpoint:

`GET https://www.golomtbank.com/api/exchange?date=YYYYMMDD`

Example:

`https://www.golomtbank.com/api/exchange?date=20260921`

The response contains currencies under:

`result.<CURRENCY>`

For USD, an example structure is:

```json
{
  "result": {
    "USD": {
      "fixcurcode": "USD",
      "varcurcode": "MNT",
      "mongolbank": {
        "cvalue": 3595.64
      },
      "cash_buy": {
        "cvalue": 3587
      },
      "cash_sell": {
        "cvalue": 3614
      },
      "non_cash_buy": {
        "cvalue": 3587
      },
      "non_cash_sell": {
        "cvalue": 3597
      }
    }
  }
}
```

## Which rate to use

For foreign subscriptions/card payments, use:

`result.<currency>.non_cash_sell.cvalue`

For example:

`result.USD.non_cash_sell.cvalue`

The reason is that the user has MNT and effectively needs the bank to sell the foreign currency electronically to cover the foreign-currency payment.

Do NOT use:

* `cash_buy`
* `cash_sell`
* `non_cash_buy`
* `mongolbank.cvalue`

for subscription conversion unless the existing application has another explicit use case for those values.

Example:

USD non-cash sell rate = 3597 MNT/USD

Netflix = $7.99

Estimated amount:

`7.99 * 3597 = 28740.03 MNT`

## Architecture

Please implement this as a proper exchange-rate service rather than putting HTTP calls directly inside subscription logic.

Something conceptually similar to:

```text
ExchangeRateService
    ├── fetch rates from Golomt
    ├── validate response
    ├── persist latest rates
    └── provide getRate(from, to)

Bills / Subscriptions
    └── uses ExchangeRateService
```

Adapt this to the architecture already present in the repository.

## Database / persistence

Inspect the existing database schema and migrations.

Add an exchange-rate table/model if one does not already exist.

Conceptually, I want to retain enough information to know:

* source currency, e.g. USD
* target currency, currently MNT
* rate
* rate type, e.g. `non_cash_sell`
* provider/source, e.g. `golomt`
* rate date
* fetched/updated timestamp

For example:

```text
exchange_rates

id
base_currency
quote_currency
rate
rate_type
provider
rate_date
created_at
updated_at
```

Follow the project's existing schema conventions rather than blindly using these exact names.

Prefer storing rates rather than fetching Golomt every time a subscription is viewed.

## Daily synchronization

There should be a scheduled backend job that updates exchange rates once per day at midnight Mongolia time:

`Asia/Ulaanbaatar`

Use the project's existing cron/job scheduler if one exists.

The job should:

1. Determine today's date in `Asia/Ulaanbaatar`.
2. Format it as `YYYYMMDD`.
3. Call Golomt's exchange endpoint.
4. Validate the response.
5. Extract supported currencies.
6. Store/update their `non_cash_sell.cvalue` rates.
7. Avoid duplicate records for the same currency/date/rate type/provider.
8. Record the timestamp of the last successful FX refresh.
9. Log failures appropriately.

At minimum USD → MNT must work.

However, because Golomt returns multiple currencies (EUR, CNY, RUB, JPY, GBP, CHF, KRW, HKD, AUD, CAD, SGD, SEK, NZD, TRY, AED, etc.), design the implementation so these currencies can also be stored without requiring separate API calls.

Do not treat XAU/XAG as ordinary currencies unless the application already supports commodities.

## Reliability / fallback behavior

Golomt's endpoint is not a documented public API, so code defensively.

Handle:

* network failure
* non-2xx HTTP responses
* malformed JSON
* missing `result`
* missing requested currency
* missing `non_cash_sell`
* null/non-numeric/zero/negative rates
* timeout
* unexpected schema changes

A temporary Golomt failure must NOT destroy the last valid rate in the database.

If today's refresh fails, keep using the most recent successfully stored rate.

Track the timestamp/date of the last successful refresh separately from the last attempted refresh if needed.

When converting an amount, return enough metadata that the backend/frontend can know which rate was used, for example:

```json
{
  "originalAmount": 7.99,
  "originalCurrency": "USD",
  "convertedAmount": 28740.03,
  "convertedCurrency": "MNT",
  "exchangeRate": 3597,
  "exchangeRateDate": "2026-09-21",
  "exchangeRateProvider": "golomt",
  "exchangeRateType": "non_cash_sell"
}
```

Adapt the actual API response to existing project conventions.

## Stale exchange-rate warning in the UI

If the daily exchange-rate refresh fails and the application is using an older stored rate, show a visible warning at the top of the relevant Bills / Subscriptions components.

The warning should be based on the **last successful exchange-rate refresh**, not the last cron attempt.

For example:

`Last Updated: 2 days ago`

or, if appropriate to the existing UI:

`Exchange rates last updated 2 days ago.`

Requirements:

* Show the warning when the latest usable FX data is stale because one or more scheduled refreshes failed.
* Place it near the top of the relevant Bills / Subscriptions view/component so it is noticeable before the converted amounts.
* Do not block the user from using the app; continue using the most recent valid stored exchange rate.
* Do not show a misleading "updated today" timestamp when the cron ran but failed.
* Prefer relative wording such as:

  * `Last Updated: 1 day ago`
  * `Last Updated: 3 days ago`
* If the project already has a standard warning/banner/alert component, reuse it.
* The frontend should receive the last successful refresh timestamp from the backend rather than deriving it from unrelated subscription timestamps.
* If the application renders multiple FX-converted subscription components on the same screen, avoid showing the same warning redundantly on every row/card. Prefer one contextual warning at the top of the section/page.
* If today's refresh succeeds, the warning should disappear automatically.

If useful, expose metadata conceptually similar to:

```json
{
  "fxStatus": {
    "lastSuccessfulRefreshAt": "2026-09-19T00:02:15+08:00",
    "isStale": true,
    "staleDays": 2
  }
}
```

Follow existing API naming conventions instead of using these exact field names blindly.

## Bills / subscriptions behavior

Inspect the existing bill/subscription model and UI/API flow.

Foreign-currency subscriptions should preserve the ORIGINAL amount and currency.

For example, do not replace:

`$7.99 USD`

with:

`₮28,740.03`

in storage.

The subscription should retain:

```text
amount = 7.99
currency = USD
```

and the MNT amount should be calculated from the latest stored exchange rate.

This matters because the USD subscription price may remain $7.99 while the MNT equivalent changes every day.

If the application already stores a user's primary/base currency, use that rather than hard-coding MNT where appropriate. For this implementation, Golomt rates are MNT-based, so only perform conversions that can be correctly derived from available rates.

## Billing-period behavior

The daily cron should update the exchange-rate data, not mutate the original subscription amount.

Whenever the application displays/calculates upcoming subscription expenses, use the latest available rate.

For actual historical transactions, do NOT retroactively change previously recorded transaction values just because today's FX rate changed.

If the existing application creates a transaction when a bill becomes due/paid, preserve the conversion/rate used for that transaction so historical financial records remain stable.

Please inspect how the project currently distinguishes:

* recurring bill definition
* upcoming/projected bill
* actual transaction/payment

and integrate appropriately.

## Precision

Do not use floating-point arithmetic carelessly for monetary values.

Follow whatever decimal/money representation the project already uses.

For example, if Decimal is available:

`7.99 × 3597 = 28740.03`

Use appropriate precision internally and only round according to existing money-display/storage rules.

Do not prematurely round the FX rate.

## Initial rate

A newly created foreign-currency subscription should not need to wait until the next midnight cron run.

If no usable exchange rate exists in the database, the backend may fetch the current Golomt rate immediately, save it, and then perform the conversion.

If a recent stored rate exists, use it instead of making unnecessary requests.

## Historical/date considerations

Golomt's API accepts a date parameter.

Keep the fetching implementation date-aware:

`/api/exchange?date=YYYYMMDD`

This will make it possible to retrieve a rate for a particular billing/transaction date later.

Do not build a large historical backfill feature unless it naturally fits the current implementation, but avoid designing the service in a way that prevents historical lookup.

## Security and configuration

Do not expose Golomt fetching logic unnecessarily to the frontend.

The backend should call Golomt.

Put values such as:

* endpoint URL
* timeout
* provider identifier

in appropriate configuration/constants following project conventions.

No API key is required.

## Tests

Add tests consistent with the existing test framework.

At minimum cover:

1. Correct parsing of USD `non_cash_sell.cvalue`.
2. `$7.99 × 3597 = ₮28,740.03`.
3. Other currencies can be parsed from the same response.
4. Missing USD/non_cash_sell is handled safely.
5. Invalid rate is rejected.
6. HTTP/network failure preserves the previous stored rate.
7. Cron sync upserts rather than creating duplicate rates.
8. Conversion falls back to the latest valid stored rate if today's fetch fails.
9. Original subscription amount/currency remain unchanged after FX updates.
10. Historical transactions are not recalculated when the latest exchange rate changes.
11. Last successful refresh timestamp only advances after a successful FX refresh.
12. A failed cron run does not falsely update the successful-refresh timestamp.
13. Stale FX data causes the UI warning to appear.
14. The warning displays the correct relative age, e.g. `Last Updated: 2 days ago`.
15. A successful refresh removes the stale-data warning.
16. Multiple subscription rows do not render redundant copies of the same stale-rate warning when a single section-level warning is appropriate.

Mock Golomt HTTP responses in automated tests. Do not make tests depend on the real Golomt website.

## Documentation

Add a short comment/README documentation explaining:

* Golomt is the FX data provider.
* `non_cash_sell` is intentionally used for foreign electronic/card-payment estimates.
* rates are estimates for budgeting purposes and actual card settlement may differ because of card-network timing, bank fees, or settlement rules.
* the external endpoint is undocumented and therefore the implementation intentionally retains the last valid rate when refreshes fail.
* stale-rate status is based on the last successful refresh, and the UI warns the user when older FX data is being used.

## Implementation process

Before changing code:

1. Inspect the repository.
2. Identify the current backend framework.
3. Identify the database/ORM.
4. Find the bill/subscription model and relevant APIs.
5. Find the existing scheduler/cron mechanism.
6. Find how currencies/money are represented.
7. Find how actual transactions versus projected bills are handled.
8. Find the Bills / Subscriptions UI components and existing warning/alert patterns.

Then implement the feature using the existing architecture.

After implementation:

1. Run formatting/linting.
2. Run relevant tests.
3. Run the broader test suite if practical.
4. Report which files were changed.
5. Explain any schema migration.
6. Explain the cron behavior.
7. Explain exactly when FX conversion happens.
8. Explain how last-successful-refresh state is tracked.
9. Explain when the stale-rate warning appears and disappears.
10. Mention any assumptions you had to make.
11. Do not silently change unrelated code.
