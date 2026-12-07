"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../rates.js");

const TROY = 31.1034768;

function frankfurterRows(pairs) {
  // pairs: [{quote, rate, date}]
  return pairs.map(function (p) {
    return { date: p.date, base: "USD", quote: p.quote, rate: p.rate };
  });
}

function jsonOk(body) {
  return Promise.resolve({ ok: true, status: 200, json: async () => body });
}
function jsonFail(status) {
  return Promise.resolve({ ok: false, status: status || 500, json: async () => ({ error: "no" }) });
}

function mockFetch(routes) {
  return async function (url) {
    const u = String(url);
    for (let i = 0; i < routes.length; i += 1) {
      const r = routes[i];
      if (typeof r.match === "function" ? r.match(u) : u.indexOf(r.match) !== -1) {
        if (r.throw) throw r.throw;
        if (r.fail) return jsonFail(r.status);
        return jsonOk(r.body);
      }
    }
    return jsonFail(404);
  };
}

// ---------------------------------------------------------------- parsing

test("parseFrankfurterRates keeps the latest dated row per quote and drops junk", () => {
  const parsed = R.parseFrankfurterRates(frankfurterRows([
    { quote: "INR", rate: 90, date: "2026-12-05" },
    { quote: "INR", rate: 92.82, date: "2026-12-06" },
    { quote: "EUR", rate: 0.92, date: "2026-12-07" },
    { quote: "GBP", rate: -1, date: "2026-12-07" },
    { quote: "XXX", rate: 1, date: "bad" },
    { quote: "aud", rate: 1.5, date: "2026-12-07" }
  ]).concat([{ date: "2026-12-07", base: "EUR", quote: "USD", rate: 1.1 }]));
  assert.equal(parsed.INR.rate, 92.82);
  assert.equal(parsed.INR.date, "2026-12-06");
  assert.equal(parsed.EUR.rate, 0.92);
  assert.equal(parsed.AUD.rate, 1.5);
  assert.equal(parsed.GBP, undefined);
  assert.equal(parsed.USD, undefined);
  assert.deepEqual(R.parseFrankfurterRates(null), {});
  assert.deepEqual(R.parseFrankfurterRates({ rates: { INR: 90 } }), {});
});

test("parseFrankfurterHistory groups rates by date", () => {
  const byDate = R.parseFrankfurterHistory(frankfurterRows([
    { quote: "INR", rate: 92, date: "2026-12-03" },
    { quote: "EUR", rate: 0.9, date: "2026-12-03" },
    { quote: "INR", rate: 93, date: "2026-12-04" }
  ]));
  assert.equal(byDate["2026-12-03"].INR, 92);
  assert.equal(byDate["2026-12-03"].EUR, 0.9);
  assert.equal(byDate["2026-12-04"].INR, 93);
});

test("parseErApi requires a successful payload with INR", () => {
  const ok = R.parseErApi({
    result: "success",
    time_last_update_unix: 1796601751,
    rates: { USD: 1, INR: 93.155299, AED: 3.6725, EUR: 0 }
  });
  assert.ok(ok);
  assert.equal(ok.rates.INR.rate, 93.155299);
  assert.equal(ok.rates.AED.rate, 3.6725);
  assert.equal(ok.date, "2026-12-07");
  assert.equal(ok.rates.EUR, undefined);
  assert.equal(R.parseErApi({ result: "error", rates: { INR: 90 } }), null);
  assert.equal(R.parseErApi({ result: "success", rates: { USD: 1 } }), null);
});

test("parseMetalPrice accepts a positive USD price and rejects mismatches", () => {
  const gold = R.parseMetalPrice({
    symbol: "XAU", name: "Gold", price: 3767.439941, updatedAt: "2026-12-07T02:53:19Z"
  }, "XAU");
  assert.equal(gold.priceUsd, 3767.439941);
  assert.equal(gold.updatedAt, "2026-12-07T02:53:19Z");
  assert.equal(R.parseMetalPrice({ symbol: "XAG", price: 45 }, "XAU"), null);
  assert.equal(R.parseMetalPrice({ symbol: "XAU", price: 0 }, "XAU"), null);
  assert.equal(R.parseMetalPrice({ symbol: "XAU", price: "nope" }, "XAU"), null);
});

// ---------------------------------------------------------------- INR inversion and metals

test("inrPerUnit inverts a USD quote into rupees per 1 unit", () => {
  assert.equal(R.inrPerUnit(1, 92.82), 92.82);
  assert.equal(R.inrPerUnit(0.92425, 92.82), 92.82 / 0.92425);
  assert.equal(R.inrPerUnit(160.87, 92.82), 92.82 / 160.87);
  assert.equal(R.inrPerUnit(0, 92.82), null);
  assert.equal(R.inrPerUnit(0.9, 0), null);
  assert.equal(R.inrPerUnit(undefined, 92.82), null);
});

