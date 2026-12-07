"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const B = require("../budget.js");

function seqIds() {
  let n = 0;
  return function (prefix) { n += 1; return (prefix || "x") + "-" + n; };
}

function withExpenses(list) {
  let state = B.newState();
  const ids = seqIds();
  list.forEach(function (x) {
    const res = B.addExpense(state, { date: x[0], catId: x[1], amount: x[2], note: x[3] || "" }, ids);
    assert.equal(res.error, undefined, res.error);
    state = res.state;
  });
  return state;
}

// ---------------------------------------------------------------- amounts

test("parseAmount reads plain, grouped and symbol-prefixed amounts", () => {
  assert.equal(B.parseAmount("500"), 500);
  assert.equal(B.parseAmount("1,00,000.50"), 100000.5);
  assert.equal(B.parseAmount("₹ 2,500"), 2500);
  assert.equal(B.parseAmount("$12.345"), 12.35);
  assert.equal(B.parseAmount(".5"), 0.5);
  assert.equal(B.parseAmount(42), 42);
  assert.equal(B.parseAmount("0"), 0);
});

test("parseAmount rejects text, negatives and absurd numbers", () => {
  ["", "   ", "abc", "-5", "(5)", "1.2.3", "12abc", "1e5", null, undefined, "9999999999999"].forEach((v) => {
    assert.equal(B.parseAmount(v), null, String(v));
  });
  assert.equal(B.parseAmount(-1), null);
  assert.equal(B.parseAmount(NaN), null);
  assert.equal(B.parseAmount(Infinity), null);
});

test("round2 and sum avoid floating-point drift", () => {
  assert.equal(B.round2(0.1 + 0.2), 0.3);
  assert.equal(B.round2(1.005), 1.01);
  assert.equal(B.round2(2.675), 2.68);
  assert.equal(B.sum([0.1, 0.2, 0.3]), 0.6);
  assert.equal(B.sum([]), 0);
  assert.ok(!Object.is(B.round2(-0.001), -0));
});

// ---------------------------------------------------------------- months

test("month keys: validation, previous and next across year ends", () => {
  assert.ok(B.isMonthKey("2026-12"));
  assert.ok(B.isMonthKey("2026-01"));
  ["2026-13", "2026-00", "26-12", "2026-1", "", null, 202612, "2026-12-01"].forEach((v) => assert.ok(!B.isMonthKey(v), String(v)));
  assert.equal(B.nextMonth("2026-12"), "2027-01");
  assert.equal(B.prevMonth("2026-01"), "2025-12");
  assert.equal(B.nextMonth("2026-02"), "2026-03");
  assert.equal(B.prevMonth("2026-10"), "2026-09");
  assert.equal(B.addMonths("2026-03", -15), "2024-12");
  assert.equal(B.addMonths("2026-03", 22), "2028-01");
});

test("monthKey from dates and ISO strings; days in month incl. leap years", () => {
  assert.equal(B.monthKey(new Date(2026, 11, 7)), "2026-12");
  assert.equal(B.monthKey(new Date(2026, 0, 31, 23, 59)), "2026-01");
  assert.equal(B.monthKey("2026-07-19"), "2026-07");
  assert.equal(B.daysInMonth("2026-02"), 28);
  assert.equal(B.daysInMonth("2028-02"), 29);
  assert.equal(B.daysInMonth("2026-12"), 31);
  assert.equal(B.todayIso(new Date(2026, 2, 5)), "2026-03-05");
});

test("isIsoDate checks real calendar days", () => {
  assert.ok(B.isIsoDate("2026-12-31"));
  assert.ok(B.isIsoDate("2028-02-29"));
  ["2026-02-29", "2026-04-31", "2026-13-01", "2026-12-00", "12/31/2026", "2026-1-1", ""].forEach((v) => assert.ok(!B.isIsoDate(v), v));
});

test("default expense date is today in the current month, else the 1st", () => {
  const now = new Date(2026, 11, 7);
  assert.equal(B.defaultExpenseDate("2026-12", now), "2026-12-07");
  assert.equal(B.defaultExpenseDate("2026-11", now), "2026-11-01");
});

test("month labels are readable", () => {
  assert.equal(B.monthLabel("2026-12", "en-GB"), "December 2026");
  assert.equal(B.monthLabel("2026-01", "en-US"), "January 2026");
});

