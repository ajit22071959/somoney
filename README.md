# somoney

**Every month, a plan.** A monthly budget planner by category, with a simple chart, an export to CSV (a spreadsheet file), bill splitting, and a Rates tab for the rupee against popular currencies plus gold and silver.

Live: <https://ajit22071959.github.io/somoney/>

It is a static page: no backend, no account, no build step. Your budget is kept in your browser's `localStorage` and never leaves your device.

## What it does

- **Months.** Previous / next month buttons and a month picker. Each month has its own income and planned amounts. *Copy last month's budgets* copies the income and planned amounts of the month before (never the expenses) and can be undone.
- **Categories.** Starts with Rent, Groceries, Transport, Utilities, Eating out, Shopping, Health, Savings and Other. Add, rename, recolour and delete them. Categories are shared by every month; planned amounts are per month. Deleting a category moves its expenses to *Other* (or to *Uncategorised* if Other is gone), and can be undone.
- **Expenses.** Date, category, amount and an optional note; edit or delete any of them. Each category shows planned, spent and what is left, with a progress bar that turns **amber from 80% of the plan** and **red once you are over it** (spending on a category with nothing planned counts as over).
- **Totals.** Income, planned, spent, **remaining** (income − spent) and **unallocated** (income − planned).
- **Charts**, drawn with plain SVG (no libraries): a donut of spending by category and planned-vs-spent bars per category. Both carry text labels for screen readers, and the donut has a text legend.
- **Export.** The current month's expenses and a category summary as CSV (UTF-8 with a byte-order mark, CRLF line ends, ISO dates, plain numbers, so they open cleanly in Excel, Numbers and Google Sheets). A full JSON backup can be downloaded and imported again to move your data (the budget and any split groups) to another device. Older backups that have no groups still import. Import checks the whole file first and refuses anything malformed.
- **Currency.** Rupees (₹, with lakh/crore grouping such as 1,00,000) by default; pick another from the list in the header. Formatting uses `Intl.NumberFormat`.
- **Split.** A second tab, *Split*, keeps groups of friends, the bills between them, and a settle-up list of the fewest payments that clear the balances (`A pays B ₹X`). Groups are stored separately from the budget, in the same browser. A share link carries the group in the address itself (compressed when the browser allows, with a plain fallback) so anyone can open the same split, read-only, and import it. You can also copy a short summary for WhatsApp. There is no server.
- **Rates.** A third tab, *Rates*, shows the rupee against popular currencies, a 30-day dollar sparkline, and international gold and silver spot prices converted the Indian way (gold per 10 g in 24K and 22K, silver per kg). The page is static, so it fetches free, no-key, CORS-enabled public APIs in the browser (Frankfurter as the primary source, ExchangeRate-API's open endpoint as a fallback, Gold API for metals), caches them for an hour, and can show the last cached figures as stale if a refresh fails. Gold and silver are international spot prices converted to ₹, excluding import duty and GST, so local jeweller prices will be higher.

- Works down to a 390 px phone screen.

### How settle-up is worked out

Amounts are kept as integer paise (or cents) so leftover fractions can be spread without rounding drift. An equal split, a split by shares and a split by percentages all give leftover paise to the people with the largest remainders (ties go to the earlier person in the group). Exact amounts have to add up to the bill.

Balances are what each person paid minus what they owe, and they always sum to zero. The settle-up list is a **greedy** match of the current largest creditor to the current largest debtor. For groups of at most 12 people with a non-zero balance, somoney also searches for a **minimum** set of payments by partitioning those balances into as many zero-sum subsets as possible, and only falls back to the greedy list if that search does not apply. In every case there are never more than *n* − 1 payments. Marking a suggested payment as paid records it and recalculates what is still owed.

A share link looks like `https://…/somoney/#s1.…` (compressed) or `#p1.…` (plain). Opening one never overwrites what is already on the device until you choose *Import to my device*.

### CSV files

`somoney-expenses-YYYY-MM.csv`: `Date,Category,Amount,Note`, oldest first.
`somoney-summary-YYYY-MM.csv`: `Category,Planned,Spent,Left,Used %`, one row per category and a `Total` row.

Fields containing commas, quotes or line breaks are quoted, and text starting with `=`, `+`, `-` or `@` gets a leading apostrophe so a spreadsheet can't run it as a formula.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page and its styles |
| `app.js` | The user interface |
| `budget.js` | Budget maths, month keys, CSV and JSON backup, money formatting (no DOM, tested in Node) |
| `split.js` | Bill split, balances, settle-up and share-link packing (no DOM, tested in Node) |
| `split-app.js` | The Split tab |
| `rates.js` | Currency and metal maths, parsing, cache and fetch (no DOM, tested in Node with a mocked fetch) |
| `rates-app.js` | The Rates tab |
| `tests/budget.test.js`, `tests/split.test.js`, `tests/rates.test.js` | Node tests |
| `logo.png`, `favicon-*.png`, `apple-touch-icon.png` | Logo and icons |

## Run it and test it

```sh
python3 -m http.server 8080     # then open http://localhost:8080
npm test                        # node --test tests/*.test.js, no dependencies
```

The page also works when opened straight from the file system.

## Notes

- Amounts you type always use a decimal point (`1,250.50`); commas are treated as digit separators. Currencies whose usual style is a decimal comma are left out of the list for that reason.
- `localStorage` is per browser and per site. To move to another device, download a backup there and import it here. Clearing site data erases the budget, so download a backup now and then.
- The Rates tab talks to public APIs from your browser. Budget and split data still never leave the device. Open `#rates` to go straight to it.
