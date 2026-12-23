import {
  CATEGORIES, NUMBERS, CONFIRMABLE, emptySettings, isDate, daysBetween, monthOf, daysIn, localToday,
  isSetUp, months, monthSummary, balanceByDay, byCategory, tripSummary, payments, parseNumber, cleanSettings, cleanExpense,
  makeBackup, readBackup, toCsv, rateFor, applyLiveRate, readRate, remindersFile,
  ownShare, regularCost, forecast, scholarshipSummary, firstScholarship, coverOffer, spendingPattern, fitsPlan, planFrom, plannedShares, owedToYou, personKey, equalPart, guessCategory, searchExpenses, mondayOf, weekReview, addDays,
} from "./logic.js";

const preview = window.TRACKER_PREVIEW; // set only in the preview page: a backup plus a pretended date
const KEY = "sydney-finance-tracker.v1" + (preview ? ".preview2" : "");
const BACKUP_EVERY_DAYS = 14;
const RATE_URL = "https://api.frankfurter.dev/v2/rate/eur/aud?providers=ecb";
const $ = (id) => document.getElementById(id);

let state = { settings: emptySettings(), expenses: [], lastBackup: null };
let view = "month";
let month = null, week = null; // the month on the dashboard, the Monday of the week in the review
const newId = (letter) => letter + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// ---------- small helpers ----------
const todayDate = () => preview?.today || localToday();
function el(tag, cls, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...kids.filter((k) => k != null));
  return e;
}
const SVG = "http://www.w3.org/2000/svg";
function svg(tag, attrs, ...kids) {
  const e = document.createElementNS(SVG, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  e.append(...kids);
  return e;
}
const icon = (name) => svg("svg", { "aria-hidden": "true" }, svg("use", { href: "#i-" + name }));
const ICONS = ["shopping-basket", "utensils", "train-front", "graduation-cap", "martini", "shopping-bag", "tree-palm", "shapes"];
function categoryTile(category) {
  const i = CATEGORIES.indexOf(category), t = el("span", "tile", icon(ICONS[i]));
  t.style.cssText = `background:var(--c${i}b);color:var(--c${i})`;
  return t;
}
function meter(share) {
  const bar = el("i");
  bar.style.width = Math.max(0, Math.min(1, share)) * 100 + "%";
  return el("div", "meter", bar);
}
const dateText = (s, opts) => new Date(s + "T00:00:00Z").toLocaleDateString("en-AU", { timeZone: "UTC", ...opts });
const fmtDate = (s) => dateText(s, { weekday: "short", day: "numeric", month: "short" });
const fmtMonth = (m) => dateText(m + "-01", { month: "long", year: "numeric" });
function money(n, decimals = 0) {
  const text = Math.abs(n).toLocaleString("en-AU", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
  return (n < 0 && /[1-9]/.test(text) ? "−" : "") + "A$" + text;
}
const euro = (n) => "€" + (n || 0).toLocaleString("en-AU", { maximumFractionDigits: 2 });
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ---------- storage ----------
function problem(text) { $("problem").textContent = text; $("problem").hidden = !text; }

function load() {
  let raw = null;
  try { raw = localStorage.getItem(KEY); } catch { problem("This browser blocks storage, so nothing you enter will be kept."); return; }
  if (!raw) return;
  try {
    const d = JSON.parse(raw);
    state = {
      settings: cleanSettings(d.settings),
      expenses: (d.expenses || []).map(cleanExpense).filter(Boolean),
      lastBackup: isDate(d.lastBackup) ? d.lastBackup : null,
      backupLater: isDate(d.backupLater) ? d.backupLater : null,
    };
  } catch {
    // Keep the unreadable data so that it can still be rescued.
    try { localStorage.setItem(KEY + ".damaged", raw); } catch { /* storage is full */ }
    problem("The saved data could not be read. Load your latest backup file to restore it.");
  }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(state)); problem(""); return true; }
  catch { problem("The last change was not saved: storage on this phone is full or blocked. Save a backup file now."); return false; }
}

// ---------- toast ----------
let toastTimer;
function toast(text, undo) {
  const [span, btn] = $("toast").children;
  span.textContent = text;
  btn.hidden = !undo;
  btn.onclick = () => { $("toast").hidden = true; undo(); };
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, undo ? 7000 : 3500);
}

