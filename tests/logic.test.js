import test from "node:test";
import assert from "node:assert/strict";
import * as L from "../docs/logic.js";

// Invented figures.
const base = { ...L.emptySettings(), parents: 1500, scholarship: 0, rate: 2, rentWeekly: 300, tripSavings: 100, tuition: 5000, rentFirst: "2027-03-02", tuitionDate: "2027-03-15", stayStart: "2027-02-10", stayEnd: "2027-04-30" };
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
  const { total, used, left } = L.tripSummary(base, e);
  assert.deepEqual([total, used, left], [200, 50, 150]);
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
test("a live rate changes this month and later ones, finished months keep theirs", () => {
  const s = L.cleanSettings({ ...base });
  L.applyLiveRate(s, { rate: 1.6, date: "2027-03-04" }, "2027-03-05");
  assert.equal(L.monthSummary(s, [], "2027-02").income, 3000);
  assert.equal(L.monthSummary(s, [], "2027-03").income, 2400);
  L.applyLiveRate(s, { rate: 1.5, date: "2027-04-01" }, "2027-04-02");
  assert.deepEqual([..."234"].map((m) => L.monthSummary(s, [], "2027-0" + m).income), [3000, 2400, 2250]);
  assert.deepEqual(L.cleanSettings(JSON.parse(JSON.stringify(s))), s);
});
test("only a believable rate is accepted", () => {
  const ok = { date: "2026-12-23", base: "EUR", quote: "AUD", rate: 1.6 };
  assert.deepEqual(L.readRate(ok), { rate: 1.6, date: "2026-12-23" });
  for (const bad of [null, [], { ...ok, rate: "1.6" }, { ...ok, rate: 0 }, { ...ok, rate: 160 }, { ...ok, quote: "USD" }, { ...ok, date: "x" }]) assert.equal(L.readRate(bad), null);
});
test("data saved before the live rate existed switches it on and keeps everything else", () => {
  const { rateAuto, rateDate, rateByMonth, ...old } = base;
  assert.deepEqual(L.cleanSettings(old), base);
});
test("reminders cover open future payments only, with two alerts each", () => {
  const f = L.remindersFile({ ...base, paid: { "rent-2027-03-30": true } }, "2027-03-10");
  assert.deepEqual(f.match(/DTSTART;VALUE=DATE:\d+/g).map((x) => x.slice(-8)), ["20270315", "20270316", "20270413", "20270427"]);
  assert.equal(f.match(/BEGIN:VALARM/g).length, 8);
  assert.match(f, /UID:rent-2027-03-16@/); assert.match(f, /SUMMARY:Rent due: A\$600\r\n/);
  assert.ok(f.split("\r\n").every((l) => l.length <= 75));
  assert.equal(L.remindersFile(base, "2027-05-01"), null);
});

