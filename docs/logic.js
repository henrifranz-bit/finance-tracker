// Budget rules. No page access here, so everything in this file can be tested on its own.
// Dates are YYYY-MM-DD strings and all date maths is done in UTC.

export const CATEGORIES = ["Groceries", "Eating out", "Transport", "Uni", "Going out", "Shopping", "Trip", "Other"];
export const NUMBERS = ["parents", "scholarship", "scholarshipOther", "rate", "rentWeekly", "tripSavings", "tuition"];
export const DATES = ["rentFirst", "tuitionDate", "stayStart", "stayEnd", "scholarshipFrom", "scholarshipTo", "scholarshipFirst"];
const SWITCHES = ["rentFromBudget", "tuitionFromBudget"];
// Figures that can be marked "to confirm".
export const CONFIRMABLE = ["parents", "rate", "rentFirst", "tripSavings", "tuitionDate", "stayStart", "stayEnd"];

export function emptySettings() {
  return {
    parents: null, scholarship: null, rate: null, rentWeekly: null, tripSavings: null, tuition: null,
    rentFirst: null, tuitionDate: null, stayStart: null, stayEnd: null,
    scholarshipOther: null, scholarshipFrom: null, scholarshipTo: null, scholarshipFirst: null,
    rentFromBudget: false, tuitionFromBudget: false,
    paid: {}, confirmed: {},
    rateAuto: true, rateDate: null, rateByMonth: {},
    regular: [], trips: [],
    plan: null, planAsked: 0, // the accepted shape of the planned line, and how many days the last answered check covered
    cover: {}, // per month: what you allowed the budget to take from the scholarship savings, in A$
  };
}

const parse = (s) => new Date(s + "T00:00:00Z");
const iso = (d) => d.toISOString().slice(0, 10);
export const cents = (n) => Math.round(n * 100) / 100 || 0;

export function isDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = parse(s);
  return !isNaN(d) && iso(d) === s;
}
export function addDays(s, n) {
  const d = parse(s);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}