// ---------- dashboard ----------
function ledgerRow(label, value, hint, cls) {
  return el("div", cls, el("dt", null, label), el("dd", null, value), hint ? el("small", null, hint) : null);
}
function widget(label, value, hint, cls, mark, open) {
  const b = el(open ? "button" : "div", "widget", el("span", "top", label, mark), el("b", null, value), el("small", cls, hint));
  if (open) { b.type = "button"; b.addEventListener("click", () => show(open)); }
  return b;
}
// One bar per weekday, Monday first. `day` gives each bar's value, short name, spoken text and whether it is marked.
function weekBars(host, days) {
  const top = Math.max(...days.map((d) => d.value), 1);
  host.replaceChildren(...days.map((d) => {
    const bar = el("i", d.value ? "" : "none");
    bar.style.height = (d.value / top) * 74 + "px";
    const column = el("div", d.marked ? "today" : "", el("div", "col", d.value ? Math.round(d.value).toLocaleString("en-AU") : null, bar), d.name);
    column.setAttribute("role", "img");
    column.setAttribute("aria-label", d.spoken);
    return column;
  }));
}
// ---------- spending pattern ----------
const weekdayName = (n, style = "long") => dateText(addDays("2027-01-04", n % 7), { weekday: style }); // 4 January 2027 is a Monday
const blockName = (b) => (b.length === 1 ? `on ${weekdayName(b.start)}s` : b.length === 2 ? `on ${weekdayName(b.start)}s and ${weekdayName(b.start + 1)}s` : `from ${weekdayName(b.start)} to ${weekdayName(b.start + b.length - 1)}`);
const PARTS = ["in the first ten days of the month", "from the 11th to the 20th", "from the 21st to the end of the month"];
const describe = (p) => [p.week && `about ${money(p.week.high)} a day ${blockName(p.week)} and ${money(p.week.low)} on other days`, p.part && `about ${money(p.part.high)} a day ${PARTS[p.part.index]} and ${money(p.part.low)} in the rest of it`].filter(Boolean).join(". You also spend ");
function setPlan(plan, asked, text) {
  const s = state.settings, before = [s.plan, s.planAsked];
  const put = ([p, a]) => { s.plan = p; s.planAsked = a; const saved = save(); render(); return saved; };
  if (put([plan, asked]) && text) toast(text, () => { if (state.settings === s) put(before); });
}
// Asks once per check: every four weeks, and only if the result would change the line. The very first check also says if there is no pattern.
function renderPlanHint(isNow, today) {
  const s = state.settings, p = isNow ? spendingPattern(s, state.expenses, today) : null, found = p && (p.week || p.part);
  const ask = p?.state === "done" && p.days > s.planAsked && (found ? !fitsPlan(s.plan, p) : !s.planAsked);
  $("planHint").hidden = !ask;
  if (!ask) return;
  const button = (text, act) => { const b = el("button", null, text); b.type = "button"; b.addEventListener("click", act); return b; };
  $("planHint").replaceChildren(...(found
    ? [`In ${p.days} days you spent ${describe(p)}. Should the planned line follow this? Your budget for the month stays the same.`, el("br"),
      button("Adjust the line", () => setPlan(planFrom(p, month), p.days, "The planned line follows your pattern")), button(s.plan ? "Keep it as it is" : "Keep it even", () => setPlan(s.plan, p.days))]
    : [`Your first ${p.days} days show no clear spending pattern, so the planned line stays even. The app checks again every four weeks.`, el("br"), button("OK", () => setPlan(s.plan, p.days))]));
}
function renderPattern(today) {
  const s = state.settings, p = spendingPattern(s, state.expenses, today), done = p.state === "done", found = done && (p.week || p.part), fits = done && fitsPlan(s.plan, p);
  $("patternDays").hidden = !done;
  if (done) weekBars($("patternDays"), p.averages.map((value, i) => ({ value, name: weekdayName(i, "short"), spoken: `${weekdayName(i)}: ${money(value)} on average`, marked: !!p.week && (i - p.week.start + 7) % 7 < p.week.length })));
  $("patternText").textContent = !done ? `The app compares your weekdays once it has four weeks of expenses. ${state.expenses.length ? `Ready in ${plural(p.days, "day")}.` : ""}`
    : `${found ? `Average per weekday over ${p.days} days. You spend ${describe(p)}.` : `Average per weekday over ${p.days} days. The differences are too small or too irregular to call a pattern.`} Very expensive single days count less. ${s.plan ? "The planned line follows your pattern." : "The planned line is even."}`;
  const adjust = found && !fits;
  $("patternButton").hidden = !adjust && !s.plan;
  $("patternButton").textContent = adjust ? "Adjust the planned line" : "Back to an even line";
  $("patternButton").onclick = () => (adjust ? setPlan(planFrom(p, monthOf(today)), p.days, "The planned line follows your pattern") : setPlan(null, done ? p.days : s.planAsked, "The planned line is even again"));
}
const compareWeek = (w) => {
  const diff = w.total - w.before, than = w.running ? "by this day last week" : "the week before";
  if (!w.before) return ["", w.running ? "Nothing spent by this day last week" : "Nothing spent the week before"];
  if (Math.abs(diff) < 0.5) return ["", `The same as ${than}`];
  return [diff < 0 ? "good" : "bad", `${money(Math.abs(diff))} ${diff < 0 ? "less" : "more"} than ${than}`];
};
function weekWidget(today) {
  // On Mondays the finished week is the interesting one.
  const monday = mondayOf(today) === today ? addDays(today, -7) : mondayOf(today), w = weekReview(state.expenses, monday, today);
  const b = widget(w.running ? "This week" : "Last week", money(w.total), compareWeek(w)[1], "", null, "week");
  b.classList.add("span");
  b.addEventListener("click", () => { week = monday; render(); });
  return b;
}
function renderWeek() {
  const today = todayDate(), current = mondayOf(today);
  week ??= current;
  const w = weekReview(state.expenses, week, today), [cls, text] = compareWeek(w);
  $("weekTitle").textContent = week === current ? "This week" : week === addDays(current, -7) ? "Last week" : "Week";
  $("weekDates").textContent = `${dateText(week, { day: "numeric", month: "long" })} to ${dateText(w.end, { day: "numeric", month: "long" })}`;
  $("weekTotal").textContent = money(w.total);
  $("weekCompare").textContent = text;
  $("weekCompare").className = cls;
  $("weekNext").disabled = week >= current;
  $("weekBack").disabled = !state.expenses.some((e) => e.date < week);
  weekBars($("weekDays"), w.days.map((value, i) => {
    const date = addDays(week, i);
    return { value, name: dateText(date, { weekday: "short" }), spoken: `${fmtDate(date)}: ${money(value)}`, marked: date === today };
  }));
  $("weekCategories").replaceChildren(...(w.categories.length ? w.categories.map((c) => el("div", "row", categoryTile(c.category),
    el("span", "what", c.category, w.before ? el("small", null, `${money(c.before)} ${w.running ? "by this day last week" : "the week before"}`) : null), el("span", "amt", money(c.amount, 2)))) : [el("p", "empty", "No expenses in this week.")]));
  $("weekLargest").hidden = !w.largest.length;
  $("weekLargest").replaceChildren(el("h2", null, "Largest expenses"), el("div", "group", ...w.largest.map(expenseRow)));
  renderPattern(today);
}
// Over budget: offer the scholarship savings. Covered: say so, and let it be taken back.
function renderCover(c, today) {
  const s = state.settings, m = month, name = dateText(m + "-01", { month: "long" }), offer = coverOffer(s, state.expenses, m, today);
  $("coverHint").hidden = !offer && !c.covered;
  if ($("coverHint").hidden) return;
  $("coverHint").classList.toggle("calm", !offer);
  const set = (amount, text) => {
    const before = s.cover[m];
    const put = (v) => { if (v) s.cover[m] = v; else delete s.cover[m]; const saved = save(); render(); return saved; };
    if (put(amount)) toast(text, () => { if (state.settings === s) put(before); });
  };
  const b = el("button", null, offer ? `Use ${money(offer, 2)} from the savings` : "Put it back");
  b.type = "button";
  b.addEventListener("click", () => (offer ? set(Math.round((c.covered + offer) * 100) / 100, `${money(offer, 2)} moved to ${name}`) : set(0, "Put back into the scholarship savings")));
  $("coverHint").replaceChildren(offer
    ? `${name} is ${money(-c.left, 2)} over budget. Your scholarship savings can cover ${offer < -c.left - 0.005 ? "part of it" : "it"}.`
    : `${money(c.covered, 2)} from your scholarship savings went into the ${name} budget.`, el("br"), b);
}
function scholarshipWidget(today) {
  const s = state.settings, x = scholarshipSummary(s, state.expenses, today);
  const w = widget("Scholarship savings", money(x.left), x.next ? `Next payment: ${euro(x.next.euros)} on ${dateText(x.next.date, { day: "numeric", month: "long" })}` : "No more payments during your stay", "", null, "trips");
  w.classList.add("span");
  return w;
}
function forecastWidget(today) {
  const s = state.settings, f = forecast(s, state.expenses, today), end = dateText(s.stayEnd, { day: "numeric", month: "long" });
  const [title, hint, cls] = f.state === "before" ? ["Starts with your stay", "After your first week, this shows whether the money lasts.", ""]
    : f.state === "early" ? [`Ready in ${plural(f.days, "day")}`, "It needs one week of expenses.", ""]
    : f.state === "after" ? [f.left < 0 ? `${money(-f.left)} short` : `${money(f.left)} left over`, "Your stay is over.", f.left < 0 ? "bad" : "good"]
    : f.left < 0 ? [f.short <= today ? "Already over budget" : `Runs out around ${dateText(f.short, { day: "numeric", month: "long" })}`, `At ${money(f.pace)} a day, ${money(-f.left)} are missing by ${end}.`, "bad"]
    : f.short ? [`Tight around ${dateText(f.short, { day: "numeric", month: "long" })}`, `At ${money(f.pace)} a day it recovers later, with ${money(f.left)} left on ${end}.`, "bad"]
    : ["The money lasts", `At ${money(f.pace)} a day, about ${money(f.left)} are left on ${end}.`, "good"];
  const spare = f.state === "running" && f.left < 0 && hasScholarship() ? scholarshipSummary(s, state.expenses, today).atEnd : 0;
  const help = spare > 0 ? ` Your scholarship savings could cover ${spare >= -f.left ? "that" : money(spare) + " of it"}.` : "";
  const w = widget("Semester forecast", title, hint + help, "");
  w.classList.add("span");
  if (cls) w.querySelector("b").className = cls;
  return w;
}
function ring(share) {
  const r = 15.5, around = 2 * Math.PI * r, part = Math.max(0, Math.min(1, share)) * around;
  const s = svg("svg", { class: "ring", viewBox: "0 0 36 36", "aria-hidden": "true" }, svg("circle", { class: "t", cx: 18, cy: 18, r }));
  if (part > 0) s.append(svg("circle", { class: "f", cx: 18, cy: 18, r, "stroke-dasharray": `${part} ${around}` }));
  return s;
}

