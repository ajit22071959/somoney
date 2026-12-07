/**
 * somoney rates — fetch and convert currency, gold and silver prices.
 * Pure functions plus an injectable fetch/cache layer, used by the page and by Node tests.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.SomoneyRates = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VERSION = 1;
  const CACHE_KEY = "somoney.rates.v1";
  const TTL_MS = 60 * 60 * 1000; // 1 hour
  const TROY_OZ_GRAMS = 31.1034768;

  const FRANKFURTER_RATES = "https://api.frankfurter.dev/v2/rates";
  const ER_API_USD = "https://open.er-api.com/v6/latest/USD";
  const GOLD_API = "https://api.gold-api.com/price/";

  // Display order. JPY is shown per 100 yen; everything else per 1 unit.
  const POPULAR = [
    { code: "USD", name: "US dollar", unit: 1 },
    { code: "EUR", name: "Euro", unit: 1 },
    { code: "GBP", name: "British pound", unit: 1 },
    { code: "AED", name: "UAE dirham", unit: 1 },
    { code: "SAR", name: "Saudi riyal", unit: 1 },
    { code: "SGD", name: "Singapore dollar", unit: 1 },
    { code: "JPY", name: "Japanese yen", unit: 100 },
    { code: "AUD", name: "Australian dollar", unit: 1 },
    { code: "CAD", name: "Canadian dollar", unit: 1 },
    { code: "CHF", name: "Swiss franc", unit: 1 },
    { code: "CNY", name: "Chinese yuan", unit: 1 },
    { code: "QAR", name: "Qatari riyal", unit: 1 },
    { code: "KWD", name: "Kuwaiti dinar", unit: 1 },
    { code: "OMR", name: "Omani rial", unit: 1 },
    { code: "THB", name: "Thai baht", unit: 1 },
    { code: "NZD", name: "New Zealand dollar", unit: 1 }
  ];

  const QUOTE_CODES = POPULAR.map(function (c) { return c.code; }).filter(function (c) { return c !== "USD"; }).concat(["INR"]);

  function clone(value) { return JSON.parse(JSON.stringify(value)); }

  function isFinitePositive(n) {
    return typeof n === "number" && Number.isFinite(n) && n > 0;
  }

  function isoDateUtc(ms) {
    return new Date(ms).toISOString().slice(0, 10);
  }

  function addDaysIso(iso, days) {
    const parts = String(iso || "").split("-").map(Number);
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    if (Number.isNaN(dt.getTime())) return null;
    dt.setUTCDate(dt.getUTCDate() + days);
    return dt.toISOString().slice(0, 10);
  }

  function weekdayUtc(iso) {
    const parts = String(iso || "").split("-").map(Number);
    if (parts.length !== 3 || !parts[0]) return null;
    const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    if (Number.isNaN(dt.getTime())) return null;
    return dt.getUTCDay();
  }

  function isWeekend(iso) {
    const d = weekdayUtc(iso);
    return d === 0 || d === 6;
  }

  function previousBusinessDay(iso) {
    let d = addDaysIso(iso, -1);
    for (let i = 0; i < 14 && d; i += 1) {
      if (!isWeekend(d)) return d;
      d = addDaysIso(d, -1);
    }
    return null;
  }

  function upper(code) {
    return String(code || "").trim().toUpperCase();
  }

  // ----- parsing --------------------------------------------------------

  function parseFrankfurterRates(payload) {
    const rows = Array.isArray(payload) ? payload : [];
    const out = {};
    rows.forEach(function (row) {
      if (!row || typeof row !== "object") return;
      const base = upper(row.base);
      const quote = upper(row.quote);
      const rate = Number(row.rate);
      const date = String(row.date || "");
      if (base !== "USD" || !/^[A-Z]{3}$/.test(quote)) return;
      if (!isFinitePositive(rate)) return;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      if (!out[quote] || out[quote].date < date) {
        out[quote] = { rate: rate, date: date };
      }
    });
    return out;
  }

  function parseFrankfurterHistory(payload) {
    const rows = Array.isArray(payload) ? payload : [];
    const byDate = {};
    rows.forEach(function (row) {
      if (!row || typeof row !== "object") return;
      const base = upper(row.base);
      const quote = upper(row.quote);
      const rate = Number(row.rate);
      const date = String(row.date || "");
      if (base !== "USD" || !/^[A-Z]{3}$/.test(quote)) return;
      if (!isFinitePositive(rate) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
      if (!byDate[date]) byDate[date] = {};
      byDate[date][quote] = rate;
    });
    return byDate;
  }

  function parseErApi(payload) {
    if (!payload || payload.result !== "success" || !payload.rates || typeof payload.rates !== "object") {
      return null;
    }
    const updatedAt = Number(payload.time_last_update_unix) * 1000;
    let date = Number.isFinite(updatedAt) && updatedAt > 0 ? isoDateUtc(updatedAt) : null;
    const out = {};
    Object.keys(payload.rates).forEach(function (code) {
      const rate = Number(payload.rates[code]);
      const q = upper(code);
      if (!/^[A-Z]{3}$/.test(q) || !isFinitePositive(rate)) return;
      out[q] = { rate: rate, date: date };
    });
    if (!out.USD) out.USD = { rate: 1, date: date };
    if (!out.INR) return null;
    return { rates: out, updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : null, date: date };
  }

  function parseMetalPrice(payload, expectedSymbol) {
    if (!payload || typeof payload !== "object") return null;
    const symbol = upper(payload.symbol);
    if (symbol !== upper(expectedSymbol)) return null;
    const price = Number(payload.price);
    if (!isFinitePositive(price)) return null;
    const updatedAt = payload.updatedAt ? String(payload.updatedAt) : null;
    return { symbol: symbol, priceUsd: price, name: payload.name || symbol, updatedAt: updatedAt };
  }

  // ----- maths ----------------------------------------------------------

  function inrPerUnit(usdPerQuote, usdInr) {
    if (!isFinitePositive(usdInr)) return null;
    if (usdPerQuote == null) return null;
    const usd = Number(usdPerQuote);
    if (!isFinitePositive(usd)) return null;
    return usdInr / usd;
  }

  function invertUsdRates(usdRates, usdInr) {
    const out = {};
    if (!isFinitePositive(usdInr)) return out;
    Object.keys(usdRates || {}).forEach(function (code) {
      const row = usdRates[code];
      const usd = row && typeof row === "object" ? row.rate : row;
      const inr = code === "USD" ? usdInr : inrPerUnit(usd, usdInr);
      if (!isFinitePositive(inr)) return;
      out[code] = inr;
    });
    if (!out.USD) out.USD = usdInr;
    return out;
  }

  function convertMetals(goldUsdPerOz, silverUsdPerOz, usdInr) {
    if (!isFinitePositive(usdInr)) return { gold: null, silver: null };
    const per10g = 10 / TROY_OZ_GRAMS;
    const perKg = 1000 / TROY_OZ_GRAMS;
    const gold = isFinitePositive(goldUsdPerOz) ? {
      usdPerOz: goldUsdPerOz,
      inrPer10g24k: goldUsdPerOz * per10g * usdInr,
      inrPer10g22k: goldUsdPerOz * per10g * usdInr * (22 / 24)
    } : null;
    const silver = isFinitePositive(silverUsdPerOz) ? {
      usdPerOz: silverUsdPerOz,
      inrPerKg: silverUsdPerOz * perKg * usdInr
    } : null;
    return { gold: gold, silver: silver };
  }

  function rateChange(current, previous) {
    if (!isFinitePositive(current) || !isFinitePositive(previous)) return null;
    const abs = current - previous;
    const pct = (abs / previous) * 100;
    if (!Number.isFinite(abs) || !Number.isFinite(pct)) return null;
    const direction = abs > 0 ? "up" : abs < 0 ? "down" : "flat";
    return { abs: abs, pct: pct, direction: direction };
  }

  function rateOnOrBefore(byDate, code, iso, maxLookback) {
    const limit = maxLookback == null ? 14 : maxLookback;
    let d = iso;
    for (let i = 0; i <= limit && d; i += 1) {
      const day = byDate[d];
      if (day && isFinitePositive(day[code])) return { rate: day[code], date: d };
      d = addDaysIso(d, -1);
    }
    return null;
  }

  function inrPerUnitOn(byDate, code, iso) {
    const inr = rateOnOrBefore(byDate, "INR", iso);
    if (!inr) return null;
    if (code === "USD") return { value: inr.rate, date: inr.date, inrDate: inr.date };
    const q = rateOnOrBefore(byDate, code, iso);
    if (!q) return null;
    // Prefer the INR observation on or before the quote's date so a late INR print
    // is not mixed with an earlier (or later) dollar rate for that currency.
    const inrForQuote = rateOnOrBefore(byDate, "INR", q.date) || inr;
    const value = inrPerUnit(q.rate, inrForQuote.rate);
    if (!isFinitePositive(value)) return null;
    return { value: value, date: q.date, inrDate: inrForQuote.date };
  }

  function sparklineSeries(byDate, days) {
    const dates = Object.keys(byDate || {}).filter(function (d) {
      return isFinitePositive((byDate[d] || {}).INR);
    }).sort();
    const want = days || 30;
    const slice = dates.slice(-want);
    return slice.map(function (d) { return { date: d, usdInr: byDate[d].INR }; });
  }

  // ----- display helpers ------------------------------------------------

  function formatInr(amount, options) {
    if (!Number.isFinite(amount)) return null;
    const opts = options || {};
    const abs = Math.abs(amount);
    let digits = opts.digits;
    if (digits == null) {
      if (abs >= 100) digits = 2;
      else if (abs >= 1) digits = 2;
      else if (abs >= 0.01) digits = 4;
      else digits = 6;
    }
    try {
      const txt = new Intl.NumberFormat("en-IN", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits
      }).format(amount);
      return opts.symbol === false ? txt : "₹" + txt;
    } catch (err) {
      const txt = amount.toFixed(digits);
      return opts.symbol === false ? txt : "₹" + txt;
    }
  }

  function formatForeign(amount, options) {
    if (!Number.isFinite(amount)) return null;
    const opts = options || {};
    const abs = Math.abs(amount);
    let digits = opts.digits;
    if (digits == null) {
      if (abs >= 100) digits = 2;
      else if (abs >= 1) digits = 2;
      else digits = 4;
    }
    try {
      return new Intl.NumberFormat("en-IN", {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits
      }).format(amount);
    } catch (err) {
      return amount.toFixed(digits);
    }
  }

  function formatIst(ms) {
    if (!Number.isFinite(ms)) return null;
    try {
      const d = new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Calcutta",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        hour12: true
      }).format(new Date(ms));
      return d + " IST";
    } catch (err) {
      return new Date(ms).toISOString();
    }
  }

  function formatObsDate(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ""))) return null;
    const parts = iso.split("-").map(Number);
    try {
      return new Intl.DateTimeFormat("en-IN", {
        timeZone: "UTC",
        day: "numeric",
        month: "short",
        year: "numeric"
      }).format(new Date(Date.UTC(parts[0], parts[1] - 1, parts[2])));
    } catch (err) {
      return iso;
    }
  }

  function currencyUnitLabel(entry) {
    if (!entry) return "";
    if (entry.unit && entry.unit !== 1) return entry.unit + " " + entry.code;
    return "1 " + entry.code;
  }

  // ----- cache ----------------------------------------------------------

  function memoryStorage(seed) {
    const map = seed && typeof seed === "object" ? seed : {};
    return {
      getItem: function (k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : null; },
      setItem: function (k, v) { map[k] = String(v); },
      removeItem: function (k) { delete map[k]; },
      _map: map
    };
  }

  function isFresh(entry, now, ttl) {
    if (!entry || !isFinitePositive(entry.fetchedAt)) return false;
    const t = ttl == null ? TTL_MS : ttl;
    return (now - entry.fetchedAt) < t && (now - entry.fetchedAt) >= 0;
  }

  function hasUsableFx(data) {
    return !!(data && isFinitePositive(data.usdInr) && data.rows && data.rows.length);
  }

  function readCache(storage) {
    if (!storage || typeof storage.getItem !== "function") return null;
    let raw;
    try { raw = storage.getItem(CACHE_KEY); } catch (err) { return null; }
    if (!raw) return null;
    try {
      const data = JSON.parse(raw);
      if (!data || data.v !== VERSION || !hasUsableFx(data)) return null;
      return data;
    } catch (err) {
      return null;
    }
  }

  function writeCache(storage, data) {
    if (!storage || typeof storage.setItem !== "function" || !hasUsableFx(data)) return false;
    try {
      storage.setItem(CACHE_KEY, JSON.stringify(data));
      return true;
    } catch (err) {
      return false;
    }
  }

  // ----- snapshot assembly ---------------------------------------------

  function buildRows(usdRates, usdInr, historyByDate, sources) {
    const rows = [];
    POPULAR.forEach(function (meta) {
      const rec = usdRates[meta.code];
      let usd = rec && rec.rate;
      if (meta.code === "USD") usd = 1;
      const inr = meta.code === "USD" ? usdInr : inrPerUnit(usd, usdInr);
      if (!isFinitePositive(inr)) return;
      const obsDate = (rec && rec.date) || (usdRates.INR && usdRates.INR.date) || null;
      const src = (sources && sources[meta.code]) || (sources && sources._default) || "frankfurter";
      let change = null;
      let prevDate = null;
      if (historyByDate && obsDate) {
        const prevBiz = previousBusinessDay(obsDate);
        if (prevBiz) {
          const prev = inrPerUnitOn(historyByDate, meta.code, prevBiz);
          if (prev && isFinitePositive(prev.value)) {
            change = rateChange(inr * meta.unit, prev.value * meta.unit);
            prevDate = prev.date;
          }
        }
      }
      const unitInr = inr * meta.unit;
      const perThousand = 1000 / inr;
      if (!isFinitePositive(unitInr) || !isFinitePositive(perThousand)) return;
      rows.push({
        code: meta.code,
        name: meta.name,
        unit: meta.unit,
        inrPerUnit: inr,
        unitInr: unitInr,
        perThousand: perThousand,
        date: obsDate,
        prevDate: prevDate,
        change: change,
        source: src
      });
    });
    return rows;
  }

  function buildSnapshot(opts) {
    const o = opts || {};
    const usdRates = o.usdRates || {};
    const usdInr = o.usdInr;
    if (!isFinitePositive(usdInr)) return null;
    const historyByDate = o.historyByDate || {};
    const rows = buildRows(usdRates, usdInr, historyByDate, o.sources);
    if (!rows.length) return null;
    const spark = sparklineSeries(historyByDate, 30);
    const metals = convertMetals(o.goldUsdPerOz, o.silverUsdPerOz, usdInr);
    if (metals.gold && o.goldUpdatedAt) metals.gold.updatedAt = o.goldUpdatedAt;
    if (metals.silver && o.silverUpdatedAt) metals.silver.updatedAt = o.silverUpdatedAt;
    const usdRow = rows.find(function (r) { return r.code === "USD"; });
    return {
      v: VERSION,
      fetchedAt: o.fetchedAt,
      fxSource: o.fxSource || "frankfurter",
      usedFallback: !!o.usedFallback,
      usdInr: usdInr,
      usdInrDate: (usdRates.INR && usdRates.INR.date) || o.usdInrDate || null,
      dollarChange: usdRow ? usdRow.change : null,
      dollarPrevDate: usdRow ? usdRow.prevDate : null,
      rows: rows,
      sparkline: spark,
      metals: metals,
      goldUpdatedAt: o.goldUpdatedAt || null,
      silverUpdatedAt: o.silverUpdatedAt || null,
      sourcesUsed: o.sourcesUsed || [o.fxSource || "frankfurter"]
    };
  }

  // ----- network --------------------------------------------------------

  function frankfurterLatestUrl() {
    return FRANKFURTER_RATES + "?base=usd&quotes=" + QUOTE_CODES.map(function (c) { return c.toLowerCase(); }).join(",");
  }

  function frankfurterHistoryUrl(fromIso, toIso) {
    return FRANKFURTER_RATES +
      "?base=usd&quotes=" + QUOTE_CODES.map(function (c) { return c.toLowerCase(); }).join(",") +
      "&from=" + fromIso + "&to=" + toIso;
  }

  async function readJson(fetchFn, url) {
    const res = await fetchFn(url, { headers: { Accept: "application/json" } });
    if (!res || !res.ok) {
      const err = new Error("Request failed" + (res && res.status ? " (" + res.status + ")" : ""));
      err.status = res && res.status;
      err.url = url;
      throw err;
    }
    return res.json();
  }

  function settledValue(p) {
    return p && p.status === "fulfilled" ? p.value : null;
  }

  function settledError(p) {
    if (!p || p.status !== "rejected") return null;
    return p.reason && p.reason.message ? String(p.reason.message) : String(p.reason || "error");
  }

  async function fetchLive(fetchFn, now) {
    const today = isoDateUtc(now);
    const from = addDaysIso(today, -40);
    const notes = [];

    const ffLatestP = readJson(fetchFn, frankfurterLatestUrl()).then(parseFrankfurterRates);
    const ffHistP = readJson(fetchFn, frankfurterHistoryUrl(from, today)).then(parseFrankfurterHistory);
    const xauP = readJson(fetchFn, GOLD_API + "XAU").then(function (j) { return parseMetalPrice(j, "XAU"); });
    const xagP = readJson(fetchFn, GOLD_API + "XAG").then(function (j) { return parseMetalPrice(j, "XAG"); });

    // Kick off fallback only after Frankfurter latest settles, to avoid an extra
    // call on the happy path? The task wants a fallback when primary fails, and
    // Gulf fill-in if some codes are missing. We start ER only if needed.
    // Metals and history run in parallel with the primary.
    const first = await Promise.allSettled([ffLatestP, ffHistP, xauP, xagP]);
    let usdRates = settledValue(first[0]) || {};
    const historyByDate = settledValue(first[1]) || {};
    const gold = settledValue(first[2]);
    const silver = settledValue(first[3]);
    if (settledError(first[0])) notes.push("frankfurter-latest: " + settledError(first[0]));
    if (settledError(first[1])) notes.push("frankfurter-history: " + settledError(first[1]));
    if (settledError(first[2])) notes.push("gold: " + settledError(first[2]));
    if (settledError(first[3])) notes.push("silver: " + settledError(first[3]));

    let usedFallback = false;
    let fxSource = "frankfurter";
    const sources = { _default: "frankfurter" };
    const haveInr = usdRates.INR && isFinitePositive(usdRates.INR.rate);
    const missingPopular = POPULAR.some(function (m) {
      if (m.code === "USD") return false;
      return !(usdRates[m.code] && isFinitePositive(usdRates[m.code].rate));
    });

    if (!haveInr || missingPopular) {
      try {
        const er = await readJson(fetchFn, ER_API_USD).then(parseErApi);
        if (er && er.rates && er.rates.INR) {
          usedFallback = true;
          if (!haveInr) {
            fxSource = "er-api";
            sources._default = "er-api";
          }
          Object.keys(er.rates).forEach(function (code) {
            if (!usdRates[code] || !isFinitePositive(usdRates[code].rate)) {
              usdRates[code] = er.rates[code];
              sources[code] = "er-api";
            }
          });
        } else {
          notes.push("er-api: unusable payload");
        }
      } catch (err) {
        notes.push("er-api: " + (err && err.message ? err.message : String(err)));
      }
    }

    const usdInr = usdRates.INR && usdRates.INR.rate;
    if (!isFinitePositive(usdInr)) {
      return { ok: false, error: notes[0] || "No usable rupee rate", notes: notes };
    }
    if (!usdRates.USD) {
      usdRates.USD = { rate: 1, date: usdRates.INR.date || today };
    }

    const sourcesUsed = [fxSource];
    if (usedFallback && fxSource !== "er-api") sourcesUsed.push("er-api");
    if (usedFallback && fxSource === "er-api" && Object.keys(usdRates).length) {
      // already listed
    }
    if (gold || silver) sourcesUsed.push("gold-api");

    const snap = buildSnapshot({
      usdRates: usdRates,
      usdInr: usdInr,
      historyByDate: historyByDate,
      goldUsdPerOz: gold && gold.priceUsd,
      silverUsdPerOz: silver && silver.priceUsd,
      goldUpdatedAt: gold && gold.updatedAt,
      silverUpdatedAt: silver && silver.updatedAt,
      fetchedAt: now,
      fxSource: fxSource,
      usedFallback: usedFallback,
      sources: sources,
      sourcesUsed: sourcesUsed
    });
    if (!snap) return { ok: false, error: "Could not build a rates snapshot", notes: notes };
    snap.fetchNotes = notes;
    return { ok: true, data: snap };
  }

  async function fetchRates(options) {
    const opts = options || {};
    const fetchFn = opts.fetch || (typeof fetch === "function" ? fetch.bind(globalThis) : null);
    const now = opts.now != null ? opts.now : Date.now();
    const storage = opts.storage || (typeof localStorage !== "undefined" ? localStorage : memoryStorage());
    const ttl = opts.ttl != null ? opts.ttl : TTL_MS;
    const cached = readCache(storage);

    if (!opts.forceRefresh && cached && isFresh(cached, now, ttl)) {
      return { ok: true, data: cached, fromCache: true, stale: false };
    }
    if (!fetchFn) {
      if (cached && hasUsableFx(cached)) return { ok: true, data: cached, fromCache: true, stale: true, error: "No fetch function" };
      return { ok: false, error: "No fetch function" };
    }
    try {
      const live = await fetchLive(fetchFn, now);
      if (live.ok && live.data) {
        writeCache(storage, live.data);
        return { ok: true, data: live.data, fromCache: false, stale: false };
      }
      if (cached && hasUsableFx(cached)) {
        return { ok: true, data: cached, fromCache: true, stale: true, error: live.error };
      }
      return { ok: false, error: live.error || "Could not load rates" };
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      if (cached && hasUsableFx(cached)) {
        return { ok: true, data: cached, fromCache: true, stale: true, error: msg };
      }
      return { ok: false, error: msg };
    }
  }

  function convertAmount(amount, fromCode, toCode, usdInr, inrPerFrom, inrPerTo) {
    if (!Number.isFinite(amount)) return null;
    const from = upper(fromCode);
    const to = upper(toCode);
    // All conversions go through INR.
    let inr;
    if (from === "INR") inr = amount;
    else {
      const per = isFinitePositive(inrPerFrom) ? inrPerFrom : (from === "USD" ? usdInr : null);
      if (!isFinitePositive(per)) return null;
      inr = amount * per;
    }
    if (to === "INR") return inr;
    const dest = isFinitePositive(inrPerTo) ? inrPerTo : (to === "USD" ? usdInr : null);
    if (!isFinitePositive(dest)) return null;
    return inr / dest;
  }

  return {
    VERSION: VERSION,
    CACHE_KEY: CACHE_KEY,
    TTL_MS: TTL_MS,
    TROY_OZ_GRAMS: TROY_OZ_GRAMS,
    POPULAR: POPULAR,
    FRANKFURTER_RATES: FRANKFURTER_RATES,
    ER_API_USD: ER_API_USD,
    GOLD_API: GOLD_API,
    isoDateUtc: isoDateUtc,
    addDaysIso: addDaysIso,
    weekdayUtc: weekdayUtc,
    isWeekend: isWeekend,
    previousBusinessDay: previousBusinessDay,
    parseFrankfurterRates: parseFrankfurterRates,
    parseFrankfurterHistory: parseFrankfurterHistory,
    parseErApi: parseErApi,
    parseMetalPrice: parseMetalPrice,
    inrPerUnit: inrPerUnit,
    invertUsdRates: invertUsdRates,
    convertMetals: convertMetals,
    rateChange: rateChange,
    rateOnOrBefore: rateOnOrBefore,
    inrPerUnitOn: inrPerUnitOn,
    sparklineSeries: sparklineSeries,
    formatInr: formatInr,
    formatForeign: formatForeign,
    formatIst: formatIst,
    formatObsDate: formatObsDate,
    currencyUnitLabel: currencyUnitLabel,
    memoryStorage: memoryStorage,
    isFresh: isFresh,
    hasUsableFx: hasUsableFx,
    readCache: readCache,
    writeCache: writeCache,
    buildRows: buildRows,
    buildSnapshot: buildSnapshot,
    frankfurterLatestUrl: frankfurterLatestUrl,
    frankfurterHistoryUrl: frankfurterHistoryUrl,
    fetchRates: fetchRates,
    convertAmount: convertAmount
  };
});