const cost = (o) => ({ id: "r", name: "Phone", amount: 30, currency: "AUD", every: "month", start: "2027-02-10", end: null, ...o });
const counts = (o) => L.months(base).map((m) => L.chargesIn(base, cost(o), m));
test("regular costs are charged on their days, inside the stay only", () => {
  assert.deepEqual(counts({}), [1, 1, 1]);
  assert.deepEqual(counts({ start: "2026-08-05" }), [1, 1, 1]);
  assert.deepEqual(counts({ start: "2027-01-31" }), [1, 1, 1]);
  assert.deepEqual(counts({ start: "2027-03-15", end: "2027-04-14" }), [0, 1, 0]);
  assert.deepEqual(counts({ every: "week", start: "2027-03-01" }), [0, 5, 4]);
  assert.deepEqual(counts({ every: "week", start: "2027-01-04" }), [2, 5, 4]);
  assert.deepEqual(counts({ every: "fortnight", start: "2027-03-02" }), [0, 3, 2]);
});
test("regular costs lower the month's budget, in euros at the month's rate", () => {
  const s = { ...base, regular: [cost(), cost({ currency: "EUR", amount: 10 })] };
  assert.equal(L.monthSummary(s, [], "2027-03").regular, 50);
  assert.equal(L.monthSummary(s, [], "2027-03").free, 2950);
});
test("only your share of a split expense counts", () => {
  const e = exp({ amount: 90, split: [{ name: "Max", amount: 30, settled: false }, { name: "Lena", amount: 25, settled: true }] });
  assert.equal(L.monthSummary(base, [e], "2027-03").spent, 35);
  assert.equal(L.balanceByDay(base, [e], "2027-03", 5).at(-1), 2965);
  assert.equal(L.byCategory([e], "2027-03")[0].amount, 35);
  assert.equal(L.tripSummary(base, [{ ...e, pot: "trip" }]).used, 35);
  assert.deepEqual(L.owedToYou([e, exp({ amount: 20, split: [{ name: "max ", amount: 10.1, settled: false }] })]), [{ name: "Max", amount: 40.1, count: 2 }]);
});
test("equal parts never add up to more than the amount", () => {
  assert.equal(L.equalPart(90, 2), 30);
  assert.equal(L.equalPart(100, 2), 33.33);
  assert.equal(L.equalPart(0.3, 2), 0.1);
  for (let c = 1; c < 500; c++) for (const n of [1, 2, 3, 6]) assert.ok(L.equalPart(c / 100, n) * n <= c / 100 + 1e-9);
});
test("trips take their budget from the savings", () => {
  const s = { ...base, tripSavings: 1000, trips: [{ id: "m", name: "Melbourne", budget: 500 }, { id: "b", name: "Byron", budget: 300 }] };
  const e = [exp({ pot: "trip", trip: "m", amount: 600 }), exp({ pot: "trip", amount: 50 }), exp({ pot: "trip", trip: "gone", amount: 20 })];
  const t = L.tripSummary(s, e);
  assert.deepEqual([t.total, t.used, t.left, t.other, t.unplanned], [2000, 670, 1330, 70, 1030]);
  assert.deepEqual(t.trips.map((x) => x.used), [600, 0]);
});
test("the forecast finds the day the money runs out", () => {
  // 3000 a month for February, March and April: 9000 in all. 50 days from 10 February to 31 March.
  const daily = (amount, days) => Array.from({ length: days }, (_, i) => exp({ date: L.addDays("2027-02-10", i), amount }));
  assert.equal(L.forecast(base, [], "2027-02-09").state, "before");
  assert.deepEqual(L.forecast(base, [], "2027-02-14"), { state: "early", days: 2 });
  const fine = L.forecast(base, daily(100, 50), "2027-03-31");
  assert.deepEqual(fine, { state: "running", pace: 100, left: 1000, short: null });
  const bad = L.forecast(base, daily(120, 50), "2027-03-31");
  assert.equal(bad.left, -600);
  assert.equal(bad.short, "2027-04-26"); // 9000 - 6000 = 3000 lasts 25 days at 120, day 26 is short
  assert.equal(L.forecast(base, [exp({ date: "2027-02-12", amount: 3100 })], "2027-02-20").short, "2027-02-20");
  assert.deepEqual(L.forecast(base, daily(100, 80), "2027-05-02"), { state: "after", left: 1000 });
});
test("new kinds of data survive a backup, and a broken split is dropped without losing the expense", () => {
  const settings = { ...base, regular: [cost()], trips: [{ id: "m", name: "Melbourne", budget: 500, start: "2027-03-01", end: null }] };
  const e = exp({ amount: 90, pot: "trip", trip: "m", eur: 45, rate: 2, split: [{ name: "Max", amount: 30, settled: true }] });
  assert.deepEqual(L.readBackup(L.makeBackup({ settings, expenses: [e] })), { settings, expenses: [e] });
  const broken = L.cleanExpense(exp({ split: [{ name: "Max", amount: 99 }] }));
  assert.equal(broken.amount, 10); assert.equal(broken.split, undefined);
});

test("the category follows what you chose last time, then known shops", () => {
  const e = [exp({ note: "Coles", category: "Other", ts: 1 }), exp({ note: "Coles", category: "Shopping", ts: 5 }), exp({ note: "Gleebooks Glebe", category: "Uni", ts: 3 })];
  const g = (n) => L.guessCategory(n, e);
  assert.equal(L.guessCategory("Coles", []), "Groceries");
  assert.equal(g("coles "), "Shopping");
  assert.equal(g("Coles Newtown"), "Shopping");
  assert.equal(g("gleebooks"), "Uni");
  assert.equal(g("Uber"), "Transport"); assert.equal(g("Uber Eats"), "Eating out");
  assert.equal(g("Hungry Jack's"), "Eating out"); assert.equal(g("Café"), "Eating out");
  assert.equal(g("Barbecue"), null); assert.equal(g("Col"), null); assert.equal(g(" "), null);
});
test("search finds notes, categories, people, trips, months and amounts", () => {
  const trips = [{ id: "m", name: "Melbourne" }];
  const e = [exp({ id: "1", note: "Coles", amount: 42.5 }), exp({ id: "2", category: "Trip", pot: "trip", trip: "m", amount: 142 }),
    exp({ id: "3", category: "Eating out", amount: 60, date: "2027-04-02", split: [{ name: "Lena", amount: 20 }] })];
  const f = (q) => L.searchExpenses(e, trips, q).map((x) => x.id).join("");
  assert.deepEqual([f("coles"), f("melb"), f("lena"), f("april"), f("groceries march"), f("42"), f("42,5"), f("A$142"), f("40"), f("coles 142"), f("  ")], ["1", "2", "3", "3", "1", "1", "1", "2", "3", "", ""]);
});
test("a running week is compared up to the same weekday", () => {
  assert.equal(L.mondayOf("2027-03-14"), "2027-03-08"); assert.equal(L.mondayOf("2027-03-08"), "2027-03-08");
  const e = [exp({ date: "2027-03-01", amount: 10 }), exp({ date: "2027-03-03", amount: 20, category: "Uni" }), exp({ date: "2027-03-07", amount: 40 }),
    exp({ date: "2027-03-09", amount: 25 }), exp({ date: "2027-03-10", amount: 90, pot: "trip" }), exp({ date: "2027-03-10", amount: 8, split: [{ name: "Max", amount: 3 }] })];
  const w = L.weekReview(e, "2027-03-08", "2027-03-10");
  assert.deepEqual([w.running, w.total, w.before], [true, 30, 30]);
  assert.deepEqual(w.days, [0, 25, 5, 0, 0, 0, 0]);
  assert.deepEqual(w.categories, [{ category: "Groceries", amount: 30, before: 10 }, { category: "Uni", amount: 0, before: 20 }]);
  assert.equal(L.weekReview(e, "2027-03-08", "2027-03-15").before, 70);
});

