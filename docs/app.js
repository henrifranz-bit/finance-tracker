import {
  CATEGORIES, NUMBERS, CONFIRMABLE, emptySettings, isDate, daysBetween, monthOf, daysIn, localToday,
  isSetUp, months, monthSummary, tripSummary, payments, parseNumber, cleanSettings, cleanExpense,
  makeBackup, readBackup, toCsv,
} from "./logic.js";

const KEY = "sydney-finance-tracker.v1";
const BACKUP_EVERY_DAYS = 14;
const $ = (id) => document.getElementById(id);
const preview = !!window.TRACKER_PREVIEW;

let state = { settings: emptySettings(), expenses: [], lastBackup: null };
let view = "month";
let month = null;

// ---------- small helpers ----------
function el(tag, cls, ...kids) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...kids.filter((k) => k != null));
  return e;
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

// ---------- month view ----------
function ledgerRow(label, value, hint, cls) {
  return el("div", cls, el("dt", null, label), el("dd", null, value), hint ? el("small", null, hint) : null);
}

function renderMonth() {
  const s = state.settings, all = months(s), today = localToday(), current = monthOf(today);
  if (!all.includes(month)) month = all.includes(current) ? current : current > all.at(-1) ? all.at(-1) : all[0];
  const c = monthSummary(s, state.expenses, month), i = all.indexOf(month), days = daysIn(month);
  $("monthLabel").textContent = fmtMonth(month);
  $("prevM").disabled = i === 0;
  $("nextM").disabled = i === all.length - 1;

  const over = c.left < 0, isNow = month === current, daysLeft = days - Number(today.slice(8)) + 1;
  $("harbour").classList.toggle("over", over);
  $("leftLabel").textContent = over ? "Over budget by" : month < current ? "Left over" : "Left to spend";
  $("left").textContent = money(Math.abs(c.left));
  $("leftSub").textContent = over ? `Spent ${money(c.spent)} of ${money(Math.max(0, c.free))}`
    : isNow ? `${money(c.left / daysLeft)} a day for the ${plural(daysLeft, "day")} left`
    : month > current ? `About ${money(c.left / days)} a day or ${money((c.left * 7) / days)} a week`
    : "This month is over";
  const share = c.free > 0 ? Math.max(0, Math.min(1, c.left / c.free)) : 0;
  $("water").style.height = share * 82 + (share > 0 ? 5 : 0) + "%";
  $("water").hidden = share === 0;
  $("pace").hidden = !isNow || c.free <= 0;
  $("pace").style.bottom = (daysLeft / days) * 82 + 5 + "%";

  const rentHint = `${plural(c.rentCount, "payment")} of ${money(s.rentWeekly * 2)}`;
  const rows = [ledgerRow("Income", money(c.income), `${euro(s.parents)} from parents and ${euro(s.scholarship)} scholarship, at ${s.rate}`)];
  if (s.rentFromBudget) rows.push(ledgerRow("Rent", money(-c.rent), rentHint));
  if (s.tuitionFromBudget && c.tuition) rows.push(ledgerRow("Tuition", money(-c.tuition), "Due " + fmtDate(s.tuitionDate)));
  rows.push(ledgerRow("Spent so far", money(-c.spent)), ledgerRow("Left to spend", money(c.left), null, "sum"));
  if (!s.rentFromBudget && c.rent) rows.push(ledgerRow("Rent, paid separately", money(c.rent), rentHint));
  if (!s.tuitionFromBudget && c.tuition) rows.push(ledgerRow("Tuition, paid separately", money(c.tuition), "Due " + fmtDate(s.tuitionDate)));
  $("ledger").replaceChildren(...rows);

  const next = payments(s).find((p) => !p.paid);
  $("nextPay").hidden = !next;
  if (next) $("nextPay").replaceChildren(el("h2", null, "Next payment"), paymentRow(next, today));

  const t = tripSummary(s, state.expenses);
  $("trip").replaceChildren(ledgerRow("Saved", money(t.total), `${euro(s.tripSavings)} at ${s.rate}`), ledgerRow("Used for trips", money(-t.used)), ledgerRow("Left for trips", money(t.left), null, "sum"));

  $("plan").replaceChildren(...all.map((m) => {
    const k = monthSummary(s, state.expenses, m);
    const notes = [];
    if (k.rentCount) notes.push(plural(k.rentCount, "rent payment"));
    if (k.tuition) notes.push("tuition due");
    const b = el("button", "row", el("span", "what", fmtMonth(m), notes.length ? el("small", null, notes.join(", ")) : null), el("span", "amt" + (k.free < 0 ? " neg" : ""), money(k.free)));
    b.type = "button";
    b.setAttribute("aria-current", String(m === month));
    b.addEventListener("click", () => { month = m; renderMonth(); scrollTo({ top: 0, behavior: "smooth" }); });
    return b;
  }));

  const since = state.lastBackup || state.expenses.reduce((a, e) => (!a || e.ts < a ? e.ts : a), 0);
  const age = since ? daysBetween(typeof since === "string" ? since : localToday(new Date(since)), today) : 0;
  const due = !preview && state.expenses.length > 0 && age >= BACKUP_EVERY_DAYS;
  $("backupHint").hidden = !due;
  if (due) {
    const b = el("button", "link", "Save a backup file");
    b.type = "button";
    b.addEventListener("click", exportBackup);
    $("backupHint").replaceChildren(state.lastBackup ? `Your last backup is ${plural(age, "day")} old.` : "You have no backup of your expenses yet.", el("br"), b);
  }
}