// ---------------------------------------------------------------- totals

test("totals: income, planned, spent, remaining, unallocated", () => {
  let s = withExpenses([
    ["2026-12-02", "rent", 25000],
    ["2026-12-05", "groceries", 1200.5],
    ["2026-12-06", "groceries", 799.75],
    ["2026-11-30", "groceries", 999], // another month: ignored
  ]);
  s = B.setIncome(s, "2026-12", 80000);
  s = B.setPlanned(s, "2026-12", "rent", 25000);
  s = B.setPlanned(s, "2026-12", "groceries", 8000);
  s = B.setPlanned(s, "2026-12", "transport", 3000);
  const t = B.totals(s, "2026-12");
  assert.equal(t.income, 80000);
  assert.equal(t.planned, 36000);
  assert.equal(t.spent, 27000.25);
  assert.equal(t.remaining, 52999.75);
  assert.equal(t.unallocated, 44000);
  assert.equal(t.budgetLeft, 8999.75);
});

test("totals of an empty month are all zero; unallocated can go negative", () => {
  let s = B.newState();
  assert.deepEqual(B.totals(s, "2026-12"), { income: 0, planned: 0, spent: 0, remaining: 0, unallocated: 0, budgetLeft: 0 });
  s = B.setIncome(s, "2026-12", 1000);
  s = B.setPlanned(s, "2026-12", "rent", 1500);
  assert.equal(B.totals(s, "2026-12").unallocated, -500);
});

test("totals add cents without drift", () => {
  const s = withExpenses([["2026-12-01", "other", 0.1], ["2026-12-01", "other", 0.2], ["2026-12-01", "other", 0.3]]);
  assert.equal(B.totals(s, "2026-12").spent, 0.6);
});

test("category stats: planned, spent, left, ratio", () => {
  let s = withExpenses([["2026-12-02", "groceries", 300], ["2026-12-09", "groceries", 150]]);
  s = B.setPlanned(s, "2026-12", "groceries", 1000);
  const g = B.categoryStats(s, "2026-12").find((r) => r.id === "groceries");
  assert.equal(g.planned, 1000);
  assert.equal(g.spent, 450);
  assert.equal(g.left, 550);
  assert.equal(g.ratio, 0.45);
  assert.equal(g.count, 2);
  assert.equal(g.status, "ok");
});

test("progress status: ok below 80%, near from 80% to 100%, over above", () => {
  assert.equal(B.progressStatus(1000, 0), "ok");
  assert.equal(B.progressStatus(1000, 799.99), "ok");
  assert.equal(B.progressStatus(1000, 800), "near");
  assert.equal(B.progressStatus(1000, 1000), "near");
  assert.equal(B.progressStatus(1000, 1000.01), "over");
  assert.equal(B.progressStatus(0, 0), "ok");
  assert.equal(B.progressStatus(0, 50), "over");
});

test("spending in a category with nothing planned is over; ratio is infinite", () => {
  const s = withExpenses([["2026-12-02", "health", 500]]);
  const h = B.categoryStats(s, "2026-12").find((r) => r.id === "health");
  assert.equal(h.status, "over");
  assert.equal(h.ratio, Infinity);
  assert.equal(h.left, -500);
  assert.equal(B.formatPercent(h.ratio), "—");
  assert.equal(B.formatPercent(0.456), "46%");
});

test("setPlanned to zero clears the plan; unknown categories and bad amounts are ignored", () => {
  let s = B.setPlanned(B.newState(), "2026-12", "rent", 500);
  assert.equal(B.getMonth(s, "2026-12").budgets.rent, 500);
  assert.equal(B.setPlanned(s, "2026-12", "nope", 5), s);
  assert.equal(B.setPlanned(s, "2026-12", "rent", "abc"), s);
  s = B.setPlanned(s, "2026-12", "rent", 0);
  assert.deepEqual(B.getMonth(s, "2026-12").budgets, {});
});

test("state updates never mutate the previous state", () => {
  const a = B.newState();
  const snapshot = JSON.stringify(a);
  B.setIncome(a, "2026-12", 5);
  B.setPlanned(a, "2026-12", "rent", 5);
  B.addExpense(a, { date: "2026-12-01", catId: "rent", amount: 5 });
  B.addCategory(a, "Pets");
  assert.equal(JSON.stringify(a), snapshot);
});

