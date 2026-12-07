"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../split.js");
const B = require("../budget.js");

function ids() {
  let n = 0;
  return function (prefix) { n += 1; return (prefix || "x") + "-" + n; };
}

function groupOf(names) {
  const make = ids();
  let store = S.newGroupsState();
  const g = S.addGroup(store, "Trip", make);
  store = g.store;
  const people = {};
  names.forEach(function (n) {
    const r = S.addPerson(store, g.id, n, make);
    assert.equal(r.error, undefined, r.error);
    store = r.store;
    people[n] = r.id;
  });
  return { store: store, gid: g.id, people: people, make: make };
}

function add(ctx, fields) {
  const res = S.addBill(ctx.store, ctx.gid, fields, ctx.make);
  assert.equal(res.error, undefined, res.error);
  ctx.store = res.store;
  return res.id;
}

function G(ctx) { return S.groupById(ctx.store, ctx.gid); }

// ---------------------------------------------------------------- allocation

test("equal split spreads leftover paise to the first people in order", () => {
  assert.deepEqual(S.allocateEqual(100, ["a", "b", "c"]).shares, { a: 34, b: 33, c: 33 });
  assert.deepEqual(S.allocateEqual(1, ["a", "b", "c"]).shares, { a: 1, b: 0, c: 0 });
  assert.deepEqual(S.allocateEqual(5, ["a", "b"]).shares, { a: 3, b: 2 });
  assert.deepEqual(S.allocateEqual(800000, ["a", "b", "c", "d"]).shares, { a: 200000, b: 200000, c: 200000, d: 200000 });
  const sum = Object.values(S.allocateEqual(999, ["p", "q", "r"]).shares).reduce((a, b) => a + b, 0);
  assert.equal(sum, 999);
  assert.ok(S.allocateEqual(100, []).error);
  assert.ok(S.allocateEqual(0, ["a"]).error);
});

test("shares split uses integer weights and spreads leftover paise in order", () => {
  assert.deepEqual(S.allocateShares(100, ["a", "b", "c"], { a: 1, b: 1, c: 2 }).shares, { a: 25, b: 25, c: 50 });
  // 100 paise, shares 1,1,1 → 34,33,33
  assert.deepEqual(S.allocateShares(100, ["a", "b", "c"], { a: 1, b: 1, c: 1 }).shares, { a: 34, b: 33, c: 33 });
  // 10 paise, 1 + 2: 3 leftover after floor(10/3, 20/3) = 3+6=9, first weight gets +1
  assert.deepEqual(S.allocateShares(10, ["a", "b"], { a: 1, b: 2 }).shares, { a: 3, b: 7 });
  const parts = S.allocateShares(1000, ["a", "b", "c"], { a: 1, b: 2, c: 3 }).shares;
  assert.equal(parts.a + parts.b + parts.c, 1000);
  assert.ok(S.allocateShares(100, ["a", "b"], { a: 0, b: 0 }).error);
});

test("percent split must total 100% and still lands on exact paise", () => {
  const even = S.allocatePercent(10000, ["a", "b"], { a: 50, b: 50 });
  assert.deepEqual(even.shares, { a: 5000, b: 5000 });
  const odd = S.allocatePercent(100, ["a", "b", "c"], { a: 33.33, b: 33.33, c: 33.34 });
  assert.equal(odd.shares.a + odd.shares.b + odd.shares.c, 100);
  assert.deepEqual(odd.shares, { a: 33, b: 33, c: 34 });
  const rem = S.allocatePercent(10001, ["a", "b", "c"], { a: 33.33, b: 33.33, c: 33.34 });
  assert.equal(rem.shares.a + rem.shares.b + rem.shares.c, 10001);
  assert.ok(S.allocatePercent(100, ["a", "b"], { a: 40, b: 50 }).error);
  assert.ok(S.allocatePercent(100, ["a", "b"], { a: 50, b: 50.01 }).error);
});

test("exact split accepts major units and rejects a sum that misses the bill", () => {
  const ok = S.allocateExact(10050, ["a", "b"], { a: 40.25, b: 60.25 });
  assert.deepEqual(ok.shares, { a: 4025, b: 6025 });
  assert.ok(S.allocateExact(100, ["a", "b"], { a: 0.40, b: 0.50 }).error);
  assert.ok(S.allocateExact(100, ["a", "b"], { a: 0.40 }).error);
  assert.deepEqual(S.allocateExactPaise(100, ["a", "b"], { a: 40, b: 60 }).shares, { a: 40, b: 60 });
});

// ---------------------------------------------------------------- bills and balances