test("invertUsdRates maps a USD basket into rupees per unit", () => {
  const inv = R.invertUsdRates({
    USD: { rate: 1 },
    EUR: { rate: 0.8 },
    JPY: { rate: 160 }
  }, 100);
  assert.equal(inv.USD, 100);
  assert.equal(inv.EUR, 125);
  assert.equal(inv.JPY, 100 / 160);
});

test("convertMetals uses 31.1034768 g per troy ounce and derives 22K as 22/24 of 24K", () => {
  // 31.1034768 USD/oz → exactly 1 USD per gram.
  const usdInr = 100;
  const goldOz = TROY * 100; // 100 USD per gram
  const silverOz = TROY; // 1 USD per gram
  const m = R.convertMetals(goldOz, silverOz, usdInr);
  assert.equal(m.gold.inrPer10g24k, 100 * 10 * 100); // ₹1,00,000 / 10 g
  assert.equal(m.gold.inrPer10g22k, 100000 * (22 / 24));
  assert.equal(m.silver.inrPerKg, 1 * 1000 * 100); // ₹1,00,000 / kg
  assert.equal(m.gold.usdPerOz, goldOz);
  assert.equal(m.silver.usdPerOz, silverOz);
  assert.equal(R.convertMetals(goldOz, silverOz, 0).gold, null);
  assert.equal(R.convertMetals(-1, silverOz, 100).gold, null);
});

test("troy ounce constant is the conventional 31.1034768 grams", () => {
  assert.equal(R.TROY_OZ_GRAMS, 31.1034768);
});

// ---------------------------------------------------------------- change, business day, cache, fallback

test("rateChange compares against the previous value and flags direction", () => {
  const up = R.rateChange(100, 99);
  assert.equal(up.abs, 1);
  assert.equal(up.pct, (1 / 99) * 100);
  assert.equal(up.direction, "up");
  const down = R.rateChange(92.82, 92.83);
  assert.ok(down.abs < 0);
  assert.equal(down.direction, "down");
  const flat = R.rateChange(92.82, 92.82);
  assert.equal(flat.abs, 0);
  assert.equal(flat.direction, "flat");
  assert.equal(R.rateChange(100, 0), null);
  assert.equal(R.rateChange(NaN, 99), null);
});

test("previousBusinessDay skips weekends", () => {
  assert.equal(R.previousBusinessDay("2026-12-07"), "2026-12-04"); // Mon → Fri
  assert.equal(R.previousBusinessDay("2026-12-06"), "2026-12-04"); // Sun → Fri
  assert.equal(R.previousBusinessDay("2026-12-05"), "2026-12-04"); // Sat → Fri
  assert.equal(R.previousBusinessDay("2026-12-04"), "2026-12-03"); // Fri → Thu
});

test("buildSnapshot attaches previous-business-day change and a 30-day sparkline", () => {
  const history = {};
  for (let i = 0; i < 40; i += 1) {
    const d = R.addDaysIso("2026-10-28", i);
    history[d] = { INR: 90 + i * 0.01, EUR: 0.9 };
  }
  // Friday 4 Dec 92.83, Saturday 5 Dec 92.83, Sunday 6 Dec 92.82
  history["2026-12-04"].INR = 92.83;
  history["2026-12-05"].INR = 92.83;
  history["2026-12-06"].INR = 92.82;
  const snap = R.buildSnapshot({
    usdRates: {
      INR: { rate: 92.82, date: "2026-12-06" },
      USD: { rate: 1, date: "2026-12-06" },
      EUR: { rate: 0.92425, date: "2026-12-07" }
    },
    usdInr: 92.82,
    historyByDate: history,
    fetchedAt: 1000,
    fxSource: "frankfurter"
  });
  const usd = snap.rows.find((r) => r.code === "USD");
  assert.equal(usd.inrPerUnit, 92.82);
  assert.equal(usd.change.direction, "down");
  assert.ok(Math.abs(usd.change.abs - (92.82 - 92.83)) < 1e-12);
  assert.equal(usd.prevDate, "2026-12-04");
  assert.equal(snap.dollarChange.direction, "down");
  assert.ok(snap.sparkline.length <= 30);
  assert.equal(snap.sparkline[snap.sparkline.length - 1].usdInr, 92.82);
  const eur = snap.rows.find((r) => r.code === "EUR");
  assert.ok(Math.abs(eur.inrPerUnit - 92.82 / 0.92425) < 1e-12);
  assert.equal(eur.unit, 1);
  const jpy = snap.rows.find((r) => r.code === "JPY");
  assert.equal(jpy, undefined); // not in this snapshot's rates — omitted, not NaN
});

