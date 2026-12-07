/* somoney — the page. Money maths and file formats live in budget.js. */
(function () {
  "use strict";
  const B = Somoney;
  const S = SomoneySplit;
  const STORE_KEY = "somoney.v1";
  const GROUPS_KEY = "somoney.groups.v1";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const $ = (id) => document.getElementById(id);

  let state = B.newState();
  let groups = S.newGroupsState();
  let month = B.monthKey(new Date());
  let editingId = null;
  let showCount = 50;
  let undoState = null;
  let toastTimer = null;
  let storageOk = true;
  let tab = "budget";
  let shareMode = null; // { group, currency } when a share link is open

  // ------------------------------------------------------------------ storage

  function loadSaved() {
    let raw = null;
    try { raw = localStorage.getItem(STORE_KEY); } catch (err) { storageOk = false; }
    const res = B.loadState(raw);
    state = res.state;
    if (res.errors) {
      try { localStorage.setItem(STORE_KEY + ".unreadable", raw); } catch (err) { /* ignore */ }
      toast("Your saved budget couldn't be read, so you're starting fresh. The old copy is kept in this browser.", { error: true, ms: 12000 });
    }
    let grow = null;
    try { grow = localStorage.getItem(GROUPS_KEY); } catch (err) { /* already flagged if storage is dead */ }
    const loaded = S.loadGroups(grow);
    groups = loaded.store;
    if (loaded.errors) {
      try { localStorage.setItem(GROUPS_KEY + ".unreadable", grow); } catch (err) { /* ignore */ }
      toast("Your saved split groups couldn't be read, so they were set aside. The old copy is kept in this browser.", { error: true, ms: 12000 });
    }
  }

  function save() {
    try {
      const snap = B.exportBackup(state);
      snap.groups = undefined; // groups live in their own key
      delete snap.groups;
      localStorage.setItem(STORE_KEY, JSON.stringify(snap));
      localStorage.setItem(GROUPS_KEY, S.serialiseGroups(groups));
      storageOk = true;
    } catch (err) {
      if (storageOk) toast("This browser won't save your budget (private mode or full storage). Download a backup to keep it.", { error: true, ms: 12000 });
      storageOk = false;
    }
  }

  function snapshot() { return { state: state, groups: groups }; }

  // Replaces the state, saves, redraws. keepUndo: label for the Undo toast.
  function commit(next, message, opts) {
    const options = opts || {};
    const before = snapshot();
    state = next;
    save();
    if (options.undoable) {
      undoState = before;
      toast(message, { undo: true });
    } else if (message) {
      toast(message);
    }
    if (options.full) renderAll(); else refreshDerived();
    if (window.SplitApp) SplitApp.render();
  }

  function commitGroups(next, message, opts) {
    const options = opts || {};
    const before = snapshot();
    groups = next;
    save();
    if (options.undoable) {
      undoState = before;
      toast(message, { undo: true });
    } else if (message) {
      toast(message);
    }
    if (window.SplitApp) SplitApp.render();
  }

  // ------------------------------------------------------------------ helpers

  function cur() { return state.settings.currency; }
  function money(n) { return B.formatMoney(n, cur()); }
  function monthName(key) { return B.monthLabel(key, "en-GB"); }

  const numFmtCache = {};
  function numText(n) {
    const loc = B.inputLocale(cur());
    if (!numFmtCache[loc]) numFmtCache[loc] = new Intl.NumberFormat(loc, { maximumFractionDigits: 2 });
    return numFmtCache[loc].format(n);
  }

  function el(tag, props, children) {
    const node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === "class") node.className = props[k];
      else if (k === "text") node.textContent = props[k];
      else node.setAttribute(k, props[k]);
    });
    (children || []).forEach(function (c) { if (c) node.appendChild(c); });
    return node;
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    return node;
  }

  function xIcon() {
    const s = svgEl("svg", { width: "14", height: "14", viewBox: "0 0 14 14", "aria-hidden": "true", focusable: "false" });
    s.appendChild(svgEl("path", { d: "M3 3l8 8M11 3l-8 8", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", fill: "none" }));
    return s;
  }

  function pencilIcon() {
    const s = svgEl("svg", { width: "14", height: "14", viewBox: "0 0 14 14", "aria-hidden": "true", focusable: "false" });
    s.appendChild(svgEl("path", { d: "M2 12l.6-2.8L9.5 2.3a1.2 1.2 0 011.7 0l.5.5a1.2 1.2 0 010 1.7L4.8 11.4 2 12z", stroke: "currentColor", "stroke-width": "1.5", "stroke-linejoin": "round", fill: "none" }));
    return s;
  }

  function toast(text, opts) {
    const options = opts || {};
    const box = $("toast");
    $("toast-text").textContent = text;
    $("toast-undo").hidden = !options.undo;
    box.classList.toggle("err", !!options.error);
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, options.ms || 8000);
  }

  function hideToast() {
    $("toast").hidden = true;
    undoState = null;
  }

  function download(filename, text, type) {
    const blob = new Blob([text], { type: type });
    const url = URL.createObjectURL(blob);
    const a = el("a", { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  // ------------------------------------------------------------------ month

  function setMonth(key, silent) {
    if (!B.isMonthKey(key)) return;
    month = key;
    editingId = null;
    showCount = 50;
    if (!silent && tab === "budget" && !shareMode) history.replaceState(null, "", "#" + key);
    renderAll();
  }

  const TABS = ["budget", "split", "rates"];

  function showTab(name, silent) {
    tab = TABS.indexOf(name) >= 0 ? name : "budget";
    TABS.forEach(function (t) {
      const on = t === tab;
      const panel = $("view-" + t);
      const btn = $("tab-" + t);
      if (panel) panel.hidden = !on;
      if (btn) {
        btn.setAttribute("aria-selected", on ? "true" : "false");
        btn.tabIndex = on ? 0 : -1;
      }
    });
    if (!silent) {
      if (shareMode && tab === "split") { /* keep the share hash */ }
      else if (tab === "split") history.replaceState(null, "", "#split");
      else if (tab === "rates") history.replaceState(null, "", "#rates");
      else history.replaceState(null, "", "#" + month);
    }
    if (tab === "split" && window.SplitApp) SplitApp.render();
    if (tab === "rates" && window.RatesApp) RatesApp.show();
  }

  function applyHash(hash, silent) {
    const h = String(hash || "").replace(/^#/, "");
    if (S.isShareHash(h)) {
      S.decodeShareAsync(h).then(function (res) {
        if (!res.ok) {
          toast("This split link couldn't be opened. " + (res.errors || []).join(" "), { error: true, ms: 10000 });
          return;
        }
        shareMode = { group: res.group, currency: res.currency };
        showTab("split", true);
        if (window.SplitApp) SplitApp.render();
      });
      return;
    }
    const wasShare = !!shareMode;
    shareMode = null;
    if (h === "split") {
      showTab("split", silent);
      if (wasShare && window.SplitApp) SplitApp.render();
      return;
    }
    if (h === "rates") {
      showTab("rates", silent);
      return;
    }
    if (B.isMonthKey(h)) {
      showTab("budget", true);
      if (h !== month) setMonth(h, true);
      else if (!silent) renderAll();
      return;
    }
    if (h === "" || h === "budget") {
      showTab("budget", silent || h === "");
    }
  }

  function renderMonthBar() {
    $("month-title").textContent = monthName(month);
    $("month-input").value = month;
    $("this-month").hidden = month === B.monthKey(new Date());
    $("csv-month").textContent = monthName(month);
    document.title = monthName(month) + " · somoney — Every month, a plan.";
  }

  // ------------------------------------------------------------------ totals

  function renderTotals() {
    const t = B.totals(state, month);
    const stats = B.categoryStats(state, month);
    $("t-income").textContent = money(t.income);
    $("t-planned").textContent = money(t.planned);
    $("t-spent").textContent = money(t.spent);
    $("t-remaining").textContent = money(t.remaining);
    $("t-unallocated").textContent = money(t.unallocated);
    $("h-planned").textContent = t.income > 0 ? B.formatPercent(t.planned / t.income) + " of income" : "across " + stats.filter((r) => r.planned > 0).length + " categories";
    const count = B.expensesFor(state, month).length;
    $("h-spent").textContent = (t.planned > 0 ? B.formatPercent(t.spent / t.planned) + " of planned" : count + (count === 1 ? " expense" : " expenses"));
    $("s-remaining").classList.toggle("neg", t.remaining < 0);
    $("s-unallocated").classList.toggle("neg", t.unallocated < 0);
    $("h-unallocated").textContent = t.unallocated < 0 ? "planned more than income" : "income \u2212 planned";
  }

  // ------------------------------------------------------------------ plan

  function renderPlanHead() {
    const src = B.lastMonthSource(state, month);
    $("copy-last").disabled = !src.has;
    $("copy-hint").textContent = src.has
      ? "Copy takes income and planned amounts from " + monthName(src.from) + ". Expenses aren't copied."
      : "Nothing planned in " + monthName(src.from) + " to copy yet.";
    const input = $("income");
    if (document.activeElement !== input) input.value = B.getMonth(state, month).income ? numText(B.getMonth(state, month).income) : "";
    $("welcome").hidden = !isEmptyBudget();
  }

  function isEmptyBudget() {
    return state.expenses.length === 0 && !Object.keys(state.months).some((k) => B.monthHasPlan(state, k));
  }

  function statusLabel(row) {
    if (row.status === "over") return row.planned > 0 ? "Over by " + money(row.spent - row.planned) : "Nothing planned";
    if (row.status === "near") return "Near the limit";
    return "";
  }

  function paintRow(li, row) {
    li.dataset.status = row.status;
    const left = row.left;
    li.querySelector(".spent").textContent = money(row.spent);
    const leftNode = li.querySelector(".left");
    leftNode.textContent = money(left);
    li.querySelector(".stat-left").classList.toggle("over", left < 0);
    li.querySelector(".left-label").textContent = left < 0 ? "Over" : "Left";
    if (left < 0) leftNode.textContent = money(-left);
    const pct = row.planned > 0 ? Math.min(100, (row.spent / row.planned) * 100) : (row.spent > 0 ? 100 : 0);
    const bar = li.querySelector(".bar");
    bar.className = "bar " + row.status;
    bar.firstChild.style.width = pct + "%";
    const used = row.planned > 0 ? Math.round((row.spent / row.planned) * 100) : null;
    bar.setAttribute("aria-valuenow", String(Math.min(100, Math.round(pct))));
    bar.setAttribute("aria-valuetext", row.name + ": " + (used === null ? money(row.spent) + " spent, nothing planned" : used + "% of plan used") + (statusLabel(row) ? ", " + statusLabel(row) : ""));
    const note = li.querySelector(".bar-note");
    note.textContent = "";
    note.appendChild(el("span", { text: used === null ? (row.spent > 0 ? "No plan set" : "Nothing planned yet") : used + "% used" }));
    if (statusLabel(row)) note.appendChild(el("span", { class: "tag " + row.status, text: statusLabel(row) }));
    const nameInput = li.querySelector(".cat-name");
    if (nameInput && nameInput.tagName === "INPUT" && document.activeElement !== nameInput) nameInput.value = row.name;
    const sw = li.querySelector(".sw");
    if (sw && sw.tagName === "INPUT") {
      sw.setAttribute("aria-label", "Colour for " + row.name);
      li.querySelector(".del").setAttribute("aria-label", "Delete category " + row.name);
      nameInput.setAttribute("aria-label", "Name of category " + row.name);
      li.querySelector(".planned").setAttribute("aria-label", "Planned amount for " + row.name);
    }
  }

  function buildRow(row) {
    const uncat = row.id === "";
    const li = el("li", { class: "cat-row" + (uncat ? " uncat" : ""), "data-id": row.id });
    if (uncat) {
      li.appendChild(el("span", { class: "sw dot", style: "background:" + row.color + ";width:14px;height:14px;justify-self:center" }));
      li.appendChild(el("span", { class: "cat-name", text: "Uncategorised" }));
    } else {
      li.appendChild(el("input", { type: "color", class: "sw", value: row.color }));
      li.appendChild(el("input", { type: "text", class: "cat-name", value: row.name, maxlength: String(B.MAX_NAME), autocomplete: "off" }));
    }
    const planned = el("label", { class: "planned-field" }, [
      el("span", { text: "Planned" }),
      uncat
        ? el("span", { class: "plain", text: "\u2014" })
        : el("input", { type: "text", class: "planned num-input", inputmode: "decimal", autocomplete: "off", placeholder: "0", value: row.planned ? numText(row.planned) : "" }),
    ]);
    li.appendChild(planned);
    li.appendChild(el("div", { class: "num stat-spent" }, [el("span", { text: "Spent" }), el("b", { class: "spent" })]));
    li.appendChild(el("div", { class: "num stat-left" }, [el("span", { class: "left-label", text: "Left" }), el("b", { class: "left" })]));
    if (!uncat) {
      const del = el("button", { type: "button", class: "icon-btn del" });
      del.appendChild(xIcon());
      li.appendChild(del);
    } else {
      li.appendChild(el("span", { class: "del" }));
    }
    const bar = el("div", { class: "bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": "0" }, [el("span", { class: "fill" })]);
    li.appendChild(bar);
    li.appendChild(el("p", { class: "bar-note" }));
    paintRow(li, row);
    return li;
  }

  function renderCategories() {
    const list = $("cat-list");
    list.textContent = "";
    B.categoryStats(state, month).forEach(function (row) { list.appendChild(buildRow(row)); });
    renderPlanFoot();
  }

  function renderPlanFoot() {
    const t = B.totals(state, month);
    const foot = $("plan-foot");
    foot.textContent = "";
    [["Planned", t.planned], ["Spent", t.spent], [t.budgetLeft < 0 ? "Over plan by" : "Left in plan", Math.abs(t.budgetLeft)]].forEach(function (pair) {
      foot.appendChild(el("span", {}, [document.createTextNode(pair[0] + " "), el("b", { text: money(pair[1]) })]));
    });
  }

  function updateRows() {
    const rows = B.categoryStats(state, month);
    const list = $("cat-list");
    const present = Array.prototype.map.call(list.children, (li) => li.dataset.id).join("|");
    if (present !== rows.map((r) => r.id).join("|")) { renderCategories(); return; } // e.g. Uncategorised appeared
    rows.forEach(function (row, i) { paintRow(list.children[i], row); });
    renderPlanFoot();
  }

  // ------------------------------------------------------------------ expenses

  function renderCategorySelect() {
    const select = $("exp-cat");
    const keep = select.value;
    select.textContent = "";
    state.categories.forEach(function (c) { select.appendChild(el("option", { value: c.id, text: c.name })); });
    select.appendChild(el("option", { value: "", text: "Uncategorised" }));
    if (keep !== "" && B.categoryById(state, keep)) select.value = keep;
    else if (keep === "" && select.dataset.touched) select.value = "";
    else select.value = state.categories.length ? state.categories[0].id : "";
  }

  function renderExpenseForm() {
    const date = $("exp-date");
    date.min = month + "-01";
    date.max = month + "-" + String(B.daysInMonth(month)).padStart(2, "0");
    if (!date.value || date.value.slice(0, 7) !== month) date.value = B.defaultExpenseDate(month);
    const editing = editingId !== null;
    $("exp-submit").textContent = editing ? "Save changes" : "Add expense";
    $("exp-cancel").hidden = !editing;
    $("edit-banner").hidden = !editing;
    $("exp-form").classList.toggle("editing", editing);
  }

  function renderExpenses() {
    const all = B.expensesFor(state, month);
    const list = $("exp-list");
    list.textContent = "";
    const shown = all.slice(0, showCount);
    shown.forEach(function (e) {
      const cat = e.catId ? B.categoryById(state, e.catId) : null;
      const li = el("li", { class: "exp-item" + (e.id === editingId ? " is-editing" : ""), "data-id": e.id });
      li.appendChild(el("span", { class: "d", text: B.dateLabel(e.date, "en-GB") }));
      li.appendChild(el("span", { class: "c" }, [el("span", { class: "dot", style: "background:" + (cat ? cat.color : "#8a948a") }), el("span", { text: cat ? cat.name : "Uncategorised" })]));
      li.appendChild(el("span", { class: "n", text: e.note }));
      li.appendChild(el("span", { class: "a", text: money(e.amount) }));
      const label = (e.note ? e.note + ", " : "") + money(e.amount) + " on " + B.dateLabel(e.date, "en-GB");
      const edit = el("button", { type: "button", class: "icon-btn e", "aria-label": "Edit expense: " + label });
      edit.appendChild(pencilIcon());
      const del = el("button", { type: "button", class: "icon-btn x", "aria-label": "Delete expense: " + label });
      del.appendChild(xIcon());
      li.appendChild(edit);
      li.appendChild(del);
      list.appendChild(li);
    });
    $("exp-empty").hidden = all.length > 0;
    const more = $("exp-more");
    more.hidden = all.length <= showCount;
    more.textContent = "Show more (" + (all.length - showCount) + " left)";
    $("exp-count").textContent = all.length + (all.length === 1 ? " expense" : " expenses") + " in " + monthName(month);
    $("exp-sum").textContent = all.length ? "Total " + money(B.totals(state, month).spent) : "";
  }

  function readExpenseForm() {
    return {
      date: $("exp-date").value,
      catId: $("exp-cat").value === "" ? null : $("exp-cat").value,
      amount: $("exp-amount").value,
      note: $("exp-note").value,
    };
  }

  function submitExpense(ev) {
    ev.preventDefault();
    const fields = readExpenseForm();
    const err = $("exp-error");
    err.textContent = "";
    if (B.isIsoDate(fields.date) && fields.date.slice(0, 7) !== month) {
      err.textContent = "Pick a date in " + monthName(month) + ". Use the month picker above to switch months.";
      return;
    }
    const res = editingId ? B.updateExpense(state, editingId, fields) : B.addExpense(state, fields);
    if (res.error) {
      err.textContent = res.error;
      (res.error.indexOf("amount") !== -1 ? $("exp-amount") : $("exp-date")).focus();
      $("exp-amount").setAttribute("aria-invalid", res.error.indexOf("amount") !== -1 ? "true" : "false");
      return;
    }
    $("exp-amount").setAttribute("aria-invalid", "false");
    const wasEditing = editingId !== null;
    editingId = null;
    commit(res.state, wasEditing ? "Expense updated." : "Expense added.");
    $("exp-amount").value = "";
    $("exp-note").value = "";
    $("exp-amount").focus();
  }

  function startEdit(id) {
    const e = state.expenses.find((x) => x.id === id);
    if (!e) return;
    editingId = id;
    $("exp-date").value = e.date;
    renderCategorySelect();
    $("exp-cat").value = e.catId === null ? "" : e.catId;
    $("exp-amount").value = numText(e.amount);
    $("exp-note").value = e.note;
    $("exp-error").textContent = "";
    renderExpenseForm();
    renderExpenses();
    $("exp-form").scrollIntoView({ block: "center", behavior: "smooth" });
    $("exp-amount").focus();
    $("exp-amount").select();
  }

  function cancelEdit() {
    editingId = null;
    $("exp-amount").value = "";
    $("exp-note").value = "";
    $("exp-error").textContent = "";
    $("exp-date").value = B.defaultExpenseDate(month);
    renderExpenseForm();
    renderExpenses();
  }

  // ------------------------------------------------------------------ charts

  function renderDonut() {
    const wrap = $("donut-wrap");
    wrap.textContent = "";
    const rows = B.categoryStats(state, month).filter((r) => r.spent > 0);
    const total = B.sum(rows.map((r) => r.spent));
    if (!rows.length) {
      wrap.appendChild(el("p", { class: "empty", text: "No spending yet. Add an expense to see the split." }));
      return;
    }
    const R = 70, C = 2 * Math.PI * R, W = 26, gap = rows.length > 1 ? 2.2 : 0;
    const summary = rows.map((r) => r.name + " " + money(r.spent) + " (" + Math.round((r.spent / total) * 100) + "%)").join(", ");
    const svg = svgEl("svg", { class: "donut", viewBox: "0 0 200 200", role: "img", "aria-labelledby": "donut-title donut-desc" });
    svg.appendChild(el2("title", "donut-title", "Spending by category in " + monthName(month)));
    svg.appendChild(el2("desc", "donut-desc", "Total " + money(total) + ". " + summary + "."));
    svg.appendChild(svgEl("circle", { class: "ring-bg", cx: "100", cy: "100", r: String(R), "stroke-width": String(W) }));
    const g = svgEl("g", { transform: "rotate(-90 100 100)" });
    let offset = 0;
    rows.forEach(function (r) {
      const len = (r.spent / total) * C;
      const draw = Math.max(0.5, len - gap);
      const circle = svgEl("circle", {
        class: "seg", cx: "100", cy: "100", r: String(R), stroke: r.color, "stroke-width": String(W),
        "stroke-dasharray": draw.toFixed(2) + " " + (C - draw).toFixed(2),
        "stroke-dashoffset": (-offset).toFixed(2),
      });
      circle.appendChild(svgEl("title", {}));
      circle.firstChild.textContent = r.name + ": " + money(r.spent);
      g.appendChild(circle);
      offset += len;
    });
    svg.appendChild(g);
    const big = money(total);
    const fs = big.length > 13 ? 12 : big.length > 10 ? 14.5 : 17;
    const t1 = svgEl("text", { x: "100", y: "103", "font-size": String(fs), "font-weight": "600" });
    t1.textContent = big;
    const t2 = svgEl("text", { x: "100", y: "119", class: "center-label" });
    t2.textContent = "spent";
    svg.appendChild(t1);
    svg.appendChild(t2);
    wrap.appendChild(svg);
    const legend = el("ul", { class: "legend", "aria-label": "Share of spending by category" });
    rows.slice().sort((a, b) => b.spent - a.spent).forEach(function (r) {
      legend.appendChild(el("li", {}, [
        el("span", { class: "dot", style: "background:" + r.color }),
        el("span", { class: "nm", text: r.name }),
        el("span", { class: "am", text: money(r.spent) }),
        el("span", { class: "pc", text: Math.round((r.spent / total) * 100) + "%" }),
      ]));
    });
    wrap.appendChild(legend);
  }

  function el2(tag, id, text) {
    const n = svgEl(tag, { id: id });
    n.textContent = text;
    return n;
  }

  function renderBars() {
    const wrap = $("bars-wrap");
    wrap.textContent = "";
    const rows = B.categoryStats(state, month).filter((r) => r.planned > 0 || r.spent > 0);
    if (!rows.length) {
      wrap.appendChild(el("p", { class: "empty", text: "Plan a category or add an expense to compare planned and spent." }));
      return;
    }
    const max = Math.max.apply(null, rows.map((r) => Math.max(r.planned, r.spent)));
    wrap.appendChild(el("div", { class: "bars-key", "aria-hidden": "true" }, [
      el("span", {}, [el("i", { class: "key-planned" }), document.createTextNode("Planned")]),
      el("span", {}, [el("i", { class: "key-spent" }), document.createTextNode("Spent")]),
      el("span", {}, [el("i", { class: "key-over" }), document.createTextNode("Over the plan")]),
    ]));
    const group = el("div", { class: "bar-rows", role: "group", "aria-label": "Planned versus spent for each category in " + monthName(month) });
    rows.forEach(function (r) {
      const pw = (r.planned / max) * 100;
      const sw = (r.spent / max) * 100;
      const label = r.name + ": planned " + money(r.planned) + ", spent " + money(r.spent) + (r.left < 0 ? ", over by " + money(-r.left) : ", " + money(r.left) + " left");
      const row = el("div", { class: "bar-row" });
      row.appendChild(el("div", { class: "lbl", "aria-hidden": "true" }, [
        el("b", { text: r.name }),
        el("span", { class: r.left < 0 ? "over-text" : "", text: money(r.spent) + " of " + money(r.planned) }),
      ]));
      const svg = svgEl("svg", { role: "img", "aria-label": label, preserveAspectRatio: "none" });
      svg.appendChild(svgEl("title", {}));
      svg.firstChild.textContent = label;
      svg.appendChild(svgEl("rect", { x: "0", y: "1", width: pw.toFixed(2) + "%", height: "8", rx: "4", fill: "#3b5040" }));
      const withinW = r.planned > 0 ? Math.min(sw, pw) : 0;
      if (withinW > 0) svg.appendChild(svgEl("rect", { x: "0", y: "13", width: withinW.toFixed(2) + "%", height: "8", rx: "4", fill: r.color }));
      if (r.spent > r.planned) {
        svg.appendChild(svgEl("rect", { x: withinW.toFixed(2) + "%", y: "13", width: Math.max(0.6, sw - withinW).toFixed(2) + "%", height: "8", rx: "4", fill: "#ee8a76" }));
      }
      row.appendChild(svg);
      group.appendChild(row);
    });
    wrap.appendChild(group);
  }

  // ------------------------------------------------------------------ render

  function renderCurrency() {
    const select = $("currency");
    if (!select.options.length) {
      Object.keys(B.CURRENCIES).forEach(function (code) {
        select.appendChild(el("option", { value: code, text: code + " \u00b7 " + B.CURRENCIES[code].name }));
      });
      if (!B.CURRENCIES[cur()]) select.appendChild(el("option", { value: cur(), text: cur() }));
    }
    if (!Array.prototype.some.call(select.options, (o) => o.value === cur())) select.appendChild(el("option", { value: cur(), text: cur() }));
    select.value = cur();
  }

  function refreshDerived() {
    renderTotals();
    renderPlanHead();
    updateRows();
    renderCategorySelect();
    renderExpenseForm();
    renderExpenses();
    renderDonut();
    renderBars();
  }

  function renderAll() {
    renderCurrency();
    renderMonthBar();
    renderTotals();
    renderPlanHead();
    renderCategories();
    renderCategorySelect();
    renderExpenseForm();
    renderExpenses();
    renderDonut();
    renderBars();
  }

  // ------------------------------------------------------------------ events

  function rowOf(target) { return target.closest ? target.closest(".cat-row") : null; }

  $("cat-list").addEventListener("change", function (ev) {
    const li = rowOf(ev.target);
    if (!li) return;
    const id = li.dataset.id;
    const t = ev.target;
    if (t.classList.contains("planned")) {
      const text = t.value.trim();
      if (text === "") {
        commit(B.setPlanned(state, month, id, 0));
        t.value = "";
        return;
      }
      if (B.parseAmount(text) === null) {
        t.setAttribute("aria-invalid", "true");
        toast("Enter the planned amount as a number, like 2500 or 1,00,000.", { error: true });
        t.value = B.getMonth(state, month).budgets[id] ? numText(B.getMonth(state, month).budgets[id]) : "";
        return;
      }
      t.removeAttribute("aria-invalid");
      commit(B.setPlanned(state, month, id, text));
      t.value = B.getMonth(state, month).budgets[id] ? numText(B.getMonth(state, month).budgets[id]) : "";
    } else if (t.classList.contains("cat-name")) {
      const res = B.renameCategory(state, id, t.value);
      if (res.error) {
        toast(res.error, { error: true });
        t.value = B.categoryById(state, id).name;
        return;
      }
      commit(res.state);
      t.value = B.categoryById(state, id).name;
    } else if (t.classList.contains("sw")) {
      commit(B.recolorCategory(state, id, t.value));
    }
  });

  $("cat-list").addEventListener("click", function (ev) {
    const btn = ev.target.closest(".del");
    if (!btn || btn.tagName !== "BUTTON") return;
    const li = rowOf(btn);
    const cat = B.categoryById(state, li.dataset.id);
    if (!cat) return;
    const moved = state.expenses.filter((e) => e.catId === cat.id).length;
    const where = cat.id !== "other" && B.categoryById(state, "other") ? "Other" : "Uncategorised";
    commit(B.removeCategory(state, cat.id), "Deleted " + cat.name + (moved ? ". Its " + moved + (moved === 1 ? " expense moved" : " expenses moved") + " to " + where + "." : "."), { undoable: true, full: true });
  });

  $("cat-list").addEventListener("focusin", function (ev) {
    if (ev.target.classList && ev.target.classList.contains("planned")) ev.target.select();
  });

  $("add-cat-form").addEventListener("submit", function (ev) {
    ev.preventDefault();
    const input = $("new-cat");
    const res = B.addCategory(state, input.value);
    $("cat-error").textContent = res.error || "";
    if (res.error) { input.focus(); return; }
    input.value = "";
    commit(res.state, "Added " + B.categoryById(res.state, res.id).name + ".", { full: true });
    const row = $("cat-list").querySelector('[data-id="' + res.id + '"] .planned');
    if (row) row.focus();
  });

  $("income").addEventListener("change", function () {
    const text = $("income").value.trim();
    if (text === "") { commit(B.setIncome(state, month, 0)); return; }
    if (B.parseAmount(text) === null) {
      toast("Enter income as a number, like 85000 or 85,000.", { error: true });
      $("income").value = B.getMonth(state, month).income ? numText(B.getMonth(state, month).income) : "";
      return;
    }
    commit(B.setIncome(state, month, text));
    $("income").value = numText(B.getMonth(state, month).income);
  });
  $("income").addEventListener("focus", function () { $("income").select(); });

  $("copy-last").addEventListener("click", function () {
    const src = B.lastMonthSource(state, month);
    if (!src.has) return;
    commit(B.copyLastMonth(state, month), "Copied the budgets from " + monthName(src.from) + ".", { undoable: true, full: true });
  });

  $("exp-form").addEventListener("submit", submitExpense);
  $("exp-cancel").addEventListener("click", cancelEdit);
  $("exp-form").addEventListener("keydown", function (ev) { if (ev.key === "Escape" && editingId) cancelEdit(); });
  $("exp-cat").addEventListener("change", function () { $("exp-cat").dataset.touched = "1"; });
  $("exp-amount").addEventListener("input", function () { $("exp-amount").setAttribute("aria-invalid", "false"); });

  $("exp-list").addEventListener("click", function (ev) {
    const li = ev.target.closest(".exp-item");
    if (!li) return;
    const id = li.dataset.id;
    if (ev.target.closest(".e")) { startEdit(id); return; }
    if (ev.target.closest(".x")) {
      const e = state.expenses.find((x) => x.id === id);
      if (!e) return;
      if (editingId === id) editingId = null;
      commit(B.deleteExpense(state, id), "Deleted " + money(e.amount) + (e.note ? " (" + e.note + ")" : "") + ".", { undoable: true });
    }
  });
  $("exp-more").addEventListener("click", function () { showCount += 50; renderExpenses(); });

  $("prev-month").addEventListener("click", function () { setMonth(B.prevMonth(month)); });
  $("next-month").addEventListener("click", function () { setMonth(B.nextMonth(month)); });
  $("this-month").addEventListener("click", function () { setMonth(B.monthKey(new Date())); });
  $("month-input").addEventListener("change", function () {
    const v = $("month-input").value;
    if (B.isMonthKey(v)) setMonth(v); else $("month-input").value = month;
  });
  window.addEventListener("hashchange", function () {
    applyHash(location.hash, true);
  });

  $("tab-budget").addEventListener("click", function () { shareMode = null; showTab("budget"); });
  $("tab-split").addEventListener("click", function () { if (!S.isShareHash(location.hash.slice(1))) shareMode = null; showTab("split"); });
  $("tab-rates").addEventListener("click", function () { shareMode = null; showTab("rates"); });
  document.querySelector(".view-tabs").addEventListener("keydown", function (ev) {
    if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
    ev.preventDefault();
    const i = Math.max(0, TABS.indexOf(tab));
    const next = ev.key === "ArrowRight" ? TABS[(i + 1) % TABS.length] : TABS[(i + TABS.length - 1) % TABS.length];
    if (next !== "split") shareMode = null;
    showTab(next);
    $("tab-" + next).focus();
  });

  $("currency").addEventListener("change", function () {
    const next = JSON.parse(JSON.stringify(state));
    next.settings.currency = $("currency").value;
    commit(next, "Currency set to " + next.settings.currency + ".", { full: true });
    if (window.SplitApp) SplitApp.render();
  });

  $("toast-undo").addEventListener("click", function () {
    if (!undoState) return;
    const snap = undoState;
    undoState = null;
    if (snap && snap.state) {
      state = snap.state;
      groups = snap.groups;
    } else {
      state = snap; // older shape, just in case
    }
    save();
    hideToast();
    renderAll();
    if (window.SplitApp) { SplitApp.resetForm(); SplitApp.render(); }
    toast("Undone.");
  });

  // exports
  $("dl-expenses").addEventListener("click", function () {
    download("somoney-expenses-" + month + ".csv", B.expensesCsv(state, month), "text/csv;charset=utf-8");
    toast("Downloaded the expenses for " + monthName(month) + ".");
  });
  $("dl-summary").addEventListener("click", function () {
    download("somoney-summary-" + month + ".csv", B.summaryCsv(state, month), "text/csv;charset=utf-8");
    toast("Downloaded the category summary for " + monthName(month) + ".");
  });
  $("dl-backup").addEventListener("click", function () {
    const now = new Date();
    const backup = B.exportBackup(state, now);
    backup.groups = S.exportGroups(groups);
    download("somoney-backup-" + B.todayIso(now) + ".json", JSON.stringify(backup, null, 2), "application/json");
    toast("Backup downloaded. Keep it somewhere safe.");
  });
  $("import-btn").addEventListener("click", function () { $("import-file").click(); });
  $("import-file").addEventListener("change", function () {
    const file = $("import-file").files[0];
    $("import-file").value = "";
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { toast("That file is too big to be a somoney backup.", { error: true }); return; }
    const reader = new FileReader();
    reader.onload = function () {
      const res = B.parseBackup(String(reader.result));
      if (!res.ok) { toast("Couldn't import: " + res.errors.join(" "), { error: true, ms: 14000 }); return; }
      const n = res.state.expenses.length;
      const ng = (res.state.groups || []).length;
      if (!window.confirm("Replace everything in this browser with the backup (" + n + (n === 1 ? " expense" : " expenses") + ", " + Object.keys(res.state.months).length + " planned months, " + ng + (ng === 1 ? " group" : " groups") + ")? You can undo this right after.")) return;
      const key = bestMonthFor(res.state);
      const imported = res.state.groups || [];
      const nextGroups = { version: S.VERSION, currentId: imported[0] ? imported[0].id : null, groups: imported };
      const before = snapshot();
      state = res.state;
      groups = nextGroups;
      save();
      undoState = before;
      toast("Backup imported.", { undo: true });
      setMonth(key);
      if (window.SplitApp) { SplitApp.resetForm(); SplitApp.render(); }
    };
    reader.onerror = function () { toast("Couldn't read that file.", { error: true }); };
    reader.readAsText(file);
  });

  // The current month if the data touches it, otherwise the latest month with any data.
  function bestMonthFor(s) {
    const keys = {};
    Object.keys(s.months).forEach(function (k) { keys[k] = true; });
    s.expenses.forEach(function (e) { keys[e.date.slice(0, 7)] = true; });
    const now = B.monthKey(new Date());
    if (keys[now] || !Object.keys(keys).length) return now;
    return Object.keys(keys).sort().pop();
  }

  $("erase-btn").addEventListener("click", function () {
    if (!window.confirm("Erase every month, category, expense and split group from this browser? You can undo this right after.")) return;
    const before = snapshot();
    state = B.newState();
    groups = S.newGroupsState();
    save();
    undoState = before;
    toast("Everything was erased.", { undo: true });
    renderAll();
    if (window.SplitApp) { SplitApp.resetForm(); SplitApp.render(); }
  });

  $("sample-btn").addEventListener("click", function () {
    const keep = state.settings.currency;
    const next = B.sampleState(month);
    next.settings.currency = keep;
    commit(next, "Sample data added for " + monthName(month) + ". Erase it any time from the bottom of the page.", { undoable: true, full: true });
  });

  // ------------------------------------------------------------------ start

  loadSaved();
  const fromHash = location.hash.slice(1);
  if (B.isMonthKey(fromHash)) month = fromHash;
  renderAll();

  if (window.RatesApp) RatesApp.init();

  if (window.SplitApp) {
    SplitApp.init({
      getStore: function () { return groups; },
      setStore: function (next, message, opts) {
        const options = opts || {};
        commitGroups(next, message, { undoable: options.undoable });
      },
      currency: cur,
      formatMoney: B.formatMoney,
      parseAmount: B.parseAmount,
      inputLocale: B.inputLocale,
      toast: toast,
      isReadOnly: function () { return !!shareMode; },
      getShared: function () { return shareMode; },
      shareBase: function () {
        return location.origin + location.pathname + location.search;
      },
      onImportShared: function () {
        if (!shareMode) return;
        const incoming = shareMode.group;
        const copy = JSON.parse(JSON.stringify(incoming));
        // Give the imported group a fresh id so it never collides with one already here.
        copy.id = "grp-" + Date.now().toString(36);
        const used = {};
        groups.groups.forEach(function (g) { used[g.name.toLowerCase()] = true; });
        if (used[copy.name.toLowerCase()]) {
          let i = 2;
          while (used[(copy.name + " (" + i + ")").toLowerCase()]) i += 1;
          copy.name = copy.name + " (" + i + ")";
        }
        const next = { version: groups.version, currentId: copy.id, groups: groups.groups.concat([copy]) };
        const linkCurrency = shareMode.currency;
        shareMode = null;
        commitGroups(next, "Imported “" + copy.name + "” onto this device.", { undoable: true });
        if (linkCurrency && linkCurrency !== cur()) {
          const nextState = JSON.parse(JSON.stringify(state));
          nextState.settings.currency = linkCurrency;
          state = nextState;
          save();
          toast("Currency set to " + linkCurrency + " to match the shared split.");
          renderAll();
        }
        history.replaceState(null, "", "#split");
        showTab("split", true);
        if (window.SplitApp) { SplitApp.resetForm(); SplitApp.render(); }
      },
    });
  }
  applyHash(location.hash, true);
})();