// Line: money left per day. Dotted: the planned line, even or following your pattern.
function drawChart(c, days, lastDay, subText) {
  const host = $("chart"), w = host.clientWidth, h = 150, points = balanceByDay(state.settings, state.expenses, month, lastDay);
  const top = Math.max(c.free, 0), bottom = Math.min(0, ...points), span = top - bottom || 1;
  const x = (d) => 20 + (d / days) * (w - 40), y = (v) => 8 + ((top - v) / span) * (h - 16);
  const s = svg("svg", { viewBox: `0 0 ${w} ${h}`, role: "img", "aria-label": `Money left over the month. ${$("leftLabel").textContent} ${$("left").textContent}. ${subText}` });
  if (c.free > 0) s.append(svg("path", { class: "pace", d: "M" + plannedShares(state.settings, month).map((part, d) => `${x(d).toFixed(1)} ${y(c.free * (1 - part)).toFixed(1)}`).join("L") }));
  if (lastDay > 0) {
    s.append(svg("path", { class: "line", d: "M" + points.map((v, d) => `${x(d).toFixed(1)} ${y(v).toFixed(1)}`).join("L") }));
    const cursor = svg("path", { class: "cursor", d: "" }), dot = svg("circle", { class: "dot", r: 7, cx: x(lastDay), cy: y(points[lastDay]) });
    s.insertBefore(cursor, s.firstChild);
    s.append(dot);
    const place = (d) => { dot.setAttribute("cx", x(d)); dot.setAttribute("cy", y(points[d])); };
    host.onpointermove = host.onpointerdown = (ev) => {
      const d = Math.max(1, Math.min(lastDay, Math.round(((ev.clientX - host.getBoundingClientRect().left - 20) / (w - 40)) * days)));
      place(d);
      cursor.setAttribute("d", `M${x(d)} 0V${h}`);
      $("leftSub").textContent = `${fmtDate(`${month}-${String(d).padStart(2, "0")}`)}: ${money(points[d])} left`;
    };
    host.onpointerleave = host.onpointerup = host.onpointercancel = () => { place(lastDay); cursor.setAttribute("d", ""); $("leftSub").textContent = subText; };
  } else host.onpointermove = host.onpointerdown = host.onpointerleave = host.onpointerup = host.onpointercancel = null;
  host.replaceChildren(s);
}

function renderMonth() {
  const s = state.settings, all = months(s), today = todayDate(), current = monthOf(today);
  if (!all.includes(month)) month = all.includes(current) ? current : current > all.at(-1) ? all.at(-1) : all[0];
  const c = monthSummary(s, state.expenses, month), days = daysIn(month), dayNow = Number(today.slice(8));
  const over = c.left < 0, isNow = month === current, daysLeft = days - dayNow + 1;
  const mine = state.expenses.filter((e) => monthOf(e.date) === month);

  $("sampleNote").hidden = !preview;
  if (preview) $("sampleNote").textContent = preview.note;
  $("hero").classList.toggle("over", over);
  $("leftLabel").textContent = `${over ? "Over budget" : month < current ? "Left over" : "Left to spend"} in ${dateText(month + "-01", { month: "long" })}`;
  $("left").textContent = money(Math.abs(c.left));
  const sub = over ? `Spent ${money(c.spent)} of ${money(Math.max(0, c.free))}`
    : isNow ? `${money(c.left / daysLeft)} a day for the ${plural(daysLeft, "day")} left`
    : month > current ? `About ${money(c.left / days)} a day or ${money((c.left * 7) / days)} a week`
    : `Spent ${money(c.spent)} of ${money(c.free)}`;
  $("leftSub").textContent = sub;
  const lastDay = isNow ? dayNow : month < current ? days : Math.max(0, ...mine.filter((e) => e.pot === "budget").map((e) => Number(e.date.slice(8))));
  drawChart(c, days, lastDay, sub);
  const ahead = c.free > 0 && isNow ? c.free * plannedShares(s, month)[dayNow] - c.spent : null;
  // Green while the month is on plan, red below plan or over budget. A month that has not started has no colour.
  const bad = over || (isNow ? ahead < 0 : c.covered > 0);
  $("chart").className = bad ? "bad" : month > current ? "" : "good";
  $("paceNote").className = ahead === null ? "" : ahead < 0 ? "bad" : "good";
  $("paceNote").textContent = ahead === null ? "" : `${money(Math.abs(ahead))} ${ahead < 0 ? "less" : "more"} left than planned`;

  $("monthPick").replaceChildren(...all.map((m) => monthButton(m, [dateText(m + "-01", { month: "short" })], fmtMonth(m))));
  const on = $("monthPick").querySelector("[aria-pressed=true]");
  $("monthPick").scrollLeft = on.offsetLeft - ($("monthPick").clientWidth - on.offsetWidth) / 2;

  renderCover(c, today);
  renderPlanHint(isNow, today);
  renderBackupHint(today);

  // Tiles
  const t = tripSummary(s, state.expenses), due = payments(s), next = due.find((p) => !p.paid), paid = due.filter((p) => p.paid).length;
  const [cls, when] = next ? dueText(next, today) : ["", due.length ? "Everything is paid" : "Add rent under Settings"];
  $("tiles").replaceChildren(
    widget("Next payment", next ? money(next.amount) : "None", next ? `${next.key === "tuition" ? "Tuition" : "Rent"} ${when}` : when, cls, null, "payments"),
    widget("Trip savings", money(t.left), `left of ${money(t.total)}`, "", ring(t.total ? t.left / t.total : 0), "trips"),
    widget("Paid", `${paid} of ${due.length}`, `${money(due.reduce((a, p) => a + (p.paid ? 0 : p.amount), 0))} still to pay`, "", ring(due.length ? paid / due.length : 0), "payments"),
    widget("Spent", money(c.spent), c.free > 0 ? `${Math.round((c.spent / c.free) * 100)}% of ${money(c.free)}` : "No budget this month", "", ring(c.free > 0 ? c.spent / c.free : 0), "expenses"),
    ...(hasScholarship() ? [scholarshipWidget(today)] : []),
    weekWidget(today),
    forecastWidget(today),
  );
  const owed = owedToYou(state.expenses);
  $("owedHint").hidden = !owed.length;
  if (owed.length) {
    const b = el("button", "row", el("span", "tile", icon("users")), el("span", "what", "Owed to you", el("small", null, owed.map((p) => p.name).join(", "))), el("span", "amt", money(owed.reduce((a, p) => a + p.amount, 0), 2)));
    b.type = "button";
    b.addEventListener("click", () => show("expenses"));
    $("owedHint").replaceChildren(b);
  }

  const cats = byCategory(state.expenses, month);
  $("byCategory").replaceChildren(...(cats.length ? cats.map((k) => el("div", "row", categoryTile(k.category), el("div", "what", el("div", "line", el("span", null, k.category), el("span", "amt", money(k.amount, 2))), meter(k.amount / cats[0].amount)))) : [el("p", "empty", "Your spending by category appears here.")]));

  const latest = newestFirst(mine).slice(0, 4);
  $("seeAll").hidden = !state.expenses.length;
  $("recent").replaceChildren(...(latest.length ? latest.map(expenseRow) : [el("p", "empty", "Nothing logged for this month. Tap the plus button to add an expense.")]));

  // Semester
  const sums = all.map((m) => monthSummary(s, state.expenses, m)), total = (k) => sums.reduce((a, x) => a + x[k], 0);
  $("semester").replaceChildren(
    el("div", "months", ...all.map((m, i) => {
      const k = sums[i], fill = el("i");
      fill.style.height = (k.free > 0 ? Math.min(1, k.spent / k.free) : k.spent > 0 ? 1 : 0) * 100 + "%";
      return monthButton(m, [el("div", "col" + (k.left < 0 ? " full" : ""), fill), dateText(m + "-01", { month: "short" })], `${fmtMonth(m)}: spent ${money(k.spent)} of ${money(k.free)}`);
    })),
    el("p", "note", `Spent ${money(total("spent"))} of ${money(total("free"))} for living. Each bar shows how much of a month's budget is used.`));

  // Budget
  $("budgetTitle").textContent = `Budget for ${dateText(month + "-01", { month: "long" })}`;
  const rentHint = `${plural(c.rentCount, "payment")} of ${money(s.rentWeekly * 2)}`;
  const rows = [ledgerRow("Parents", money(s.parents * rateFor(s, month)), euro(s.parents))];
  if (s.rentFromBudget) rows.push(ledgerRow("Rent", money(-c.rent), rentHint));
  if (s.tuitionFromBudget && c.tuition) rows.push(ledgerRow("Tuition", money(-c.tuition), "Due " + fmtDate(s.tuitionDate)));
  if (c.regular) rows.push(ledgerRow("Regular costs", money(-c.regular), s.regular.filter((k) => regularCost(s, k, month)).map((k) => k.name).join(", ")));
  if (c.covered) rows.push(ledgerRow("From scholarship savings", money(c.covered)));
  rows.push(ledgerRow("For living", money(c.free), `At A$${rateFor(s, month)} for €1`, "sum"));
  if (!s.rentFromBudget && c.rent) rows.push(ledgerRow("Rent, paid separately", money(c.rent), rentHint));
  if (!s.tuitionFromBudget && c.tuition) rows.push(ledgerRow("Tuition, paid separately", money(c.tuition), "Due " + fmtDate(s.tuitionDate)));
  $("ledger").replaceChildren(...rows);
}
function monthButton(m, content, label) {
  const b = el("button", null, ...content);
  b.type = "button";
  b.setAttribute("aria-pressed", String(m === month));
  b.setAttribute("aria-label", label);
  b.addEventListener("click", () => { month = m; renderMonth(); });
  return b;
}
function renderBackupHint(today) {
  const since = state.lastBackup || state.expenses.reduce((a, e) => (!a || e.ts < a ? e.ts : a), 0);
  const age = since ? daysBetween(typeof since === "string" ? since : localToday(new Date(since)), today) : 0;
  const due = !preview && state.expenses.length > 0 && age >= BACKUP_EVERY_DAYS && !(state.backupLater > today);
  $("backupHint").hidden = !due;
  if (!due) return;
  const b = el("button", null, "Save a backup file");
  b.type = "button";
  b.addEventListener("click", exportBackup);
  const later = el("button", null, "In 3 days");
  later.type = "button";
  later.addEventListener("click", () => { state.backupLater = addDays(today, 3); save(); renderMonth(); });
  $("backupHint").replaceChildren(state.lastBackup ? `Your last backup is ${plural(age, "day")} old.` : "You have no backup of your expenses yet.", " Your data exists only on this phone.", el("br"), b, later);
}