test("JPY is reported per 100 yen when the source covers it", () => {
  const snap = R.buildSnapshot({
    usdRates: {
      INR: { rate: 160, date: "2026-12-07" },
      JPY: { rate: 160, date: "2026-12-07" },
      USD: { rate: 1, date: "2026-12-07" }
    },
    usdInr: 160,
    fetchedAt: 1
  });
  const jpy = snap.rows.find((r) => r.code === "JPY");
  assert.equal(jpy.unit, 100);
  assert.equal(jpy.inrPerUnit, 1); // 160/160
  assert.equal(jpy.unitInr, 100);
  assert.equal(jpy.perThousand, 1000);
});

test("cache TTL treats a hit as fresh and an expired entry as stale fallback on error", async () => {
  const now = 1_000_000;
  const storage = R.memoryStorage();
  const data = R.buildSnapshot({
    usdRates: { INR: { rate: 90, date: "2026-12-01" }, USD: { rate: 1, date: "2026-12-01" } },
    usdInr: 90,
    fetchedAt: now,
    fxSource: "frankfurter"
  });
  assert.equal(R.writeCache(storage, data), true);
  assert.equal(R.isFresh(R.readCache(storage), now + 30 * 60 * 1000, R.TTL_MS), true);
  assert.equal(R.isFresh(R.readCache(storage), now + 2 * 60 * 60 * 1000, R.TTL_MS), false);

  const fresh = await R.fetchRates({
    fetch: mockFetch([]),
    storage: storage,
    now: now + 10 * 60 * 1000
  });
  assert.equal(fresh.fromCache, true);
  assert.equal(fresh.stale, false);
  assert.equal(fresh.data.usdInr, 90);

  const stale = await R.fetchRates({
    fetch: mockFetch([]), // every URL 404
    storage: storage,
    now: now + 2 * 60 * 60 * 1000,
    forceRefresh: false
  });
  assert.equal(stale.ok, true);
  assert.equal(stale.fromCache, true);
  assert.equal(stale.stale, true);
  assert.equal(stale.data.usdInr, 90);
  assert.ok(stale.error);
});

test("fetchRates uses ExchangeRate-API when Frankfurter fails", async () => {
  const fetchFn = mockFetch([
    { match: "api.frankfurter.dev", fail: true, status: 503 },
    { match: "open.er-api.com", body: {
      result: "success",
      time_last_update_unix: 1796601751,
      rates: { USD: 1, INR: 93.155299, EUR: 0.924166, AED: 3.6725, GBP: 0.77 }
    } },
    { match: "price/XAU", body: { symbol: "XAU", price: 3110.34768, updatedAt: "2026-12-07T00:00:00Z" } },
    { match: "price/XAG", body: { symbol: "XAG", price: 31.1034768, updatedAt: "2026-12-07T00:00:00Z" } }
  ]);
  const storage = R.memoryStorage();
  const res = await R.fetchRates({ fetch: fetchFn, storage: storage, now: 1796601751000, forceRefresh: true });
  assert.equal(res.ok, true);
  assert.equal(res.stale, false);
  assert.equal(res.data.fxSource, "er-api");
  assert.equal(res.data.usedFallback, true);
  assert.equal(res.data.usdInr, 93.155299);
  const aed = res.data.rows.find((r) => r.code === "AED");
  assert.ok(aed);
  assert.ok(Math.abs(aed.inrPerUnit - 93.155299 / 3.6725) < 1e-9);
  assert.ok(res.data.metals.gold);
  // 3110.34768 USD/oz = 100 USD/g × 93.155299 → ₹9,315.5299 / 10 g
  assert.ok(Math.abs(res.data.metals.gold.inrPer10g24k - 1000 * 93.155299) < 1e-6);
});

