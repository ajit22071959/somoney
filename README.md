# somoney

**Every month, a plan.** A monthly budget planner by category, with a simple chart and an export to CSV (a spreadsheet file).

Live: <https://ajit22071959.github.io/somoney/>

It is a static page: no backend, no account, no build step. Your budget is kept in your browser's `localStorage` and never leaves your device.

## What it does

- **Months.** Previous / next month buttons and a month picker. Each month has its own income and planned amounts. *Copy last month's budgets* copies the income and planned amounts of the month before (never the expenses) and can be undone.
- **Categories.** Starts with Rent, Groceries, Transport, Utilities, Eating out, Shopping, Health, Savings and Other. Add, rename, recolour and delete them. Categories are shared by every month; planned amounts are per month. Deleting a category moves its expenses to *Other* (or to *Uncategorised* if Other is gone), and can be undone.
- **Expenses.** Date, category, amount and an optional note; edit or delete any of them. Each category shows planned, spent and what is left, with a progress bar that turns **amber from 80% of the plan** and **red once you are over it** (spending on a category with nothing planned counts as over).
- **Totals.** Income, planned, spent, **remaining** (income − spent) and **unallocated** (income − planned).
- **Charts**, drawn with plain SVG (no libraries): a donut of spending by category and planned-vs-spent bars per category. Both carry text labels for screen readers, and the donut has a text legend.
- **Export.** The current month's expenses and a category summary as CSV (UTF-8 with a byte-order mark, CRLF line ends, ISO dates, plain numbers, so they open cleanly in Excel, Numbers and Google Sheets). A full JSON backup can be downloaded and imported again to move your data to another device. Import checks the whole file first and refuses anything malformed.
- **Currency.** Rupees (₹, with lakh/crore grouping such as 1,00,000) by default; pick another from the list in the header. Formatting uses `Intl.NumberFormat`.
- Works down to a 390 px phone screen.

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
| `tests/budget.test.js` | Node tests for `budget.js` |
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