// ---------- payments ----------
function paymentRow(p, today) {
  const n = daysBetween(today, p.date);
  const [cls, when] = p.paid ? ["", "paid"] : n < 0 ? ["late", `${plural(-n, "day")} overdue`] : n === 0 ? ["soon", "due today"] : [n <= 7 ? "soon" : "", `in ${plural(n, "day")}`];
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
  return el("label", "row" + (p.paid ? " paid" : ""), box, el("span", "what", el("span", null, p.label), el("small", cls, `${fmtDate(p.date)}, ${when}`)), el("span", "amt", money(p.amount)));
}
function renderPayments() {
  const all = payments(state.settings), today = localToday(), open = all.filter((p) => !p.paid), paid = all.filter((p) => p.paid);
  $("paySub").textContent = !all.length ? "Enter your rent and tuition under Figures to see what is due."
    : open.length ? `Tick a payment once it has left the account. ${money(open.reduce((a, p) => a + p.amount, 0))} still to pay.` : "Everything is paid.";
  $("payments").replaceChildren(...open.map((p) => paymentRow(p, today)), ...(paid.length ? [el("div", "group", el("h2", null, "Paid"))] : []), ...paid.map((p) => paymentRow(p, today)));
}

// ---------- expenses ----------
function renderExpenses() {
  const s = state.settings, stay = months(s), groups = new Map();
  const sorted = [...state.expenses].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.ts - a.ts));
  for (const e of sorted) groups.set(monthOf(e.date), [...(groups.get(monthOf(e.date)) || []), e]);
  const out = [];
  for (const [m, list] of groups) {
    out.push(el("div", "group", el("h2", null, fmtMonth(m)), el("span", null, money(list.reduce((a, e) => a + e.amount, 0), 2))));
    if (!stay.includes(m) && list.some((e) => e.pot === "budget")) out.push(el("p", "muted", "Outside your stay, so not counted in any monthly budget."));
    for (const e of list) {
      const b = el("button", "row", el("span", "what", e.note || e.category, el("small", null, [fmtDate(e.date), e.note && e.category, e.pot === "trip" && "from trip savings"].filter(Boolean).join(", "))), el("span", "amt", money(e.amount, 2)));
      b.type = "button";
      b.setAttribute("aria-label", `Edit ${e.note || e.category}, ${money(e.amount, 2)}, ${fmtDate(e.date)}`);
      b.addEventListener("click", () => openSheet(e));
      out.push(b);
    }
  }
  if (!out.length) out.push(el("p", "empty", "Nothing logged yet. Tap the plus button to add your first expense."));
  $("expenses").replaceChildren(...out);
}

// ---------- add and edit sheet ----------
let editing = null, typed = "", category = CATEGORIES[0];

