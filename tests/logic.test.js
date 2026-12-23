import test from "node:test";
import assert from "node:assert/strict";
import * as L from "../docs/logic.js";

// Invented figures.
const base = { ...L.emptySettings(), parents: 1000, scholarship: 500, rate: 2, rentWeekly: 300, tripSavings: 100, tuition: 5000, rentFirst: "2027-03-02", tuitionDate: "2027-03-15", stayStart: "2027-02-10", stayEnd: "2027-04-30" };
const exp = (o) => ({ id: "a", date: "2027-03-05", amount: 10, category: "Groceries", note: "", pot: "budget", ts: 1, ...o });

test("months cover the stay, across a year end", () => {
  assert.deepEqual(L.months(base), ["2027-02", "2027-03", "2027-04"]);
  assert.deepEqual(L.months({ ...base, stayStart: "2026-12-31", stayEnd: "2027-01-01" }), ["2026-12", "2027-01"]);
});
test("rent falls every 14 days until the last day, including across the clock change", () => {
  assert.deepEqual(L.rentDates(base), ["2027-03-02", "2027-03-16", "2027-03-30", "2027-04-13", "2027-04-27"]);
  assert.equal(L.rentDates({ ...base, stayEnd: "2027-04-13" }).at(-1), "2027-04-13");
  assert.deepEqual(L.rentDates({ ...base, rentFirst: null }), []);
});
test("rent and tuition only reduce the budget when switched on", () => {
  assert.equal(L.monthSummary(base, [], "2027-03").free, 3000);
  assert.equal(L.monthSummary({ ...base, rentFromBudget: true }, [], "2027-03").free, 3000 - 1800);
  assert.equal(L.monthSummary({ ...base, tuitionFromBudget: true }, [], "2027-03").free, -2000);
  assert.equal(L.monthSummary({ ...base, tuitionFromBudget: true }, [], "2027-04").free, 3000);
});
test("trip expenses stay out of the monthly budget", () => {
  const e = [exp({ amount: 0.1 }), exp({ amount: 0.2 }), exp({ pot: "trip", amount: 50 }), exp({ date: "2027-04-01", amount: 7 })];
  assert.equal(L.monthSummary(base, e, "2027-03").spent, 0.3);
  assert.deepEqual(L.tripSummary(base, e), { total: 200, used: 50, left: 150 });
});
test("spending exactly the budget is not over budget", () => {
  const s = { ...base, parents: 0.15, scholarship: 0 };
  assert.equal(L.monthSummary(s, [exp({ amount: 0.1 }), exp({ amount: 0.2 })], "2027-03").left, 0);
});
test("payments are sorted and carry the paid tick", () => {
  const p = L.payments({ ...base, paid: { tuition: true } });
  assert.deepEqual(p.map((x) => x.key).slice(0, 3), ["rent-2027-03-02", "tuition", "rent-2027-03-16"]);
  assert.equal(p[1].paid, true);
});
test("numbers can be typed the German or the English way", () => {
  for (const [t, n] of [["1200", 1200], ["1.200", 1200], ["1,200", 1200], ["1.200,50", 1200.5], ["1,200.50", 1200.5], ["12,5", 12.5], ["1.234.567", 1234567], ["€ 650", 650], [",5", 0.5]]) assert.equal(L.parseNumber(t), n, t);
  assert.equal(L.parseNumber("1.753", { rate: true }), 1.753);
  assert.equal(L.parseNumber("1,753", { rate: true }), 1.753);
  for (const t of ["", "abc", "-5", "1e5"]) assert.equal(L.parseNumber(t), null, t);
});
test("a backup restores exactly what was saved", () => {
  const state = { settings: { ...base, paid: { tuition: true }, confirmed: { rate: true } }, expenses: [exp({ note: 'Coles, "big" shop' })] };
  assert.deepEqual(L.readBackup(L.makeBackup(state)), state);
});
test("a wrong or damaged file is refused", () => {
  const ok = JSON.parse(L.makeBackup({ settings: base, expenses: [exp()] }));
  for (const bad of ["", "[]", "{}", JSON.stringify({ ...ok, app: "x" }), JSON.stringify({ ...ok, expenses: [exp({ date: "2027-02-30" })] }), JSON.stringify({ ...ok, settings: {} })]) assert.equal(L.readBackup(bad), null);
});
test("the table export escapes commas, quotes and formulas", () => {
  assert.match(L.toCsv([exp({ note: 'a, "b"' })]), /"a, ""b"""/);
  assert.match(L.toCsv([exp({ note: "=1+1" })]), /,'=1\+1,/);
});
test("the balance line starts at the budget and ends at what is left", () => {
  const e = [exp({ date: "2027-03-01", amount: 100 }), exp({ date: "2027-03-03", amount: 50.5 }), exp({ date: "2027-03-02", pot: "trip" }), exp({ date: "2027-04-01" })];
  assert.deepEqual(L.balanceByDay(base, e, "2027-03", 3), [3000, 2900, 2900, 2849.5]);
  assert.equal(L.balanceByDay(base, e, "2027-03", 31).at(-1), L.monthSummary(base, e, "2027-03").left);
});
test("categories are summed for the month, largest first, without trip savings", () => {
  const e = [exp({ amount: 5 }), exp({ category: "Uni", amount: 30 }), exp({ amount: 7.5 }), exp({ category: "Trip", pot: "trip" }), exp({ date: "2027-04-01" })];
  assert.deepEqual(L.byCategory(e, "2027-03"), [{ category: "Uni", amount: 30 }, { category: "Groceries", amount: 12.5 }]);
});