test("fetchRates fills only the missing currencies from the fallback and keeps Frankfurter for the rest", async () => {
  const ffLatest = frankfurterRows([
    { quote: "INR", rate: 92.82, date: "2026-12-06" },
    { quote: "EUR", rate: 0.92425, date: "2026-12-07" },
    { quote: "GBP", rate: 0.77054, date: "2026-12-07" },
    { quote: "SGD", rate: 1.2953, date: "2026-12-07" },
    { quote: "JPY", rate: 160.87, date: "2026-12-07" },
    { quote: "AUD", rate: 1.5169, date: "2026-12-07" },
    { quote: "CAD", rate: 1.4255, date: "2026-12-07" },
    { quote: "CHF", rate: 0.85165, date: "2026-12-07" },
    { quote: "CNY", rate: 6.6626, date: "2026-12-07" },
    { quote: "THB", rate: 33.983, date: "2026-12-07" },
    { quote: "NZD", rate: 1.8567, date: "2026-12-07" }
    // no Gulf
  ]);
  let erCalls = 0;
  const fetchFn = mockFetch([
    { match: (u) => u.indexOf("api.frankfurter.dev") !== -1 && u.indexOf("from=") !== -1, body: [] },
    { match: "api.frankfurter.dev", body: ffLatest },
    { match: "open.er-api.com", body: (function () {
      return {
        result: "success",
        time_last_update_unix: 1796601751,
        rates: { USD: 1, INR: 93, AED: 3.6725, SAR: 3.75, QAR: 3.64, KWD: 0.31168, OMR: 0.3845 }
      };
    })() },
    { match: "price/XAU", fail: true, status: 500 },
    { match: "price/XAG", fail: true, status: 500 }
  ]);
  // count ER calls with a wrapper
  const inner = fetchFn;
  const counted = async function (url) {
    if (String(url).indexOf("open.er-api.com") !== -1) erCalls += 1;
    return inner(url);
  };
  const res = await R.fetchRates({
    fetch: counted,
    storage: R.memoryStorage(),
    now: Date.UTC(2026, 11, 7, 3, 0, 0),
    forceRefresh: true
  });
  assert.equal(res.ok, true);
  assert.equal(res.data.fxSource, "frankfurter");
  assert.equal(res.data.usedFallback, true);
  assert.equal(res.data.usdInr, 92.82); // primary INR kept
  assert.equal(erCalls, 1);
  const eur = res.data.rows.find((r) => r.code === "EUR");
  const aed = res.data.rows.find((r) => r.code === "AED");
  const sar = res.data.rows.find((r) => r.code === "SAR");
  assert.equal(eur.source, "frankfurter");
  assert.equal(aed.source, "er-api");
  assert.equal(sar.source, "er-api");
  assert.equal(res.data.metals.gold, null);
  assert.equal(res.data.metals.silver, null);
});

test("fetchRates returns an error with no numbers when nothing can be loaded", async () => {
  const res = await R.fetchRates({
    fetch: mockFetch([]),
    storage: R.memoryStorage(),
    now: 1,
    forceRefresh: true
  });
  assert.equal(res.ok, false);
  assert.equal(res.data, undefined);
  assert.ok(res.error);
});

test("convertAmount goes through INR in both directions", () => {
  assert.equal(R.convertAmount(1, "USD", "INR", 92.82), 92.82);
  assert.equal(R.convertAmount(92.82, "INR", "USD", 92.82), 1);
  assert.equal(R.convertAmount(2, "EUR", "INR", 100, 125), 250);
  assert.equal(R.convertAmount(250, "INR", "EUR", 100, null, 125), 2);
  assert.equal(R.convertAmount(1, "EUR", "USD", 100, 125, 100), 1.25);
  assert.equal(R.convertAmount(NaN, "USD", "INR", 92.82), null);
});

test("formatInr never invents a figure for a non-finite amount", () => {
  assert.equal(R.formatInr(92.82), "₹92.82");
  assert.equal(R.formatInr(112429.4).indexOf("₹"), 0);
  assert.equal(R.formatInr(Number.NaN), null);
  assert.equal(R.formatInr(Infinity), null);
  assert.equal(R.formatIst(Date.UTC(2026, 11, 7, 2, 41, 43)).indexOf("IST") !== -1, true);
});

test("JPY change is quoted per 100 yen, not per 1 yen", () => {
  const history = {
    "2026-12-03": { INR: 160, JPY: 160 },
    "2026-12-04": { INR: 160, JPY: 80 }
  };
  const snap = R.buildSnapshot({
    usdRates: {
      INR: { rate: 160, date: "2026-12-04" },
      JPY: { rate: 80, date: "2026-12-04" },
      USD: { rate: 1, date: "2026-12-04" }
    },
    usdInr: 160,
    historyByDate: history,
    fetchedAt: 1
  });
  const jpy = snap.rows.find((r) => r.code === "JPY");
  // 4 Dec: 160/80 = ₹2 per yen, ₹200 per 100. 3 Dec (prev business day): ₹1 per yen, ₹100 per 100.
  assert.equal(jpy.unitInr, 200);
  assert.equal(jpy.change.abs, 100);
  assert.equal(jpy.change.direction, "up");
});