export const daysBetween = (a, b) => Math.round((parse(b) - parse(a)) / 864e5);
export const monthOf = (s) => s.slice(0, 7);
export const daysIn = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 0)).getUTCDate();
export function localToday(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const isSetUp = (s) => s.rate > 0 && isDate(s.stayStart) && isDate(s.stayEnd) && s.stayEnd >= s.stayStart;

export function months(s) {
  const out = [];
  for (let m = monthOf(s.stayStart); m <= monthOf(s.stayEnd) && out.length < 36; ) {
    out.push(m);
    m = monthOf(addDays(m + "-01", daysIn(m)));
  }
  return out;
}

export function rentDates(s) {
  const out = [];
  if (!s.rentFirst || !s.rentWeekly) return out;
  for (let d = s.rentFirst; d <= s.stayEnd && out.length < 80; d = addDays(d, 14)) out.push(d);
  return out;
}

// A month that is over keeps the rate it ended with, so that past results do not move with the market.
export const rateFor = (s, m) => s.rateByMonth[m] ?? s.rate;

export function applyLiveRate(s, { rate, date }, today) {
  if (isSetUp(s)) for (const m of months(s)) if (m < monthOf(today)) s.rateByMonth[m] ??= s.rate;
  s.rate = rate;
  s.rateDate = date;
  s.confirmed.rate = true;
}

// Checks the answer of the rate service. Returns null for anything that cannot be a real rate.
export function readRate(data) {
  if (!isObject(data) || data.base !== "EUR" || data.quote !== "AUD" || !isDate(data.date)) return null;
  return typeof data.rate === "number" && data.rate > 0.8 && data.rate < 4 ? { rate: data.rate, date: data.date } : null;
}

// What an expense costs you: the amount paid, less what others owe you for it.
export const ownShare = (e) => cents(e.amount - (e.split || []).reduce((a, p) => a + p.amount, 0));
const inBudget = (e, m) => e.pot === "budget" && monthOf(e.date) === m;

// How often a regular cost is charged in a month, inside your stay.
export function chargesIn(s, cost, m) {
  const end = cost.end && cost.end < s.stayEnd ? cost.end : s.stayEnd;
  if (cost.every === "month") {
    const day = Math.min(Number(cost.start.slice(8)), daysIn(m)), date = `${m}-${String(day).padStart(2, "0")}`;
    return date >= cost.start && date <= end && m >= monthOf(s.stayStart) ? 1 : 0;
  }
  const step = cost.every === "week" ? 7 : 14, first = `${m}-01`, last = `${m}-${daysIn(m)}`;
  let n = 0, date = cost.start;
  if (date < first) date = addDays(date, Math.ceil(daysBetween(date, first) / step) * step);
  for (; date <= last && date <= end; date = addDays(date, step)) if (date >= s.stayStart) n++;
  return n;
}
export const regularCost = (s, cost, m) => cents(chargesIn(s, cost, m) * cost.amount * (cost.currency === "EUR" ? rateFor(s, m) : 1));

export function monthSummary(s, expenses, m) {
  const income = cents(s.parents * rateFor(s, m));
  const rentCount = rentDates(s).filter((d) => monthOf(d) === m).length;
  const rent = cents(rentCount * s.rentWeekly * 2);
  const tuition = s.tuitionDate && monthOf(s.tuitionDate) === m ? s.tuition || 0 : 0;
  const regular = cents(s.regular.reduce((a, cost) => a + regularCost(s, cost, m), 0));
  const budget = cents(income - (s.rentFromBudget ? rent : 0) - (s.tuitionFromBudget ? tuition : 0) - regular);
  let spent = 0;
  for (const e of expenses) if (inBudget(e, m)) spent += ownShare(e);
  spent = cents(spent);
  // Takes only what the month really needs, so the savings get money back if an expense is removed later.
  const covered = cents(Math.min(s.cover[m] || 0, Math.max(0, spent - budget)));
  const free = cents(budget + covered);
  return { income, rentCount, rent, tuition, regular, covered, free, spent, left: cents(free - spent) };
}

// Money left at the end of each day of the month, up to and including `lastDay`. Entry 0 is the start of the month.
export function balanceByDay(s, expenses, m, lastDay) {
  const spent = Array(lastDay + 1).fill(0);
  for (const e of expenses) {
    const day = Number(e.date.slice(8));
    if (inBudget(e, m) && day <= lastDay) spent[day] += ownShare(e);
  }
  let left = monthSummary(s, expenses, m).free;
  return spent.map((x) => (left = cents(left - x)));
}

// Budget spending of a month per category, largest first.
export function byCategory(expenses, m) {
  const totals = new Map();
  for (const e of expenses) if (inBudget(e, m)) totals.set(e.category, (totals.get(e.category) || 0) + ownShare(e));
  return [...totals].map(([category, amount]) => ({ category, amount: cents(amount) })).sort((a, b) => b.amount - a.amount);
}

// `trips` lists each planned trip with what it used, `other` is trip spending without a planned trip.
// `unplanned` is what is left of the savings once every trip keeps its budget (or more, if it went over).
export function tripSummary(s, expenses) {
  const total = cents((s.tripSavings || 0) * s.rate), byTrip = new Map(s.trips.map((t) => [t.id, 0]));
  let used = 0, other = 0, elsewhere = 0; // elsewhere: planned trips paid from the scholarship savings
  for (const e of expenses) {
    const planned = byTrip.has(e.trip);
    if (e.pot === "trip") { used += ownShare(e); if (!planned) other += ownShare(e); }
    if (e.pot === "scholarship" && planned) elsewhere += ownShare(e);
    if (planned) byTrip.set(e.trip, byTrip.get(e.trip) + ownShare(e));
  }
  const trips = s.trips.map((t) => ({ ...t, used: cents(byTrip.get(t.id)) }));
  return {
    total, used: cents(used), left: cents(total - used), trips, other: cents(other),
    unplanned: cents(total + elsewhere - other - trips.reduce((a, t) => a + Math.max(t.budget, t.used), 0)),
  };
}

// The scholarship per month in euros: the full amount in the months from `scholarshipFrom` to `scholarshipTo`, the other amount outside them.
export function scholarshipIn(s, m) {
  const full = (!s.scholarshipFrom || m >= monthOf(s.scholarshipFrom)) && (!s.scholarshipTo || m <= monthOf(s.scholarshipTo));
  return (full ? s.scholarship : s.scholarshipOther) || 0;
}
// It is paid every three months, in advance for that month and the next two. Without a date of its own it starts
// with the calendar quarter in which your stay begins.
export const firstScholarship = (s) => s.scholarshipFirst || `${s.stayStart.slice(0, 5)}${String(Math.floor((s.stayStart.slice(5, 7) - 1) / 3) * 3 + 1).padStart(2, "0")}-01`;
export function scholarshipPayments(s) {
  const out = [], first = firstScholarship(s), name = (n) => `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
  for (let n = +first.slice(0, 4) * 12 + +first.slice(5, 7) - 1, i = 0; i < 12; n += 3, i++) {
    const date = `${name(n)}-${String(Math.min(+first.slice(8), daysIn(name(n)))).padStart(2, "0")}`;
    if (date > s.stayEnd) break;
    const euros = cents([n, n + 1, n + 2].reduce((a, k) => a + scholarshipIn(s, name(k)), 0));
    if (euros) out.push({ date, euros, until: name(n + 2) });
  }
  return out;
}
// The scholarship is saved. It pays for trips and other
// expenses you book to it, and for months over budget that you chose to cover.
export function scholarshipSummary(s, expenses, today) {
  const all = scholarshipPayments(s), arrived = all.filter((p) => p.date <= today), sum = (list) => cents(list.reduce((a, p) => a + p.euros, 0));
  const count = arrived.length, euros = sum(arrived), total = cents(euros * s.rate);
  const used = cents(expenses.reduce((a, e) => a + (e.pot === "scholarship" ? ownShare(e) : 0), 0));
  const covers = months(s).map((month) => ({ month, amount: monthSummary(s, expenses, month).covered })).filter((c) => c.amount > 0);
  const left = cents(total - used - covers.reduce((a, c) => a + c.amount, 0));
  return { count, euros, next: all[count] || null, total, used, covers, left, atEnd: cents(left + (sum(all) - euros) * s.rate) };
}
// What the scholarship savings can add to a month that is over budget. Nothing for months that have not started.
export function coverOffer(s, expenses, m, today) {
  const short = -monthSummary(s, expenses, m).left;
  if (short < 0.005 || m > monthOf(today)) return 0;
  return cents(Math.max(0, Math.min(short, scholarshipSummary(s, expenses, today).left)));
}

// Does the money last until the last day? Looks at the average day of the past four weeks.
// Money left over in one month carries on to the next, and each month's budget counts from its first day.
export function forecast(s, expenses, today) {
  if (today < s.stayStart) return { state: "before" };
  const all = months(s), free = new Map(all.map((m) => [m, monthSummary(s, expenses, m).free]));
  const counted = expenses.filter((e) => e.pot === "budget" && free.has(monthOf(e.date)));
  const spent = counted.reduce((a, e) => a + ownShare(e), 0);
  const available = (date) => all.reduce((a, m) => a + (m <= monthOf(date) ? free.get(m) : 0), 0);
  if (today > s.stayEnd) return { state: "after", left: cents(available(s.stayEnd) - spent) };
  const lived = daysBetween(s.stayStart, today) + 1;
  if (lived < 7) return { state: "early", days: 7 - lived };
  const window = Math.min(28, lived), from = addDays(today, 1 - window);
  const pace = counted.reduce((a, e) => a + (e.date >= from && e.date <= today ? ownShare(e) : 0), 0) / window;
  let short = null, left = available(today) - spent;
  if (left < -0.005) short = today;
  for (let d = addDays(today, 1), n = 1; d <= s.stayEnd; d = addDays(d, 1), n++) {
    left = available(d) - spent - pace * n;
    if (left < -0.005) short ??= d;
  }
  return { state: "running", pace: cents(pace), left: cents(left), short };
}

// ---- Spending pattern ----
const PATTERN_DAYS = 28; // checks run on whole blocks of four weeks, so a result does not change from day to day
const weekdayOf = (date) => (parse(date).getUTCDay() + 6) % 7; // Monday is 0
const partOf = (date) => Math.min(2, Math.floor((Number(date.slice(8)) - 1) / 10)); // days 1 to 10, 11 to 20, 21 to the end
export const inBlock = (day, { start, length }) => (day - start + 7) % 7 < length;
const mean = (list) => list.reduce((a, v) => a + v, 0) / (list.length || 1);

// Repeatable random numbers (mulberry32), so that the same expenses always give the same answer.
function randomFrom(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// Finds the candidate whose groups stand out most, and accepts it only if shuffled days stand out as much in less than `limit` of all tries.
// `keep` is how much of the difference is likely to be real, given how far shuffled days get by chance.
function standsOut(amounts, groups, groupCount, candidates, limit) {
  const values = amounts.map(Math.sqrt); // keeps a few expensive days from hiding what is usual
  const total = values.reduce((a, v) => a + v, 0), counts = Array(groupCount).fill(0);
  for (const g of groups) counts[g]++;
  const strongest = (list) => {
    const sums = Array(groupCount).fill(0);
    list.forEach((v, i) => { sums[groups[i]] += v; });
    let best = { score: 0, candidate: null };
    for (const candidate of candidates) {
      let sum = 0, n = 0;
      for (const g of candidate) { sum += sums[g]; n += counts[g]; }
      const rest = list.length - n;
      if (!n || !rest) continue;
      const diff = sum / n - (total - sum) / rest, score = diff > 0 ? (diff * diff * n * rest) / list.length : 0;
      if (score > best.score) best = { score, candidate };
    }
    return best;
  };
  const found = strongest(values), random = randomFrom(values.length), shuffled = [...values], rounds = 1000;
  if (!found.candidate) return null;
  let asStrong = 0, chance = 0;
  for (let r = 0; r < rounds; r++) {
    for (let i = shuffled.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]; }
    const { score } = strongest(shuffled);
    chance += score / rounds;
    if (score >= found.score - 1e-9) asStrong++;
  }
  return asStrong / rounds < limit ? { candidate: found.candidate, keep: 1 - chance / found.score } : null;
}
// Average day inside and outside the pattern, and the cautious weight for the planned line.
function levels(values, isHigh, keep) {
  const high = mean(values.filter((_, i) => isHigh(i))), low = mean(values.filter((_, i) => !isHigh(i))), all = mean(values);
  const weight = Math.min(4, (all + keep * (high - all)) / Math.max(1e-9, all + keep * (low - all)));
  return weight >= 1.15 ? { high: cents(high), low: cents(low), weight: Math.round(weight * 100) / 100 } : null;
}
// A more expensive weekend is the likely case, so it is tried first and needs less proof. Other days are tried from three months on.
const WEEKENDS = [{ start: 4, length: 2 }, { start: 5, length: 2 }, { start: 4, length: 3 }];
const BLOCKS = [1, 2, 3, 4].flatMap((length) => Array.from({ length: 7 }, (_, start) => ({ start, length })));

// Weekday pattern from four weeks on, pattern within the month from three months on.
export function spendingPattern(s, expenses, today) {
  const budget = expenses.filter((e) => e.pot === "budget" && e.date >= s.stayStart && e.date <= s.stayEnd && e.date < today);
  if (!budget.length) return { state: "early", days: PATTERN_DAYS };
  const from = budget.reduce((a, e) => (e.date < a ? e.date : a), today);
  const complete = daysBetween(from, today <= s.stayEnd ? today : addDays(s.stayEnd, 1)), days = Math.floor(complete / PATTERN_DAYS) * PATTERN_DAYS;
  if (!days) return { state: "early", days: PATTERN_DAYS - complete };
  const dates = Array.from({ length: days }, (_, i) => addDays(from, i)), byDate = new Map(dates.map((d) => [d, 0]));
  for (const e of budget) if (byDate.has(e.date)) byDate.set(e.date, byDate.get(e.date) + ownShare(e));
  // The two most expensive days of every four weeks count only as much as the next one, so a big purchase is no pattern.
  const cap = [...byDate.values()].sort((a, b) => b - a)[(days / PATTERN_DAYS) * 2], values = dates.map((d) => Math.min(cap, byDate.get(d)));
  const weekdays = dates.map(weekdayOf);
  const averages = Array.from({ length: 7 }, (_, g) => cents(mean(values.filter((_, i) => weekdays[i] === g))));

  const find = (blocks, limit) => standsOut(values, weekdays, 7, blocks.map((b) => Object.assign([0, 1, 2, 3, 4, 5, 6].filter((g) => inBlock(g, b)), { block: b })), limit);
  const w = find(WEEKENDS, 0.1) || (days >= 3 * PATTERN_DAYS ? find(BLOCKS, 0.05) : null);
  const week = w && levels(values, (i) => inBlock(weekdays[i], w.candidate.block), w.keep);

  let part = null;
  if (days >= 3 * PATTERN_DAYS) {
    const parts = dates.map(partOf), monthMean = new Map([...new Set(dates.map(monthOf))].map((m) => [m, mean(values.filter((_, i) => monthOf(dates[i]) === m))]));
    const level = values.map((v, i) => v / (monthMean.get(monthOf(dates[i])) || 1)); // so that an expensive month does not count as a pattern
    const p = standsOut(level, parts, 3, [[0], [1], [2]], 0.05);
    part = p && levels(values, (i) => parts[i] === p.candidate[0], p.keep);
    if (part) part = { index: p.candidate[0], ...part };
  }
  return { state: "done", from, days, averages, week: week && { ...w.candidate.block, ...week }, part };
}
const close = (a, b) => (!a && !b) || (!!a && !!b && a.start === b.start && a.length === b.length && a.index === b.index && Math.max(a.weight, b.weight) / Math.min(a.weight, b.weight) < 1.25);
export const fitsPlan = (plan, pattern) => close(plan?.week, pattern.week) && close(plan?.part, pattern.part);
export const planFrom = ({ week, part }, month) => ({
  since: month,
  week: week && { start: week.start, length: week.length, weight: week.weight },
  part: part && { index: part.index, weight: part.weight },
});
// The part of a month's budget that is planned to be spent by the end of each day. Entry 0 is the start of the month.
export function plannedShares(s, m) {
  const n = daysIn(m), plan = s.plan && m >= s.plan.since ? s.plan : null;
  const weights = Array.from({ length: n }, (_, i) => {
    const date = `${m}-${String(i + 1).padStart(2, "0")}`;
    return (plan?.week && inBlock(weekdayOf(date), plan.week) ? plan.week.weight : 1) * (plan?.part && partOf(date) === plan.part.index ? plan.part.weight : 1);
  });
  const total = weights.reduce((a, w) => a + w, 0), out = [0];
  weights.reduce((sum, w) => { out.push((sum + w) / total); return sum + w; }, 0);
  return out;
}

// ---- Learning categories ----
const words = (text) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f']/g, "").split(/[^a-z0-9]+/).filter(Boolean);
// Shops and words known from the start. What you choose yourself always counts more.
const KNOWN = [
  ["Eating out", "uber eats|doordash|menulog|mcdonalds|kfc|hungry jacks|subway|guzman|grilld|nandos|dominos|starbucks|cafe|coffee|flat white|restaurant|sushi|ramen|pizza|burger|kebab|brunch|lunch|dinner|breakfast|bakery"],
  ["Groceries", "coles|woolworths|woolies|aldi|iga|harris farm|costco|supermarket|groceries"],
  ["Transport", "opal|uber|didi|ola|taxi|train|bus|ferry|tram|lime|fuel|petrol|parking"],
  ["Uni", "textbook|textbooks|unsw|usyd|uts|macquarie|library|printing|stationery|officeworks|course"],
  ["Going out", "bar|pub|club|cinema|movie|movies|concert|festival|tickets|beer|beers|wine|drinks|bws|dan murphys"],
  ["Shopping", "kmart|big w|target|ikea|myer|david jones|jb hi fi|bunnings|uniqlo|zara|h m|cotton on|rebel|amazon|clothes|shoes"],
  ["Trip", "hostel|airbnb|hotel|flight|flights|qantas|jetstar|virgin australia|rex|greyhound"],
  ["Other", "chemist|pharmacy|doctor|dentist|haircut|laundry|telstra|optus|vodafone"],
].map(([category, list]) => [category, list.split("|").map((x) => " " + x + " ")]);

// The category for a note: the same note last time, then the latest note that starts with the same word, then the known shops.
export function guessCategory(note, expenses) {
  const w = words(note);
  if (!w.length) return null;
  const text = w.join(" "), latest = [...expenses].filter((e) => e.note).sort((a, b) => b.ts - a.ts);
  const same = latest.find((e) => words(e.note).join(" ") === text);
  if (same) return same.category;
  const alike = w[0].length > 2 && latest.find((e) => words(e.note)[0] === w[0]);
  if (alike) return alike.category;
  return KNOWN.find(([, list]) => list.some((x) => ` ${text} `.includes(x)))?.[0] || null;
}

// ---- Search ----
// Every word has to match the note, category, trip, a person, the month, or the start of an amount.
export function searchExpenses(expenses, trips, query) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return expenses.filter((e) => {
    const month = parse(e.date).toLocaleDateString("en-AU", { month: "long", year: "numeric", timeZone: "UTC" });
    const text = [e.note, e.category, month, trips.find((t) => t.id === e.trip)?.name || (e.pot === "trip" ? "trip savings" : ""), e.pot === "scholarship" ? "scholarship savings" : "", ...(e.split || []).map((p) => p.name)].join(" ").toLowerCase();
    const amounts = [e.amount, ownShare(e), e.eur].filter(Boolean).map((n) => n.toFixed(2));
    return terms.every((t) => {
      const number = t.replace(/^(a\$|\$|€)/, "").replace(",", ".");
      return text.includes(t) || (/^\d+(\.\d{0,2})?$/.test(number) && amounts.some((a) => (number.includes(".") ? a.startsWith(number) : a.split(".")[0] === number)));
    });
  });
}

// ---- Weekly review ----
export const mondayOf = (date) => addDays(date, -((parse(date).getUTCDay() + 6) % 7));
// The week from `monday`, compared with the week before. A week that is still running is compared up to the same weekday.
export function weekReview(expenses, monday, today) {
  const end = addDays(monday, 6), running = today >= monday && today < end, until = running ? today : end;
  const within = (from, to) => expenses.filter((e) => e.pot === "budget" && e.date >= from && e.date <= to);
  const sum = (list) => cents(list.reduce((a, e) => a + ownShare(e), 0));
  const now = within(monday, end), before = within(addDays(monday, -7), addDays(until, -7));
  const categories = CATEGORIES.map((category) => ({ category, amount: sum(now.filter((e) => e.category === category)), before: sum(before.filter((e) => e.category === category)) }))
    .filter((c) => c.amount || c.before).sort((a, b) => b.amount - a.amount || b.before - a.before);
  return {
    end, running, total: sum(now), before: sum(before), categories,
    days: Array.from({ length: 7 }, (_, i) => sum(now.filter((e) => e.date === addDays(monday, i)))),
    largest: [...now].sort((a, b) => ownShare(b) - ownShare(a)).slice(0, 3),
  };
}

// Open debts per person, largest first. Names are matched without regard to capitals.
export const personKey = (name) => name.trim().toLowerCase();
export function owedToYou(expenses) {
  const people = new Map();
  for (const e of expenses) for (const p of e.split || []) if (!p.settled) {
    const k = personKey(p.name), x = people.get(k) || { name: p.name, amount: 0, count: 0 };
    x.amount = cents(x.amount + p.amount);
    x.count++;
    people.set(k, x);
  }
  return [...people.values()].sort((a, b) => b.amount - a.amount);
}
// Equal parts in whole cents. Leftover cents stay with you.
export const equalPart = (amount, people) => Math.floor(Math.round(amount * 100) / (people + 1) + 1e-9) / 100;

export function payments(s) {
  const out = rentDates(s).map((date) => ({ key: "rent-" + date, date, label: "Rent, 2 weeks", amount: s.rentWeekly * 2 }));
  if (s.tuitionDate && s.tuition) out.push({ key: "tuition", date: s.tuitionDate, label: "Tuition fee", amount: s.tuition });
  return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).map((p) => ({ ...p, paid: !!s.paid[p.key] }));
}

// Calendar file with one all-day entry per open payment. Each has two alerts: 9 am two days before, and 9 am on the day.
export function remindersFile(s, today) {
  const day = (d) => d.replaceAll("-", "");
  const alert = (trigger, text) => ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${text}`, `TRIGGER:${trigger}`, "END:VALARM"];
  const events = payments(s).filter((p) => !p.paid && p.date >= today).flatMap((p) => {
    const text = `${p.key === "tuition" ? "Tuition" : "Rent"} due: A$${p.amount.toFixed(2).replace(".00", "")}`;
    return ["BEGIN:VEVENT", `UID:${p.key}@sydney-finance-tracker`, `DTSTAMP:${day(today)}T000000Z`,
      `DTSTART;VALUE=DATE:${day(p.date)}`, `DTEND;VALUE=DATE:${day(addDays(p.date, 1))}`, `SUMMARY:${text}`, "TRANSP:TRANSPARENT",
      ...alert("-P1DT15H", text), ...alert("PT9H", text), "END:VEVENT"];
  });
  if (!events.length) return null;
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Sydney finance tracker//EN", "CALSCALE:GREGORIAN", ...events, "END:VCALENDAR", ""].join("\r\n");
}

