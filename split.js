/**
 * somoney bill split — people, bills, balances and settle-up, plus share-link packing.
 * Pure functions: used by the page and by Node tests. Amounts are integer minor units
 * (paise, cents) so leftover fractions can be spread without rounding drift.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.SomoneySplit = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const VERSION = 1;
  const MAX_NAME = 40;
  const MAX_DESC = 80;
  const MAX_PEOPLE = 30;
  const MAX_BILLS = 500;
  const MAX_GROUPS = 50;
  const MAX_AMOUNT_PAISE = 100000000000; // 1e9 major units
  const EXACT_SETTLE_LIMIT = 12;
  const LINK_WARN = 2000;
  const LINK_LONG = 8000;

  const SPLITS = ["equal", "exact", "shares", "percent"];

  function clone(value) { return JSON.parse(JSON.stringify(value)); }

  function cleanName(name) {
    return String(name == null ? "" : name).replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
  }

  function cleanDesc(text) {
    return String(text == null ? "" : text).replace(/\s+/g, " ").trim().slice(0, MAX_DESC);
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

  function isIsoDate(text) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text));
    if (!m) return false;
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    if (y < 1900 || y > 2999 || mo < 1 || mo > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
  }

  // ---- minor units ----

  function toPaise(amount) {
    if (typeof amount !== "number" || !isFinite(amount)) return null;
    const p = Math.round(amount * 100);
    if (!isFinite(p) || p < 0 || p > MAX_AMOUNT_PAISE) return null;
    return p;
  }

  function fromPaise(paise) {
    return paise / 100;
  }

  // A whole number of paise, already integer.
  function isPaise(n) {
    return typeof n === "number" && isFinite(n) && Math.floor(n) === n && n >= 0 && n <= MAX_AMOUNT_PAISE;
  }

  // ---- groups, people ----

  function newGroupsState() {
    return { version: VERSION, currentId: null, groups: [] };
  }

  function newGroup(name, makeIdFn) {
    const id = (makeIdFn || makeId)("grp");
    return { id: id, name: cleanName(name) || "New group", people: [], bills: [], settlements: [] };
  }

  function groupById(store, id) {
    for (let i = 0; i < store.groups.length; i++) if (store.groups[i].id === id) return store.groups[i];
    return null;
  }

  function personById(group, id) {
    for (let i = 0; i < group.people.length; i++) if (group.people[i].id === id) return group.people[i];
    return null;
  }

  function personName(group, id) {
    const p = personById(group, id);
    return p ? p.name : "Unknown";
  }

  function addGroup(store, name, makeIdFn) {
    if (store.groups.length >= MAX_GROUPS) return { store: store, error: "That's as many groups as somoney can keep (limit " + MAX_GROUPS + ")." };
    const next = clone(store);
    const g = newGroup(name, makeIdFn);
    next.groups.push(g);
    next.currentId = g.id;
    return { store: next, id: g.id };
  }

  function renameGroup(store, id, name) {
    const clean = cleanName(name);
    if (!clean) return { store: store, error: "Give the group a name." };
    if (!groupById(store, id)) return { store: store, error: "That group no longer exists." };
    const next = clone(store);
    groupById(next, id).name = clean;
    return { store: next };
  }

  function removeGroup(store, id) {
    const next = clone(store);
    next.groups = next.groups.filter(function (g) { return g.id !== id; });
    if (next.currentId === id) next.currentId = next.groups.length ? next.groups[0].id : null;
    return next;
  }

  function setCurrent(store, id) {
    if (id !== null && !groupById(store, id)) return store;
    const next = clone(store);
    next.currentId = id;
    return next;
  }

  function addPerson(store, groupId, name, makeIdFn) {
    const g = groupById(store, groupId);
    if (!g) return { store: store, error: "That group no longer exists." };
    const clean = cleanName(name);
    if (!clean) return { store: store, error: "Give the person a name." };
    if (g.people.some(function (p) { return p.name.toLowerCase() === clean.toLowerCase(); })) {
      return { store: store, error: "There is already someone called " + clean + " in this group." };
    }
    if (g.people.length >= MAX_PEOPLE) return { store: store, error: "A group can have at most " + MAX_PEOPLE + " people." };
    const next = clone(store);
    const id = (makeIdFn || makeId)("p");
    groupById(next, groupId).people.push({ id: id, name: clean });
    return { store: next, id: id };
  }

  function renamePerson(store, groupId, personId, name) {
    const g = groupById(store, groupId);
    if (!g || !personById(g, personId)) return { store: store, error: "That person isn't in the group." };
    const clean = cleanName(name);
    if (!clean) return { store: store, error: "A person needs a name." };
    if (g.people.some(function (p) { return p.id !== personId && p.name.toLowerCase() === clean.toLowerCase(); })) {
      return { store: store, error: "There is already someone called " + clean + " in this group." };
    }
    const next = clone(store);
    personById(groupById(next, groupId), personId).name = clean;
    return { store: next };
  }

  // Bills or settlements that mention this person.
  function personInvolved(group, personId) {
    const bills = group.bills.filter(function (b) {
      return b.among.indexOf(personId) !== -1 || b.payers.some(function (p) { return p.id === personId; });
    });
    const settlements = (group.settlements || []).filter(function (s) { return s.from === personId || s.to === personId; });
    return { bills: bills, settlements: settlements, any: bills.length + settlements.length > 0 };
  }

  // Removing someone who is on a bill or a recorded payment is blocked.
  function removePerson(store, groupId, personId) {
    const g = groupById(store, groupId);
    if (!g || !personById(g, personId)) return { store: store, error: "That person isn't in the group." };
    const used = personInvolved(g, personId);
    if (used.any) {
      const n = used.bills.length + used.settlements.length;
      return {
        store: store,
        error: personById(g, personId).name + " is on " + n + (n === 1 ? " bill or payment" : " bills or payments") + ". Edit or delete those first.",
        involved: used,
      };
    }
    const next = clone(store);
    const gg = groupById(next, groupId);
    gg.people = gg.people.filter(function (p) { return p.id !== personId; });
    return { store: next };
  }

  // ---- split allocation ----

  // Leftover paise go to the first people in `ids` (the group's order, or the order given).
  function allocateEqual(total, ids) {
    const n = ids.length;
    if (n === 0) return { error: "Pick at least one person to split between." };
    if (!isPaise(total) || total <= 0) return { error: "Enter an amount above zero." };
    const base = Math.floor(total / n);
    const rem = total - base * n;
    const out = {};
    for (let i = 0; i < n; i++) out[ids[i]] = base + (i < rem ? 1 : 0);
    return { shares: out };
  }

  // weights are positive integers (shares, or basis points for a percent split).
  function allocateByWeights(total, ids, weights) {
    if (ids.length === 0) return { error: "Pick at least one person to split between." };
    if (!isPaise(total) || total <= 0) return { error: "Enter an amount above zero." };
    const w = ids.map(function (id) {
      const v = weights[id];
      return typeof v === "number" && isFinite(v) && v > 0 ? Math.round(v) : 0;
    });
    let sumW = 0;
    for (let i = 0; i < w.length; i++) sumW += w[i];
    if (sumW <= 0) return { error: "Give each selected person a share above zero." };
    // Largest-remainder (Hamilton): leftover paise go to the largest leftover
    // fractions; ties go to the earlier person in `ids`.
    const raw = [];
    const frac = [];
    let used = 0;
    for (let i = 0; i < w.length; i++) {
      const x = total * w[i] / sumW;
      const f = Math.floor(x);
      raw[i] = f;
      used += f;
      frac.push({ i: i, rem: x - f });
    }
    let leftover = total - used;
    frac.sort(function (a, b) { return b.rem - a.rem || a.i - b.i; });
    for (let k = 0; k < leftover; k++) raw[frac[k].i] += 1;
    const out = {};
    for (let i = 0; i < ids.length; i++) out[ids[i]] = raw[i];
    return { shares: out };
  }

  function allocateShares(total, ids, shares) { return allocateByWeights(total, ids, shares); }

  // Percents are major numbers (33.33). They must sum to 100 (within 0.005) and are
  // turned into basis points so leftover paise can be spread the same way as shares.
  function percentToBps(percents, ids) {
    const bps = {};
    let sum = 0;
    for (let i = 0; i < ids.length; i++) {
      const v = Number(percents[ids[i]]);
      if (!isFinite(v) || v < 0) return { error: "Percents have to be zero or more." };
      const p = Math.round(v * 100);
      bps[ids[i]] = p;
      sum += p;
    }
    if (sum !== 10000) return { error: "Percents have to add up to 100%." };
    return { bps: bps };
  }

  function allocatePercent(total, ids, percents) {
    const conv = percentToBps(percents, ids);
    if (conv.error) return conv;
    const allZero = ids.every(function (id) { return conv.bps[id] === 0; });
    if (allZero) return { error: "Percents have to add up to 100%." };
    const among = ids.filter(function (id) { return conv.bps[id] > 0; });
    return allocateByWeights(total, among, conv.bps);
  }

  function allocateExact(total, ids, parts) {
    if (ids.length === 0) return { error: "Pick at least one person to split between." };
    const out = {};
    let sum = 0;
    for (let i = 0; i < ids.length; i++) {
      const v = parts[ids[i]];
      const p = typeof v === "number" && v <= 1000000000 ? toPaise(v) : (isPaise(v) ? v : null);
      // parts may already be paise (ints >= 0) or major-unit numbers
      let paise = null;
      if (isPaise(v) && v === Math.round(v)) {
        // Ambiguous for whole numbers less than 1e9: treat values that look like
        // already-paise only when opts.paise is set. Default: major units if the
        // caller passed a 2-decimal money amount via toPaise path below.
        paise = null;
      }
      if (typeof v === "number" && isFinite(v) && v >= 0) {
        // Prefer major units when the number has a fraction or when it's clearly money.
        paise = toPaise(v);
      }
      if (paise === null) return { error: "Enter an amount for each selected person." };
      out[ids[i]] = paise;
      sum += paise;
    }
    if (sum !== total) return { error: "The exact amounts have to add up to the bill." };
    return { shares: out };
  }

  // parts already in paise (used by import / stored bills).
  function allocateExactPaise(total, ids, parts) {
    const out = {};
    let sum = 0;
    for (let i = 0; i < ids.length; i++) {
      const p = parts[ids[i]];
      if (!isPaise(p)) return { error: "Enter an amount for each selected person." };
      out[ids[i]] = p;
      sum += p;
    }
    if (sum !== total) return { error: "The exact amounts have to add up to the bill." };
    return { shares: out };
  }

  // How much of a stored bill each selected person owes.
  function owedOnBill(bill) {
    const ids = bill.among;
    const total = bill.amount;
    if (bill.split === "equal") return allocateEqual(total, ids);
    if (bill.split === "shares") return allocateByWeights(total, ids, bill.parts || {});
    if (bill.split === "percent") return allocateByWeights(total, ids, bill.parts || {});
    if (bill.split === "exact") return allocateExactPaise(total, ids, bill.parts || {});
    return { error: "Unknown split." };
  }

  // ---- bills ----

  function checkBill(group, fields) {
    const desc = cleanDesc(fields.desc);
    if (!desc) return "Give the bill a short description.";
    const amount = fields.amountPaise != null ? (isPaise(fields.amountPaise) ? fields.amountPaise : null)
      : toPaise(typeof fields.amount === "number" ? fields.amount : NaN);
    if (amount === null || amount <= 0) return "Enter an amount above zero.";
    if (fields.date && !isIsoDate(fields.date)) return "Pick a valid date, or leave it blank.";
    if (!Array.isArray(fields.among) || fields.among.length === 0) return "Pick at least one person to split between.";
    for (let i = 0; i < fields.among.length; i++) {
      if (!personById(group, fields.among[i])) return "One of the selected people is no longer in the group.";
    }
    const seen = {};
    for (let i = 0; i < fields.among.length; i++) {
      if (seen[fields.among[i]]) return "The same person was listed twice.";
      seen[fields.among[i]] = true;
    }
    if (SPLITS.indexOf(fields.split) === -1) return "Pick how to split the bill.";

    let payers = fields.payers;
    if (!payers && fields.paidBy) payers = [{ id: fields.paidBy, amountPaise: amount }];
    if (!Array.isArray(payers) || payers.length === 0) return "Say who paid.";
    let paid = 0;
    const paidSeen = {};
    for (let i = 0; i < payers.length; i++) {
      const pr = payers[i];
      if (!pr || !personById(group, pr.id)) return "One of the payers is no longer in the group.";
      if (paidSeen[pr.id]) return "The same payer was listed twice.";
      paidSeen[pr.id] = true;
      const a = pr.amountPaise != null ? (isPaise(pr.amountPaise) ? pr.amountPaise : null)
        : (isPaise(pr.amount) && fields.amountPaise != null ? pr.amount : toPaise(pr.amount));
      if (a === null || a <= 0) return "Each payer's amount has to be above zero.";
      paid += a;
    }
    if (paid !== amount) return "What was paid has to add up to the bill.";

    if (fields.split === "equal") return "";
    if (fields.split === "exact") {
      const parts = fields.partsPaise || null;
      const res = parts ? allocateExactPaise(amount, fields.among, parts) : allocateExact(amount, fields.among, fields.parts || {});
      return res.error || "";
    }
    if (fields.split === "shares") {
      const parts = fields.parts || {};
      for (let i = 0; i < fields.among.length; i++) {
        const s = Number(parts[fields.among[i]]);
        if (!isFinite(s) || s <= 0 || Math.round(s) !== s) return "Shares have to be whole numbers above zero.";
      }
      return allocateShares(amount, fields.among, parts).error || "";
    }
    if (fields.split === "percent") {
      return allocatePercent(amount, fields.among, fields.parts || {}).error || "";
    }
    return "";
  }

  function normaliseBill(group, fields, id) {
    const amount = fields.amountPaise != null ? fields.amountPaise : toPaise(fields.amount);
    let payers = fields.payers;
    if (!payers && fields.paidBy) payers = [{ id: fields.paidBy, amountPaise: amount }];
    payers = payers.map(function (p) {
      const a = p.amountPaise != null ? p.amountPaise : (fields.amountPaise != null && isPaise(p.amount) ? p.amount : toPaise(p.amount));
      return { id: p.id, amount: a };
    });
    let parts = {};
    if (fields.split === "exact") {
      const res = fields.partsPaise ? allocateExactPaise(amount, fields.among, fields.partsPaise) : allocateExact(amount, fields.among, fields.parts || {});
      parts = res.shares;
    } else if (fields.split === "shares") {
      fields.among.forEach(function (id) { parts[id] = Math.round(Number(fields.parts[id])); });
    } else if (fields.split === "percent") {
      parts = percentToBps(fields.parts || {}, fields.among).bps;
    }
    return {
      id: id,
      desc: cleanDesc(fields.desc),
      date: fields.date && isIsoDate(fields.date) ? fields.date : null,
      amount: amount,
      payers: payers,
      split: fields.split,
      among: fields.among.slice(),
      parts: parts,
    };
  }

  function addBill(store, groupId, fields, makeIdFn) {
    const g = groupById(store, groupId);
    if (!g) return { store: store, error: "That group no longer exists." };
    if (g.bills.length >= MAX_BILLS) return { store: store, error: "That's as many bills as one group can keep." };
    const error = checkBill(g, fields);
    if (error) return { store: store, error: error };
    const next = clone(store);
    const id = (makeIdFn || makeId)("b");
    groupById(next, groupId).bills.push(normaliseBill(g, fields, id));
    return { store: next, id: id };
  }

  function updateBill(store, groupId, billId, fields) {
    const g = groupById(store, groupId);
    if (!g) return { store: store, error: "That group no longer exists." };
    const idx = g.bills.findIndex(function (b) { return b.id === billId; });
    if (idx === -1) return { store: store, error: "That bill no longer exists." };
    const error = checkBill(g, fields);
    if (error) return { store: store, error: error };
    const next = clone(store);
    groupById(next, groupId).bills[idx] = normaliseBill(g, fields, billId);
    return { store: next };
  }

  function deleteBill(store, groupId, billId) {
    const g = groupById(store, groupId);
    if (!g) return store;
    const next = clone(store);
    const gg = groupById(next, groupId);
    gg.bills = gg.bills.filter(function (b) { return b.id !== billId; });
    return next;
  }

  // ---- balances and settle-up ----

  function balances(group) {
    const out = {};
    group.people.forEach(function (p) { out[p.id] = 0; });
    group.bills.forEach(function (b) {
      b.payers.forEach(function (p) {
        if (out[p.id] === undefined) out[p.id] = 0;
        out[p.id] += p.amount;
      });
      const owed = owedOnBill(b);
      if (owed.shares) {
        Object.keys(owed.shares).forEach(function (id) {
          if (out[id] === undefined) out[id] = 0;
          out[id] -= owed.shares[id];
        });
      }
    });
    (group.settlements || []).forEach(function (s) {
      if (out[s.from] === undefined) out[s.from] = 0;
      if (out[s.to] === undefined) out[s.to] = 0;
      out[s.from] += s.amount;
      out[s.to] -= s.amount;
    });
    return out;
  }

  function balancesSum(bal) {
    let s = 0;
    Object.keys(bal).forEach(function (id) { s += bal[id]; });
    return s;
  }

  // Always re-picks the current max creditor and max debtor. Deterministic ties: smaller id first.
  function settleGreedy(entries) {
    const list = entries.map(function (e) { return { id: e.id, bal: e.bal }; });
    const tx = [];
    function cmpCred(a, b) { return b.bal - a.bal || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); }
    function cmpDebt(a, b) { return a.bal - b.bal || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); }
    while (true) {
      let cred = null, debt = null;
      for (let i = 0; i < list.length; i++) {
        if (list[i].bal > 0 && (!cred || cmpCred(list[i], cred) < 0)) cred = list[i];
        if (list[i].bal < 0 && (!debt || cmpDebt(list[i], debt) < 0)) debt = list[i];
      }
      if (!cred || !debt) break;
      const pay = Math.min(cred.bal, -debt.bal);
      if (pay <= 0) break;
      tx.push({ from: debt.id, to: cred.id, amount: pay });
      debt.bal += pay;
      cred.bal -= pay;
    }
    return tx;
  }

  // Minimum number of payments for a zero-sum set of at most EXACT_SETTLE_LIMIT people,
  // by partitioning into as many zero-sum subsets as possible. Each subset of size k
  // is then settled with the greedy method (k − 1 payments, which is exact for an
  // atomic subset). Returns null if the input isn't a fit (so the caller can fall back).
  function settleExact(entries) {
    const n = entries.length;
    if (n === 0) return [];
    if (n > EXACT_SETTLE_LIMIT) return null;
    const bals = entries.map(function (e) { return e.bal; });
    let total = 0;
    for (let i = 0; i < n; i++) total += bals[i];
    if (total !== 0) return null;
    const N = 1 << n;
    const sum = new Array(N);
    sum[0] = 0;
    for (let m = 1; m < N; m++) {
      const lsb = m & -m;
      const i = 31 - Math.clz32(lsb);
      sum[m] = sum[m ^ lsb] + bals[i];
    }
    const dp = new Int16Array(N);
    for (let m = 1; m < N; m++) {
      let best = 0;
      for (let s = m; s; s = (s - 1) & m) {
        if (sum[s] === 0) {
          const v = dp[m ^ s] + 1;
          if (v > best) best = v;
        }
      }
      dp[m] = best;
    }
    function parts(mask) {
      if (mask === 0) return [];
      if (dp[mask] <= 1) return [mask];
      for (let s = mask; s; s = (s - 1) & mask) {
        if (s !== mask && sum[s] === 0 && dp[s] + dp[mask ^ s] === dp[mask]) {
          return parts(s).concat(parts(mask ^ s));
        }
      }
      return [mask];
    }
    const groups = parts(N - 1);
    const tx = [];
    for (let g = 0; g < groups.length; g++) {
      const mask = groups[g];
      const sub = [];
      for (let i = 0; i < n; i++) if (mask & (1 << i)) sub.push({ id: entries[i].id, bal: entries[i].bal });
      settleGreedy(sub).forEach(function (t) { tx.push(t); });
    }
    return tx;
  }

  function entriesFrom(bal) {
    const entries = Object.keys(bal)
      .filter(function (id) { return bal[id] !== 0; })
      .map(function (id) { return { id: id, bal: bal[id] }; })
      .sort(function (a, b) { return a.id < b.id ? -1 : a.id > b.id ? 1 : 0; });
    return entries;
  }

  // Public settle-up: exact minimum when there are at most 12 people with a
  // non-zero balance; otherwise the greedy max-creditor/max-debtor match.
  // Either way there are never more than n − 1 payments.
  function settle(groupOrBalances) {
    const bal = groupOrBalances && groupOrBalances.people ? balances(groupOrBalances) : groupOrBalances;
    const entries = entriesFrom(bal);
    const n = entries.length;
    if (n === 0) return { payments: [], method: "none", count: 0 };
    let payments = null;
    let method = "greedy";
    if (n <= EXACT_SETTLE_LIMIT) {
      payments = settleExact(entries);
      if (payments) method = "exact";
    }
    if (!payments) {
      payments = settleGreedy(entries);
      method = "greedy";
    }
    return { payments: payments, method: method, count: payments.length, people: n };
  }

  function addSettlement(store, groupId, from, to, amount, makeIdFn) {
    const g = groupById(store, groupId);
    if (!g) return { store: store, error: "That group no longer exists." };
    if (!personById(g, from) || !personById(g, to) || from === to) return { store: store, error: "Pick two different people." };
    const p = isPaise(amount) ? amount : toPaise(amount);
    if (p === null || p <= 0) return { store: store, error: "Enter an amount above zero." };
    const next = clone(store);
    const id = (makeIdFn || makeId)("st");
    groupById(next, groupId).settlements.push({ id: id, from: from, to: to, amount: p });
    return { store: next, id: id };
  }

  function deleteSettlement(store, groupId, settlementId) {
    const g = groupById(store, groupId);
    if (!g) return store;
    const next = clone(store);
    const gg = groupById(next, groupId);
    gg.settlements = gg.settlements.filter(function (s) { return s.id !== settlementId; });
    return next;
  }

  // ---- share links ----

  function utf8Bytes(text) {
    if (typeof TextEncoder !== "undefined") return new TextEncoder().encode(text);
    return Uint8Array.from(Buffer.from(text, "utf8"));
  }

  function utf8String(bytes) {
    if (typeof TextDecoder !== "undefined") return new TextDecoder().decode(bytes);
    return Buffer.from(bytes).toString("utf8");
  }

  function b64urlEncode(bytes) {
    const buf = typeof Buffer !== "undefined" && Buffer.from ? Buffer.from(bytes) : null;
    let b64;
    if (buf && typeof buf.toString === "function" && typeof window === "undefined") {
      b64 = buf.toString("base64");
    } else {
      let bin = "";
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      b64 = btoa(bin);
    }
    return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function b64urlDecode(text) {
    const b64 = String(text).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(text).length + 3) % 4);
    if (typeof Buffer !== "undefined" && Buffer.from && typeof window === "undefined") {
      return new Uint8Array(Buffer.from(b64, "base64"));
    }
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function zlibRaw() {
    try {
      if (typeof require === "function") return require("zlib");
    } catch (err) { /* not Node */ }
    return null;
  }

  function deflateRawSync(bytes) {
    const z = zlibRaw();
    if (!z) return null;
    return new Uint8Array(z.deflateRawSync(Buffer.from(bytes)));
  }

  function inflateRawSync(bytes) {
    const z = zlibRaw();
    if (!z) return null;
    return new Uint8Array(z.inflateRawSync(Buffer.from(bytes)));
  }

  function packGroup(group, currency) {
    return {
      v: VERSION,
      c: currency || "INR",
      n: group.name,
      p: group.people.map(function (p) { return [p.id, p.name]; }),
      b: group.bills.map(function (b) {
        const payers = b.payers.length === 1 && b.payers[0].amount === b.amount
          ? b.payers[0].id
          : b.payers.map(function (p) { return [p.id, p.amount]; });
        const row = [b.id, b.desc, b.amount, b.date || 0, payers, b.split, b.among];
        if (b.split !== "equal") row.push(b.among.map(function (id) { return b.parts[id] || 0; }));
        return row;
      }),
      s: (group.settlements || []).map(function (s) { return [s.id, s.from, s.to, s.amount]; }),
    };
  }

  function unpackGroup(data) {
    if (!data || data.v !== VERSION || typeof data.n !== "string" || !Array.isArray(data.p) || !Array.isArray(data.b)) {
      return { ok: false, errors: ["This isn't a somoney split link."] };
    }
    const group = { id: "shared", name: cleanName(data.n) || "Shared group", people: [], bills: [], settlements: [] };
    const ids = {};
    for (let i = 0; i < data.p.length; i++) {
      const row = data.p[i];
      if (!Array.isArray(row) || typeof row[0] !== "string" || !row[0] || typeof row[1] !== "string") {
        return { ok: false, errors: ["This link has a person that couldn't be read."] };
      }
      if (ids[row[0]]) return { ok: false, errors: ["This link lists the same person twice."] };
      const name = cleanName(row[1]);
      if (!name) return { ok: false, errors: ["This link has a person with no name."] };
      ids[row[0]] = true;
      group.people.push({ id: row[0], name: name });
    }
    function asPayers(p, amount) {
      if (typeof p === "string") return [{ id: p, amount: amount }];
      if (!Array.isArray(p)) return null;
      return p.map(function (x) { return { id: x[0], amount: x[1] }; });
    }
    for (let i = 0; i < data.b.length; i++) {
      const row = data.b[i];
      if (!Array.isArray(row) || row.length < 7) return { ok: false, errors: ["This link has a bill that couldn't be read."] };
      const among = row[6];
      const parts = {};
      if (row[5] !== "equal") {
        const list = row[7];
        if (!Array.isArray(list) || !Array.isArray(among) || list.length !== among.length) {
          return { ok: false, errors: ["This link has a bill whose split couldn't be read."] };
        }
        for (let j = 0; j < among.length; j++) parts[among[j]] = list[j];
      }
      const bill = {
        id: String(row[0]),
        desc: cleanDesc(row[1]),
        amount: row[2],
        date: row[3] ? String(row[3]) : null,
        payers: asPayers(row[4], row[2]),
        split: row[5],
        among: among,
        parts: parts,
      };
      const err = checkBill(group, Object.assign({}, bill, { amountPaise: bill.amount, partsPaise: bill.split === "exact" ? bill.parts : undefined, payers: bill.payers.map(function (p) { return { id: p.id, amountPaise: p.amount }; }) }));
      if (err || !bill.payers) return { ok: false, errors: ["This link has a bill that isn't valid."] };
      group.bills.push(bill);
    }
    if (Array.isArray(data.s)) {
      for (let i = 0; i < data.s.length; i++) {
        const row = data.s[i];
        if (!Array.isArray(row) || row.length < 4) return { ok: false, errors: ["This link has a payment that couldn't be read."] };
        if (!ids[row[1]] || !ids[row[2]] || !isPaise(row[3]) || row[3] <= 0) {
          return { ok: false, errors: ["This link has a payment that isn't valid."] };
        }
        group.settlements.push({ id: String(row[0]), from: row[1], to: row[2], amount: row[3] });
      }
    }
    const currency = typeof data.c === "string" && /^[A-Z]{3}$/.test(data.c) ? data.c : "INR";
    return { ok: true, group: group, currency: currency };
  }

  function encodeShare(group, currency) {
    const json = JSON.stringify(packGroup(group, currency));
    const bytes = utf8Bytes(json);
    const compressed = deflateRawSync(bytes);
    if (compressed && compressed.length < bytes.length) return "s1." + b64urlEncode(compressed);
    return "p1." + b64urlEncode(bytes);
  }

  function decodeShare(hash) {
    const h = String(hash || "").replace(/^#/, "");
    if (!h) return { ok: false, errors: ["This isn't a somoney split link."] };
    try {
      if (h.indexOf("s1.") === 0) {
        const raw = b64urlDecode(h.slice(3));
        const inflated = inflateRawSync(raw);
        if (!inflated) return { ok: false, errors: ["This compressed link needs a more recent browser."] };
        return unpackGroup(JSON.parse(utf8String(inflated)));
      }
      if (h.indexOf("p1.") === 0) {
        return unpackGroup(JSON.parse(utf8String(b64urlDecode(h.slice(3)))));
      }
    } catch (err) {
      return { ok: false, errors: ["This split link couldn't be read."] };
    }
    return { ok: false, errors: ["This isn't a somoney split link."] };
  }

  async function encodeShareAsync(group, currency) {
    const json = JSON.stringify(packGroup(group, currency));
    const bytes = utf8Bytes(json);
    if (typeof CompressionStream === "function") {
      try {
        const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
        const buf = await new Response(stream).arrayBuffer();
        const compressed = new Uint8Array(buf);
        if (compressed.length < bytes.length) return "s1." + b64urlEncode(compressed);
      } catch (err) { /* fall through to plain */ }
    }
    const sync = deflateRawSync(bytes);
    if (sync && sync.length < bytes.length) return "s1." + b64urlEncode(sync);
    return "p1." + b64urlEncode(bytes);
  }

  async function decodeShareAsync(hash) {
    const h = String(hash || "").replace(/^#/, "");
    if (h.indexOf("s1.") === 0 && !zlibRaw() && typeof DecompressionStream === "function") {
      try {
        const raw = b64urlDecode(h.slice(3));
        const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
        const buf = await new Response(stream).arrayBuffer();
        return unpackGroup(JSON.parse(utf8String(new Uint8Array(buf))));
      } catch (err) {
        return { ok: false, errors: ["This split link couldn't be read."] };
      }
    }
    return decodeShare(hash);
  }

  function isShareHash(hash) {
    const h = String(hash || "").replace(/^#/, "");
    return h.indexOf("s1.") === 0 || h.indexOf("p1.") === 0;
  }

  function sharePath(origin, pathname, hashBody) {
    const base = (origin || "") + (pathname || "/");
    return base + "#" + hashBody;
  }

  function linkWarning(url) {
    const n = url.length;
    if (n >= LINK_LONG) return "This link is very long (" + n + " characters) and may not open in some apps. A JSON backup is a safer way to move a large group.";
    if (n >= LINK_WARN) return "This link is long (" + n + " characters). Some messengers may trim it; try a JSON backup if it doesn't open.";
    return "";
  }

  // ---- backup / storage ----

  function exportGroups(store) {
    return clone(store.groups || []);
  }

  function isPlainObject(x) {
    return x !== null && typeof x === "object" && !Array.isArray(x);
  }

  function validateGroups(list) {
    const errors = [];
    function bad(msg) { if (errors.length < 6) errors.push(msg); }
    if (list === undefined || list === null) return { ok: true, groups: [] };
    if (!Array.isArray(list)) return { ok: false, errors: ["groups must be a list."] };
    if (list.length > MAX_GROUPS) bad("There are too many groups (limit " + MAX_GROUPS + ").");
    const groups = [];
    const seenG = {};
    list.forEach(function (g, i) {
      const at = "Group " + (i + 1);
      if (!isPlainObject(g)) return bad(at + " isn't an object.");
      if (typeof g.id !== "string" || !g.id || g.id.length > 64) return bad(at + " has no valid id.");
      if (seenG[g.id]) return bad(at + ": the id \"" + g.id + "\" appears twice.");
      seenG[g.id] = true;
      const name = cleanName(g.name);
      if (!name) return bad(at + " has no name.");
      if (!Array.isArray(g.people)) return bad(at + " is missing its people list.");
      if (g.people.length > MAX_PEOPLE) return bad(at + " has too many people.");
      const group = { id: g.id, name: name, people: [], bills: [], settlements: [] };
      const ids = {};
      (g.people || []).forEach(function (p, j) {
        if (!isPlainObject(p)) return bad(at + ": person " + (j + 1) + " isn't an object.");
        if (typeof p.id !== "string" || !p.id || p.id.length > 64) return bad(at + ": a person has no valid id.");
        if (ids[p.id]) return bad(at + ": person id \"" + p.id + "\" appears twice.");
        const pn = cleanName(p.name);
        if (!pn) return bad(at + ": a person has no name.");
        ids[p.id] = true;
        group.people.push({ id: p.id, name: pn });
      });
      if (!Array.isArray(g.bills)) return bad(at + " is missing its bills list.");
      if (g.bills.length > MAX_BILLS) return bad(at + " has too many bills.");
      const billIds = {};
      (g.bills || []).forEach(function (b, j) {
        const bt = at + ", bill " + (j + 1);
        if (!isPlainObject(b)) return bad(bt + " isn't an object.");
        if (typeof b.id !== "string" || !b.id || b.id.length > 64) return bad(bt + " has no valid id.");
        if (billIds[b.id]) return bad(bt + " uses an id twice.");
        billIds[b.id] = true;
        if (!isPaise(b.amount) || b.amount <= 0) return bad(bt + " has an invalid amount.");
        if (!Array.isArray(b.among) || !Array.isArray(b.payers)) return bad(bt + " is missing who paid or who is splitting.");
        const fields = {
          desc: b.desc,
          amountPaise: b.amount,
          date: b.date || null,
          payers: (b.payers || []).map(function (p) { return { id: p.id, amountPaise: p.amount }; }),
          split: b.split,
          among: b.among,
          parts: b.split === "percent" ? (function () {
            const pct = {};
            Object.keys(b.parts || {}).forEach(function (id) { pct[id] = (b.parts[id] || 0) / 100; });
            return pct;
          }()) : b.parts,
          partsPaise: b.split === "exact" ? b.parts : undefined,
        };
        const err = checkBill(group, fields);
        if (err) return bad(bt + ": " + err);
        group.bills.push(normaliseBill(group, fields, b.id));
      });
      if (g.settlements !== undefined && !Array.isArray(g.settlements)) return bad(at + " settlements must be a list.");
      const stIds = {};
      (g.settlements || []).forEach(function (s, j) {
        const st = at + ", payment " + (j + 1);
        if (!isPlainObject(s)) return bad(st + " isn't an object.");
        if (typeof s.id !== "string" || !s.id || s.id.length > 64) return bad(st + " has no valid id.");
        if (stIds[s.id]) return bad(st + " uses an id twice.");
        if (!ids[s.from] || !ids[s.to] || s.from === s.to) return bad(st + " doesn't name two people in the group.");
        if (!isPaise(s.amount) || s.amount <= 0) return bad(st + " has an invalid amount.");
        stIds[s.id] = true;
        group.settlements.push({ id: s.id, from: s.from, to: s.to, amount: s.amount });
      });
      groups.push(group);
    });
    if (errors.length) return { ok: false, errors: errors };
    return { ok: true, groups: groups };
  }

  function loadGroups(text) {
    if (!text) return { store: newGroupsState(), found: false };
    try {
      const data = JSON.parse(String(text).replace(/^\uFEFF/, ""));
      if (Array.isArray(data)) {
        const v = validateGroups(data);
        if (!v.ok) return { store: newGroupsState(), found: true, errors: v.errors };
        return { store: { version: VERSION, currentId: v.groups[0] ? v.groups[0].id : null, groups: v.groups }, found: true };
      }
      if (!isPlainObject(data)) return { store: newGroupsState(), found: true, errors: ["The saved groups couldn't be read."] };
      const v = validateGroups(data.groups);
      if (!v.ok) return { store: newGroupsState(), found: true, errors: v.errors };
      const current = data.currentId && v.groups.some(function (g) { return g.id === data.currentId; }) ? data.currentId : (v.groups[0] ? v.groups[0].id : null);
      return { store: { version: VERSION, currentId: current, groups: v.groups }, found: true };
    } catch (err) {
      return { store: newGroupsState(), found: true, errors: ["The saved groups couldn't be read."] };
    }
  }

  function serialiseGroups(store) {
    return JSON.stringify({ version: VERSION, currentId: store.currentId, groups: store.groups });
  }

  // ---- sample + text summary ----

  function sampleGroup(makeIdFn) {
    const ids = makeIdFn || (function () {
      let n = 0;
      return function (prefix) { n += 1; return prefix + "-" + n; };
    }());
    let store = newGroupsState();
    const added = addGroup(store, "Weekend in Pune", ids);
    store = added.store;
    const gid = added.id;
    const names = ["Asha", "Rohan", "Meera", "Vikram"];
    const pids = [];
    names.forEach(function (n) {
      const r = addPerson(store, gid, n, ids);
      store = r.store;
      pids.push(r.id);
    });
    const A = pids[0], R = pids[1], M = pids[2], V = pids[3];
    const bills = [
      { desc: "Airbnb", amount: 8000, paidBy: A, split: "equal", among: pids, date: "2026-12-05" },
      { desc: "Dinner", amount: 2400, paidBy: R, split: "equal", among: pids, date: "2026-12-05" },
      { desc: "Cabs", amount: 750, paidBy: M, split: "equal", among: [A, M, V], date: "2026-12-06" },
      { desc: "Museum tickets", amount: 1200, paidBy: V, split: "equal", among: pids, date: "2026-12-06" },
    ];
    bills.forEach(function (f) {
      const r = addBill(store, gid, f, ids);
      store = r.store;
    });
    return { store: store, groupId: gid, people: { Asha: A, Rohan: R, Meera: M, Vikram: V } };
  }

  function moneyLabel(paise, formatMoney, currency) {
    return formatMoney(fromPaise(paise), currency);
  }

  function summaryText(group, formatMoney, currency) {
    const lines = [];
    lines.push(group.name || "Split");
    if (!group.bills.length) {
      lines.push("");
      lines.push("No bills yet.");
      return lines.join("\n");
    }
    lines.push("");
    lines.push("Bills");
    group.bills.forEach(function (b) {
      const paid = b.payers.map(function (p) { return personName(group, p.id); }).join(" & ");
      const when = b.date ? " (" + b.date + ")" : "";
      lines.push("• " + b.desc + " " + moneyLabel(b.amount, formatMoney, currency) + " — paid by " + paid + when);
    });
    const bal = balances(group);
    lines.push("");
    lines.push("Balances");
    group.people.forEach(function (p) {
      const v = bal[p.id] || 0;
      if (v > 0) lines.push(p.name + " is owed " + moneyLabel(v, formatMoney, currency));
      else if (v < 0) lines.push(p.name + " owes " + moneyLabel(-v, formatMoney, currency));
      else lines.push(p.name + " is settled");
    });
    const s = settle(group);
    lines.push("");
    if (!s.payments.length) {
      lines.push("All settled — nobody owes anyone.");
    } else {
      lines.push("Settle up");
      s.payments.forEach(function (t) {
        lines.push(personName(group, t.from) + " pays " + personName(group, t.to) + " " + moneyLabel(t.amount, formatMoney, currency));
      });
    }
    if (group.settlements && group.settlements.length) {
      lines.push("");
      lines.push("Already paid");
      group.settlements.forEach(function (t) {
        lines.push(personName(group, t.from) + " paid " + personName(group, t.to) + " " + moneyLabel(t.amount, formatMoney, currency));
      });
    }
    return lines.join("\n");
  }

  return {
    VERSION: VERSION,
    MAX_NAME: MAX_NAME,
    MAX_DESC: MAX_DESC,
    MAX_PEOPLE: MAX_PEOPLE,
    MAX_BILLS: MAX_BILLS,
    MAX_GROUPS: MAX_GROUPS,
    EXACT_SETTLE_LIMIT: EXACT_SETTLE_LIMIT,
    LINK_WARN: LINK_WARN,
    LINK_LONG: LINK_LONG,
    toPaise: toPaise,
    fromPaise: fromPaise,
    isPaise: isPaise,
    newGroupsState: newGroupsState,
    newGroup: newGroup,
    groupById: groupById,
    personById: personById,
    personName: personName,
    addGroup: addGroup,
    renameGroup: renameGroup,
    removeGroup: removeGroup,
    setCurrent: setCurrent,
    addPerson: addPerson,
    renamePerson: renamePerson,
    personInvolved: personInvolved,
    removePerson: removePerson,
    allocateEqual: allocateEqual,
    allocateShares: allocateShares,
    allocatePercent: allocatePercent,
    allocateExact: allocateExact,
    allocateExactPaise: allocateExactPaise,
    owedOnBill: owedOnBill,
    checkBill: checkBill,
    addBill: addBill,
    updateBill: updateBill,
    deleteBill: deleteBill,
    balances: balances,
    balancesSum: balancesSum,
    settleGreedy: settleGreedy,
    settleExact: settleExact,
    settle: settle,
    entriesFrom: entriesFrom,
    addSettlement: addSettlement,
    deleteSettlement: deleteSettlement,
    packGroup: packGroup,
    unpackGroup: unpackGroup,
    encodeShare: encodeShare,
    decodeShare: decodeShare,
    encodeShareAsync: encodeShareAsync,
    decodeShareAsync: decodeShareAsync,
    isShareHash: isShareHash,
    sharePath: sharePath,
    linkWarning: linkWarning,
    exportGroups: exportGroups,
    validateGroups: validateGroups,
    loadGroups: loadGroups,
    serialiseGroups: serialiseGroups,
    sampleGroup: sampleGroup,
    summaryText: summaryText,
  };
});
