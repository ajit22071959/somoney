/**
 * somoney Rates tab — dollar hero, currency table, gold/silver and a converter.
 */
(function (root) {
  "use strict";

  const R = root.SomoneyRates;
  if (!R) return;

  const $ = function (id) { return document.getElementById(id); };

  let lastData = null;
  let loading = false;
  let warned = false;

  function rowByCode(data, code) {
    if (!data || !data.rows) return null;
    for (let i = 0; i < data.rows.length; i += 1) {
      if (data.rows[i].code === code) return data.rows[i];
    }
    return null;
  }

  function changeHtml(ch) {
    if (!ch) return "";
    const cls = ch.direction === "up" ? "chg-up" : ch.direction === "down" ? "chg-down" : "chg-flat";
    const arrow = ch.direction === "up" ? "▲" : ch.direction === "down" ? "▼" : "–";
    const absDigits = Math.abs(ch.abs) >= 0.01 ? 2 : 4;
    const abs = R.formatInr(Math.abs(ch.abs), { digits: absDigits });
    const pct = R.formatForeign(Math.abs(ch.pct), { digits: 2 });
    if (!abs || pct == null) return "";
    const sign = ch.direction === "flat" ? "" : (ch.direction === "up" ? "+" : "−");
    return '<span class="' + cls + '">' + arrow + " " + sign + abs + " (" + sign + pct + "%)</span>";
  }

  function sparkSvg(series) {
    if (!series || series.length < 2) return "";
    const w = 220, h = 56, pad = 3;
    const vals = series.map(function (p) { return p.usdInr; }).filter(Number.isFinite);
    if (vals.length < 2) return "";
    let min = Math.min.apply(null, vals);
    let max = Math.max.apply(null, vals);
    if (min === max) { min -= 1; max += 1; }
    const innerW = w - pad * 2, innerH = h - pad * 2;
    const pts = series.map(function (p, i) {
      const x = pad + (i / (series.length - 1)) * innerW;
      const y = pad + (1 - (p.usdInr - min) / (max - min)) * innerH;
      return x.toFixed(2) + "," + y.toFixed(2);
    }).join(" ");
    const first = series[0], last = series[series.length - 1];
    const start = R.formatInr(first.usdInr);
    const end = R.formatInr(last.usdInr);
    if (!start || !end) return "";
    const label = "Dollar in rupees from " + R.formatObsDate(first.date) + " (" + start + ") to " +
      R.formatObsDate(last.date) + " (" + end + ")";
    const lastPt = series[series.length - 1];
    const lx = pad + innerW;
    const ly = pad + (1 - (lastPt.usdInr - min) / (max - min)) * innerH;
    return '<svg class="spark" viewBox="0 0 ' + w + " " + h + '" width="' + w + '" height="' + h +
      '" role="img" aria-label="' + label + '">' +
      '<polyline fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="' + pts + '"/>' +
      '<circle cx="' + lx.toFixed(2) + '" cy="' + ly.toFixed(2) + '" r="3" fill="currentColor"/>' +
      "</svg>";
  }

  function setText(id, text) {
    const el = $(id);
    if (el) el.textContent = text == null ? "" : text;
  }

  function showMessage(text, isError) {
    const el = $("rates-status");
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || "";
    el.classList.toggle("rates-status-error", !!isError);
  }

  function renderHero(data) {
    const usd = rowByCode(data, "USD");
    const val = $("rates-dollar-value");
    const ch = $("rates-dollar-change");
    const spark = $("rates-spark");
    if (!usd || !Number.isFinite(usd.inrPerUnit)) {
      if (val) val.textContent = "";
      if (ch) ch.innerHTML = "";
      if (spark) spark.innerHTML = "";
      return;
    }
    val.textContent = R.formatInr(usd.inrPerUnit) || "";
    let changeLine = changeHtml(usd.change);
    if (changeLine && usd.prevDate) {
      changeLine += ' <span class="rates-prev">vs previous business day, ' + R.formatObsDate(usd.prevDate) + "</span>";
    }
    ch.innerHTML = changeLine;
    spark.innerHTML = sparkSvg(data.sparkline);
  }

  function renderTable(data) {
    const body = $("rates-table-body");
    if (!body) return;
    body.innerHTML = "";
    (data.rows || []).forEach(function (row) {
      const unitInr = R.formatInr(row.unitInr);
      const perThou = R.formatForeign(row.perThousand);
      if (!unitInr || perThou == null) return;
      const tr = document.createElement("tr");
      const unitLabel = R.currencyUnitLabel(row);
      const ch = changeHtml(row.change) || '<span class="chg-flat">–</span>';
      tr.innerHTML =
        "<th scope=\"row\"><span class=\"ccy\">" + row.code + "</span> <span class=\"cname\">" + row.name + "</span></th>" +
        "<td class=\"num\">" + unitLabel + " = " + unitInr + "</td>" +
        "<td class=\"num\">₹1,000 = " + perThou + " " + row.code + "</td>" +
        "<td class=\"chg\">" + ch + "</td>";
      body.appendChild(tr);
    });
  }

  function metalUpdated(iso) {
    if (!iso) return "";
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return "";
    const txt = R.formatIst(ms);
    return txt ? "Spot as of " + txt : "";
  }

  function renderMetals(data) {
    const gold = data.metals && data.metals.gold;
    const silver = data.metals && data.metals.silver;
    const g24 = gold ? R.formatInr(gold.inrPer10g24k) : null;
    const g22 = gold ? R.formatInr(gold.inrPer10g22k) : null;
    const gUsd = gold ? R.formatForeign(gold.usdPerOz) : null;
    const sKg = silver ? R.formatInr(silver.inrPerKg) : null;
    const sUsd = silver ? R.formatForeign(silver.usdPerOz) : null;
    $("rates-gold-card").hidden = !(g24 && g22 && gUsd);
    $("rates-silver-card").hidden = !(sKg && sUsd);
    $("rates-metals-note").hidden = $("rates-gold-card").hidden && $("rates-silver-card").hidden;
    if (g24 && g22 && gUsd) {
      setText("rates-gold-24k", g24);
      setText("rates-gold-22k", g22);
      setText("rates-gold-usd", "$" + gUsd + " / troy oz");
      setText("rates-gold-asof", metalUpdated(gold.updatedAt));
    }
    if (sKg && sUsd) {
      setText("rates-silver-kg", sKg);
      setText("rates-silver-usd", "$" + sUsd + " / troy oz");
      setText("rates-silver-asof", metalUpdated(silver.updatedAt));
    }
  }

  function fillConverterSelect(data) {
    const sel = $("rates-conv-ccy");
    if (!sel) return;
    const previous = sel.value || "USD";
    sel.innerHTML = "";
    (data.rows || []).forEach(function (row) {
      const opt = document.createElement("option");
      opt.value = row.code;
      opt.textContent = row.code + " — " + row.name;
      sel.appendChild(opt);
    });
    if (previous && sel.querySelector('option[value="' + previous + '"]')) sel.value = previous;
    else sel.value = "USD";
  }

  function parseTypedAmount(text) {
    if (root.SomoneyBudget && typeof root.SomoneyBudget.parseAmount === "function") {
      const v = root.SomoneyBudget.parseAmount(text);
      return v == null || !Number.isFinite(v) ? null : v;
    }
    const n = Number(String(text || "").replace(/,/g, "").trim());
    return Number.isFinite(n) ? n : null;
  }

  function renderConverter() {
    const data = lastData;
    const out = $("rates-conv-out");
    const err = $("rates-conv-error");
    if (!out) return;
    out.textContent = "";
    if (err) { err.hidden = true; err.textContent = ""; }
    if (!data || !R.hasUsableFx(data)) return;
    const amount = parseTypedAmount($("rates-conv-amount").value);
    const code = $("rates-conv-ccy").value || "USD";
    const dir = ($("rates-conv-dir").value === "from-inr") ? "from-inr" : "to-inr";
    if (amount == null) {
      if (String($("rates-conv-amount").value || "").trim() !== "") {
        if (err) { err.hidden = false; err.textContent = "Enter a number to convert."; }
      }
      return;
    }
    const row = rowByCode(data, code);
    const inrPer = row ? row.inrPerUnit : (code === "USD" ? data.usdInr : null);
    if (!Number.isFinite(inrPer)) return;
    if (dir === "to-inr") {
      const inr = R.convertAmount(amount, code, "INR", data.usdInr, inrPer);
      const shown = R.formatInr(inr);
      const amt = R.formatForeign(amount);
      if (shown && amt != null) out.textContent = amt + " " + code + " = " + shown;
    } else {
      const foreign = R.convertAmount(amount, "INR", code, data.usdInr, null, inrPer);
      const shown = R.formatForeign(foreign);
      const inrTxt = R.formatInr(amount);
      if (shown && inrTxt) out.textContent = inrTxt + " = " + shown + " " + code;
    }
  }

  function sourceLabels(data) {
    const used = (data && data.sourcesUsed) || [];
    const bits = [];
    if (used.indexOf("frankfurter") !== -1 || data.fxSource === "frankfurter") {
      bits.push('<a href="https://frankfurter.dev" rel="noopener">Frankfurter</a> reference rates from official sources, typically a few times a day (ECB and others; history is free)');
    }
    if (used.indexOf("er-api") !== -1 || data.fxSource === "er-api" || data.usedFallback) {
      bits.push('some pairs from <a href="https://www.exchangerate-api.com/docs/free" rel="noopener">open.er-api.com</a> (ExchangeRate-API open access, about once a day; <a href="https://www.exchangerate-api.com/terms" rel="noopener">terms</a>)');
    }
    if (used.indexOf("gold-api") !== -1 && data.metals && (data.metals.gold || data.metals.silver)) {
      bits.push('Gold and silver from <a href="https://gold-api.com" rel="noopener">Gold API</a> (free live USD spot per troy ounce, up to 6 requests/sec; <a href="https://gold-api.com/terms" rel="noopener">terms</a>)');
    }
    return bits;
  }

  function renderMeta(data, info) {
    const parts = [];
    if (info && info.stale) {
      parts.push("Showing cached rates — couldn't refresh just now.");
    }
    const checked = R.formatIst(data.fetchedAt);
    if (checked) parts.push("Last checked " + checked);
    if (data.usdInrDate) {
      const obs = R.formatObsDate(data.usdInrDate);
      if (obs) parts.push("Dollar rate dated " + obs);
    }
    setText("rates-updated", parts.join(" · "));
    const stale = $("rates-stale");
    if (stale) stale.hidden = !(info && info.stale);
    const credits = $("rates-credits");
    if (credits) {
      const bits = sourceLabels(data);
      credits.innerHTML = bits.length
        ? "Sources: " + bits.join(". ") + ". Converted in your browser. These are not live bank or jeweller quotes."
        : "";
    }
  }

  function render(data, info) {
    lastData = data;
    const empty = $("rates-empty");
    const body = $("rates-body");
    if (!data || !R.hasUsableFx(data)) {
      if (body) body.hidden = true;
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    if (body) body.hidden = false;
    renderHero(data);
    renderTable(data);
    renderMetals(data);
    fillConverterSelect(data);
    renderConverter();
    renderMeta(data, info || {});
  }

  async function load(force) {
    if (loading) return;
    loading = true;
    const btn = $("rates-refresh");
    if (btn) btn.disabled = true;
    if (!lastData) showMessage("Fetching rates…", false);
    try {
      const res = await R.fetchRates({ forceRefresh: !!force });
      if (res.ok && res.data) {
        render(res.data, res);
        if (res.stale) showMessage("Showing cached rates from " + (R.formatIst(res.data.fetchedAt) || "earlier") + ". " + (res.error ? "Refresh failed." : ""), false);
        else showMessage("", false);
      } else {
        if (lastData) {
          render(lastData, { stale: true });
          showMessage("Couldn't refresh rates. Showing the last figures we have.", true);
        } else {
          showMessage("Couldn't load rates. Check your connection and try Refresh. Numbers are hidden until a source responds.", true);
          if ($("rates-body")) $("rates-body").hidden = true;
          if ($("rates-empty")) $("rates-empty").hidden = false;
        }
      }
    } finally {
      loading = false;
      if (btn) btn.disabled = false;
    }
  }

  function bind() {
    if (warned) return;
    warned = true;
    $("rates-refresh").addEventListener("click", function () { load(true); });
    $("rates-conv-amount").addEventListener("input", renderConverter);
    $("rates-conv-ccy").addEventListener("change", renderConverter);
    $("rates-conv-dir").addEventListener("change", renderConverter);
  }

  root.RatesApp = {
    init: function () {
      bind();
    },
    show: function () {
      bind();
      if (lastData && R.hasUsableFx(lastData)) {
        render(lastData, { fromCache: true, stale: !R.isFresh(lastData, Date.now()) });
      }
      load(false);
    }
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
