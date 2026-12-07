/**
 * somoney budget maths and data helpers — pure functions, used by the page and by Node tests.
 *
 * Data model (everything lives in the browser's localStorage, nothing is sent anywhere):
 *   {
 *     version: 1,
 *     settings: { currency: "INR" },
 *     categories: [{ id, name, color }],            // shared by every month
 *     months: { "2026-12": { income, budgets: { [categoryId]: planned } } },
 *     expenses: [{ id, date: "2026-12-07", catId, amount, note }]   // month = date.slice(0, 7)
 *   }
 * Amounts are plain numbers in the currency's major unit, rounded to 2 decimals.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.Somoney = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VERSION = 1;
  const APP_ID = "somoney";
  const MAX_AMOUNT = 1e12;
  const MAX_EXPENSES = 50000;
  const MAX_NAME = 40;
  const MAX_NOTE = 200;
  // A category is "near its limit" from this share of its planned amount.
  const NEAR_LIMIT = 0.8;

  const DEFAULT_CATEGORIES = [
    { id: "rent", name: "Rent", color: "#6fa8c7" },
    { id: "groceries", name: "Groceries", color: "#7fb88a" },
    { id: "transport", name: "Transport", color: "#e8bc7b" },
    { id: "utilities", name: "Utilities", color: "#5fc4b0" },
    { id: "eating-out", name: "Eating out", color: "#e58f7e" },
    { id: "shopping", name: "Shopping", color: "#c79bd6" },
    { id: "health", name: "Health", color: "#d9cf7a" },
    { id: "savings", name: "Savings", color: "#a3b86c" },
    { id: "other", name: "Other", color: "#b0b8b0" },
  ];

  // Colours handed out to new categories, in order.
  const PALETTE = [
    "#6fa8c7", "#7fb88a", "#e8bc7b", "#5fc4b0", "#e58f7e", "#c79bd6", "#d9cf7a", "#a3b86c",
    "#b0b8b0", "#8fa6e0", "#e0a0b4", "#8cc9d9",
  ];

  // code -> the locale used for digit grouping and symbol placement. Currencies whose usual
  // style writes a decimal comma are left out on purpose: typed amounts always use a decimal point.
  const CURRENCIES = {
    INR: { name: "Indian rupee", locale: "en-IN" },
    USD: { name: "US dollar", locale: "en-US" },
    EUR: { name: "Euro", locale: "en-IE" },
    GBP: { name: "British pound", locale: "en-GB" },
    AUD: { name: "Australian dollar", locale: "en-AU" },
    CAD: { name: "Canadian dollar", locale: "en-CA" },
    NZD: { name: "New Zealand dollar", locale: "en-NZ" },
    SGD: { name: "Singapore dollar", locale: "en-SG" },
    AED: { name: "UAE dirham", locale: "en-AE" },
    SAR: { name: "Saudi riyal", locale: "en-SA" },
    JPY: { name: "Japanese yen", locale: "en-US" },
    CNY: { name: "Chinese yuan", locale: "zh-CN" },
    KRW: { name: "South Korean won", locale: "ko-KR" },
    CHF: { name: "Swiss franc", locale: "de-CH" },
    MXN: { name: "Mexican peso", locale: "es-MX" },
    LKR: { name: "Sri Lankan rupee", locale: "en-US" },
    NPR: { name: "Nepalese rupee", locale: "en-IN" },
    PKR: { name: "Pakistani rupee", locale: "en-IN" },
    BDT: { name: "Bangladeshi taka", locale: "en-IN" },
  };

  // ---------------------------------------------------------------------
  // Numbers
  // ---------------------------------------------------------------------

  function round2(n) {
    const x = Math.round((Number(n) + Number.EPSILON) * 100) / 100;
    return Object.is(x, -0) ? 0 : x;
  }

  // "1,00,000.50", "₹ 500", "$1 234,5" is not supported on purpose: a comma is a separator.
  // Returns a number rounded to 2 decimals, or null when the text isn't a plain amount.
  function parseAmount(text) {
    if (typeof text === "number") {
      return isFinite(text) && text >= 0 && text <= MAX_AMOUNT ? round2(text) : null;
    }
    const raw = String(text == null ? "" : text).trim();
    if (!raw || /[-\u2212(]/.test(raw)) return null;
    const cleaned = raw.replace(/[,\s\u00a0'_]/g, "").replace(/^\p{Sc}+/u, "").replace(/\p{Sc}+$/u, "");
    if (!/^(\d+(\.\d*)?|\.\d+)$/.test(cleaned)) return null;
    const n = Number(cleaned);
    if (!isFinite(n) || n > MAX_AMOUNT) return null;
    return round2(n);
  }

  function sum(list) {
    let total = 0;
    for (let i = 0; i < list.length; i++) total += Math.round(list[i] * 100);
    return total / 100;
  }

  // ---------------------------------------------------------------------
  // Dates and month keys
  // ---------------------------------------------------------------------

  function pad2(n) { return (n < 10 ? "0" : "") + n; }

  function isMonthKey(key) {
    if (typeof key !== "string") return false;
    const m = /^(\d{4})-(\d{2})$/.exec(key);
    if (!m) return false;
    const month = Number(m[2]);
    return Number(m[1]) >= 1900 && Number(m[1]) <= 2999 && month >= 1 && month <= 12;
  }

  function isIsoDate(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text));
    if (!m) return false;
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (y < 1900 || y > 2999 || mo < 1 || mo > 12 || d < 1) return false;
    return d <= daysInMonth(y + "-" + pad2(mo));
  }

  function daysInMonth(key) {
    const m = /^(\d{4})-(\d{2})$/.exec(key);
    return new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
  }

  // The month key for a Date (in local time), or for an ISO date string.
  function monthKey(value) {
    if (typeof value === "string") return value.slice(0, 7);
    const d = value || new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1);
  }

  function todayIso(now) {
    const d = now || new Date();
    return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
  }

  function addMonths(key, delta) {
    const m = /^(\d{4})-(\d{2})$/.exec(key);
    const total = Number(m[1]) * 12 + (Number(m[2]) - 1) + delta;
    return Math.floor(total / 12) + "-" + pad2((total % 12 + 12) % 12 + 1);
  }

  function prevMonth(key) { return addMonths(key, -1); }
  function nextMonth(key) { return addMonths(key, 1); }

  function monthLabel(key, locale) {
    const m = /^(\d{4})-(\d{2})$/.exec(key);
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1));
    try {
      return new Intl.DateTimeFormat(locale || "en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(d);
    } catch (err) {
      return key;
    }
  }

  function dateLabel(iso, locale) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!m) return String(iso);
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    try {
      return new Intl.DateTimeFormat(locale || "en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(d);
    } catch (err) {
      return iso;
    }
  }

  // Where a new expense's date starts: today if the month is the current one, else its 1st.
  function defaultExpenseDate(key, now) {
    const today = todayIso(now);
    return today.slice(0, 7) === key ? today : key + "-01";
  }

  // ---------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------

  function clone(value) { return JSON.parse(JSON.stringify(value)); }

  function newState() {
    return {
      version: VERSION,
      settings: { currency: "INR" },
      categories: clone(DEFAULT_CATEGORIES),
      months: {},
      expenses: [],
      groups: [],
    };
  }

  function makeId(prefix) {
    let rnd = "";
    try {
      if (typeof crypto !== "undefined" && crypto.getRandomValues) {
        const a = new Uint32Array(2);
        crypto.getRandomValues(a);
        rnd = a[0].toString(36) + a[1].toString(36);
      }
    } catch (err) { rnd = ""; }
    if (!rnd) rnd = Math.random().toString(36).slice(2) + Date.now().toString(36);
    return (prefix || "x") + "-" + rnd.slice(0, 12);
  }

  function getMonth(state, key) {
    const m = state.months[key];
    return { income: m ? m.income : 0, budgets: m ? m.budgets : {} };
  }

  function ensureMonth(next, key) {
    if (!next.months[key]) next.months[key] = { income: 0, budgets: {} };
    return next.months[key];
  }

  function categoryById(state, id) {
    for (let i = 0; i < state.categories.length; i++) {
      if (state.categories[i].id === id) return state.categories[i];
    }
    return null;
  }

  function cleanName(name) {
    return String(name == null ? "" : name).replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
  }

  function isColor(value) {
    return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
  }

  // ---- Income and planned amounts ----

  function setIncome(state, key, amount) {
    const value = parseAmount(amount);
    if (value === null) return state;
    const next = clone(state);
    ensureMonth(next, key).income = value;
    return next;
  }

  function setPlanned(state, key, catId, amount) {
    const value = parseAmount(amount);
    if (value === null || !categoryById(state, catId)) return state;
    const next = clone(state);
    const month = ensureMonth(next, key);
    if (value === 0) delete month.budgets[catId];
    else month.budgets[catId] = value;
    return next;
  }

  // The month a "copy last month's budgets" would copy from, and whether it has anything.
  function lastMonthSource(state, key) {
    const from = prevMonth(key);
    const m = state.months[from];
    const has = !!m && (m.income > 0 || Object.keys(m.budgets).some(function (id) { return m.budgets[id] > 0 && categoryById(state, id); }));
    return { from: from, has: has };
  }

  function monthHasPlan(state, key) {
    const m = state.months[key];
    return !!m && (m.income > 0 || Object.keys(m.budgets).length > 0);
  }

  // Copies the previous month's income and planned amounts into this month, replacing
  // what was there. Expenses are never copied.
  function copyLastMonth(state, key) {
    const src = lastMonthSource(state, key);
    if (!src.has) return state;
    const from = state.months[src.from];
    const next = clone(state);
    const month = ensureMonth(next, key);
    month.income = from.income;
    month.budgets = {};
    Object.keys(from.budgets).forEach(function (id) {
      if (categoryById(state, id) && from.budgets[id] > 0) month.budgets[id] = from.budgets[id];
    });
    return next;
  }

  // ---- Categories ----

  function nextColor(state) {
    const used = {};
    state.categories.forEach(function (c) { used[c.color.toLowerCase()] = true; });
    for (let i = 0; i < PALETTE.length; i++) if (!used[PALETTE[i]]) return PALETTE[i];
    return PALETTE[state.categories.length % PALETTE.length];
  }

  function addCategory(state, name, makeIdFn) {
    const clean = cleanName(name);
    if (!clean) return { state: state, error: "Give the category a name." };
    if (state.categories.some(function (c) { return c.name.toLowerCase() === clean.toLowerCase(); })) {
      return { state: state, error: "There is already a category called " + clean + "." };
    }
    const next = clone(state);
    const id = (makeIdFn || makeId)("cat");
    next.categories.push({ id: id, name: clean, color: nextColor(state) });
    return { state: next, id: id };
  }

  function renameCategory(state, id, name) {
    const clean = cleanName(name);
    if (!clean) return { state: state, error: "A category needs a name." };
    if (state.categories.some(function (c) { return c.id !== id && c.name.toLowerCase() === clean.toLowerCase(); })) {
      return { state: state, error: "There is already a category called " + clean + "." };
    }
    if (!categoryById(state, id)) return { state: state, error: "That category no longer exists." };
    const next = clone(state);
    categoryById(next, id).name = clean;
    return { state: next };
  }

  function recolorCategory(state, id, color) {
    if (!isColor(color) || !categoryById(state, id)) return state;
    const next = clone(state);
    categoryById(next, id).color = color.toLowerCase();
    return next;
  }

  // Deleting a category drops its planned amounts. Its expenses move to "Other" when that
  // category exists (and isn't the one being deleted); otherwise they become uncategorised
  // (catId null) but still count as spending.
  function removeCategory(state, id) {
    if (!categoryById(state, id)) return state;
    const next = clone(state);
    next.categories = next.categories.filter(function (c) { return c.id !== id; });
    const fallback = id !== "other" && categoryById(next, "other") ? "other" : null;
    next.expenses.forEach(function (e) { if (e.catId === id) e.catId = fallback; });
    Object.keys(next.months).forEach(function (k) { delete next.months[k].budgets[id]; });
    return next;
  }

  // ---- Expenses ----

  function cleanNote(note) {
    return String(note == null ? "" : note).replace(/\r\n?/g, "\n").trim().slice(0, MAX_NOTE);
  }

  function checkExpense(state, fields) {
    if (!isIsoDate(fields.date)) return "Pick a valid date.";
    const amount = parseAmount(fields.amount);
    if (amount === null || amount <= 0) return "Enter an amount above zero.";
    if (fields.catId != null && !categoryById(state, fields.catId)) return "Pick a category.";
    return "";
  }

  function addExpense(state, fields, makeIdFn) {
    const error = checkExpense(state, fields);
    if (error) return { state: state, error: error };
    const next = clone(state);
    const id = (makeIdFn || makeId)("exp");
    next.expenses.push({
      id: id,
      date: fields.date,
      catId: fields.catId == null ? null : fields.catId,
      amount: parseAmount(fields.amount),
      note: cleanNote(fields.note),
    });
    return { state: next, id: id };
  }

  function updateExpense(state, id, fields) {
    const idx = state.expenses.findIndex(function (e) { return e.id === id; });
    if (idx === -1) return { state: state, error: "That expense no longer exists." };
    const error = checkExpense(state, fields);
    if (error) return { state: state, error: error };
    const next = clone(state);
    next.expenses[idx] = {
      id: id,
      date: fields.date,
      catId: fields.catId == null ? null : fields.catId,
      amount: parseAmount(fields.amount),
      note: cleanNote(fields.note),
    };
    return { state: next };
  }

  function deleteExpense(state, id) {
    const next = clone(state);
    next.expenses = next.expenses.filter(function (e) { return e.id !== id; });
    return next;
  }

  // Expenses in a month, newest first (same day: latest added first).
  function expensesFor(state, key) {
    const out = [];
    for (let i = 0; i < state.expenses.length; i++) {
      if (state.expenses[i].date.slice(0, 7) === key) out.push({ e: state.expenses[i], i: i });
    }
    out.sort(function (a, b) {
      if (a.e.date !== b.e.date) return a.e.date < b.e.date ? 1 : -1;
      return b.i - a.i;
    });
    return out.map(function (x) { return x.e; });
  }

  // ---------------------------------------------------------------------
  // Totals and per-category progress
  // ---------------------------------------------------------------------

  // "ok" below 80% of the plan, "near" from 80% to 100%, "over" above 100%.
  // Spending with nothing planned counts as over.
  function progressStatus(planned, spent) {
    if (spent > planned) return "over";
    if (planned > 0 && spent >= planned * NEAR_LIMIT) return "near";
    return "ok";
  }

  function categoryStats(state, key) {
    const month = getMonth(state, key);
    const expenses = expensesFor(state, key);
    const spentBy = {};
    const countBy = {};
    expenses.forEach(function (e) {
      const id = e.catId && categoryById(state, e.catId) ? e.catId : "";
      spentBy[id] = Math.round(((spentBy[id] || 0) + e.amount) * 100) / 100;
      countBy[id] = (countBy[id] || 0) + 1;
    });
    const rows = state.categories.map(function (c) {
      const planned = month.budgets[c.id] || 0;
      const spent = round2(spentBy[c.id] || 0);
      return rowFor(c.id, c.name, c.color, planned, spent, countBy[c.id] || 0);
    });
    if (spentBy[""]) {
      rows.push(rowFor("", "Uncategorised", "#8a948a", 0, round2(spentBy[""]), countBy[""]));
    }
    return rows;
  }

  function rowFor(id, name, color, planned, spent, count) {
    const left = round2(planned - spent);
    return {
      id: id,
      name: name,
      color: color,
      planned: planned,
      spent: spent,
      left: left,
      count: count,
      ratio: planned > 0 ? spent / planned : (spent > 0 ? Infinity : 0),
      status: progressStatus(planned, spent),
    };
  }

  // income - the month's income; planned - sum of planned amounts; spent - every expense dated
  // in the month; remaining = income - spent (what is left of the income);
  // unallocated = income - planned (income not yet given to a category).
  function totals(state, key) {
    const month = getMonth(state, key);
    const planned = sum(state.categories.map(function (c) { return month.budgets[c.id] || 0; }));
    const spent = sum(expensesFor(state, key).map(function (e) { return e.amount; }));
    return {
      income: month.income,
      planned: planned,
      spent: spent,
      remaining: round2(month.income - spent),
      unallocated: round2(month.income - planned),
      budgetLeft: round2(planned - spent),
    };
  }

  // ---------------------------------------------------------------------
  // Money formatting
  // ---------------------------------------------------------------------

  function localeFor(currency) {
    return CURRENCIES[currency] ? CURRENCIES[currency].locale : "en-US";
  }

  // Locale for the plain numbers inside input boxes (always a decimal point).
  function inputLocale(currency) {
    return localeFor(currency) === "en-IN" ? "en-IN" : "en-US";
  }

  const fmtCache = {};
  function formatter(currency, fraction) {
    const k = currency + "|" + fraction;
    if (!fmtCache[k]) {
      const opts = { style: "currency", currency: currency };
      if (fraction === "auto-whole") { opts.minimumFractionDigits = 0; opts.maximumFractionDigits = 0; }
      try {
        fmtCache[k] = new Intl.NumberFormat(localeFor(currency), opts);
      } catch (err) {
        fmtCache[k] = new Intl.NumberFormat("en-US", Object.assign({}, opts, { currency: "USD" }));
      }
    }
    return fmtCache[k];
  }

  // Whole amounts drop the ".00" (₹1,00,000); anything else keeps its decimals (₹1,234.50).
  function formatMoney(amount, currency) {
    const code = currency || "INR";
    const n = round2(amount);
    return formatter(code, Number.isInteger(n) ? "auto-whole" : "default").format(n);
  }

  function formatPercent(ratio) {
    if (!isFinite(ratio)) return "—";
    return Math.round(ratio * 100) + "%";
  }

  // ---------------------------------------------------------------------
  // CSV (Excel-friendly: UTF-8 BOM, CRLF, ISO dates, plain numbers)
  // ---------------------------------------------------------------------

  const BOM = "\uFEFF";

  // Text that a spreadsheet might run as a formula gets a leading apostrophe.
  function neutralise(text) {
    return /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
  }

  // Quotes a field when it holds a comma, quote or line break; quotes are doubled.
  function csvEscape(value, opts) {
    let text = value == null ? "" : String(value);
    if (opts && opts.text) text = neutralise(text);
    if (/[",\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
    return text;
  }

  function csvNumber(n) {
    return round2(n).toFixed(2);
  }

  function toCsv(rows) {
    return BOM + rows.map(function (r) { return r.join(","); }).join("\r\n") + "\r\n";
  }

  function nameOf(state, catId) {
    const c = catId ? categoryById(state, catId) : null;
    return c ? c.name : "Uncategorised";
  }

  // Date,Category,Amount,Note — oldest first, which reads best in a sheet.
  function expensesCsv(state, key) {
    const rows = [["Date", "Category", "Amount", "Note"]];
    expensesFor(state, key).slice().reverse().forEach(function (e) {
      rows.push([
        csvEscape(e.date),
        csvEscape(nameOf(state, e.catId), { text: true }),
        csvNumber(e.amount),
        csvEscape(e.note, { text: true }),
      ]);
    });
    return toCsv(rows);
  }

  // Category,Planned,Spent,Left,Used % — one row per category and a Total row.
  function summaryCsv(state, key) {
    const rows = [["Category", "Planned", "Spent", "Left", "Used %"]];
    const stats = categoryStats(state, key);
    stats.forEach(function (r) {
      rows.push([
        csvEscape(r.name, { text: true }),
        csvNumber(r.planned),
        csvNumber(r.spent),
        csvNumber(r.left),
        isFinite(r.ratio) ? String(Math.round(r.ratio * 1000) / 10) : "",
      ]);
    });
    const planned = sum(stats.map(function (r) { return r.planned; }));
    const spent = sum(stats.map(function (r) { return r.spent; }));
    rows.push([
      "Total", csvNumber(planned), csvNumber(spent), csvNumber(planned - spent),
      planned > 0 ? String(Math.round(spent / planned * 1000) / 10) : "",
    ]);
    return toCsv(rows);
  }

  // ---------------------------------------------------------------------
  // JSON backup
  // ---------------------------------------------------------------------

  function groupsLib() {
    if (typeof SomoneySplit !== "undefined") return SomoneySplit;
    try { if (typeof require === "function") return require("./split.js"); } catch (err) { /* optional */ }
    return null;
  }

  function exportBackup(state, now) {
    const out = {
      app: APP_ID,
      version: VERSION,
      exportedAt: (now || new Date()).toISOString(),
      settings: clone(state.settings),
      categories: clone(state.categories),
      months: clone(state.months),
      expenses: clone(state.expenses),
    };
    if (state.groups !== undefined) out.groups = clone(state.groups);
    return out;
  }

  function isPlainObject(x) {
    return x !== null && typeof x === "object" && !Array.isArray(x);
  }

  function validCurrency(code) {
    if (typeof code !== "string" || !/^[A-Z]{3}$/.test(code)) return false;
    try {
      new Intl.NumberFormat("en", { style: "currency", currency: code });
      return true;
    } catch (err) {
      return false;
    }
  }

  // Checks a parsed backup. Nothing is half-imported: either { ok: true, state } or
  // { ok: false, errors: [...] } (at most 6 messages).
  function validateBackup(data) {
    const errors = [];
    function bad(msg) { if (errors.length < 6) errors.push(msg); }

    if (!isPlainObject(data)) return { ok: false, errors: ["This isn't a somoney backup (expected a JSON object)."] };
    if (data.app !== APP_ID) return { ok: false, errors: ["This isn't a somoney backup file."] };
    if (typeof data.version !== "number" || !isFinite(data.version) || Math.floor(data.version) !== data.version || data.version < 1) {
      return { ok: false, errors: ["The backup has no valid version number."] };
    }
    if (data.version > VERSION) {
      return { ok: false, errors: ["This backup is from a newer somoney (version " + data.version + "). Update the app first."] };
    }

    const state = { version: VERSION, settings: { currency: "INR" }, categories: [], months: {}, expenses: [], groups: [] };

    if (data.settings !== undefined) {
      if (!isPlainObject(data.settings)) bad("settings must be an object.");
      else if (data.settings.currency !== undefined) {
        if (!validCurrency(data.settings.currency)) bad("settings.currency isn't a valid currency code.");
        else state.settings.currency = data.settings.currency;
      }
    }

    const ids = {};
    if (!Array.isArray(data.categories)) bad("categories must be a list.");
    else {
      if (data.categories.length > 200) bad("There are too many categories (limit 200).");
      data.categories.forEach(function (c, i) {
        if (!isPlainObject(c)) return bad("Category " + (i + 1) + " isn't an object.");
        if (typeof c.id !== "string" || !c.id || c.id.length > 64) return bad("Category " + (i + 1) + " has no valid id.");
        if (ids[c.id]) return bad("Category id \"" + c.id + "\" appears twice.");
        const name = cleanName(c.name);
        if (!name || typeof c.name !== "string") return bad("Category " + (i + 1) + " has no name.");
        if (!isColor(c.color)) return bad("Category \"" + name + "\" has an invalid colour.");
        ids[c.id] = true;
        state.categories.push({ id: c.id, name: name, color: c.color.toLowerCase() });
      });
    }

    if (!isPlainObject(data.months)) bad("months must be an object.");
    else {
      Object.keys(data.months).forEach(function (key) {
        const m = data.months[key];
        if (!isMonthKey(key)) return bad("\"" + key + "\" isn't a month (use YYYY-MM).");
        if (!isPlainObject(m)) return bad("Month " + key + " isn't an object.");
        const income = parseAmount(m.income === undefined ? 0 : m.income);
        if (income === null || typeof m.income === "string") return bad("Month " + key + " has an invalid income.");
        const budgets = {};
        if (m.budgets !== undefined && !isPlainObject(m.budgets)) return bad("Month " + key + " budgets must be an object.");
        Object.keys(m.budgets || {}).forEach(function (id) {
          const v = m.budgets[id];
          if (typeof v !== "number" || parseAmount(v) === null) return bad("Month " + key + ": the planned amount for \"" + id + "\" is invalid.");
          if (!ids[id]) return bad("Month " + key + " plans an unknown category \"" + id + "\".");
          if (v > 0) budgets[id] = round2(v);
        });
        state.months[key] = { income: income, budgets: budgets };
      });
    }

    if (!Array.isArray(data.expenses)) bad("expenses must be a list.");
    else {
      if (data.expenses.length > MAX_EXPENSES) bad("There are too many expenses (limit " + MAX_EXPENSES + ").");
      const seen = {};
      data.expenses.forEach(function (e, i) {
        const at = "Expense " + (i + 1);
        if (!isPlainObject(e)) return bad(at + " isn't an object.");
        if (typeof e.id !== "string" || !e.id || e.id.length > 64) return bad(at + " has no valid id.");
        if (seen[e.id]) return bad(at + ": the id \"" + e.id + "\" appears twice.");
        if (!isIsoDate(e.date)) return bad(at + " has an invalid date (use YYYY-MM-DD).");
        if (typeof e.amount !== "number" || parseAmount(e.amount) === null || e.amount <= 0) return bad(at + " has an invalid amount.");
        if (e.catId !== null && e.catId !== undefined && (typeof e.catId !== "string" || !ids[e.catId])) return bad(at + " uses an unknown category.");
        if (e.note !== undefined && typeof e.note !== "string") return bad(at + " has a note that isn't text.");
        seen[e.id] = true;
        state.expenses.push({
          id: e.id,
          date: e.date,
          catId: e.catId == null ? null : e.catId,
          amount: round2(e.amount),
          note: cleanNote(e.note),
        });
      });
    }

    if (data.groups !== undefined) {
      const lib = groupsLib();
      if (!lib) {
        if (!Array.isArray(data.groups)) bad("groups must be a list.");
        else state.groups = data.groups;
      } else {
        const g = lib.validateGroups(data.groups);
        if (!g.ok) g.errors.forEach(bad);
        else state.groups = g.groups;
      }
    }

    if (errors.length) return { ok: false, errors: errors };
    return { ok: true, state: state };
  }

  function parseBackup(text) {
    let data;
    try {
      data = JSON.parse(String(text).replace(/^\uFEFF/, ""));
    } catch (err) {
      return { ok: false, errors: ["That file isn't valid JSON."] };
    }
    return validateBackup(data);
  }

  // Loads what localStorage held; anything unreadable gives { state: new, recovered: false }.
  function loadState(text) {
    if (!text) return { state: newState(), found: false };
    const parsed = parseBackup(text);
    if (parsed.ok) return { state: parsed.state, found: true };
    return { state: newState(), found: true, errors: parsed.errors };
  }

  function serialiseState(state) {
    return JSON.stringify(exportBackup(state));
  }

  // ---------------------------------------------------------------------
  // Sample data (for the "Try sample data" button and screenshots)
  // ---------------------------------------------------------------------

  function sampleState(key) {
    let state = newState();
    state = setIncome(state, key, 85000);
    const plan = { rent: 25000, groceries: 9000, transport: 3000, utilities: 4500, "eating-out": 5000, shopping: 6000, health: 3000, savings: 15000, other: 2000 };
    Object.keys(plan).forEach(function (id) { state = setPlanned(state, key, id, plan[id]); });
    const items = [
      [1, "rent", 25000, "Monthly rent"],
      [2, "groceries", 2340, "Weekly vegetables and fruit"],
      [3, "transport", 1200, "Metro card top-up"],
      [4, "utilities", 1850.5, "Electricity bill"],
      [6, "eating-out", 780, "Dinner with friends"],
      [8, "groceries", 3180, "Supermarket"],
      [9, "transport", 2220, "Cab rides"],
      [11, "shopping", 4200, "Winter jacket"],
      [12, "eating-out", 2650, "Birthday lunch, with cake"],
      [14, "health", 950, "Pharmacy"],
      [15, "groceries", 2200, "Fruit, milk, \"organic\" eggs"],
      [18, "utilities", 1400, "Broadband"],
      [20, "savings", 9000, "Recurring deposit"],
      [22, "shopping", 1100, "Books"],
      [24, "eating-out", 1050, "Coffee and snacks"],
    ];
    let n = 0;
    items.forEach(function (it) {
      const res = addExpense(state, {
        date: key + "-" + pad2(it[0]),
        catId: it[1],
        amount: it[2],
        note: it[3],
      }, function () { n += 1; return "sample-" + n; });
      state = res.state;
    });
    return state;
  }

  return {
    VERSION: VERSION,
    APP_ID: APP_ID,
    NEAR_LIMIT: NEAR_LIMIT,
    MAX_NAME: MAX_NAME,
    MAX_NOTE: MAX_NOTE,
    DEFAULT_CATEGORIES: DEFAULT_CATEGORIES,
    PALETTE: PALETTE,
    CURRENCIES: CURRENCIES,
    BOM: BOM,
    round2: round2,
    parseAmount: parseAmount,
    sum: sum,
    isMonthKey: isMonthKey,
    isIsoDate: isIsoDate,
    daysInMonth: daysInMonth,
    monthKey: monthKey,
    todayIso: todayIso,
    addMonths: addMonths,
    prevMonth: prevMonth,
    nextMonth: nextMonth,
    monthLabel: monthLabel,
    dateLabel: dateLabel,
    defaultExpenseDate: defaultExpenseDate,
    newState: newState,
    getMonth: getMonth,
    categoryById: categoryById,
    setIncome: setIncome,
    setPlanned: setPlanned,
    lastMonthSource: lastMonthSource,
    monthHasPlan: monthHasPlan,
    copyLastMonth: copyLastMonth,
    addCategory: addCategory,
    renameCategory: renameCategory,
    recolorCategory: recolorCategory,
    removeCategory: removeCategory,
    addExpense: addExpense,
    updateExpense: updateExpense,
    deleteExpense: deleteExpense,
    expensesFor: expensesFor,
    progressStatus: progressStatus,
    categoryStats: categoryStats,
    totals: totals,
    localeFor: localeFor,
    inputLocale: inputLocale,
    formatMoney: formatMoney,
    formatPercent: formatPercent,
    csvEscape: csvEscape,
    expensesCsv: expensesCsv,
    summaryCsv: summaryCsv,
    exportBackup: exportBackup,
    validateBackup: validateBackup,
    parseBackup: parseBackup,
    loadState: loadState,
    serialiseState: serialiseState,
    sampleState: sampleState,
  };
});