test("balances: paid minus owed, and they always sum to zero", () => {
  const ctx = groupOf(["Asha", "Rohan", "Meera"]);
  const A = ctx.people.Asha, R = ctx.people.Rohan, M = ctx.people.Meera;
  add(ctx, { desc: "Dinner", amount: 90, paidBy: A, split: "equal", among: [A, R, M] });
  add(ctx, { desc: "Taxi", amount: 30, paidBy: R, split: "exact", among: [A, R], parts: { [A]: 10, [R]: 20 } });
  add(ctx, { desc: "Snacks", amount: 10, paidBy: M, split: "shares", among: [A, M], parts: { [A]: 1, [M]: 3 } });
  const bal = S.balances(G(ctx));
  assert.equal(S.balancesSum(bal), 0);
  // Dinner 9000p equal → 3000 each; Taxi A 1000, R 2000; Snacks 1000 → A 250, M 750
  // A paid 9000, owed 3000+1000+250=4250, bal +4750
  // R paid 3000, owed 3000+2000=5000, bal -2000
  // M paid 1000, owed 3000+750=3750, bal -2750
  assert.equal(bal[A], 4750);
  assert.equal(bal[R], -2000);
  assert.equal(bal[M], -2750);
});

test("a leftover paisa on an equal split still leaves balances summing to zero", () => {
  const ctx = groupOf(["A", "B", "C"]);
  add(ctx, { desc: "Tea", amount: 1, paidBy: ctx.people.A, split: "equal", among: [ctx.people.A, ctx.people.B, ctx.people.C] });
  const bal = S.balances(G(ctx));
  assert.equal(S.balancesSum(bal), 0);
  // 100 paise, A 34, B 33, C 33. A paid 100, owed 34 → +66; B -33; C -33
  assert.equal(bal[ctx.people.A], 66);
  assert.equal(bal[ctx.people.B], -33);
  assert.equal(bal[ctx.people.C], -33);
});

test("multiple payers are allowed when their amounts sum to the bill", () => {
  const ctx = groupOf(["A", "B", "C"]);
  const A = ctx.people.A, B = ctx.people.B, C = ctx.people.C;
  add(ctx, {
    desc: "Airbnb",
    amount: 300,
    payers: [{ id: A, amount: 100 }, { id: B, amount: 200 }],
    split: "equal",
    among: [A, B, C],
  });
  const bal = S.balances(G(ctx));
  assert.equal(S.balancesSum(bal), 0);
  // 30000p / 3 = 10000. A paid 10000 owed 10000 = 0; B paid 20000 owed 10000 = +10000; C -10000
  assert.equal(bal[A], 0);
  assert.equal(bal[B], 10000);
  assert.equal(bal[C], -10000);
  const bad = S.addBill(ctx.store, ctx.gid, {
    desc: "X", amount: 10, payers: [{ id: A, amount: 3 }, { id: B, amount: 3 }], split: "equal", among: [A, B],
  }, ctx.make);
  assert.ok(bad.error);
});

test("editing and deleting a bill updates balances", () => {
  const ctx = groupOf(["A", "B"]);
  const A = ctx.people.A, B = ctx.people.B;
  const id = add(ctx, { desc: "X", amount: 20, paidBy: A, split: "equal", among: [A, B] });
  ctx.store = S.updateBill(ctx.store, ctx.gid, id, { desc: "Y", amount: 40, paidBy: B, split: "equal", among: [A, B] }).store;
  assert.equal(S.balances(G(ctx))[B], 2000);
  ctx.store = S.deleteBill(ctx.store, ctx.gid, id);
  assert.deepEqual(S.balances(G(ctx)), { [A]: 0, [B]: 0 });
});

test("removing a person on a bill is blocked; unused people can be removed", () => {
  const ctx = groupOf(["A", "B", "C"]);
  add(ctx, { desc: "X", amount: 10, paidBy: ctx.people.A, split: "equal", among: [ctx.people.A, ctx.people.B] });
  const blocked = S.removePerson(ctx.store, ctx.gid, ctx.people.A);
  assert.ok(blocked.error);
  assert.equal(blocked.store, ctx.store);
  const ok = S.removePerson(ctx.store, ctx.gid, ctx.people.C);
  assert.equal(ok.error, undefined);
  assert.equal(S.groupById(ok.store, ctx.gid).people.length, 2);
});

test("people can be renamed and added; duplicate names are refused", () => {
  const ctx = groupOf(["Asha"]);
  assert.ok(S.addPerson(ctx.store, ctx.gid, "asha", ctx.make).error);
  const renamed = S.renamePerson(ctx.store, ctx.gid, ctx.people.Asha, "Asha K");
  assert.equal(S.personById(S.groupById(renamed.store, ctx.gid), ctx.people.Asha).name, "Asha K");
});

// ---------------------------------------------------------------- settlements