// ---------- payments ----------
function dueText(p, today) {
  const n = daysBetween(today, p.date);
  return n < 0 ? ["late", `${plural(-n, "day")} overdue`] : n === 0 ? ["soon", "due today"] : [n <= 7 ? "soon" : "", `in ${plural(n, "day")}`];
}
function paymentRow(p, today) {
  const [cls, when] = p.paid ? ["", "paid"] : dueText(p, today);
  const box = el("input");
  box.type = "checkbox";
  box.checked = p.paid;
  box.addEventListener("change", () => {
    const set = (paid) => {
      if (paid) state.settings.paid[p.key] = true; else delete state.settings.paid[p.key];
      const saved = save();
      render();
      return saved;
    };
    const paid = box.checked;
    if (set(paid)) toast(paid ? `${p.label} marked as paid` : `${p.label} marked as not paid`, () => set(!paid));
  });
  return el("label", "row" + (p.paid ? " paid" : ""), box, el("span", "what", p.label, el("small", cls, `${fmtDate(p.date)}, ${when}`)), el("span", "amt", money(p.amount)));
}
function renderPayments() {
  const all = payments(state.settings), today = todayDate(), open = all.filter((p) => !p.paid), paid = all.filter((p) => p.paid);
  $("paySub").textContent = !all.length ? "Enter your rent and tuition under Settings to see what is due."
    : open.length ? `Tick a payment once it has left the account. ${money(open.reduce((a, p) => a + p.amount, 0))} still to pay.` : "Everything is paid.";
  const part = (title, list) => (list.length ? [el("section", null, el("h2", null, title), el("div", "group", ...list.map((p) => paymentRow(p, today))))] : []);
  $("reminders").hidden = !open.length;
  $("payments").replaceChildren(...part("To pay", open), ...part("Paid", paid));

  const every = { week: "every week", fortnight: "every two weeks", month: "every month" }, costs = state.settings.regular;
  $("regular").replaceChildren(...costs.map((k) => {
    const ended = k.end && k.end < today, amount = k.currency === "EUR" ? "€" + k.amount.toFixed(2) : money(k.amount, 2);
    return rowButton(icon("repeat"), k.name, ended ? `ended on ${fmtDate(k.end)}` : every[k.every] + (k.end ? `, until ${fmtDate(k.end)}` : ""), amount, () => editRegular(k));
  }), addRow("Add a regular cost", () => editRegular()));
  $("regularNote").textContent = costs.length ? "Taken off each month's budget from its first day." : "For example a phone plan, the gym or streaming. The app takes them off each month's budget by itself.";
}
function rowButton(mark, title, hint, amount, open) {
  const b = el("button", "row", el("span", "tile", mark), el("span", "what", title, hint ? el("small", null, hint) : null), amount ? el("span", "amt", amount) : null);
  b.type = "button";
  b.addEventListener("click", open);
  return b;
}
function addRow(title, open) {
  const b = rowButton(icon("plus"), title, "", "", open);
  b.classList.add("addrow");
  return b;
}

// ---------- small form for regular costs and trips ----------
// fields: [key, label, type, options]. `check` returns the finished record or a text that says what is wrong.
function editRecord({ title, fields, values, note, isNew, check, store, remove }) {
  const inputs = {};
  $("recordTitle").textContent = title;
  $("recordNote").textContent = note || "";
  $("recordError").textContent = "";
  $("recordDelete").hidden = isNew;
  $("recordFields").replaceChildren(...fields.map(([k, label, type, options]) => {
    const input = inputs[k] = el(type === "select" ? "select" : "input", type === "text" ? "long" : "");
    if (type === "select") input.append(...options.map(([v, text]) => { const o = el("option", null, text); o.value = v; return o; }));
    else input.type = type === "date" ? "date" : "text";
    if (type === "num") input.inputMode = "decimal";
    if (type === "text") { input.maxLength = 40; input.placeholder = options || ""; }
    input.id = "r-" + k;
    input.addEventListener("input", () => { $("recordError").textContent = ""; });
    input.value = values[k] ?? "";
    return el("label", "field", el("span", "what", label), input);
  }));
  $("record").querySelector("form").onsubmit = (ev) => {
    ev.preventDefault();
    const result = check(Object.fromEntries(Object.entries(inputs).map(([k, x]) => [k, x.value.trim()])));
    if (typeof result === "string") { $("recordError").textContent = result; return; }
    store(result);
    finish();
  };
  $("recordDelete").onclick = () => { remove(); finish(); };
  const finish = () => { $("record").close(); save(); render(); };
  $("record").showModal();
}
const replaceIn = (list, item) => (list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [...list, item]);

function editRegular(cost) {
  const s = state.settings, today = todayDate();
  editRecord({
    title: cost ? "Edit regular cost" : "Add a regular cost", isNew: !cost,
    note: cost ? "To stop it, enter a last day. Deleting also removes it from past months." : "",
    fields: [["name", "Name", "text", "Phone plan"], ["amount", "Amount", "num"], ["currency", "Currency", "select", [["AUD", "A$"], ["EUR", "€"]]],
      ["every", "How often", "select", [["month", "Every month"], ["fortnight", "Every 2 weeks"], ["week", "Every week"]]], ["start", "First payment", "date"], ["end", "Last day (optional)", "date"]],
    values: cost || { currency: "AUD", every: "month", start: today > s.stayStart ? today : s.stayStart },
    check: (v) => {
      const amount = parseNumber(v.amount);
      if (!v.name) return "Enter a name.";
      if (!(amount > 0)) return "Enter an amount above zero.";
      if (!isDate(v.start)) return "Pick the day of the first payment.";
      if (v.end && v.end < v.start) return "The last day has to be after the first payment.";
      return { ...v, id: cost ? cost.id : newId("r"), amount, end: v.end || null };
    },
    store: (r) => { s.regular = replaceIn(s.regular, r); },
    remove: () => { s.regular = s.regular.filter((x) => x.id !== cost.id); },
  });
}