// ---------------------------------------------------------------- copy last month

test("copy last month copies income and planned amounts, never expenses", () => {
  let s = withExpenses([["2026-11-03", "rent", 20000]]);
  s = B.setIncome(s, "2026-11", 70000);
  s = B.setPlanned(s, "2026-11", "rent", 20000);
  s = B.setPlanned(s, "2026-11", "groceries", 6000);
  assert.deepEqual(B.lastMonthSource(s, "2026-12"), { from: "2026-11", has: true });
  const next = B.copyLastMonth(s, "2026-12");
  assert.equal(B.getMonth(next, "2026-12").income, 70000);
  assert.deepEqual(B.getMonth(next, "2026-12").budgets, { rent: 20000, groceries: 6000 });
  assert.equal(B.expensesFor(next, "2026-12").length, 0);
  // November is untouched
  assert.deepEqual(B.getMonth(next, "2026-11"), B.getMonth(s, "2026-11"));
  // copies are independent
  const edited = B.setPlanned(next, "2026-12", "rent", 1);
  assert.equal(B.getMonth(edited, "2026-11").budgets.rent, 20000);
});

test("copy last month replaces what the month already had", () => {
  let s = B.setIncome(B.newState(), "2026-11", 50000);
  s = B.setPlanned(s, "2026-11", "rent", 10000);
  s = B.setPlanned(s, "2026-12", "shopping", 999);
  assert.ok(B.monthHasPlan(s, "2026-12"));
  const next = B.copyLastMonth(s, "2026-12");
  assert.deepEqual(B.getMonth(next, "2026-12").budgets, { rent: 10000 });
});

test("copy last month works across a year boundary and does nothing when empty", () => {
  let s = B.setIncome(B.newState(), "2026-12", 1234);
  s = B.setPlanned(s, "2026-12", "rent", 100);
  assert.equal(B.copyLastMonth(s, "2027-01").months["2027-01"].income, 1234);
  const empty = B.newState();
  assert.deepEqual(B.lastMonthSource(empty, "2026-12"), { from: "2026-11", has: false });
  assert.equal(B.copyLastMonth(empty, "2026-12"), empty);
});

test("copy last month skips categories deleted since", () => {
  let s = B.addCategory(B.newState(), "Pets", seqIds()).state;
  s = B.setPlanned(s, "2026-11", "cat-1", 500);
  s = B.setPlanned(s, "2026-11", "rent", 900);
  s = B.removeCategory(s, "cat-1");
  assert.deepEqual(B.getMonth(B.copyLastMonth(s, "2026-12"), "2026-12").budgets, { rent: 900 });
});

// ---------------------------------------------------------------- categories

test("default categories", () => {
  assert.deepEqual(B.newState().categories.map((c) => c.name), ["Rent", "Groceries", "Transport", "Utilities", "Eating out", "Shopping", "Health", "Savings", "Other"]);
});