// Reads what someone typed, with a German or an English decimal separator.
// "1.200" and "1,200" mean 1200. A rate is never in the thousands, so there "1.753" means 1.753.
export function parseNumber(text, { rate = false } = {}) {
  let t = String(text).replace(/[\s€$A']/g, "");
  if (!/^\d[\d.,]*$|^[.,]\d+$/.test(t)) return null;
  const last = Math.max(t.lastIndexOf("."), t.lastIndexOf(","));
  if (last >= 0) {
    const sep = t[last];
    const single = !/[.,]/.test(t.slice(0, last));
    const digitsAfter = t.length - last - 1;
    const repeated = t.split(sep).length > 2;
    const thousands = repeated || (!rate && single && digitsAfter === 3 && last > 0);
    t = thousands ? t.replace(/[.,]/g, "") : t.slice(0, last).replace(/[.,]/g, "") + "." + t.slice(last + 1);
  }
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const isObject = (x) => !!x && typeof x === "object" && !Array.isArray(x);

export function cleanSettings(data) {
  const s = emptySettings();
  if (!isObject(data)) return s;
  for (const k of NUMBERS) if (typeof data[k] === "number" && Number.isFinite(data[k]) && data[k] >= 0) s[k] = data[k];
  for (const k of DATES) if (isDate(data[k])) s[k] = data[k];
  for (const k of SWITCHES) s[k] = data[k] === true;
  s.rateAuto = data.rateAuto !== false;
  if (isDate(data.rateDate)) s.rateDate = data.rateDate;
  if (isObject(data.rateByMonth)) for (const [m, r] of Object.entries(data.rateByMonth)) if (isDate(m + "-01") && Number.isFinite(r) && r > 0) s.rateByMonth[m] = r;
  s.plan = cleanPlan(data.plan);
  if (Number.isInteger(data.planAsked) && data.planAsked > 0) s.planAsked = data.planAsked;
  if (isObject(data.cover)) for (const [m, a] of Object.entries(data.cover)) if (isDate(m + "-01") && positive(a)) s.cover[m] = cents(a);
  if (Array.isArray(data.regular)) s.regular = data.regular.map(cleanRegular).filter(Boolean);
  if (Array.isArray(data.trips)) s.trips = data.trips.map(cleanTrip).filter(Boolean);
  if (isObject(data.paid)) for (const k of Object.keys(data.paid)) if (data.paid[k] === true) s.paid[k] = true;
  if (isObject(data.confirmed)) for (const k of CONFIRMABLE) if (data.confirmed[k] === true) s.confirmed[k] = true;
  return s;
}

const positive = (n) => typeof n === "number" && Number.isFinite(n) && n > 0;
function cleanPlan(p) {
  if (!isObject(p) || !isDate(p.since + "-01")) return null;
  const whole = (n, low, high) => Number.isInteger(n) && n >= low && n <= high, weight = (n) => positive(n) && n <= 4;
  const week = isObject(p.week) && whole(p.week.start, 0, 6) && whole(p.week.length, 1, 6) && weight(p.week.weight) ? { start: p.week.start, length: p.week.length, weight: p.week.weight } : null;
  const part = isObject(p.part) && whole(p.part.index, 0, 2) && weight(p.part.weight) ? { index: p.part.index, weight: p.part.weight } : null;
  return week || part ? { since: p.since, week, part } : null;
}
function cleanRegular(c) {
  if (!isObject(c) || !c.id || !String(c.name || "").trim() || !positive(c.amount) || !isDate(c.start)) return null;
  return {
    id: String(c.id), name: String(c.name).trim().slice(0, 40), amount: cents(c.amount), currency: c.currency === "EUR" ? "EUR" : "AUD",
    every: ["week", "fortnight"].includes(c.every) ? c.every : "month", start: c.start, end: isDate(c.end) ? c.end : null,
  };
}
function cleanTrip(t) {
  if (!isObject(t) || !t.id || !String(t.name || "").trim() || !positive(t.budget)) return null;
  return { id: String(t.id), name: String(t.name).trim().slice(0, 40), budget: cents(t.budget), start: isDate(t.start) ? t.start : null, end: isDate(t.end) ? t.end : null };
}
// Fields that only some expenses have: the euro amount it was entered in, its trip, and who owes a part of it.
function extras(e, amount) {
  const out = {};
  if (positive(e.eur) && positive(e.rate)) Object.assign(out, { eur: cents(e.eur), rate: e.rate });
  if (["trip", "scholarship"].includes(e.pot) && e.trip) out.trip = String(e.trip);
  if (Array.isArray(e.split)) {
    const split = e.split.filter((p) => isObject(p) && String(p.name || "").trim() && positive(p.amount))
      .map((p) => ({ name: String(p.name).trim().slice(0, 40), amount: cents(p.amount), settled: p.settled === true }));
    if (split.length && split.reduce((a, p) => a + p.amount, 0) <= amount + 0.005) out.split = split;
  }
  return out;
}

export function cleanExpense(e) {
  if (!isObject(e) || !e.id || !isDate(e.date) || typeof e.amount !== "number" || !(e.amount > 0) || !Number.isFinite(e.amount)) return null;
  return {
    id: String(e.id),
    date: e.date,
    amount: cents(e.amount),
    category: CATEGORIES.includes(e.category) ? e.category : "Other",
    note: String(e.note || "").slice(0, 80),
    pot: ["trip", "scholarship"].includes(e.pot) ? e.pot : "budget",
    ts: Number(e.ts) || 0,
    ...extras(e, cents(e.amount)),
  };
}

const BACKUP_APP = "sydney-finance-tracker";
export function makeBackup(state) {
  return JSON.stringify({ app: BACKUP_APP, version: 1, settings: state.settings, expenses: state.expenses }, null, 2);
}
// Returns null when the text is not a usable backup, so nothing gets replaced by accident.
export function readBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { return null; }
  if (!isObject(data) || data.app !== BACKUP_APP || !Array.isArray(data.expenses)) return null;
  const settings = cleanSettings(data.settings);
  const expenses = data.expenses.map(cleanExpense);
  if (!isSetUp(settings) || expenses.includes(null)) return null;
  return { settings, expenses };
}

export function toCsv(expenses) {
  const cell = (v) => {
    let t = String(v);
    if (/^[=+\-@]/.test(t)) t = "'" + t; // stops a note from running as a spreadsheet formula
    return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const rows = [...expenses].sort((a, b) => (a.date < b.date ? -1 : 1))
    .map((e) => [e.date, e.category, e.note, { trip: "Trip savings", scholarship: "Scholarship savings" }[e.pot] || "Monthly budget", e.amount.toFixed(2), ownShare(e).toFixed(2),
      (e.split || []).map((p) => `${p.name} ${p.amount.toFixed(2)}${p.settled ? " (paid back)" : ""}`).join("; ")]);
  return [["Date", "Category", "Note", "Paid from", "Amount paid (AUD)", "Your share (AUD)", "Owed by"], ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}