// ---------- trips ----------
const tripDates = (t) => (t.start ? dateText(t.start, { day: "numeric", month: "short" }) + (t.end && t.end !== t.start ? " to " + dateText(t.end, { day: "numeric", month: "short" }) : "") : "");
function renderTrips() {
  const s = state.settings, t = tripSummary(s, state.expenses);
  const x = scholarshipSummary(s, state.expenses, todayDate());
  $("scholarship").hidden = !hasScholarship();
  $("scholarshipTotals").replaceChildren(
    ledgerRow("Saved so far", money(x.total), x.count ? `${plural(x.count, "payment")}, ${euro(x.euros)} at A$${s.rate}` : null),
    ...(x.next ? [ledgerRow(`Next payment on ${dateText(x.next.date, { day: "numeric", month: "long" })}`, money(x.next.euros * s.rate), `${euro(x.next.euros)} for ${dateText(x.next.date, { month: "long" })} to ${dateText(x.next.until + "-01", { month: "long" })}`)] : []),
    ...(x.used ? [ledgerRow("Trips and other expenses", money(-x.used))] : []),
    ...x.covers.map((c) => ledgerRow(`Moved to ${dateText(c.month + "-01", { month: "long" })}`, money(-c.amount), "Covered a month over budget")),
    ledgerRow("Left", money(x.left), x.next ? `${money(x.atEnd)} by the end of your stay if you do not use more` : null, "sum"));
  const helped = t.unplanned < 0 && -t.unplanned <= x.left;
  $("tripTotals").replaceChildren(
    ledgerRow("Saved", money(t.total), `${euro(s.tripSavings)} at A$${s.rate}`), ledgerRow("Used", money(-t.used)), ledgerRow("Left", money(t.left), null, "sum"),
    ...(t.trips.length ? [ledgerRow(helped ? "Needed from the scholarship" : t.unplanned < 0 ? "Planned too much" : "Not planned yet", money(Math.abs(t.unplanned)), helped ? "Your trips need more than the trip savings" : t.unplanned < 0 ? "Your trips need more than you saved" : "Free for another trip")] : []));
  $("trips").replaceChildren(...t.trips.map((x) => {
    const over = x.used > x.budget, bar = meter(x.used / x.budget);
    if (over) bar.firstChild.style.background = "var(--crit)";
    const b = el("button", "row", el("div", "what", el("div", "line", el("span", null, x.name), el("span", "amt", `${money(x.used)} of ${money(x.budget)}`)), bar,
      el("small", over ? "late" : "", [tripDates(x), over ? `${money(x.used - x.budget)} over` : `${money(x.budget - x.used)} left`].filter(Boolean).join(", "))));
    b.type = "button";
    b.addEventListener("click", () => editTrip(s.trips.find((y) => y.id === x.id)));
    return b;
  }), addRow("Plan a trip", () => editTrip()));
  const spent = newestFirst(state.expenses.filter((e) => e.pot !== "budget"));
  $("otherTrips").hidden = !spent.length;
  if (spent.length) $("otherTrips").replaceChildren(el("h2", null, "Paid from savings"), el("div", "group", ...spent.map(expenseRow)));
}
function editTrip(trip) {
  const s = state.settings;
  editRecord({
    title: trip ? "Edit trip" : "Plan a trip", isNew: !trip,
    note: trip ? "If you delete the trip, its expenses stay in your savings." : "The budget is set aside from your trip savings. If they are not enough, the scholarship savings can help.",
    fields: [["name", "Name", "text", "Melbourne"], ["budget", "Budget (A$)", "num"], ["start", "From (optional)", "date"], ["end", "To (optional)", "date"]],
    values: trip || {},
    check: (v) => {
      const budget = parseNumber(v.budget);
      if (!v.name) return "Enter a name.";
      if (!(budget > 0)) return "Enter a budget above zero.";
      if (v.start && v.end && v.end < v.start) return "The trip has to end after it starts.";
      return { id: trip ? trip.id : newId("t"), name: v.name, budget, start: v.start || null, end: v.end || null };
    },
    store: (r) => { s.trips = replaceIn(s.trips, r); },
    remove: () => { s.trips = s.trips.filter((x) => x.id !== trip.id); },
  });
}

// ---------- expenses ----------
const newestFirst = (list) => [...list].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.ts - a.ts));
function expenseRow(e) {
  const b = el("button", "row", categoryTile(e.category),
    el("span", "what", e.note || e.category, el("small", null, [fmtDate(e.date), e.note && e.category, e.pot !== "budget" && state.settings.trips.find((t) => t.id === e.trip)?.name, e.pot === "scholarship" ? "from scholarship" : e.pot === "trip" && !state.settings.trips.some((t) => t.id === e.trip) && "from trip savings", e.eur && "€" + e.eur.toFixed(2), e.split && `your share of ${money(e.amount, 2)}`].filter(Boolean).join(", "))),
    el("span", "amt", money(ownShare(e), 2)));
  b.type = "button";
  b.setAttribute("aria-label", `Edit ${e.note || e.category}, ${money(ownShare(e), 2)}, ${fmtDate(e.date)}`);
  b.addEventListener("click", () => openSheet(e));
  return b;
}
function renderSearch() {
  const query = $("search").value, on = !!query.trim();
  $("found").hidden = !on;
  $("allExpenses").hidden = on;
  if (!on) return;
  const hits = newestFirst(searchExpenses(state.expenses, state.settings.trips, query));
  $("found").replaceChildren(...(hits.length
    ? [el("div", "day", el("h2", null, `${hits.length} found`), el("span", null, money(hits.reduce((a, e) => a + ownShare(e), 0), 2))), el("div", "group", ...hits.map(expenseRow))]
    : [el("p", "empty", `Nothing found for "${query.trim()}".`)]));
}
function renderExpenses() {
  $("searchBox").hidden = !state.expenses.length;
  if (!state.expenses.length) $("search").value = "";
  renderSearch();
  const stay = months(state.settings), groups = new Map(), out = [];
  for (const e of newestFirst(state.expenses)) groups.set(monthOf(e.date), [...(groups.get(monthOf(e.date)) || []), e]);
  for (const [m, list] of groups) {
    out.push(el("div", "day", el("h2", null, fmtMonth(m)), el("span", null, money(list.reduce((a, e) => a + ownShare(e), 0), 2))));
    if (!stay.includes(m) && list.some((e) => e.pot === "budget")) out.push(el("p", "foot", "Outside your stay, so not counted in any monthly budget."));
    out.push(el("div", "group", ...list.map(expenseRow)));
  }
  if (!out.length) out.push(el("p", "lead", "Nothing logged yet. Tap the plus button to add your first expense."));
  $("expenses").replaceChildren(...out);

  const owed = owedToYou(state.expenses);
  $("owed").hidden = !owed.length;
  $("owed").replaceChildren(el("h2", null, "Owed to you"), el("div", "group", ...owed.map((p) => {
    const box = el("input");
    box.type = "checkbox";
    box.addEventListener("change", () => settle(p));
    return el("label", "row", box, el("span", "what", p.name, el("small", null, `for ${plural(p.count, "expense")}`)), el("span", "amt", money(p.amount, 2)));
  })), el("p", "foot", "Tick a person once they have paid you back."));
}
function settle(person) {
  const before = state.expenses, k = personKey(person.name);
  state.expenses = before.map((e) => (e.split ? { ...e, split: e.split.map((p) => (personKey(p.name) === k ? { ...p, settled: true } : p)) } : e));
  const settled = state.expenses, saved = save();
  render();
  // Undo only if nothing else changed since.
  if (saved) toast(`${person.name} paid back ${money(person.amount, 2)}`, () => { if (state.expenses === settled) { state.expenses = before; save(); render(); } });
}

