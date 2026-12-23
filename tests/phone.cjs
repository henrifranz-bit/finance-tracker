// Drives the app in a phone-sized browser. Run: node tests/phone.cjs [screenshot folder]
const { chromium, devices } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const root = path.join(__dirname, "../docs"), shots = process.argv[2];
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".webmanifest": "application/manifest+json", ".woff2": "font/woff2" };
const server = http.createServer((q, r) => {
  let p = decodeURIComponent(q.url.split("?")[0]); if (p.endsWith("/")) p += "index.html";
  const f = path.join(root, p); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": types[path.extname(f)] || "text/plain" }); fs.createReadStream(f).pipe(r);
});
(async () => {
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}/`;
  const browser = await chromium.launch();
  const { defaultBrowserType, ...iphone } = devices["iPhone 13"];
  const ctx = await browser.newContext({ ...iphone, locale: "de-DE", timezoneId: "Australia/Sydney", acceptDownloads: true });
  let rate = 1.8;
  await ctx.route("https://api.frankfurter.dev/**", (r) => (rate ? r.fulfill({ json: { date: "2027-03-19", base: "EUR", quote: "AUD", rate }, headers: { "access-control-allow-origin": "*" } }) : r.abort()));
  const page = await ctx.newPage(), errors = [];
  page.setDefaultTimeout(6000);
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => m.type() === "error" && !(rate === 0 && /ERR_FAILED/.test(m.text())) && errors.push(m.text()));
  await page.clock.setFixedTime(new Date("2027-03-20T09:00:00+11:00"));
  const shot = async (n) => { if (shots) { await page.waitForTimeout(800); await page.screenshot({ path: `${shots}/${n}.png` }); } };
  const text = (s) => page.locator(s).innerText();
  const fits = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "wider than the screen");
  const tab = (v) => page.click(`nav [data-view=${v}]`);

  // Setup, typed the German way
  await page.goto(url);
  assert.match(await text("#installHint"), /Home Screen/);
  await shot("setup");
  await page.click("#setupDone"); assert.match(await text("#setupError"), /first day/);
  await page.waitForFunction(() => document.querySelector("#f-rate").value === "1.8"); // the live rate fills itself in
  for (const [k, v] of Object.entries({ stayStart: "2027-02-10", stayEnd: "2027-04-30", parents: "1.500", scholarship: "500", scholarshipFrom: "2027-02-01", scholarshipTo: "2027-03-31", scholarshipOther: "100", rate: "1,8", rentWeekly: "300", rentFirst: "2027-03-02", tuition: "5.000", tuitionDate: "2027-03-15", tripSavings: "100" })) { await page.fill("#f-" + k, v); await page.locator("#f-" + k).blur(); }
  assert.equal(await page.inputValue("#f-rate"), "1.8");
  await page.click("#setupDone");
  assert.equal(await text("#left"), "A$2,700"); await fits();

  // Three expenses
  await page.click("#openAdd"); await shot("add-empty");
  await page.click("#sheetSave"); assert.match(await text("#sheetMsg"), /above zero/);
  for (const k of ["4", "2", ".", "5", "0", "9"]) await page.click(`#keys button:text-is("${k}")`);
  assert.equal(await text("#amount"), "A$42.50");
  await page.click('#cats button:text-is("Eating out")'); await shot("add");
  assert.ok(await page.evaluate(() => document.querySelector("#sheet").scrollHeight <= document.querySelector("#sheet").clientHeight), "sheet scrolls");
  await page.click("#sheetSave");
  assert.equal(await text("#left"), "A$2,658");
  const add = async (amount, cat, fill = {}) => { await page.click("#openAdd"); for (const k of amount) await page.keyboard.press(k); await page.click(`#cats button:text-is("${cat}")`); for (const [s, v] of Object.entries(fill)) await page.fill(s, v); await page.click("#sheetSave"); };
  await add("1457,5", "Shopping", { "#e-note": "Surfboard" });
  assert.equal(await text("#left"), "A$1,200");
  await add("80", "Trip"); assert.equal(await text("#left"), "A$1,200"); assert.match(await text("#tiles"), /A\$100\nleft of A\$180/);
  await add("15", "Other", { "#e-date": "2026-12-24" }); assert.equal(await text("#left"), "A$1,200");
  await page.evaluate(() => { document.querySelector("#toast").hidden = true; }); await shot("month");
  if (shots) await page.screenshot({ path: `${shots}/month-full.png`, fullPage: true });

  // Dashboard: scrub the chart, switch month and back
  assert.match(await text("#byCategory"), /Shopping[^]*Eating out/);
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.move(box.x + 60, box.y + 50); assert.match(await text("#leftSub"), /Mar: A\$2,700 left/);
  await page.mouse.move(5, 5); assert.match(await text("#leftSub"), /a day for the 12 days left/);
  const line = () => page.locator("#chart").getAttribute("class");
  assert.equal(await line(), "good"); assert.match(await text("#paceNote"), /more left/);
  await add("400", "Uni", { "#e-note": "Course book" }); assert.equal(await line(), "bad"); assert.match(await text("#paceNote"), /less left/); await shot("line-red");
  await tab("expenses"); await page.locator("#expenses .row", { hasText: "Course book" }).click(); await page.click("#sheetDelete"); await tab("month"); assert.equal(await line(), "good"); await shot("line-green");
  await page.click('#monthPick button:text-is("Feb")'); assert.equal(await line(), "good");
  await page.click('#monthPick button:text-is("Apr")'); assert.equal(await line(), ""); assert.equal(await text("#left"), "A$2,700"); await fits();
  await page.click('#semester button:has-text("Mar")'); assert.equal(await text("#left"), "A$1,200");

  // Drag the sheet closed
  await page.click("#openAdd"); await page.waitForTimeout(400);
  const head = await page.locator("#sheet header").boundingBox();
  await page.mouse.move(150, head.y + 20); await page.mouse.down(); await page.mouse.move(150, head.y + 220, { steps: 4 }); await page.mouse.up();
  assert.equal(await page.locator("#sheet[open]").count(), 0);

  // Edit, delete, undo
  await tab("expenses"); await fits(); await shot("expenses");
  await page.click('#expenses .row:has-text("Surfboard")'); await page.click('#keys [aria-label="Delete last digit"]'); await page.click('#keys [aria-label="Delete last digit"]'); await page.click("#sheetSave");
  assert.match(await text('#expenses .row:has-text("Surfboard")'), /1,457\.00/);
  await page.click('#expenses .row:has-text("Surfboard")'); await page.click("#sheetDelete");
  assert.equal(await page.locator('#expenses .row:has-text("Surfboard")').count(), 0);
  await page.click("#toast button"); assert.equal(await page.locator('#expenses .row:has-text("Surfboard")').count(), 1);

  // Payments
  await tab("payments"); await fits(); assert.match(await text("#payments"), /overdue/); await shot("payments");
  await page.locator("#payments input").first().click(); assert.equal(await page.locator("#payments .row.paid").count(), 1);

  // Figures: bad input is refused
  await tab("figures"); await fits(); await shot("figures"); if (shots) await page.screenshot({ path: `${shots}/figures-full.png`, fullPage: true });
  await page.fill("#f-rate", "abc"); await page.locator("#f-rate").blur(); assert.equal(await page.inputValue("#f-rate"), "1.8");
  await page.fill("#f-stayEnd", "2026-01-01"); await page.locator("#f-stayEnd").blur(); assert.equal(await page.inputValue("#f-stayEnd"), "2027-04-30");

  assert.match(await text("#h-scholarshipFirst"), /Without a date: 1 January 2027/);
  // Live rate: it arrives by itself, survives a failed update, and gives way to an own rate
  await page.check("#f-rateAuto"); await page.waitForFunction(() => /European Central Bank, 19 Mar/.test(document.querySelector("#h-rate").textContent));
  rate = 2; await page.reload(); await page.waitForFunction(() => document.querySelector("#ledger").textContent.includes("A$3,000"));
  rate = 0; await page.reload(); await page.waitForTimeout(300); assert.match(await text("#ledger"), /For living\s+A\$3,000/);
  await tab("figures"); await page.fill("#f-rate", "1,8"); await page.locator("#f-rate").blur();
  assert.equal(await page.isChecked("#f-rateAuto"), false); assert.equal(await text("#h-rate"), "Your own rate");
  rate = 2; await page.reload(); await page.waitForTimeout(300); assert.match(await text("#ledger"), /For living\s+A\$2,700/);

  // Reminders
  await tab("payments"); if (shots) await page.screenshot({ path: `${shots}/payments-full.png`, fullPage: true });
  await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForFunction(() => navigator.serviceWorker.controller);
  const seen = page.waitForResponse(/payment-reminders\.ics/);
  const [ics] = await Promise.all([page.waitForEvent("download"), page.click("#remind")]);
  assert.equal(ics.suggestedFilename(), "payment-reminders.ics");
  assert.equal(fs.readFileSync(await ics.path(), "utf8").match(/BEGIN:VEVENT/g).length, 3);
  const answer = await seen; assert.match(answer.headers()["content-type"], /^text\/calendar/); assert.ok(answer.fromServiceWorker());
  assert.ok(await page.isVisible("#payments")); // the app stays open behind it
  const [mail] = await Promise.all([page.waitForEvent("download"), page.click("#remindMail")]); assert.equal(fs.readFileSync(await mail.path(), "utf8"), fs.readFileSync(await ics.path(), "utf8"));
  await tab("figures");

  // Regular cost: refused without a name, then taken off the month
  const full = async (n) => { if (shots) { await page.waitForTimeout(400); await page.screenshot({ path: `${shots}/${n}.png`, fullPage: true }); } };
  await tab("payments"); await page.click("#regular .addrow"); await page.click('#record button[type=submit]'); assert.match(await text("#recordError"), /name/);
  await page.fill("#r-name", "Phone plan"); await page.fill("#r-amount", "30,00"); await shot("record"); await page.click('#record button[type=submit]');
  assert.match(await text("#regular"), /Phone plan[^]*every month[^]*A\$30\.00/); await fits();
  await tab("month"); assert.match(await text("#ledger"), /Regular costs\s+−A\$30\s+Phone plan/);
  const left = async () => Number((await text("#left")).replace(/[^\d]/g, "")), before4 = await left();

  // Split in three: only a third counts, and paying back can be undone
  await page.click("#openAdd"); await page.keyboard.type("90"); await page.click("#splitOpen");
  await page.fill("#splitNames", "Max, Lena"); await page.locator("#splitNames").blur();
  assert.match(await text("#splitRows"), /Your share\s+A\$30\.00/); await shot("split");
  await page.click("#splitDone"); assert.match(await text("#splitOpen"), /A\$30\.00/); await page.click("#sheetSave");
  assert.equal(await left(), before4 - 30); assert.match(await text("#owedHint"), /Max, Lena\s+A\$60\.00/);
  await tab("expenses"); await page.locator("#owed .row", { hasText: "Max" }).click(); assert.doesNotMatch(await text("#owed"), /Max/);
  await page.click("#toast button"); assert.match(await text("#owed"), /Max/); await full("expenses-owed"); await fits();
  await page.locator("#expenses .row", { hasText: "share of A$90.00" }).click(); await page.keyboard.press("Backspace"); await page.keyboard.press("Backspace"); await page.keyboard.type("60"); await page.click("#sheetSave");
  assert.match(await text("#owed"), /A\$20\.00/);

  // Trip with its own budget, paid in euros
  await tab("month"); await page.locator("#tiles button", { hasText: "Trip savings" }).click(); await page.click("#trips .addrow");
  await page.fill("#r-name", "Melbourne"); await page.fill("#r-budget", "80"); await page.fill("#r-start", "2027-03-18"); await page.fill("#r-end", "2027-03-21"); await page.click('#record button[type=submit]');
  await page.click("#openAdd"); await page.click('#currency [data-currency="EUR"]'); await page.keyboard.type("50"); await page.click('#cats button:text-is("Trip")');
  assert.match(await text("#converted"), /A\$90\.00 at A\$1\.8/); assert.equal(await page.locator("#e-pot option:checked").innerText(), "Melbourne"); await shot("euro");
  await page.click("#sheetSave"); assert.match(await text("#trips"), /Melbourne\s+A\$90 of A\$80[^]*A\$10 over/); await full("trips"); await fits();
  await page.locator("#otherTrips .row", { hasText: "€50.00" }).click(); assert.equal(await text("#amount"), "€50"); await page.click("#sheetClose");
  await add("20", "Trip");
  // The trip savings are used up, so the next trip expense comes from the scholarship
  await page.click("#openAdd"); await page.keyboard.type("25"); await page.click('#cats button:text-is("Trip")');
  assert.equal(await page.locator("#e-pot option:checked").innerText(), "Melbourne, from scholarship"); await page.click("#sheetSave");
  assert.match(await text("#scholarshipTotals"), /Saved so far\s+A\$1,980[^]*1 April\s+A\$540\s+€300 for April to June[^]*−A\$25[^]*Left\s+A\$1,955/); await full("savings");
  await page.locator("#otherTrips .row", { hasText: "from scholarship" }).click(); assert.equal(await page.locator("#e-pot option:checked").innerText(), "Melbourne, from scholarship"); await page.click("#sheetDelete");
  await tab("month"); assert.match(await text("#tiles"), /Scholarship savings\s+A\$1,980/); assert.match(await text("#tiles"), /Semester forecast/); await full("month-new"); await fits();
  await tab("figures");

  // The note picks the category, unless one was tapped, and a correction is remembered
  const chosen = () => page.locator("#cats [aria-checked=true]").innerText();
  await page.click("#openAdd"); await page.keyboard.type("12"); await page.fill("#e-note", "Opal"); assert.equal(await chosen(), "Transport");
  await page.click('#cats button:text-is("Uni")'); await page.fill("#e-note", "Opal card"); assert.equal(await chosen(), "Uni"); await page.click("#sheetSave");
  await page.click("#openAdd"); await page.fill("#e-note", "opal card"); assert.equal(await chosen(), "Uni"); await page.click("#sheetClose");

  // Search
  await tab("expenses"); await page.fill("#search", "opal"); assert.match(await text("#found"), /1 found\s+A\$12\.00/); await shot("search");
  await page.locator("#found .row").click(); await page.click("#sheetDelete"); assert.match(await text("#found"), /Nothing found/); await page.click("#toast button"); assert.match(await text("#found"), /1 found/);
  await page.fill("#search", ""); assert.ok(await page.isVisible("#allExpenses")); await fits();

  // Weekly review
  await tab("month"); await page.locator("#tiles button", { hasText: "This week" }).click();
  assert.match(await text("#weekDates"), /15 March to 21 March/); assert.ok(await page.isDisabled("#weekNext")); await full("week"); await fits();
  await page.click("#weekBack"); assert.equal(await text("#weekTitle"), "Last week"); assert.match(await text("#weekCategories"), /No expenses/); await page.click("#weekNext");

  // Over budget: the scholarship savings step in only when asked, and can be put back
  await tab("month"); assert.ok(await page.isHidden("#coverHint"));
  await add("2000", "Uni", { "#e-note": "Laptop" }); assert.match(await text("#leftLabel"), /Over budget/); assert.match(await text("#coverHint"), /March is A\$[\d.]+ over budget/); await shot("cover");
  await page.click("#coverHint button"); assert.equal(await text("#left"), "A$0"); assert.match(await text("#coverHint"), /went into the March budget/); assert.match(await text("#ledger"), /From scholarship savings/); await shot("covered"); await fits();
  await page.click("#coverHint button"); assert.match(await text("#leftLabel"), /Over budget/); await page.click("#toast button"); assert.equal(await text("#left"), "A$0");
  await tab("expenses"); await page.locator("#expenses .row", { hasText: "Laptop" }).click(); await page.click("#sheetDelete"); await tab("month"); assert.ok(await page.isHidden("#coverHint")); assert.match(await text("#tiles"), /Scholarship savings\s+A\$1,980/);

  // Backup reminder: appears after two weeks, can wait three days, goes away after a backup
  const jump = async (d) => { await page.clock.setFixedTime(new Date(d + "T09:00:00+10:00")); await page.reload(); await page.locator("#hero").waitFor(); };
  await jump("2027-04-02"); assert.ok(await page.isHidden("#backupHint"));
  await jump("2027-04-06"); assert.match(await text("#backupHint"), /no backup/); await shot("backup"); await page.click('#backupHint button:text-is("In 3 days")'); assert.ok(await page.isHidden("#backupHint"));
  await jump("2027-04-08"); assert.ok(await page.isHidden("#backupHint"));
  await jump("2027-04-09"); assert.ok(await page.isVisible("#backupHint"));
  await Promise.all([page.waitForEvent("download"), page.click('#backupHint button:text-is("Save a backup file")')]); await page.locator("#backupHint").waitFor({ state: "hidden" });
  await page.clock.setFixedTime(new Date("2027-03-20T09:00:00+11:00")); await page.reload();
  await tab("figures");

  // Backup, then restore on a second "phone"
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#exportBackup")]);
  const backup = await dl.path();
  const ctx2 = await browser.newContext(iphone), p2 = await ctx2.newPage();
  await p2.clock.setFixedTime(new Date("2027-03-20T09:00:00+11:00"));
  await p2.goto(url); await p2.setInputFiles("#file", { name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await p2.locator("#toast").getByText("Nothing was changed").waitFor();
  await p2.setInputFiles("#file", backup); await p2.locator("#app").waitFor();
  const saved = (p) => p.evaluate(() => { const d = JSON.parse(localStorage["sydney-finance-tracker.v1"]); return [d.settings, d.expenses]; });
  assert.deepStrictEqual(await saved(p2), await saved(page));
  await p2.setInputFiles("#file", backup); await p2.click("#confirmNo"); assert.deepStrictEqual(await saved(p2), await saved(page));

  // Spending pattern: proposed after four weeks, changes the line only when accepted, can be undone and set back
  const diary = JSON.parse(fs.readFileSync(backup, "utf8")), load = async (list) => { await p2.setInputFiles("#file", { name: "d.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify({ ...diary, settings: { ...diary.settings, stayStart: "2027-02-01", regular: [], cover: {}, plan: null, planAsked: 0 }, expenses: list })) }); await p2.click("#confirmYes"); await p2.locator("#hero").waitFor(); };
  const days = (amount) => Array.from({ length: 47 }, (_, i) => ({ id: "d" + i, date: new Date(Date.UTC(2027, 1, 1 + i)).toISOString().slice(0, 10), amount: amount(i % 7) + ((i * 7) % 5), category: "Groceries", note: "", pot: "budget", ts: i }));
  const planned = () => p2.locator("#chart .pace").getAttribute("d"), fits2 = async () => assert.ok(await p2.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await load(days((d) => (d > 4 ? 140 : 50))); const evenLine = await planned();
  assert.match(await p2.innerText("#planHint"), /In 28 days you spent about A\$14\d a day on Saturdays and Sundays and A\$5\d on other days/); await fits2();
  const shot2 = async (n) => { if (shots) { await p2.waitForTimeout(400); await p2.screenshot({ path: `${shots}/${n}.png` }); } };
  await shot2("plan-ask"); await p2.click("#planHint button >> nth=0"); const newLine = await planned(); assert.notEqual(newLine, evenLine); assert.ok(await p2.isHidden("#planHint")); await shot2("plan-new");
  await p2.click("#toast button"); assert.equal(await planned(), evenLine); await p2.click("#planHint button >> nth=1"); assert.ok(await p2.isHidden("#planHint")); assert.equal(await planned(), evenLine);
  await p2.locator("#tiles button", { hasText: "This week" }).click(); await p2.click("#patternButton"); assert.match(await p2.innerText("#patternText"), /follows your pattern/); await fits2(); if (shots) await p2.screenshot({ path: `${shots}/pattern.png`, fullPage: true });
  await p2.click("nav [data-view=month]"); assert.equal(await planned(), newLine); await p2.reload(); await p2.locator("#hero").waitFor(); assert.equal(await planned(), newLine);
  await p2.locator("#tiles button", { hasText: "This week" }).click(); assert.equal(await p2.innerText("#patternButton"), "Back to an even line"); await p2.click("#patternButton"); assert.match(await p2.innerText("#patternText"), /line is even/);
  await load(days(() => 50)); assert.match(await p2.innerText("#planHint"), /no clear spending pattern/); await p2.click("#planHint button"); assert.ok(await p2.isHidden("#planHint"));

  // Offline: server really gone
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  server.closeAllConnections(); await new Promise((r) => server.close(r));
  const before = await saved(page);
  await page.goto(url + "?add"); await page.locator("#sheet[open]").waitFor(); await page.click("#sheetClose");
  await add("5", "Groceries"); await page.reload(); await tab("expenses");
  assert.match(await text("#expenses"), /5\.00/); assert.notDeepStrictEqual(await saved(page), before);

  // Over budget, small phone, dark
  await add("4000", "Uni"); await tab("month"); assert.match(await text("#leftLabel"), /Over budget/); assert.equal(await line(), "bad");
  await page.emulateMedia({ colorScheme: "dark" }); await page.setViewportSize({ width: 320, height: 568 }); await fits(); await shot("dark-over-small"); if (shots) await page.screenshot({ path: `${shots}/dark-full.png`, fullPage: true });
  await page.click("#openAdd"); await shot("dark-add-small"); 
  assert.deepEqual(errors, []);
  await browser.close(); console.log("phone run passed");
})().catch((e) => { console.error(e); process.exit(1); });