test("the scholarship is saved and never raises the monthly budget", () => {
  const s = { ...base, scholarship: 100 };
  assert.equal(L.monthSummary(s, [], "2027-03").free, 3000);
  assert.deepEqual(["2026-12-31", "2027-01-01", "2027-03-31", "2027-04-01", "2027-07-01"].map((d) => L.scholarshipSummary(s, [], d).total), [0, 600, 600, 1200, 1200]);
  assert.equal(L.scholarshipSummary(s, [], "2027-03-01").atEnd, 1200);
  const e = [exp({ pot: "scholarship", amount: 90, split: [{ name: "Max", amount: 40 }] })];
  assert.equal(L.monthSummary(s, e, "2027-03").spent, 0);
  assert.equal(L.scholarshipSummary(s, e, "2027-03-10").left, 550);
});
test("a month over budget takes scholarship savings only once allowed, and only what it needs", () => {
  const s = { ...base, scholarship: 100 }, e = [exp({ amount: 3000 }), exp({ id: "b", amount: 150 })];
  assert.equal(L.coverOffer(s, e, "2027-03", "2027-03-10"), 150);
  assert.equal(L.monthSummary(s, e, "2027-03").left, -150);
  assert.equal(L.coverOffer(s, e, "2027-03", "2027-02-20"), 0);
  assert.equal(L.coverOffer(s, [exp({ amount: 9000 })], "2027-03", "2027-03-10"), 600);
  const c = { ...s, cover: { "2027-03": 150 } }, m = L.monthSummary(c, e, "2027-03");
  assert.deepEqual([m.covered, m.free, m.left], [150, 3150, 0]);
  assert.equal(L.balanceByDay(c, e, "2027-03", 31).at(-1), 0);
  assert.equal(L.scholarshipSummary(c, e, "2027-03-10").left, 450);
  assert.equal(L.coverOffer(c, e, "2027-03", "2027-03-10"), 0);
  assert.equal(L.scholarshipSummary(c, [e[0]], "2027-03-10").left, 600);
  assert.equal(L.monthSummary(c, [e[0]], "2027-03").left, 0);
  assert.equal(L.coverOffer(c, [...e, exp({ amount: 20 })], "2027-03", "2027-03-10"), 20);
  assert.equal(L.forecast(c, e, "2027-05-02").left, L.forecast(s, e, "2027-05-02").left + 150);
});
test("a trip can be paid from both savings", () => {
  const s = { ...base, scholarship: 100, trips: [{ id: "m", name: "Melbourne", budget: 260, start: null, end: null }] };
  const e = [exp({ pot: "trip", trip: "m", amount: 150 }), exp({ pot: "scholarship", trip: "m", amount: 60 })], t = L.tripSummary(s, e);
  assert.deepEqual([t.used, t.left, t.trips[0].used, t.unplanned], [150, 50, 210, 0]);
  assert.equal(L.searchExpenses(e, s.trips, "melbourne scholarship").length, 1);
  assert.match(L.toCsv(e), /Scholarship savings/);
  const state = { settings: { ...s, cover: { "2027-03": 12.5 } }, expenses: e };
  assert.deepEqual(L.readBackup(L.makeBackup(state)), state);
  assert.deepEqual(L.cleanSettings({ cover: { x: 1, "2027-03": -1, "2027-04": 5 } }).cover, { "2027-04": 5 });
});
test("the scholarship arrives every three months and counts the full months only", () => {
  const s = { ...base, scholarship: 100, stayStart: "2026-11-20", stayEnd: "2027-07-10" }, list = (x) => L.scholarshipPayments(x).map((p) => [p.date, p.euros]);
  assert.deepEqual(list(s), [["2026-10-01", 300], ["2027-01-01", 300], ["2027-04-01", 300], ["2027-07-01", 300]]);
  assert.deepEqual(list({ ...s, scholarshipFirst: "2026-11-30" }).map((p) => p[0]), ["2026-11-30", "2027-02-28", "2027-05-30"]);
  const part = { ...s, scholarshipOther: 40, scholarshipFrom: "2027-02-15", scholarshipTo: "2027-05-01" };
  assert.deepEqual(list(part), [["2026-10-01", 120], ["2027-01-01", 240], ["2027-04-01", 240], ["2027-07-01", 120]]);
  assert.deepEqual(list({ ...part, scholarshipOther: null }), [["2027-01-01", 200], ["2027-04-01", 200]]);
  const x = L.scholarshipSummary({ ...part, scholarshipFirst: "2027-01-15" }, [], "2027-01-20");
  assert.deepEqual([x.count, x.euros, x.next.date, x.next.until, x.total, x.atEnd], [1, 240, "2027-04-15", "2027-06", 480, 960]);
  assert.deepEqual(list({ ...s, scholarship: null }), []);
});