// ---------- add and edit sheet ----------
let editing = null, typed = "", category = CATEGORIES[0], currency = "AUD", split = [], splitByHand = false;
let categoryPicked = false, potPicked = false; // chosen by hand, so the note no longer changes them

// An edited expense keeps the rate it was entered with.
const sheetRate = () => editing?.rate || rateFor(state.settings, isDate($("e-date").value) ? monthOf($("e-date").value) : monthOf(todayDate()));
const sheetAmount = () => Math.round(Number(typed) * (currency === "EUR" ? sheetRate() : 1) * 100) / 100;
function showAmount() {
  $("amount").textContent = (currency === "EUR" ? "€" : "A$") + (typed || "0");
  $("amount").classList.toggle("zero", !Number(typed));
  $("converted").textContent = currency === "EUR" ? `${money(sheetAmount(), 2)} at A$${sheetRate()} for €1` : "";
  for (const b of $("currency").children) b.setAttribute("aria-pressed", String(b.dataset.currency === currency));
  if (!splitByHand) for (const p of split) p.amount = equalPart(sheetAmount(), split.length);
  showSplit();
}
const splitTotal = () => split.reduce((sum, p) => sum + (p.amount || 0), 0);
function showSplit() {
  $("splitOpen").lastElementChild.textContent = split.length ? `Yours: ${money(sheetAmount() - splitTotal(), 2)}` : "Split";
  if ($("splitPanel").hidden) return;
  $("splitRows").hidden = !split.length;
  $("splitRows").replaceChildren(...split.map((p) => {
    const input = el("input"), box = el("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.value = p.amount ? p.amount.toFixed(2) : "";
    input.setAttribute("aria-label", `${p.name} owes, in A$`);
    input.addEventListener("change", () => { p.amount = Math.round((parseNumber(input.value) || 0) * 100) / 100; splitByHand = true; showSplit(); });
    box.type = "checkbox";
    box.checked = p.settled;
    box.setAttribute("aria-label", `${p.name} has paid you back`);
    box.addEventListener("change", () => { p.settled = box.checked; });
    return el("div", "row", box, el("span", "what", p.name, el("small", null, "tick if paid back")), input);
  }), el("div", "field", el("span", "what", "Your share"), el("span", "amt", money(sheetAmount() - splitTotal(), 2))));
}
function openSplit(open) {
  $("splitPanel").hidden = !open;
  $("keys").hidden = open;
  $("cats").hidden = open;
  $("splitOpen").setAttribute("aria-expanded", String(open));
  showSplit();
}
function readSplitNames() {
  const old = split, names = new Map();
  for (const n of $("splitNames").value.split(/[,;\n]/)) if (n.trim()) names.set(personKey(n), n.trim().slice(0, 40));
  split = [...names].map(([k, name]) => ({ name, amount: 0, settled: false, ...old.find((p) => personKey(p.name) === k) }));
  if (split.length !== old.length) splitByHand = false;
  showAmount();
}
const hasScholarship = () => state.settings.scholarship > 0 || state.settings.scholarshipOther > 0 || state.expenses.some((e) => e.pot === "scholarship");
function fillPots() {
  const { trips } = state.settings, list = [["budget", "Monthly budget"], ["trip", "Trip savings"], ...trips.map((t) => ["trip:" + t.id, t.name])];
  if (hasScholarship()) list.push(["scholarship", "Scholarship savings"], ...trips.map((t) => ["scholarship:" + t.id, `${t.name}, from scholarship`]));
  $("e-pot").replaceChildren(...list.map(([v, text]) => { const o = el("option", null, text); o.value = v; return o; }));
}
// The trip that is on at the chosen date, otherwise the savings in general. Once the trip savings are used up, the scholarship pays.
function tripPot() {
  const d = $("e-date").value, t = state.settings.trips.find((x) => x.start && d >= x.start && d <= (x.end || x.start));
  const { settings: s, expenses } = state;
  const pot = tripSummary(s, expenses).left <= 0 && hasScholarship() && scholarshipSummary(s, expenses, todayDate()).left > 0 ? "scholarship" : "trip";
  return t ? `${pot}:${t.id}` : pot;
}
function pressKey(k) {
  if (k === "back") typed = typed.slice(0, -1);
  else if (k === ".") { if (!typed.includes(".")) typed = (typed || "0") + "."; }
  else if (typed.includes(".") ? typed.split(".")[1].length < 2 : typed.length < 6) typed = typed === "0" ? k : typed + k;
  sheetMessage();
  showAmount();
}
function chooseCategory(c, setPot = true) {
  category = c;
  for (const b of $("cats").children) {
    const on = b.dataset.category === c;
    b.setAttribute("aria-checked", String(on));
    b.tabIndex = on ? 0 : -1;
  }
  if (setPot) { $("e-pot").value = c === "Trip" ? tripPot() : "budget"; sheetMessage(); }
}
function followNote() {
  if (categoryPicked) return;
  const c = guessCategory($("e-note").value, state.expenses) || CATEGORIES[0];
  if (c !== category) chooseCategory(c, !potPicked);
}
function sheetMessage(error) {
  const d = $("e-date").value, s = state.settings;
  const outside = isDate(d) && $("e-pot").value === "budget" && !months(s).includes(monthOf(d));
  $("sheetMsg").className = error ? "error" : "";
  $("sheetMsg").textContent = error || (outside ? "This date is outside your stay, so no monthly budget changes." : "");
}
function openSheet(expense) {
  editing = expense || null;
  currency = expense?.eur ? "EUR" : "AUD";
  typed = expense ? String(expense.eur || expense.amount) : "";
  split = (expense?.split || []).map((p) => ({ ...p }));
  splitByHand = split.length > 0 && split.some((p) => p.amount !== equalPart(expense.amount, split.length));
  $("splitNames").value = split.map((p) => p.name).join(", ");
  openSplit(false);
  fillPots();
  $("sheetTitle").textContent = expense ? "Edit expense" : "Add expense";
  $("sheetSave").textContent = expense ? "Save changes" : "Add expense";
  $("sheetDelete").hidden = !expense;
  $("e-date").value = expense ? expense.date : todayDate();
  $("e-note").value = expense ? expense.note : "";
  categoryPicked = potPicked = !!expense;
  chooseCategory(expense ? expense.category : CATEGORIES[0]);
  if (expense) {
    $("e-pot").value = expense.trip ? `${expense.pot}:${expense.trip}` : expense.pot;
    if (!$("e-pot").value) $("e-pot").value = expense.pot; // its trip was deleted
  }
  showAmount();
  sheetMessage();
  $("sheet").showModal();
  $("sheetSave").focus({ preventScroll: true });
}
function saveSheet(ev) {
  ev.preventDefault();
  const date = $("e-date").value, [pot, trip] = $("e-pot").value.split(":");
  if (!isDate(date)) return sheetMessage("Pick a date.");
  const amount = sheetAmount();
  if (!(amount > 0)) return sheetMessage("Enter an amount above zero.");
  if (split.some((p) => !(p.amount > 0))) return sheetMessage("Enter what each person owes.");
  if (splitTotal() > amount + 0.005) return sheetMessage("The parts add up to more than the amount.");
  const e = cleanExpense({
    id: editing ? editing.id : newId("e"),
    ts: editing ? editing.ts : Date.now(),
    date, amount, category, note: $("e-note").value.trim(), pot, trip, split,
    ...(currency === "EUR" ? { eur: Number(typed), rate: sheetRate() } : {}),
  });
  state.expenses = [...state.expenses.filter((x) => x.id !== e.id), e];
  const saved = save();
  if (months(state.settings).includes(monthOf(date))) month = monthOf(date);
  $("sheet").close();
  render();
  if (saved) toast(editing ? "Changes saved" : `Added ${money(e.amount, 2)} for ${e.category}`);
}
function deleteExpense() {
  const e = editing;
  state.expenses = state.expenses.filter((x) => x.id !== e.id);
  save();
  $("sheet").close();
  render();
  toast(`Deleted ${money(e.amount, 2)} for ${e.category}`, () => { state.expenses = [...state.expenses, e]; save(); render(); });
}

// ---------- figures form, shared by setup and the Settings tab ----------
const FIELDS = [
  ["Your stay", [["stayStart", "First day", "date"], ["stayEnd", "Last day", "date"]]],
  ["Monthly budget", [["parents", "From parents (€)", "num", "Your budget for each month"], ["rateAuto", "Live exchange rate", "switch", "Updates daily when you are online"], ["rate", "A$ for €1", "num", "Your own rate"]]],
  ["Rent", [["rentWeekly", "Rent per week (A$)", "num"], ["rentFirst", "First rent payment", "date"], ["rentFromBudget", "Rent comes out of my budget", "switch", "Off means it is paid separately"]]],
  ["Tuition", [["tuition", "Tuition fee (A$)", "num"], ["tuitionDate", "Tuition due", "date"], ["tuitionFromBudget", "Tuition comes out of my budget", "switch", "Off means it is paid separately"]]],
  ["Scholarship savings", [["scholarship", "Full amount per month (€)", "num", "Saved for trips and as a backup"], ["scholarshipFrom", "Full amount from", "date", "First month at university"], ["scholarshipTo", "Full amount until", "date", "Last month at university"], ["scholarshipOther", "Other months (€)", "num", "Per month, outside these dates"], ["scholarshipFirst", "First payment", "date"]]],
  ["Trip savings", [["tripSavings", "Saved (€)", "num", "Kept apart from the monthly budget"]]],
];
function hintFor(k, fallback) {
  const s = state.settings;
  if (k === "rentWeekly" && s.rentWeekly) return `${money(s.rentWeekly * 2)} every two weeks`;
  if (k === "rentFirst" && s.rentFirst) return `Then every second ${dateText(s.rentFirst, { weekday: "long" })}`;
  if (k === "scholarshipFirst") return `Three months in advance${s.scholarshipFirst || !s.stayStart ? "" : `. Without a date: ${dateText(firstScholarship(s), { day: "numeric", month: "long", year: "numeric" })}`}`;
  if (k === "rate" && s.rateAuto) return s.rateDate ? `European Central Bank, ${dateText(s.rateDate, { day: "numeric", month: "short" })}` : "Not updated yet";
  return fallback || "";
}
function renderForm(host) {
  const s = state.settings;
  host.replaceChildren(...FIELDS.map(([title, fields]) => el("section", null, el("h2", null, title), el("div", "group", ...fields.map(([k, label, type, hint]) => {
    const input = el("input");
    input.id = "f-" + k;
    const small = el("small", null, hintFor(k, hint));
    small.id = "h-" + k;
    input.setAttribute("aria-describedby", small.id);
    input.addEventListener("change", () => changeFigure(host, k, type, input, small, hint));
    if (type === "switch") {
      input.type = "checkbox";
      input.checked = s[k];
      return el("label", "field", el("span", "what", label, small), input);
    }
    if (type === "date") { input.type = "date"; input.value = s[k] || ""; }
    else { input.type = "text"; input.inputMode = "decimal"; input.autocomplete = "off"; input.value = s[k] ?? ""; }
    const toConfirm = CONFIRMABLE.includes(k) && s[k] != null && !s.confirmed[k];
    return el("label", "field", el("span", "what", label, toConfirm ? el("mark", null, "to confirm") : null, small), input);
  })))));
}
function changeFigure(host, k, type, input, small, hint) {
  const s = state.settings, setup = !isSetUp(s);
  const reject = (text) => { input.value = s[k] ?? ""; small.textContent = text; small.className = "error"; };
  let value;
  if (type === "switch") value = input.checked;
  else if (!input.value.trim()) value = null;
  else if (type === "date") value = input.value;
  else {
    value = parseNumber(input.value, { rate: k === "rate" });
    if (value === null || (k === "rate" && value === 0)) return reject("Enter a number, for example " + (k === "rate" ? "1.65." : "250."));
    input.value = value;
  }
  if (!setup && value === null && ["rate", "stayStart", "stayEnd"].includes(k)) return reject("This one is needed, so the old value stays.");
  const next = { ...s, [k]: value };
  if (next.stayStart && next.stayEnd && next.stayEnd < next.stayStart) return reject("The last day has to be after the first day.");
  if (next.scholarshipFrom && next.scholarshipTo && next.scholarshipTo < next.scholarshipFrom) return reject("The last month has to be after the first month.");
  s[k] = value;
  if (k === "rate" && value !== null) {
    if (s.rateAuto) toast("Live rate switched off, your own rate is used");
    s.rateAuto = false;
    $("f-rateAuto").checked = false;
  }
  if (k === "rateAuto") {
    $("h-rate").textContent = hintFor("rate", "Your own rate");
    updateRate(true);
  }
  if (CONFIRMABLE.includes(k)) s.confirmed[k] = true;
  input.closest("label").querySelector("mark")?.remove();
  small.className = "";
  small.textContent = hintFor(k, hint);
  if (host.id === "figuresForm") save();
}

// ---------- live exchange rate ----------
let rateChecked = 0;
async function updateRate(force) {
  if (preview || !state.settings.rateAuto || (!force && Date.now() - rateChecked < 36e5)) return;
  let live = null;
  try {
    const answer = await fetch(RATE_URL, { signal: AbortSignal.timeout(8000) });
    if (answer.ok) live = readRate(await answer.json());
  } catch { /* offline: the last known rate stays */ }
  const s = state.settings; // may have been replaced by a backup in the meantime
  if (!live || !s.rateAuto) return;
  rateChecked = Date.now();
  if (live.rate === s.rate && live.date === s.rateDate) return;
  applyLiveRate(s, live, todayDate());
  if (!settingUp) save();
  const input = $("f-rate");
  if (input && document.activeElement !== input) {
    input.value = s.rate;
    $("h-rate").textContent = hintFor("rate");
    $("h-rate").className = "";
    input.closest("label").querySelector("mark")?.remove();
  }
  if (!settingUp && view === "month") renderMonth();
}

// ---------- backup ----------
async function deliver(name, text, type) {
  const file = new File([text], name, { type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return true; }
    catch (e) { if (e.name === "AbortError") return false; }
  }
  const a = el("a");
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}
async function exportBackup() {
  if (preview) return toast("Backups work in the installed app, not in this preview.");
  if (!(await deliver(`finances-backup-${todayDate()}.json`, makeBackup(state), "application/json"))) return;
  state.lastBackup = todayDate();
  save(); render();
  toast("Backup file created");
}
async function exportReminders(byMail) {
  if (preview) return toast("Reminders work in the installed app, not in this preview.");
  const text = remindersFile(state.settings, todayDate());
  if (!text) return toast("There are no open payments to remind you of.");
  if (byMail || !navigator.serviceWorker?.controller) return deliver("payment-reminders.ics", text, "text/calendar");
  const file = new Response(text, { headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "no-store" } });
  await (await caches.open("payment-reminders")).put("payment-reminders.ics", file);
  location.href = "payment-reminders.ics"; // answered by sw.js
}
async function exportCsv() {
  if (preview) return toast("Exports work in the installed app, not in this preview.");
  if (!state.expenses.length) return toast("There are no expenses to export yet.");
  await deliver(`expenses-${todayDate()}.csv`, "\ufeff" + toCsv(state.expenses), "text/csv");
}
async function importFile(file) {
  const data = readBackup(await file.text());
  if (!data) return toast("That is not a backup file from this app. Nothing was changed.");
  if (isSetUp(state.settings) && !(await confirmReplace(data))) return;
  state = { ...data, lastBackup: todayDate() };
  month = null;
  if (save()) toast("Backup loaded");
  show("month");
  updateRate(true);
}
function confirmReplace(data) {
  $("confirmText").textContent = `Replace the figures and ${plural(state.expenses.length, "expense")} on this phone with the file's figures and ${plural(data.expenses.length, "expense")}?`;
  $("confirm").showModal();
  return new Promise((resolve) => {
    $("confirm").onclose = () => resolve(false);
    $("confirmNo").onclick = () => $("confirm").close();
    $("confirmYes").onclick = () => { resolve(true); $("confirm").close(); };
  });
}