test("add, rename and recolour categories", () => {
  let res = B.addCategory(B.newState(), "  Pets   and vets ", seqIds());
  assert.equal(res.error, undefined);
  let s = res.state;
  assert.equal(s.categories[s.categories.length - 1].name, "Pets and vets");
  assert.ok(/^#[0-9a-f]{6}$/.test(s.categories[s.categories.length - 1].color));
  assert.ok(B.addCategory(s, "pets AND vets").error);
  assert.ok(B.addCategory(s, "   ").error);
  const renamed = B.renameCategory(s, res.id, "Pets");
  assert.equal(B.categoryById(renamed.state, res.id).name, "Pets");
  s = B.recolorCategory(B.newState(), "rent", "#AABBCC");
  assert.equal(B.categoryById(s, "rent").color, "#aabbcc");
  assert.equal(B.recolorCategory(s, "rent", "red"), s);
  assert.ok(B.renameCategory(s, "rent", "Groceries").error);
  assert.equal(B.renameCategory(s, "rent", "Home").state.categories[0].name, "Home");
});

test("renaming a category keeps its expenses and plans", () => {
  let s = withExpenses([["2026-12-02", "rent", 100]]);
  s = B.setPlanned(s, "2026-12", "rent", 500);
  s = B.renameCategory(s, "rent", "Housing").state;
  const row = B.categoryStats(s, "2026-12")[0];
  assert.equal(row.name, "Housing");
  assert.equal(row.planned, 500);
  assert.equal(row.spent, 100);
});

test("deleting a category moves its expenses to Other and drops its plans", () => {
  let s = withExpenses([["2026-12-02", "shopping", 700], ["2026-12-03", "other", 50]]);
  s = B.setPlanned(s, "2026-12", "shopping", 1000);
  s = B.removeCategory(s, "shopping");
  assert.ok(!B.categoryById(s, "shopping"));
  assert.deepEqual(s.expenses.map((e) => e.catId), ["other", "other"]);
  assert.equal(B.getMonth(s, "2026-12").budgets.shopping, undefined);
  assert.equal(B.totals(s, "2026-12").spent, 750);
});

test("deleting Other (or when Other is gone) leaves expenses uncategorised but counted", () => {
  let s = withExpenses([["2026-12-02", "other", 40], ["2026-12-03", "rent", 60]]);
  s = B.removeCategory(s, "other");
  assert.equal(s.expenses[0].catId, null);
  const rows = B.categoryStats(s, "2026-12");
  const u = rows[rows.length - 1];
  assert.equal(u.name, "Uncategorised");
  assert.equal(u.spent, 40);
  assert.equal(u.status, "over");
  assert.equal(B.totals(s, "2026-12").spent, 100);
  assert.equal(B.removeCategory(s, "nope"), s);
});

// ---------------------------------------------------------------- expenses

test("add, edit and delete an expense", () => {
  const ids = seqIds();
  let res = B.addExpense(B.newState(), { date: "2026-12-07", catId: "rent", amount: "1,250.5", note: "  Deposit  " }, ids);
  assert.equal(res.error, undefined);
  assert.deepEqual(res.state.expenses[0], { id: "exp-1", date: "2026-12-07", catId: "rent", amount: 1250.5, note: "Deposit" });
  res = B.updateExpense(res.state, "exp-1", { date: "2027-01-02", catId: "groceries", amount: 90, note: "" });
  assert.equal(res.error, undefined);
  assert.equal(B.expensesFor(res.state, "2026-12").length, 0);
  assert.equal(B.expensesFor(res.state, "2027-01")[0].amount, 90);
  assert.equal(B.deleteExpense(res.state, "exp-1").expenses.length, 0);
});

test("expense validation", () => {
  const s = B.newState();
  assert.ok(B.addExpense(s, { date: "2026-02-30", catId: "rent", amount: 5 }).error);
  assert.ok(B.addExpense(s, { date: "2026-02-03", catId: "rent", amount: 0 }).error);
  assert.ok(B.addExpense(s, { date: "2026-02-03", catId: "rent", amount: "x" }).error);
  assert.ok(B.addExpense(s, { date: "2026-02-03", catId: "ghost", amount: 5 }).error);
  assert.ok(B.updateExpense(s, "nope", { date: "2026-02-03", catId: "rent", amount: 5 }).error);
  assert.equal(B.addExpense(s, { date: "2026-02-03", catId: null, amount: 5 }).error, undefined);
});

test("expenses list newest first, ties by latest added", () => {
  const s = withExpenses([["2026-12-02", "rent", 1, "a"], ["2026-12-09", "rent", 2, "b"], ["2026-12-09", "rent", 3, "c"], ["2026-12-01", "rent", 4, "d"]]);
  assert.deepEqual(B.expensesFor(s, "2026-12").map((e) => e.note), ["c", "b", "a", "d"]);
});

// ---------------------------------------------------------------- formatting

test("INR formatting uses Indian digit grouping and drops .00", () => {
  assert.equal(B.formatMoney(100000, "INR"), "₹1,00,000");
  assert.equal(B.formatMoney(1234567.5, "INR"), "₹12,34,567.50");
  assert.equal(B.formatMoney(999, "INR"), "₹999");
  assert.equal(B.formatMoney(1234.5, "INR"), "₹1,234.50");
  assert.equal(B.formatMoney(0, "INR"), "₹0");
  assert.equal(B.formatMoney(-2500, "INR"), "-₹2,500");
  assert.equal(B.formatMoney(10000000, "INR"), "₹1,00,00,000");
  assert.equal(B.formatMoney(5), "₹5"); // INR is the default
});

test("other currencies change symbol and grouping", () => {
  assert.equal(B.formatMoney(1234567.5, "USD"), "$1,234,567.50");
  assert.equal(B.formatMoney(2000, "GBP"), "£2,000");
  assert.equal(B.formatMoney(1500, "EUR"), "€1,500");
  assert.equal(B.formatMoney(5000, "JPY"), "¥5,000");
  assert.equal(B.localeFor("INR"), "en-IN");
  assert.equal(B.localeFor("XYZ"), "en-US");
  assert.ok(B.formatMoney(5, "ZZZ").length > 0, "unknown codes still format");
});

test("every listed currency formats", () => {
  Object.keys(B.CURRENCIES).forEach((code) => {
    assert.ok(/\d/.test(B.formatMoney(1234.5, code)), code);
  });
});

// ---------------------------------------------------------------- CSV

const BOM = "\uFEFF";

test("csvEscape quotes commas, quotes and newlines", () => {
  assert.equal(B.csvEscape("plain"), "plain");
  assert.equal(B.csvEscape("a,b"), '"a,b"');
  assert.equal(B.csvEscape('say "hi"'), '"say ""hi"""');
  assert.equal(B.csvEscape("line1\nline2"), '"line1\nline2"');
  assert.equal(B.csvEscape("line1\r\nline2"), '"line1\r\nline2"');
  assert.equal(B.csvEscape(null), "");
  assert.equal(B.csvEscape(5), "5");
  assert.equal(B.csvEscape("2026-12-07"), "2026-12-07");
});

test("csvEscape defuses spreadsheet formulas in text fields only", () => {
  assert.equal(B.csvEscape("=SUM(A1:A9)", { text: true }), "'=SUM(A1:A9)");
  assert.equal(B.csvEscape("+91 98", { text: true }), "'+91 98");
  assert.equal(B.csvEscape("-5 off", { text: true }), "'-5 off");
  assert.equal(B.csvEscape("@home", { text: true }), "'@home");
  assert.equal(B.csvEscape("=1,2", { text: true }), "\"'=1,2\"");
  assert.equal(B.csvEscape("-12.50"), "-12.50");
});

test("expenses CSV: BOM, CRLF, ISO dates, plain numbers, oldest first", () => {
  const s = withExpenses([
    ["2026-12-09", "groceries", 1234.5, 'Milk, eggs & "organic" bread'],
    ["2026-12-02", "rent", 25000, "Line one\nline two"],
    ["2026-11-30", "rent", 1, "other month"],
    ["2026-12-05", "health", 100, "=HYPERLINK(\"x\")"],
  ]);
  const csv = B.expensesCsv(s, "2026-12");
  assert.ok(csv.startsWith(BOM + "Date,Category,Amount,Note\r\n"));
  assert.ok(csv.endsWith("\r\n"));
  assert.equal(
    csv,
    BOM +
      "Date,Category,Amount,Note\r\n" +
      '2026-12-02,Rent,25000.00,"Line one\nline two"\r\n' +
      "2026-12-05,Health,100.00,\"'=HYPERLINK(\"\"x\"\")\"\r\n" +
      '2026-12-09,Groceries,1234.50,"Milk, eggs & ""organic"" bread"\r\n'
  );
});

test("expenses CSV with no expenses is just the header", () => {
  assert.equal(B.expensesCsv(B.newState(), "2026-12"), BOM + "Date,Category,Amount,Note\r\n");
});

test("expenses CSV names uncategorised spending and quotes category names with commas", () => {
  let s = B.addCategory(B.newState(), "Gifts, cards", seqIds()).state;
  s = B.addExpense(s, { date: "2026-12-01", catId: "cat-1", amount: 10 }).state;
  s = B.addExpense(s, { date: "2026-12-02", catId: null, amount: 20 }).state;
  const lines = B.expensesCsv(s, "2026-12").split("\r\n");
  assert.equal(lines[1], '2026-12-01,"Gifts, cards",10.00,');
  assert.equal(lines[2], "2026-12-02,Uncategorised,20.00,");
});

test("summary CSV: a row per category, then a Total row", () => {
  let s = withExpenses([["2026-12-02", "rent", 25000], ["2026-12-05", "groceries", 1500.25], ["2026-12-06", "health", 300]]);
  s = B.setPlanned(s, "2026-12", "rent", 25000);
  s = B.setPlanned(s, "2026-12", "groceries", 3000);
  const lines = B.summaryCsv(s, "2026-12").split("\r\n");
  assert.equal(lines[0], BOM + "Category,Planned,Spent,Left,Used %");
  assert.equal(lines[1], "Rent,25000.00,25000.00,0.00,100");
  assert.equal(lines[2], "Groceries,3000.00,1500.25,1499.75,50");
  assert.equal(lines[7], "Health,0.00,300.00,-300.00,");
  assert.equal(lines[10], "Total,28000.00,26800.25,1199.75,95.7");
  assert.equal(lines.length, 12); // 1 header + 9 categories + total + trailing empty
  assert.equal(lines[11], "");
});

test("CSV exports use the same numbers as the on-screen totals", () => {
  const s = B.sampleState("2026-12");
  const t = B.totals(s, "2026-12");
  const rows = B.expensesCsv(s, "2026-12").split("\r\n").slice(1, -1);
  const csvSpent = B.sum(rows.map((r) => Number(r.match(/,(\d+\.\d\d),/)[1])));
  assert.equal(csvSpent, t.spent);
});

// ---------------------------------------------------------------- JSON backup

function goodBackup() {
  let s = B.sampleState("2026-12");
  s = B.setIncome(s, "2026-11", 1000);
  return B.exportBackup(s, new Date("2026-12-07T10:00:00Z"));
}

test("backup round-trips through JSON without loss", () => {
  const s = B.sampleState("2026-12");
  const text = JSON.stringify(B.exportBackup(s, new Date("2026-12-07T10:00:00Z")));
  const res = B.parseBackup(text);
  assert.equal(res.ok, true, (res.errors || []).join("; "));
  assert.deepEqual(res.state, s);
  const backup = JSON.parse(text);
  assert.equal(backup.app, "somoney");
  assert.equal(backup.version, 1);
  assert.equal(backup.exportedAt, "2026-12-07T10:00:00.000Z");
});

test("backup keeps the chosen currency and survives a BOM", () => {
  let s = B.newState();
  s.settings.currency = "USD";
  const res = B.parseBackup(B.BOM + JSON.stringify(B.exportBackup(s)));
  assert.equal(res.ok, true);
  assert.equal(res.state.settings.currency, "USD");
});

test("import rejects things that aren't a somoney backup", () => {
  assert.equal(B.parseBackup("not json").ok, false);
  assert.equal(B.parseBackup("[]").ok, false);
  assert.equal(B.parseBackup("null").ok, false);
  assert.equal(B.parseBackup("42").ok, false);
  assert.equal(B.parseBackup("{}").ok, false);
  assert.equal(B.parseBackup(JSON.stringify({ app: "other", version: 1 })).ok, false);
  assert.equal(B.validateBackup(Object.assign(goodBackup(), { version: 99 })).ok, false);
  assert.equal(B.validateBackup(Object.assign(goodBackup(), { version: "1" })).ok, false);
  assert.equal(B.validateBackup(Object.assign(goodBackup(), { version: 0 })).ok, false);
});

function mutate(fn) {
  const b = goodBackup();
  fn(b);
  return B.validateBackup(b);
}

test("import rejects bad categories", () => {
  assert.equal(mutate((b) => { b.categories = "x"; }).ok, false);
  assert.equal(mutate((b) => { b.categories[0].id = ""; }).ok, false);
  assert.equal(mutate((b) => { b.categories[1].id = b.categories[0].id; }).ok, false);
  assert.equal(mutate((b) => { b.categories[0].name = "  "; }).ok, false);
  assert.equal(mutate((b) => { b.categories[0].name = 5; }).ok, false);
  assert.equal(mutate((b) => { b.categories[0].color = "green"; }).ok, false);
  assert.equal(mutate((b) => { b.categories[0] = null; }).ok, false);
});

test("import rejects bad months and budgets", () => {
  assert.equal(mutate((b) => { b.months["2026-13"] = { income: 1, budgets: {} }; }).ok, false);
  assert.equal(mutate((b) => { b.months["2026-12"].income = -1; }).ok, false);
  assert.equal(mutate((b) => { b.months["2026-12"].income = "5"; }).ok, false);
  assert.equal(mutate((b) => { b.months["2026-12"].budgets.rent = -5; }).ok, false);
  assert.equal(mutate((b) => { b.months["2026-12"].budgets.rent = "5"; }).ok, false);
  assert.equal(mutate((b) => { b.months["2026-12"].budgets.ghost = 5; }).ok, false);
  assert.equal(mutate((b) => { b.months = []; }).ok, false);
});

test("import rejects bad expenses", () => {
  assert.equal(mutate((b) => { b.expenses[0].date = "2026-02-31"; }).ok, false);
  assert.equal(mutate((b) => { b.expenses[0].amount = 0; }).ok, false);
  assert.equal(mutate((b) => { b.expenses[0].amount = "10"; }).ok, false);
  assert.equal(mutate((b) => { b.expenses[0].amount = -3; }).ok, false);
  assert.equal(mutate((b) => { b.expenses[0].catId = "ghost"; }).ok, false);
  assert.equal(mutate((b) => { b.expenses[1].id = b.expenses[0].id; }).ok, false);
  assert.equal(mutate((b) => { b.expenses[0].note = 12; }).ok, false);
  assert.equal(mutate((b) => { b.expenses = {}; }).ok, false);
  assert.equal(mutate((b) => { b.settings = { currency: "rupees" }; }).ok, false);
  assert.equal(mutate((b) => { b.settings = { currency: "ZZZ9" }; }).ok, false);
});

test("import reports readable errors, at most six", () => {
  const b = goodBackup();
  b.expenses.forEach((e) => { e.amount = -1; });
  const res = B.validateBackup(b);
  assert.equal(res.ok, false);
  assert.ok(res.errors.length > 0 && res.errors.length <= 6);
  assert.match(res.errors[0], /Expense 1 has an invalid amount/);
});

test("import accepts a null category (uncategorised) and trims odd input", () => {
  const b = goodBackup();
  b.expenses[0].catId = null;
  b.expenses[0].note = "  hi  ";
  b.expenses[0].amount = 10.456;
  const res = B.validateBackup(b);
  assert.equal(res.ok, true);
  assert.equal(res.state.expenses[0].catId, null);
  assert.equal(res.state.expenses[0].note, "hi");
  assert.equal(res.state.expenses[0].amount, 10.46);
});

test("import does not carry unknown extra fields into the state", () => {
  const b = goodBackup();
  b.evil = "x";
  b.expenses[0].extra = "y";
  b.categories[0].extra = "z";
  const res = B.validateBackup(b);
  assert.equal(res.ok, true);
  assert.equal(res.state.evil, undefined);
  assert.equal(res.state.expenses[0].extra, undefined);
  assert.equal(res.state.categories[0].extra, undefined);
});

test("loadState: nothing stored gives a fresh state; corrupt data is flagged", () => {
  const fresh = B.loadState(null);
  assert.equal(fresh.found, false);
  assert.equal(fresh.state.expenses.length, 0);
  const bad = B.loadState("{oops");
  assert.equal(bad.found, true);
  assert.ok(bad.errors.length > 0);
  assert.equal(bad.state.categories.length, 9);
  const s = B.sampleState("2026-12");
  assert.deepEqual(B.loadState(B.serialiseState(s)).state, s);
});

// ---------------------------------------------------------------- sample data

test("sample data is valid and covers ok, near and over states", () => {
  const s = B.sampleState("2026-12");
  assert.equal(B.validateBackup(B.exportBackup(s)).ok, true);
  const statuses = new Set(B.categoryStats(s, "2026-12").map((r) => r.status));
  assert.deepEqual([...statuses].sort(), ["near", "ok", "over"]);
  assert.equal(B.totals(s, "2026-12").income, 85000);
  assert.ok(s.expenses.every((e) => B.isIsoDate(e.date)));
});

test("input locale keeps a decimal point; lakh grouping stays for INR", () => {
  assert.equal(B.inputLocale("INR"), "en-IN");
  assert.equal(B.inputLocale("USD"), "en-US");
  assert.equal(new Intl.NumberFormat(B.inputLocale("INR")).format(2500000), "25,00,000");
  assert.equal(B.parseAmount(new Intl.NumberFormat(B.inputLocale("INR"), { maximumFractionDigits: 2 }).format(2500000.5)), 2500000.5);
  Object.keys(B.CURRENCIES).forEach((code) => {
    const text = new Intl.NumberFormat(B.inputLocale(code), { maximumFractionDigits: 2 }).format(1234567.89);
    assert.equal(B.parseAmount(text), 1234567.89, code);
  });
});