test("greedy settle-up never uses more than n-1 payments and zeros every balance", () => {
  const entries = [
    { id: "a", bal: 500 },
    { id: "b", bal: -200 },
    { id: "c", bal: -150 },
    { id: "d", bal: -150 },
  ];
  const tx = S.settleGreedy(entries);
  assert.ok(tx.length <= entries.length - 1);
  const left = { a: 500, b: -200, c: -150, d: -150 };
  tx.forEach(function (t) { left[t.from] += t.amount; left[t.to] -= t.amount; });
  Object.keys(left).forEach(function (k) { assert.equal(left[k], 0, k); });
});

test("exact settle-up is smaller than greedy on a known subset-sum case, and matches the minimum", () => {
  // A=7, B=-3, C=-3, D=-3, E=9, F=-7. Greedy takes 5; the minimum is 4
  // (F pays A 7, and B, C, D each pay E 3).
  const entries = [
    { id: "a", bal: 7 }, { id: "b", bal: -3 }, { id: "c", bal: -3 },
    { id: "d", bal: -3 }, { id: "e", bal: 9 }, { id: "f", bal: -7 },
  ];
  assert.equal(S.settleGreedy(entries).length, 5);
  const exact = S.settleExact(entries);
  assert.equal(exact.length, 4);
  const left = { a: 7, b: -3, c: -3, d: -3, e: 9, f: -7 };
  exact.forEach(function (t) { left[t.from] += t.amount; left[t.to] -= t.amount; });
  Object.keys(left).forEach(function (k) { assert.equal(left[k], 0, k); });
  const via = S.settle(Object.fromEntries(entries.map((e) => [e.id, e.bal])));
  assert.equal(via.method, "exact");
  assert.equal(via.count, 4);
  assert.ok(via.count <= via.people - 1);
});

test("settle-up on the sample group is three payments that clear the balances", () => {
  const sample = S.sampleGroup();
  const g = S.groupById(sample.store, sample.groupId);
  const s = S.settle(g);
  assert.equal(s.count, 3);
  assert.ok(s.count <= 4 - 1);
  const bal = S.balances(g);
  assert.equal(S.balancesSum(bal), 0);
  const left = Object.assign({}, bal);
  s.payments.forEach(function (t) { left[t.from] += t.amount; left[t.to] -= t.amount; });
  Object.keys(left).forEach(function (k) { assert.equal(left[k], 0, k); });
  // Meera pays Asha ₹2,400; Vikram pays Asha ₹1,950; Rohan pays Asha ₹500
  const P = sample.people;
  assert.deepEqual(s.payments, [
    { from: P.Meera, to: P.Asha, amount: 240000 },
    { from: P.Vikram, to: P.Asha, amount: 195000 },
    { from: P.Rohan, to: P.Asha, amount: 50000 },
  ]);
});

test("marking a settlement as paid reduces what is still owed", () => {
  const sample = S.sampleGroup();
  const P = sample.people;
  const first = S.settle(S.groupById(sample.store, sample.groupId)).payments[0];
  const marked = S.addSettlement(sample.store, sample.groupId, first.from, first.to, first.amount, ids());
  const next = S.settle(S.groupById(marked.store, sample.groupId));
  assert.equal(next.count, 2);
  assert.equal(S.balancesSum(S.balances(S.groupById(marked.store, sample.groupId))), 0);
  const undone = S.deleteSettlement(marked.store, sample.groupId, marked.id);
  assert.equal(S.settle(S.groupById(undone, sample.groupId)).count, 3);
});

test("a group that is already even needs no payments", () => {
  const ctx = groupOf(["A", "B"]);
  add(ctx, { desc: "X", amount: 10, paidBy: ctx.people.A, split: "equal", among: [ctx.people.A, ctx.people.B] });
  add(ctx, { desc: "Y", amount: 10, paidBy: ctx.people.B, split: "equal", among: [ctx.people.A, ctx.people.B] });
  const s = S.settle(G(ctx));
  assert.equal(s.count, 0);
  assert.equal(s.method, "none");
});

// ---------------------------------------------------------------- share links

test("a share link round-trips people, bills, settlements and currency", () => {
  const sample = S.sampleGroup();
  const g = S.groupById(sample.store, sample.groupId);
  const pay = S.settle(g).payments[0];
  const marked = S.addSettlement(sample.store, sample.groupId, pay.from, pay.to, pay.amount, ids());
  const group = S.groupById(marked.store, sample.groupId);
  const hash = S.encodeShare(group, "INR");
  assert.ok(hash.startsWith("s1.") || hash.startsWith("p1."));
  assert.ok(S.isShareHash(hash));
  assert.ok(S.isShareHash("#" + hash));
  const decoded = S.decodeShare("#" + hash);
  assert.equal(decoded.ok, true, (decoded.errors || []).join("; "));
  assert.equal(decoded.currency, "INR");
  assert.equal(decoded.group.name, group.name);
  assert.equal(decoded.group.people.length, 4);
  assert.equal(decoded.group.bills.length, 4);
  assert.equal(decoded.group.settlements.length, 1);
  assert.deepEqual(S.balances(decoded.group), S.balances(group));
  assert.deepEqual(S.settle(decoded.group).payments, S.settle(group).payments);
});

