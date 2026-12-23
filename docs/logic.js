// Budget rules. No page access here, so everything in this file can be tested on its own.
// Dates are YYYY-MM-DD strings and all date maths is done in UTC.

export const CATEGORIES = ["Groceries", "Eating out", "Transport", "Uni", "Going out", "Shopping", "Trip", "Other"];
export const NUMBERS = ["parents", "scholarship", "rate", "rentWeekly", "tripSavings", "tuition"];
export const DATES = ["rentFirst", "tuitionDate", "stayStart", "stayEnd"];
const SWITCHES = ["rentFromBudget", "tuitionFromBudget"];
// Figures that can be marked "to confirm".
export const CONFIRMABLE = ["parents", "rate", "rentFirst", "tripSavings", "tuitionDate", "stayStart", "stayEnd"];

export function emptySettings() {
  return {
    parents: null, scholarship: null, rate: null, rentWeekly: null, tripSavings: null, tuition: null,
    rentFirst: null, tuitionDate: null, stayStart: null, stayEnd: null,
    rentFromBudget: false, tuitionFromBudget: false,
    paid: {}, confirmed: {},
    rateAuto: true, rateDate: null, rateByMonth: {},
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

export function monthSummary(s, expenses, m) {
  const income = cents((s.parents + s.scholarship) * rateFor(s, m));
  const rentCount = rentDates(s).filter((d) => monthOf(d) === m).length;
  const rent = cents(rentCount * s.rentWeekly * 2);
  const tuition = s.tuitionDate && monthOf(s.tuitionDate) === m ? s.tuition || 0 : 0;
  const free = cents(income - (s.rentFromBudget ? rent : 0) - (s.tuitionFromBudget ? tuition : 0));
  let spent = 0;
  for (const e of expenses) if (e.pot === "budget" && monthOf(e.date) === m) spent += e.amount;
  spent = cents(spent);
  return { income, rentCount, rent, tuition, free, spent, left: cents(free - spent) };
}

// Money left at the end of each day of the month, up to and including `lastDay`. Entry 0 is the start of the month.
export function balanceByDay(s, expenses, m, lastDay) {
  const spent = Array(lastDay + 1).fill(0);
  for (const e of expenses) {
    const day = Number(e.date.slice(8));
    if (e.pot === "budget" && monthOf(e.date) === m && day <= lastDay) spent[day] += e.amount;
  }
  let left = monthSummary(s, [], m).free;
  return spent.map((x) => (left = cents(left - x)));
}

// Budget spending of a month per category, largest first.
export function byCategory(expenses, m) {
  const totals = new Map();
  for (const e of expenses) if (e.pot === "budget" && monthOf(e.date) === m) totals.set(e.category, (totals.get(e.category) || 0) + e.amount);
  return [...totals].map(([category, amount]) => ({ category, amount: cents(amount) })).sort((a, b) => b.amount - a.amount);
}

export function tripSummary(s, expenses) {
  const total = cents((s.tripSavings || 0) * s.rate);
  let used = 0;
  for (const e of expenses) if (e.pot === "trip") used += e.amount;
  used = cents(used);
  return { total, used, left: cents(total - used) };
}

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
  if (isObject(data.paid)) for (const k of Object.keys(data.paid)) if (data.paid[k] === true) s.paid[k] = true;
  if (isObject(data.confirmed)) for (const k of CONFIRMABLE) if (data.confirmed[k] === true) s.confirmed[k] = true;
  return s;
}

export function cleanExpense(e) {
  if (!isObject(e) || !e.id || !isDate(e.date) || typeof e.amount !== "number" || !(e.amount > 0) || !Number.isFinite(e.amount)) return null;
  return {
    id: String(e.id),
    date: e.date,
    amount: cents(e.amount),
    category: CATEGORIES.includes(e.category) ? e.category : "Other",
    note: String(e.note || "").slice(0, 80),
    pot: e.pot === "trip" ? "trip" : "budget",
    ts: Number(e.ts) || 0,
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
    .map((e) => [e.date, e.category, e.note, e.pot === "trip" ? "Trip savings" : "Monthly budget", e.amount.toFixed(2)]);
  return [["Date", "Category", "Note", "Paid from", "Amount (AUD)"], ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}
