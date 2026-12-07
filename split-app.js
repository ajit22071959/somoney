/* somoney — Split tab UI. Budget maths stays in budget.js / app.js. */
(function () {
  "use strict";
  const S = typeof SomoneySplit !== "undefined" ? SomoneySplit : null;
  const $ = function (id) { return document.getElementById(id); };

  const PEOPLE_COLORS = ["#6fa8c7", "#7fb88a", "#e8bc7b", "#5fc4b0", "#e58f7e", "#c79bd6", "#d9cf7a", "#a3b86c", "#8fa6e0", "#e0a0b4"];

  const api = {
    getStore: function () { return { version: 1, currentId: null, groups: [] }; },
    setStore: function () {},
    currency: function () { return "INR"; },
    setCurrency: function () {},
    formatMoney: function (n) { return String(n); },
    parseAmount: function (t) { const n = Number(t); return isFinite(n) ? n : null; },
    inputLocale: function () { return "en-IN"; },
    toast: function () {},
    isReadOnly: function () { return false; },
    getShared: function () { return null; },
    onImportShared: function () {},
    shareBase: function () { return location.origin + location.pathname; },
  };

  let billEditing = null;
  let splitMethod = "equal";
  let multiPayers = false;
  let shareUrl = "";

  function store() { return api.getStore(); }
  function current() {
    const st = store();
    return st.currentId ? S.groupById(st, st.currentId) : null;
  }
  function displayCurrency() {
    if (api.isReadOnly() && api.getShared() && api.getShared().currency) return api.getShared().currency;
    return api.currency();
  }
  function money(paise) { return api.formatMoney(S.fromPaise(paise), displayCurrency()); }
  function personColor(group, id) {
    const i = group.people.findIndex(function (p) { return p.id === id; });
    return PEOPLE_COLORS[(i < 0 ? 0 : i) % PEOPLE_COLORS.length];
  }
  function numText(n) {
    try {
      return new Intl.NumberFormat(api.inputLocale(api.currency()), { maximumFractionDigits: 2 }).format(n);
    } catch (err) {
      return String(n);
    }
  }
  function el(tag, props, children) {
    const node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === "class") node.className = props[k];
      else if (k === "text") node.textContent = props[k];
      else if (k === "html") node.innerHTML = props[k];
      else node.setAttribute(k, props[k]);
    });
    (children || []).forEach(function (c) { if (c) node.appendChild(c); });
    return node;
  }
  function svgEl(tag, attrs) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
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

  function commit(next, message, opts) {
    const options = opts || {};
    api.setStore(next, message, { undoable: options.undoable, toast: message });
  }

  function selectedAmong() {
    return Array.prototype.map.call(document.querySelectorAll("#split-among input:checked"), function (c) { return c.value; });
  }

  function renderGroupSelect() {
    const st = store();
    const select = $("split-group");
    const keep = st.currentId;
    select.textContent = "";
    if (!st.groups.length) {
      select.appendChild(el("option", { value: "", text: "No groups yet" }));
      select.disabled = true;
      return;
    }
    select.disabled = api.isReadOnly();
    st.groups.forEach(function (g) {
      select.appendChild(el("option", { value: g.id, text: g.name }));
    });
    select.value = keep || st.groups[0].id;
  }

  function renderPeople(group) {
    const list = $("split-people");
    list.textContent = "";
    const ro = api.isReadOnly();
    group.people.forEach(function (p) {
      const li = el("li", { class: "person-chip", "data-id": p.id });
      li.appendChild(el("span", { class: "dot", style: "background:" + personColor(group, p.id) }));
      if (ro) {
        li.appendChild(el("span", { text: p.name }));
      } else {
        li.appendChild(el("input", { type: "text", value: p.name, maxlength: String(S.MAX_NAME), "aria-label": "Name of " + p.name, autocomplete: "off" }));
        const del = el("button", { type: "button", class: "icon-btn", "aria-label": "Remove " + p.name });
        del.appendChild(xIcon());
        li.appendChild(del);
      }
      list.appendChild(li);
    });
    $("split-add-person").hidden = ro;
    $("split-delete-group").hidden = ro;
    $("split-name").disabled = ro;
    $("split-new-person").disabled = ro;
  }

  function renderPayerSelect(group) {
    const select = $("split-bill-payer");
    const keep = select.value;
    select.textContent = "";
    group.people.forEach(function (p) {
      select.appendChild(el("option", { value: p.id, text: p.name }));
    });
    if (keep && S.personById(group, keep)) select.value = keep;
  }

  function renderAmong(group) {
    const box = $("split-among");
    const kept = {};
    box.querySelectorAll("input").forEach(function (c) { kept[c.value] = c.checked; });
    const had = box.childElementCount > 0;
    box.textContent = "";
    group.people.forEach(function (p) {
      const checked = had ? kept[p.id] !== false : true;
      const lab = el("label", {});
      const inp = el("input", { type: "checkbox", value: p.id });
      inp.checked = checked !== false;
      lab.appendChild(inp);
      lab.appendChild(document.createTextNode(p.name));
      box.appendChild(lab);
    });
  }

  function renderParts(group) {
    const wrap = $("split-parts-wrap");
    const need = splitMethod !== "equal";
    wrap.hidden = !need;
    if (!need) { $("split-parts").textContent = ""; $("split-parts-hint").textContent = ""; return; }
    const among = selectedAmong();
    const box = $("split-parts");
    const prev = {};
    box.querySelectorAll("[data-part]").forEach(function (i) { prev[i.getAttribute("data-part")] = i.value; });
    box.textContent = "";
    const label = splitMethod === "exact" ? "Amount" : (splitMethod === "shares" ? "Share" : "Percent");
    among.forEach(function (id) {
      const p = S.personById(group, id);
      if (!p) return;
      const row = el("div", { class: "part-row" });
      row.appendChild(el("span", { text: p.name }));
      const input = el("input", {
        type: "text", class: "num-input", inputmode: "decimal", autocomplete: "off",
        "data-part": id, "aria-label": label + " for " + p.name,
        placeholder: splitMethod === "shares" ? "1" : (splitMethod === "percent" ? "0" : "0.00"),
      });
      if (prev[id] !== undefined) input.value = prev[id];
      else if (splitMethod === "shares") input.value = "1";
      row.appendChild(input);
      box.appendChild(row);
    });
    updatePartsHint(group);
  }

  function updatePartsHint(group) {
    const hint = $("split-parts-hint");
    if (splitMethod === "equal") { hint.textContent = ""; return; }
    const among = selectedAmong();
    const amount = api.parseAmount($("split-bill-amount").value);
    const total = amount === null ? null : S.toPaise(amount);
    const parts = readParts(among);
    if (splitMethod === "exact") {
      if (total === null) { hint.textContent = "Enter the bill amount first."; hint.className = "parts-hint"; return; }
      let sum = 0, ok = true;
      among.forEach(function (id) {
        const n = api.parseAmount(parts[id]);
        if (n === null && String(parts[id] || "").trim() !== "0") ok = false;
        else sum += S.toPaise(n || 0);
      });
      const left = total - sum;
      if (!ok) { hint.textContent = "Enter an amount for each selected person."; hint.className = "parts-hint off"; return; }
      hint.className = "parts-hint" + (left === 0 ? "" : " off");
      if (left === 0) hint.textContent = "The amounts add up to " + money(total) + ".";
      else if (left > 0) hint.textContent = money(left) + " still to assign.";
      else hint.textContent = "That's " + money(-left) + " over the bill.";
    } else if (splitMethod === "shares") {
      let sum = 0;
      among.forEach(function (id) { sum += Number(parts[id]) || 0; });
      hint.className = "parts-hint";
      hint.textContent = sum > 0 ? "Each share is 1/" + sum + " of the bill." : "Give each person a whole number of shares.";
    } else {
      let sum = 0;
      among.forEach(function (id) { sum += Number(parts[id]) || 0; });
      const rounded = Math.round(sum * 100) / 100;
      hint.className = "parts-hint" + (rounded === 100 ? "" : " off");
      hint.textContent = "Percents so far: " + rounded + "% (need 100%).";
    }
  }

  function readParts(among) {
    const parts = {};
    among.forEach(function (id) {
      const input = document.querySelector('#split-parts [data-part="' + id + '"]');
      parts[id] = input ? input.value : "";
    });
    return parts;
  }

  function renderPayers(group) {
    const box = $("split-payers-grid");
    const prev = {};
    box.querySelectorAll("[data-payer]").forEach(function (i) { prev[i.getAttribute("data-payer")] = i.value; });
    box.textContent = "";
    group.people.forEach(function (p) {
      const row = el("div", { class: "part-row" });
      row.appendChild(el("span", { text: p.name }));
      const input = el("input", {
        type: "text", class: "num-input", inputmode: "decimal", autocomplete: "off",
        "data-payer": p.id, "aria-label": "Amount " + p.name + " paid", placeholder: "0",
      });
      if (prev[p.id] !== undefined) input.value = prev[p.id];
      row.appendChild(input);
      box.appendChild(row);
    });
  }

  function setMulti(on) {
    multiPayers = !!on;
    $("split-payers").hidden = !multiPayers;
    $("split-paid-wrap").hidden = multiPayers;
    $("split-multi-toggle").textContent = multiPayers ? "Only one person paid" : "More than one person paid";
  }

  function setMethod(method) {
    splitMethod = method;
    Array.prototype.forEach.call($("split-method").querySelectorAll("button"), function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-split") === method ? "true" : "false");
    });
    const g = current() || (api.getShared() && api.getShared().group);
    if (g) renderParts(g);
  }

  function resetBillForm(group) {
    billEditing = null;
    $("split-bill-desc").value = "";
    $("split-bill-amount").value = "";
    $("split-bill-date").value = "";
    $("split-bill-error").textContent = "";
    $("split-bill-submit").textContent = "Add bill";
    $("split-bill-cancel").hidden = true;
    $("split-bill-banner").hidden = true;
    $("split-bill-form").classList.remove("editing");
    setMethod("equal");
    setMulti(false);
    if (group) {
      renderPayerSelect(group);
      renderAmong(group);
      renderPayers(group);
      renderParts(group);
    }
  }

  function fillBillForm(group, bill) {
    billEditing = bill.id;
    $("split-bill-desc").value = bill.desc;
    $("split-bill-amount").value = numText(S.fromPaise(bill.amount));
    $("split-bill-date").value = bill.date || "";
    $("split-bill-error").textContent = "";
    $("split-bill-submit").textContent = "Save changes";
    $("split-bill-cancel").hidden = false;
    $("split-bill-banner").hidden = false;
    $("split-bill-form").classList.add("editing");
    setMethod(bill.split);
    const multi = bill.payers.length !== 1 || bill.payers[0].amount !== bill.amount;
    setMulti(multi);
    renderPayerSelect(group);
    if (!multi) $("split-bill-payer").value = bill.payers[0].id;
    const box = $("split-among");
    box.querySelectorAll("input").forEach(function (c) { c.checked = bill.among.indexOf(c.value) !== -1; });
    renderPayers(group);
    if (multi) {
      bill.payers.forEach(function (p) {
        const input = document.querySelector('#split-payers-grid [data-payer="' + p.id + '"]');
        if (input) input.value = numText(S.fromPaise(p.amount));
      });
    }
    renderParts(group);
    if (bill.split === "exact") {
      bill.among.forEach(function (id) {
        const input = document.querySelector('#split-parts [data-part="' + id + '"]');
        if (input) input.value = numText(S.fromPaise(bill.parts[id] || 0));
      });
    } else if (bill.split === "shares") {
      bill.among.forEach(function (id) {
        const input = document.querySelector('#split-parts [data-part="' + id + '"]');
        if (input) input.value = String(bill.parts[id] || 1);
      });
    } else if (bill.split === "percent") {
      bill.among.forEach(function (id) {
        const input = document.querySelector('#split-parts [data-part="' + id + '"]');
        if (input) input.value = String((bill.parts[id] || 0) / 100);
      });
    }
    updatePartsHint(group);
  }

  function readBillFields(group) {
    const among = selectedAmong();
    const fields = {
      desc: $("split-bill-desc").value,
      amount: api.parseAmount($("split-bill-amount").value),
      date: $("split-bill-date").value || null,
      split: splitMethod,
      among: among,
    };
    if (multiPayers) {
      const payers = [];
      group.people.forEach(function (p) {
        const input = document.querySelector('#split-payers-grid [data-payer="' + p.id + '"]');
        const raw = input ? input.value.trim() : "";
        if (!raw) return;
        const n = api.parseAmount(raw);
        if (n === null) payers.push({ id: p.id, amount: NaN });
        else if (n > 0) payers.push({ id: p.id, amount: n });
      });
      fields.payers = payers;
    } else {
      fields.paidBy = $("split-bill-payer").value || null;
    }
    if (splitMethod === "exact" || splitMethod === "shares" || splitMethod === "percent") {
      const parts = {};
      among.forEach(function (id) {
        const input = document.querySelector('#split-parts [data-part="' + id + '"]');
        parts[id] = input ? api.parseAmount(input.value) : null;
        if (splitMethod === "shares") parts[id] = Number(input && input.value);
      });
      fields.parts = parts;
    }
    return fields;
  }

  function renderBills(group) {
    const list = $("split-bills");
    list.textContent = "";
    const ro = api.isReadOnly();
    const bills = group.bills.slice().reverse();
    bills.forEach(function (b) {
      const li = el("li", { class: "bill-item" + (b.id === billEditing ? " is-editing" : ""), "data-id": b.id });
      const who = b.payers.map(function (p) { return S.personName(group, p.id); }).join(" & ");
      const among = b.among.map(function (id) { return S.personName(group, id); }).join(", ");
      const method = b.split === "equal" ? "split equally" : (b.split === "exact" ? "split by exact amounts" : (b.split === "shares" ? "split by shares" : "split by percentage"));
      const when = b.date ? S /* date */ && b.date : "";
      const meta = (b.date ? b.date + " · " : "") + "paid by " + who + " · " + method + " between " + among;
      li.appendChild(el("div", { class: "main" }, [el("div", { class: "ttl", text: b.desc }), el("div", { class: "meta", text: meta })]));
      li.appendChild(el("div", { class: "amt", text: money(b.amount) }));
      if (!ro) {
        const edit = el("button", { type: "button", class: "icon-btn e", "aria-label": "Edit bill " + b.desc });
        edit.appendChild(pencilIcon());
        const del = el("button", { type: "button", class: "icon-btn x", "aria-label": "Delete bill " + b.desc });
        del.appendChild(xIcon());
        li.appendChild(edit);
        li.appendChild(del);
      }
      list.appendChild(li);
    });
    $("split-bills-empty").hidden = group.bills.length > 0;
    $("split-bill-form").hidden = ro;
  }

  function renderBalances(group) {
    const bal = S.balances(group);
    const list = $("split-balances");
    list.textContent = "";
    const max = Math.max.apply(null, group.people.map(function (p) { return Math.abs(bal[p.id] || 0); }).concat([1]));
    group.people.forEach(function (p) {
      const v = bal[p.id] || 0;
      const li = el("li", { class: "bal-row" });
      li.appendChild(el("div", { class: "who" }, [
        el("span", { class: "dot", style: "background:" + personColor(group, p.id) + ";margin-right:8px;vertical-align:middle" }),
        document.createTextNode(p.name),
      ]));
      const fig = el("div", { class: "fig" + (v > 0 ? " owed" : (v < 0 ? " owes" : "")), text: v > 0 ? "is owed " + money(v) : (v < 0 ? "owes " + money(-v) : "settled") });
      li.appendChild(fig);
      const track = el("div", { class: "track", "aria-hidden": "true" }, [
        el("span", { style: "width:" + ((Math.abs(v) / max) * 100).toFixed(2) + "%;background:" + (v >= 0 ? "var(--ok-fill)" : "var(--over-fill)") }),
      ]);
      li.appendChild(track);
      list.appendChild(li);
    });
  }

  function renderSettle(group) {
    const s = S.settle(group);
    const list = $("split-settle");
    list.textContent = "";
    $("split-settled").hidden = s.payments.length > 0 || group.bills.length === 0;
    if (group.bills.length === 0) $("split-settled").hidden = true;
    const ro = api.isReadOnly();
    s.payments.forEach(function (t) {
      const li = el("li", { class: "settle-item" });
      const phrase = S.personName(group, t.from) + " pays " + S.personName(group, t.to);
      li.appendChild(el("div", { class: "pay", text: phrase }));
      li.appendChild(el("div", { class: "fig", text: money(t.amount) }));
      if (!ro) {
        const btn = el("button", { type: "button", class: "secondary", "data-from": t.from, "data-to": t.to, "data-amount": String(t.amount), text: "Mark as paid" });
        li.appendChild(btn);
      }
      list.appendChild(li);
    });
    const paid = $("split-paid");
    paid.textContent = "";
    const recorded = group.settlements || [];
    $("split-paid-wrap-list").hidden = recorded.length === 0;
    recorded.forEach(function (t) {
      const li = el("li", { class: "paid-item", "data-id": t.id });
      li.appendChild(el("span", { text: S.personName(group, t.from) + " paid " + S.personName(group, t.to) + " " + money(t.amount) }));
      if (!ro) {
        const btn = el("button", { type: "button", class: "ghost", text: "Undo" });
        btn.style.padding = "6px 10px";
        li.appendChild(btn);
      }
      paid.appendChild(li);
    });
  }

  function renderShare(group) {
    const currency = displayCurrency();
    // Sync encode is available in every modern browser as the plain fallback;
    // we still prefer deflate when CompressionStream is there.
    shareUrl = "";
    $("split-copy-link").removeAttribute("data-url");
    S.encodeShareAsync(group, currency).then(function (hash) {
      shareUrl = api.shareBase() + "#" + hash;
      $("split-copy-link").setAttribute("data-url", shareUrl);
      const warn = S.linkWarning(shareUrl);
      $("split-link-warn").hidden = !warn;
      $("split-link-warn").textContent = warn;
    });
    $("split-native-share").hidden = !navigator.share || api.isReadOnly();
    // Share and copy still make sense in read-only (reshare the snapshot).
    $("split-native-share").hidden = !navigator.share;
  }

  function renderAll() {
    const shared = api.getShared();
    const ro = api.isReadOnly();
    const st = store();
    const group = ro && shared ? shared.group : current();
    $("split-shared").hidden = !ro;
    $("split-local-bar").hidden = ro || st.groups.length === 0;
    $("split-empty").hidden = ro || !!group;
    $("split-main").hidden = !group;
    $("split-sample").hidden = ro;
    if (!ro) renderGroupSelect();
    if (!group) return;
    if (!ro) {
      const name = $("split-name");
      if (document.activeElement !== name) name.value = group.name;
    } else {
      $("split-name").value = group.name;
    }
    renderPeople(group);
    if (!billEditing) {
      renderPayerSelect(group);
      if ($("split-among").childElementCount === 0) renderAmong(group);
      else {
        // Keep among, but add any new people
        const have = {};
        $("split-among").querySelectorAll("input").forEach(function (c) { have[c.value] = true; });
        const missing = group.people.some(function (p) { return !have[p.id]; });
        const extra = Array.prototype.some.call($("split-among").querySelectorAll("input"), function (c) { return !S.personById(group, c.value); });
        if (missing || extra) renderAmong(group);
      }
      renderPayers(group);
      renderParts(group);
    }
    $("split-bill-form").hidden = ro || group.people.length === 0;
    renderBills(group);
    renderBalances(group);
    renderSettle(group);
    renderShare(group);
  }

  function bind() {
    $("split-group").addEventListener("change", function () {
      commit(S.setCurrent(store(), $("split-group").value));
      billEditing = null;
      resetBillForm(current());
      renderAll();
    });
    $("split-new-group").addEventListener("click", function () {
      const res = S.addGroup(store(), "New group");
      if (res.error) { api.toast(res.error, { error: true }); return; }
      billEditing = null;
      commit(res.store, "Started a new group.", { undoable: true });
      resetBillForm(S.groupById(res.store, res.id));
      renderAll();
      $("split-name").focus();
      $("split-name").select();
    });
    $("split-start").addEventListener("click", function () { $("split-new-group").click(); });
    $("split-sample").addEventListener("click", function () {
      const sample = S.sampleGroup();
      const st = store();
      const next = { version: st.version, currentId: sample.groupId, groups: st.groups.concat(sample.store.groups) };
      billEditing = null;
      commit(next, "Sample weekend added. You can delete the group any time.", { undoable: true });
      resetBillForm(S.groupById(next, sample.groupId));
      renderAll();
    });
    $("split-name").addEventListener("change", function () {
      const g = current();
      if (!g) return;
      const res = S.renameGroup(store(), g.id, $("split-name").value);
      if (res.error) { api.toast(res.error, { error: true }); $("split-name").value = g.name; return; }
      commit(res.store);
      renderAll();
    });
    $("split-delete-group").addEventListener("click", function () {
      const g = current();
      if (!g) return;
      if (!window.confirm("Delete the group “" + g.name + "” and all of its bills from this browser? You can undo this right after.")) return;
      commit(S.removeGroup(store(), g.id), "Deleted " + g.name + ".", { undoable: true });
      billEditing = null;
      renderAll();
    });
    $("split-add-person").addEventListener("submit", function (ev) {
      ev.preventDefault();
      const g = current();
      if (!g) return;
      const res = S.addPerson(store(), g.id, $("split-new-person").value);
      $("split-person-error").textContent = res.error || "";
      if (res.error) { $("split-new-person").focus(); return; }
      $("split-new-person").value = "";
      commit(res.store, "Added " + S.personById(S.groupById(res.store, g.id), res.id).name + ".");
      renderAmong(S.groupById(res.store, g.id));
      renderAll();
    });
    $("split-people").addEventListener("change", function (ev) {
      const li = ev.target.closest(".person-chip");
      if (!li || ev.target.tagName !== "INPUT") return;
      const g = current();
      const res = S.renamePerson(store(), g.id, li.dataset.id, ev.target.value);
      if (res.error) {
        api.toast(res.error, { error: true });
        ev.target.value = S.personById(g, li.dataset.id).name;
        return;
      }
      commit(res.store);
      renderAll();
    });
    $("split-people").addEventListener("click", function (ev) {
      const btn = ev.target.closest(".icon-btn");
      if (!btn) return;
      const li = ev.target.closest(".person-chip");
      const g = current();
      const res = S.removePerson(store(), g.id, li.dataset.id);
      if (res.error) { api.toast(res.error, { error: true, ms: 8000 }); return; }
      commit(res.store, "Removed " + li.querySelector("input").value + ".", { undoable: true });
      renderAmong(S.groupById(res.store, g.id));
      renderAll();
    });

    $("split-method").addEventListener("click", function (ev) {
      const btn = ev.target.closest("button");
      if (!btn) return;
      setMethod(btn.getAttribute("data-split"));
    });
    $("split-multi-toggle").addEventListener("click", function () {
      setMulti(!multiPayers);
      const g = current();
      if (g) renderPayers(g);
    });
    $("split-among").addEventListener("change", function () {
      const g = current();
      if (g) renderParts(g);
    });
    $("split-bill-amount").addEventListener("input", function () { if (current()) updatePartsHint(current()); });
    $("split-parts").addEventListener("input", function () { if (current()) updatePartsHint(current()); });

    $("split-bill-form").addEventListener("submit", function (ev) {
      ev.preventDefault();
      const g = current();
      if (!g) return;
      const fields = readBillFields(g);
      if (fields.amount === null) {
        $("split-bill-error").textContent = "Enter an amount above zero.";
        $("split-bill-amount").focus();
        return;
      }
      const res = billEditing ? S.updateBill(store(), g.id, billEditing, fields) : S.addBill(store(), g.id, fields);
      if (res.error) { $("split-bill-error").textContent = res.error; return; }
      const was = billEditing;
      $("split-bill-error").textContent = "";
      commit(res.store, was ? "Bill updated." : "Bill added.");
      resetBillForm(S.groupById(res.store, g.id));
      renderAll();
      $("split-bill-desc").focus();
    });
    $("split-bill-cancel").addEventListener("click", function () {
      resetBillForm(current());
      renderAll();
    });
    $("split-bills").addEventListener("click", function (ev) {
      const li = ev.target.closest(".bill-item");
      if (!li) return;
      const g = current();
      const bill = g.bills.find(function (b) { return b.id === li.dataset.id; });
      if (!bill) return;
      if (ev.target.closest(".e")) {
        fillBillForm(g, bill);
        renderBills(g);
        $("split-bill-form").scrollIntoView({ block: "center", behavior: "smooth" });
        $("split-bill-desc").focus();
        return;
      }
      if (ev.target.closest(".x")) {
        commit(S.deleteBill(store(), g.id, bill.id), "Deleted " + bill.desc + ".", { undoable: true });
        if (billEditing === bill.id) resetBillForm(current());
        renderAll();
      }
    });

    $("split-settle").addEventListener("click", function (ev) {
      const btn = ev.target.closest("button");
      if (!btn) return;
      const g = current();
      const res = S.addSettlement(store(), g.id, btn.getAttribute("data-from"), btn.getAttribute("data-to"), Number(btn.getAttribute("data-amount")));
      if (res.error) { api.toast(res.error, { error: true }); return; }
      const phrase = S.personName(g, btn.getAttribute("data-from")) + " paid " + S.personName(g, btn.getAttribute("data-to")) + " " + money(Number(btn.getAttribute("data-amount")));
      commit(res.store, phrase + ". Marked as paid.", { undoable: true });
      renderAll();
    });
    $("split-paid").addEventListener("click", function (ev) {
      const btn = ev.target.closest("button");
      if (!btn) return;
      const li = ev.target.closest(".paid-item");
      commit(S.deleteSettlement(store(), current().id, li.dataset.id), "Undid that payment.", { undoable: true });
      renderAll();
    });

    $("split-copy-link").addEventListener("click", function () {
      const url = $("split-copy-link").getAttribute("data-url") || shareUrl;
      if (!url) { api.toast("The link isn't ready yet — try once more.", { error: true }); return; }
      function ok() { api.toast("Link copied. Anyone who opens it sees this split."); }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(ok).catch(function () { fallbackCopy(url, ok); });
      } else fallbackCopy(url, ok);
    });
    $("split-native-share").addEventListener("click", function () {
      const url = $("split-copy-link").getAttribute("data-url") || shareUrl;
      const g = current() || (api.getShared() && api.getShared().group);
      if (!url || !g || !navigator.share) return;
      const text = S.summaryText(g, api.formatMoney, api.currency());
      navigator.share({ title: g.name + " — somoney", text: text, url: url }).catch(function () {});
    });
    $("split-copy-text").addEventListener("click", function () {
      const g = current() || (api.getShared() && api.getShared().group);
      if (!g) return;
      const currency = displayCurrency();
      const text = S.summaryText(g, api.formatMoney, currency);
      function ok() { api.toast("Summary copied. It pastes cleanly into WhatsApp."); }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(ok).catch(function () { fallbackCopy(text, ok); });
      } else fallbackCopy(text, ok);
    });
    $("split-import").addEventListener("click", function () { api.onImportShared(); });
  }

  function fallbackCopy(text, ok) {
    const ta = el("textarea", {});
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); ok(); } catch (err) { api.toast("Couldn't copy — select the text and copy it yourself.", { error: true }); }
    ta.remove();
  }

  window.SplitApp = {
    init: function (hooks) {
      Object.keys(hooks || {}).forEach(function (k) { api[k] = hooks[k]; });
      bind();
      renderAll();
    },
    render: renderAll,
    resetForm: function () { resetBillForm(current()); },
    getShareUrl: function () { return $("split-copy-link").getAttribute("data-url") || shareUrl; },
  };
})();