// One expense a day from Monday 1 February 2027; `amount` gets the day's number and its weekday (Monday is 0).
const diary = (days, amount) => Array.from({ length: days }, (_, i) => exp({ id: "d" + i, date: L.addDays("2027-02-01", i), amount: amount(i, i % 7) }));
const stay = { ...base, stayStart: "2027-02-01", stayEnd: "2027-06-30" };
const wobble = (i) => (i * 7) % 5;
test("a spending pattern is looked for after four whole weeks", () => {
  assert.deepEqual(L.spendingPattern(stay, [], "2027-02-20"), { state: "early", days: 28 });
  const e = diary(40, (i, d) => (d > 4 ? 60 : 20) + wobble(i));
  assert.deepEqual(L.spendingPattern(stay, e, "2027-02-28"), { state: "early", days: 1 });
  const p = L.spendingPattern(stay, e, "2027-03-01");
  assert.deepEqual([p.days, p.week.start, p.week.length, p.part], [28, 5, 2, null]);
  assert.ok(p.week.weight > 1.8 && p.week.weight < 3.1, String(p.week.weight));
  assert.deepEqual(L.spendingPattern(stay, e, "2027-03-12"), p); // stays the same until the next four weeks are complete
});
test("steady spending and one big purchase are not a pattern", () => {
  const even = diary(28, (i) => 20 + wobble(i));
  assert.equal(L.spendingPattern(stay, even, "2027-03-01").week, null);
  assert.equal(L.spendingPattern(stay, [...even, exp({ date: "2027-02-13", amount: 900 })], "2027-03-01").week, null);
  assert.equal(L.spendingPattern(stay, [exp({ date: "2027-02-01" })], "2027-03-05").week, null);
  const trips = diary(28, (i, d) => (d > 4 ? 60 : 20)).map((e) => ({ ...e, pot: "trip" }));
  assert.equal(L.spendingPattern(stay, [...even, ...trips], "2027-03-01").week, null);
});
test("a pattern within the month needs three months", () => {
  const e = diary(112, (i) => (Number(L.addDays("2027-02-01", i).slice(8)) <= 10 ? 50 : 20) + wobble(i));
  assert.equal(L.spendingPattern(stay, e, "2027-04-20").part, null);
  const p = L.spendingPattern(stay, e, "2027-04-28");
  assert.deepEqual([p.days, p.part.index, p.week], [84, 0, null]);
});
test("the planned line is even until a pattern is accepted, and never changes the month's total", () => {
  const even = L.plannedShares(stay, "2027-03");
  assert.equal(even.length, 32); assert.equal(even[0], 0); assert.ok(Math.abs(even[31] - 1) < 1e-9 && Math.abs(even[10] - 10 / 31) < 1e-9);
  const plan = { since: "2027-03", week: { start: 5, length: 2, weight: 2 }, part: null }, s = { ...stay, plan };
  const line = L.plannedShares(s, "2027-03"), day = (n) => line[n] - line[n - 1];
  assert.ok(Math.abs(line[31] - 1) < 1e-9); assert.ok(Math.abs(day(6) / day(5) - 2) < 1e-9 && Math.abs(day(7) / day(8) - 2) < 1e-9); // 6 and 7 March are a weekend
  assert.deepEqual(L.plannedShares(s, "2027-02"), L.plannedShares(stay, "2027-02"));
  assert.deepEqual(L.cleanSettings({ plan, planAsked: 28 }).plan, plan);
  for (const bad of [{ ...plan, week: { ...plan.week, weight: -1 } }, { ...plan, since: "x" }, { ...plan, week: { ...plan.week, start: 9 } }, 5]) assert.equal(L.cleanSettings({ plan: bad }).plan, null);
});