// ---------- views ----------
function render() {
  const ready = isSetUp(state.settings) && !settingUp;
  $("setup").hidden = ready;
  $("app").hidden = !ready;
  if (!ready) return;
  $("setupForm").replaceChildren(); // it uses the same field ids as the Settings tab
  for (const v of ["month", "expenses", "payments", "week", "trips", "figures"]) $("v-" + v).hidden = v !== view;
  document.querySelectorAll("nav [data-view]").forEach((b) => (b.dataset.view === (view === "trips" || view === "week" ? "month" : view) ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  if (view === "month") renderMonth();
  if (view === "expenses") renderExpenses();
  if (view === "payments") renderPayments();
  if (view === "trips") renderTrips();
  if (view === "week") renderWeek();
  if (view === "figures") {
    renderForm($("figuresForm"));
    $("lastBackup").textContent = state.lastBackup ? `Last backup: ${fmtDate(state.lastBackup)}` : "No backup saved yet.";
  }
}
function show(v) { settingUp = false; view = v; render(); scrollTo(0, 0); }

let settingUp = false;
function startSetup() {
  settingUp = true;
  renderForm($("setupForm"));
  const installed = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  if (!installed && !preview && /iPhone|iPad/.test(navigator.userAgent)) {
    $("installHint").hidden = false;
    $("installHint").textContent = "First put the app on your Home Screen: tap Share in Safari (on newer iPhones it is behind the three dots), then Add to Home Screen, and open the app from there. Figures entered in Safari do not move across.";
  }
  render();
}

// ---------- start ----------
for (const c of CATEGORIES) {
  const b = el("button", null, categoryTile(c), c);
  b.type = "button";
  b.dataset.category = c;
  b.setAttribute("role", "radio");
  b.addEventListener("click", () => { categoryPicked = true; chooseCategory(c); });
  $("cats").append(b);
}
$("cats").addEventListener("keydown", (ev) => {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
  if (!step) return;
  ev.preventDefault();
  const i = (CATEGORIES.indexOf(category) + step + CATEGORIES.length) % CATEGORIES.length;
  categoryPicked = true;
  chooseCategory(CATEGORIES[i]);
  $("cats").children[i].focus();
});
for (const k of ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"]) {
  const b = el("button", null, k === "back" ? icon("delete") : k);
  b.type = "button";
  if (k === "back") b.setAttribute("aria-label", "Delete last digit");
  b.addEventListener("click", () => pressKey(k));
  $("keys").append(b);
}
$("sheet").addEventListener("keydown", (ev) => {
  if (ev.target.matches("input,select") || ev.ctrlKey || ev.metaKey) return;
  const k = ev.key === "Backspace" ? "back" : ev.key === "," ? "." : ev.key;
  if (/^(\d|\.|back)$/.test(k)) { ev.preventDefault(); pressKey(k); }
});
// Drag the sheet down by its header to close it.
let dragFrom = null;
const sheetHeader = $("sheet").querySelector("header");
sheetHeader.addEventListener("pointerdown", (ev) => {
  if (ev.target.closest("button")) return;
  dragFrom = ev.clientY;
  sheetHeader.setPointerCapture(ev.pointerId);
});
sheetHeader.addEventListener("pointermove", (ev) => { if (dragFrom !== null) $("sheet").style.translate = `0 ${Math.max(0, ev.clientY - dragFrom)}px`; });
for (const type of ["pointerup", "pointercancel"]) sheetHeader.addEventListener(type, (ev) => {
  if (dragFrom === null) return;
  const far = type === "pointerup" && ev.clientY - dragFrom > 90;
  dragFrom = null;
  $("sheet").style.translate = "";
  if (far) $("sheet").close();
});
$("sheet").addEventListener("click", (ev) => { if (ev.target === $("sheet")) $("sheet").close(); });
$("expForm").addEventListener("submit", saveSheet);
$("sheetClose").addEventListener("click", () => $("sheet").close());
$("sheetDelete").addEventListener("click", deleteExpense);
$("e-date").addEventListener("change", () => { sheetMessage(); showAmount(); });
$("e-pot").addEventListener("change", () => { potPicked = true; sheetMessage(); });
$("e-note").addEventListener("input", followNote);
$("search").addEventListener("input", renderSearch);
$("weekBack").addEventListener("click", () => { week = addDays(week, -7); renderWeek(); });
$("weekNext").addEventListener("click", () => { week = addDays(week, 7); renderWeek(); });
for (const b of $("currency").children) b.addEventListener("click", () => { currency = b.dataset.currency; sheetMessage(); showAmount(); });
$("splitOpen").addEventListener("click", () => openSplit($("splitPanel").hidden));
$("splitDone").addEventListener("click", () => openSplit(false));
$("splitNames").addEventListener("change", readSplitNames);
$("splitNames").addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); ev.target.blur(); } });
$("recordCancel").addEventListener("click", () => $("record").close());
$("openAdd").addEventListener("click", () => openSheet());
document.querySelectorAll("[data-view]").forEach((b) => b.addEventListener("click", () => show(b.dataset.view)));
addEventListener("resize", () => { if (!settingUp && view === "month" && isSetUp(state.settings)) renderMonth(); });
$("setupDone").addEventListener("click", () => {
  const s = state.settings;
  if (!isSetUp(s)) { $("setupError").textContent = "Enter your first day, your last day and the exchange rate to start."; return; }
  for (const k of NUMBERS) s[k] ??= 0;
  save();
  show("month");
});
$("exportBackup").addEventListener("click", exportBackup);
$("remind").addEventListener("click", () => exportReminders(false));
$("remindMail").addEventListener("click", () => exportReminders(true));
$("exportCsv").addEventListener("click", exportCsv);
document.querySelectorAll("[data-act=import]").forEach((b) => b.addEventListener("click", () => $("file").click()));
$("file").addEventListener("change", async () => { const f = $("file").files[0]; $("file").value = ""; if (f) await importFile(f); });
// Another tab changed the data, or the app comes back on a new day.
addEventListener("storage", (ev) => { if (ev.key === KEY && !settingUp) { load(); render(); } });
let shownDay = todayDate();
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && shownDay !== todayDate()) { shownDay = todayDate(); month = null; if (!settingUp && view !== "figures") render(); }
  if (!document.hidden) updateRate();
});

load();
if (preview && !isSetUp(state.settings)) state = { ...readBackup(JSON.stringify(preview)), lastBackup: null };
if (isSetUp(state.settings)) {
  render();
  if (new URLSearchParams(location.search).has("add")) { history.replaceState(null, "", location.pathname); openSheet(); }
} else startSetup();
updateRate();

if (!preview) {
  navigator.storage?.persist?.();
  if ("serviceWorker" in navigator) {
    caches.delete("payment-reminders").catch(() => {}); // left over from the last time reminders were added
    // Look for a new version whenever the app comes to the front, and switch to it unless something is being typed.
    const updating = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register("sw.js").then((reg) => {
      document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); });
    });
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (updating && !settingUp && !document.querySelector("dialog[open]") && !document.activeElement.matches("input,select")) location.reload();
    });
  }
}