test("a plain (uncompressed) share link also decodes", () => {
  const ctx = groupOf(["A", "B"]);
  add(ctx, { desc: "Tea", amount: 1.01, paidBy: ctx.people.A, split: "equal", among: [ctx.people.A, ctx.people.B] });
  // Force the plain form by packing then decoding p1 ourselves through encode fallback:
  const group = G(ctx);
  const json = JSON.stringify(S.packGroup(group, "USD"));
  // decodeShare on p1
  const body = Buffer.from(json, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  const res = S.decodeShare("p1." + body);
  assert.equal(res.ok, true, (res.errors || []).join("; "));
  assert.equal(res.currency, "USD");
  assert.equal(res.group.bills[0].amount, 101);
});

test("a malformed share link is refused", () => {
  assert.equal(S.decodeShare("").ok, false);
  assert.equal(S.decodeShare("#2026-12").ok, false);
  assert.equal(S.decodeShare("s1.%%%").ok, false);
  assert.equal(S.decodeShare("p1." + Buffer.from("{}").toString("base64")).ok, false);
  assert.equal(S.isShareHash("2026-12"), false);
  assert.equal(S.isShareHash("split"), false);
});

test("linkWarning speaks up when a URL gets long", () => {
  assert.equal(S.linkWarning("https://example.com/#s1.abc"), "");
  assert.match(S.linkWarning("x".repeat(2000)), /long/);
  assert.match(S.linkWarning("x".repeat(8000)), /very long/);
});

test("a text summary names the payments in words", () => {
  const sample = S.sampleGroup();
  const text = S.summaryText(S.groupById(sample.store, sample.groupId), B.formatMoney, "INR");
  assert.match(text, /Weekend in Pune/);
  assert.match(text, /Meera pays Asha ₹2,400/);
  assert.match(text, /Rohan pays Asha ₹500/);
  assert.match(text, /Airbnb ₹8,000/);
});

// ---------------------------------------------------------------- groups storage + old backups

test("validateGroups accepts a well-formed list and rejects a broken one", () => {
  const sample = S.sampleGroup();
  const ok = S.validateGroups(S.exportGroups(sample.store));
  assert.equal(ok.ok, true, (ok.errors || []).join("; "));
  assert.equal(ok.groups[0].bills.length, 4);
  assert.equal(S.validateGroups("nope").ok, false);
  const bad = S.exportGroups(sample.store);
  bad[0].bills[0].amount = -5;
  assert.equal(S.validateGroups(bad).ok, false);
});

test("old budget backups without groups still import, and new ones keep the groups", () => {
  const budget = B.sampleState("2026-12");
  const oldParsed = JSON.parse(JSON.stringify(B.exportBackup(budget, new Date("2026-12-07T10:00:00Z"))));
  // A truly old file has no groups field at all (new exports may include groups: []).
  delete oldParsed.groups;
  const classic = B.parseBackup(JSON.stringify(oldParsed));
  assert.equal(classic.ok, true, (classic.errors || []).join("; "));
  assert.deepEqual(classic.state.groups, []);
  assert.equal(classic.state.expenses.length, 15);

  const sample = S.sampleGroup();
  budget.groups = S.exportGroups(sample.store);
  const fresh = B.parseBackup(JSON.stringify(B.exportBackup(budget)));
  assert.equal(fresh.ok, true, (fresh.errors || []).join("; "));
  assert.equal(fresh.state.groups.length, 1);
  assert.equal(fresh.state.groups[0].name, "Weekend in Pune");
  assert.equal(fresh.state.expenses.length, 15);

  const broken = B.exportBackup(budget);
  broken.groups[0].people = "nope";
  assert.equal(B.parseBackup(JSON.stringify(broken)).ok, false);
});

test("loadGroups: nothing stored is empty; a corrupt blob is flagged", () => {
  const fresh = S.loadGroups(null);
  assert.equal(fresh.found, false);
  assert.equal(fresh.store.groups.length, 0);
  const bad = S.loadGroups("{oops");
  assert.equal(bad.found, true);
  assert.ok(bad.errors.length);
  const sample = S.sampleGroup();
  const again = S.loadGroups(S.serialiseGroups(sample.store));
  assert.equal(again.store.groups[0].bills.length, 4);
  assert.equal(again.store.currentId, sample.groupId);
});