function showAmount() {
  $("amount").textContent = "A$" + (typed || "0");
  $("amount").classList.toggle("zero", !Number(typed));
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
    const on = b.textContent === c;
    b.setAttribute("aria-checked", String(on));
    b.tabIndex = on ? 0 : -1;
  }
  if (setPot) { $("e-pot").value = c === "Trip" ? "trip" : "budget"; sheetMessage(); }
}
function sheetMessage(error) {
  const d = $("e-date").value, s = state.settings;
  const outside = isDate(d) && $("e-pot").value === "budget" && !months(s).includes(monthOf(d));
  $("sheetMsg").className = error ? "error" : "";
  $("sheetMsg").textContent = error || (outside ? "This date is outside your stay, so no monthly budget changes." : "");
}
function openSheet(expense) {
  editing = expense || null;
  typed = expense ? String(expense.amount) : "";
  $("sheetTitle").textContent = expense ? "Edit expense" : "Add expense";
  $("sheetSave").textContent = expense ? "Save changes" : "Add expense";
  $("sheetDelete").hidden = !expense;
  $("e-date").value = expense ? expense.date : localToday();
  $("e-note").value = expense ? expense.note : "";
  chooseCategory(expense ? expense.category : CATEGORIES[0]);
  if (expense) $("e-pot").value = expense.pot;
  showAmount();
  sheetMessage();
  $("sheet").showModal();
  $("sheetSave").focus({ preventScroll: true });
}
function saveSheet(ev) {
  ev.preventDefault();
  const amount = Number(typed), date = $("e-date").value;
  if (!(amount > 0)) return sheetMessage("Enter an amount above zero.");
  if (!isDate(date)) return sheetMessage("Pick a date.");
  const e = cleanExpense({
    id: editing ? editing.id : "e" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    ts: editing ? editing.ts : Date.now(),
    date, amount, category, note: $("e-note").value.trim(), pot: $("e-pot").value,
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

// ---------- figures form, shared by setup and the Figures tab ----------
const FIELDS = [
  ["Your stay", [["stayStart", "First day", "date"], ["stayEnd", "Last day", "date"]]],
  ["Monthly income", [["parents", "Budget from parents (€)", "num", "For living costs"], ["scholarship", "Scholarship (€)", "num"], ["rate", "Exchange rate, A$ for €1", "num", "Applies to every month"]]],
  ["Rent", [["rentWeekly", "Rent per week (A$)", "num"], ["rentFirst", "First rent payment", "date"], ["rentFromBudget", "Rent comes out of my monthly budget", "switch", "Leave this off if it is paid separately. It still shows under Payments."]]],
  ["Tuition", [["tuition", "Tuition fee (A$)", "num"], ["tuitionDate", "Tuition due", "date"], ["tuitionFromBudget", "Tuition comes out of my monthly budget", "switch", "Leave this off if it is paid separately. It still shows under Payments."]]],
  ["Trip savings", [["tripSavings", "Savings for trips (€)", "num", "Kept apart from the monthly budget"]]],
];
function hintFor(k, fallback) {
  const s = state.settings;
  if (k === "rentWeekly" && s.rentWeekly) return `${money(s.rentWeekly * 2)} every two weeks`;
  if (k === "rentFirst" && s.rentFirst) return `Then every second ${dateText(s.rentFirst, { weekday: "long" })}`;
  return fallback || "";
}
function renderForm(host) {
  const s = state.settings;
  host.replaceChildren(...FIELDS.map(([title, fields]) => el("section", null, el("h2", null, title), el("div", "fields", ...fields.map(([k, label, type, hint]) => {
    const input = el("input");
    input.id = "f-" + k;
    const small = el("small", null, hintFor(k, hint));
    small.id = "h-" + k;
    input.setAttribute("aria-describedby", small.id);
    input.addEventListener("change", () => changeFigure(host, k, type, input, small, hint));
    if (type === "switch") {
      input.type = "checkbox";
      input.checked = s[k];
      return el("label", "switch", input, el("span", null, label, small));
    }
    if (type === "date") { input.type = "date"; input.value = s[k] || ""; }
    else { input.type = "text"; input.inputMode = "decimal"; input.autocomplete = "off"; input.value = s[k] ?? ""; }
    const toConfirm = CONFIRMABLE.includes(k) && s[k] != null && !s.confirmed[k];
    return el("label", null, label, toConfirm ? el("mark", null, "to confirm") : null, input, small);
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
  s[k] = value;
  if (CONFIRMABLE.includes(k)) s.confirmed[k] = true;
  input.parentElement.querySelector("mark")?.remove();
  small.className = "";
  small.textContent = hintFor(k, hint);
  if (host.id === "figuresForm") save();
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
  if (!(await deliver(`finances-backup-${localToday()}.json`, makeBackup(state), "application/json"))) return;
  state.lastBackup = localToday();
  save(); render();
  toast("Backup file created");
}
async function exportCsv() {
  if (preview) return toast("Exports work in the installed app, not in this preview.");
  if (!state.expenses.length) return toast("There are no expenses to export yet.");
  await deliver(`expenses-${localToday()}.csv`, "\ufeff" + toCsv(state.expenses), "text/csv");
}
async function importFile(file) {
  const data = readBackup(await file.text());
  if (!data) return toast("That is not a backup file from this app. Nothing was changed.");
  if (isSetUp(state.settings) && !(await confirmReplace(data))) return;
  state = { ...data, lastBackup: localToday() };
  month = null;
  if (save()) toast("Backup loaded");
  show("month");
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
  $("setupForm").replaceChildren(); // it uses the same field ids as the Figures tab
  for (const v of ["month", "expenses", "payments", "figures"]) $("v-" + v).hidden = v !== view;
  document.querySelectorAll("nav [data-view]").forEach((b) => (b.dataset.view === view ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
  if (view === "month") renderMonth();
  if (view === "expenses") renderExpenses();
  if (view === "payments") renderPayments();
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
  const b = el("button", null, c);
  b.type = "button";
  b.setAttribute("role", "radio");
  b.addEventListener("click", () => chooseCategory(c));
  $("cats").append(b);
}
$("cats").addEventListener("keydown", (ev) => {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key];
  if (!step) return;
  ev.preventDefault();
  const i = (CATEGORIES.indexOf(category) + step + CATEGORIES.length) % CATEGORIES.length;
  chooseCategory(CATEGORIES[i]);
  $("cats").children[i].focus();
});
for (const k of ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"]) {
  const b = el("button", null, k === "back" ? "⌫" : k);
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
$("sheet").addEventListener("click", (ev) => { if (ev.target === $("sheet")) $("sheet").close(); });
$("expForm").addEventListener("submit", saveSheet);
$("sheetClose").addEventListener("click", () => $("sheet").close());
$("sheetDelete").addEventListener("click", deleteExpense);
$("e-date").addEventListener("change", () => sheetMessage());
$("e-pot").addEventListener("change", () => sheetMessage());
$("openAdd").addEventListener("click", () => openSheet());
document.querySelectorAll("nav [data-view]").forEach((b) => b.addEventListener("click", () => show(b.dataset.view)));
$("prevM").addEventListener("click", () => { const a = months(state.settings); month = a[a.indexOf(month) - 1]; renderMonth(); });
$("nextM").addEventListener("click", () => { const a = months(state.settings); month = a[a.indexOf(month) + 1]; renderMonth(); });
$("setupDone").addEventListener("click", () => {
  const s = state.settings;
  if (!isSetUp(s)) { $("setupError").textContent = "Enter your first day, your last day and the exchange rate to start."; return; }
  for (const k of NUMBERS) s[k] ??= 0;
  save();
  show("month");
});
$("exportBackup").addEventListener("click", exportBackup);
$("exportCsv").addEventListener("click", exportCsv);
document.querySelectorAll("[data-act=import]").forEach((b) => b.addEventListener("click", () => $("file").click()));
$("file").addEventListener("change", async () => { const f = $("file").files[0]; $("file").value = ""; if (f) await importFile(f); });
// Another tab changed the data, or the app comes back on a new day.
addEventListener("storage", (ev) => { if (ev.key === KEY && !settingUp) { load(); render(); } });
let shownDay = localToday();
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && shownDay !== localToday()) { shownDay = localToday(); month = null; if (!settingUp && view !== "figures") render(); }
});

load();
if (preview && !isSetUp(state.settings)) state = { ...readBackup(JSON.stringify(window.TRACKER_PREVIEW)), lastBackup: null };
if (isSetUp(state.settings)) {
  render();
  if (new URLSearchParams(location.search).has("add")) { history.replaceState(null, "", location.pathname); openSheet(); }
} else startSetup();

if (!preview) {
  navigator.storage?.persist?.();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
}
