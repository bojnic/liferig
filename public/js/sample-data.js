/* ============================================================
   Test data: a made-up person's life, for trying the app out
   - Settings > Backup & restore > Load test data puts it in the app
   - scripts/make-sample-data.mjs writes the same data to a file
   - Dates count from today, so it never feels old
   Everyone and everything in here is invented. Never put real data in this file.
   ============================================================ */
(function (root) {
  "use strict";
  function makeSample(now = new Date()) {
    const p2 = (n) => String(n).padStart(2, "0");
    const isoOf = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    const dayAt = (off) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + off);
    const day = (off) => isoOf(dayAt(off)); // -3 = three days ago
    const stamp = (off, h = 21, m = 10) => { const d = dayAt(off); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime(); };
    // The same day of the month, some months away (the 31st becomes the 30th or 28th)
    const months = (iso, k) => {
      const [y, m, d] = iso.split("-").map(Number);
      return isoOf(new Date(y, m - 1 + k, Math.min(d, new Date(y, m + k, 0).getDate())));
    };
    const HISTORY = 125; // days of transactions

    // ---------- money ----------
    const accounts = [
      { id: "acc_main", name: "Everyday Chequing", savings: false, start: { date: day(-HISTORY), amount: 1204.18 } },
      { id: "acc_rain", name: "Rainy Day Fund", savings: true, start: { date: day(-HISTORY), amount: 640 }, check: { date: day(-1), bank: 1200, ok: false } },
      { id: "acc_card", name: "Regret Visa", savings: false, start: { date: day(-HISTORY), amount: -312.4 } },
      { id: "acc_sock", name: "Sock Drawer", savings: false }
    ];
    const transactions = [];
    const add = (off, description, amount, category, more = {}) => {
      if (off > 0 || off < -HISTORY) return null;
      const t = { id: "tx_" + (transactions.length + 1), date: day(off), description, amount, type: "expense", category, notes: "", source: "manual", batchId: null, dir: null, account: "acc_main", toAccount: "", createdAt: stamp(off, 12, transactions.length % 60), ...more };
      transactions.push(t);
      return t;
    };
    const offOf = (iso) => Math.round((new Date(iso + "T12:00:00") - new Date(day(0) + "T12:00:00")) / 86400000);
    const income = (off, name, amount, category, more = {}) => add(off, name, amount, category, { type: "income", ...more });

    // Regular things
    for (let k = 0; k < 9; k++) income(-6 - k * 14, "Llama Farm Payroll", 1840, "income");
    for (let k = 0; k <= 4; k++) add(offOf(months(day(0).slice(0, 8) + "01", -k)), "Rent (haunted basement)", 1150, "housing");
    const every = (step, from, category, list, account) => { for (let off = -from, i = 0; off >= -HISTORY; off -= step, i++) { const [n, a, notes] = list[i % list.length]; add(off, n, a, category, { notes: notes || "", account: account || "acc_main" }); } };
    every(6, 1, "groceries", [["Groceries", 71.36], ["Emergency cheese", 18.99, "It was an emergency."], ["Groceries, but hungry", 124.07, "Never again."], ["Forty lemons", 22.4, "They were on sale."], ["Groceries", 66.12]]);
    every(5, 2, "dining", [["Suspiciously cheap sushi", 14.25], ["Burrito the size of a baby", 16.8], ["Coffee", 5.75], ["Second coffee", 5.75, "The first one was a warm-up."], ["Pizza for one (large)", 27.5]], "acc_card");
    every(9, 3, "transport", [["Bus pass top-up", 25], ["Taxi, because goose", 19.4, "It was blocking the path."], ["Bike repair", 38]]);
    every(19, 7, "shopping", [["Third identical black hoodie", 54.99], ["Lava lamp", 32.5], ["Very small cowboy hat", 12, "For Biscuit."]], "acc_card");
    every(23, 10, "health", [["Pharmacy", 17.85], ["Dentist (did not floss)", 90]]);
    every(17, 4, "entertainment", [["Mini golf", 21], ["Escape room", 34, "We did not escape."], ["Ukulele", 79.99, "Sorry to the neighbours."]], "acc_card");
    every(41, 12, "other", [["Goose bribery (bread)", 6.5], ["Fine for feeding goose", 40]]);
    every(28, 9, "debt", [["Puppetry degree loan payment", 120]]);

    // One-offs that show every category, type and shape of row
    add(0, "Celebratory bagel", 4.25, "dining", { notes: "Celebrating the bagel." });
    add(-14, "Mystery charge", 3.33, "uncategorized", { account: "" });
    add(-20, "Cat dental insurance top-up", 28, "insurance");
    add(-33, "A single, extremely long transaction description to see how it wraps", 1234.56, "shopping", { account: "acc_card", notes: "This note is also long, because somebody has to test these things and today that somebody is you." });
    add(-45, "Jar marked SAVINGS", 9, "savings", { account: "acc_sock" });
    income(-8, "Sold the first ukulele", 60, "otherincome");
    income(-26, "Work paid me back for llama treats", 43.2, "reimbursement");
    income(-52, "Birthday money from Grandma", 50, "otherincome", { account: "acc_sock" });

    // Transfers: done, missing an account, and ones "Transfers to check" should notice
    const transfer = (off, amount, from, to, more = {}) => add(off, "Transfer", amount, "transfer", { type: "transfer", account: from, toAccount: to, ...more });
    [5, 35, 65, 95].forEach((o) => transfer(-o, 150, "acc_main", "acc_rain"));
    transfer(-18, 40, "acc_rain", "acc_main", { notes: "It rained." });
    [16, 47, 78].forEach((o) => transfer(-o, 260, "acc_main", "acc_card"));
    transfer(-11, 25, "acc_main", "");
    add(-13, "Transfer to Regret Visa", 75, "uncategorized");
    income(-12, "Transfer from Everyday Chequing", 75, "otherincome", { account: "acc_card" });
    add(-22, "E-transfer to Definitely Not A Llama", 30, "other");

    // A bank file that was imported
    const batch = { id: "imp_sample", fileName: "bank-of-geese.csv", importedAt: stamp(-15, 9, 30), imported: 4, duplicates: 1, invalid: 0, undone: false, links: [] };
    [["HONK MART #0042", 31.18, "groceries"], ["POS PURCHASE HAT EMPORIUM", 48, "shopping"], ["LATE FEE LIBRARY", 2.75, "other"], ["DISCO BOWLING LTD", 26.5, "entertainment"]]
      .forEach(([n, a, c], i) => add(-15 - i, n, a, c, { source: "csv", batchId: batch.id, dir: "out" }));

    // Bills: one of each status
    const bill = (id, name, amount, freq, next, category, more = {}) => ({ id: "bill_" + id, name, match: "", amount, freq, next, category, paused: false, ...more });
    const bills = [
      bill("phone", "Moose Mobile", 45, "monthly", months(day(-4), -4), "utilities"), // paid
      bill("web", "Dial-Up Deluxe Internet", 64, "monthly", months(day(-9), -4), "utilities"), // charged a different amount
      bill("tv", "Streamflix", 16.99, "monthly", months(day(-2), -4), "subscriptions"), // due now
      bill("gym", "Gym I Do Not Attend", 39, "monthly", months(day(-8), -4), "health"), // not seen yet
      bill("cat", "Cat Snack Box", 12, "weekly", day(-3 - 7 * 15), "subscriptions"), // paid, weekly
      bill("ins", "Lava Lamp Insurance", 54, "quarterly", day(12), "insurance"), // upcoming
      bill("dom", "biscuit-the-cat website", 19, "yearly", day(47), "subscriptions"), // upcoming, yearly
      bill("uke", "Ukulele Lessons", 80, "biweekly", day(-20), "entertainment", { paused: true })
    ];
    for (let k = 0; k <= 4; k++) {
      const at = (off, back) => offOf(months(day(off), -back));
      add(at(-4, k), "Moose Mobile", 45, "utilities");
      add(at(-9, k), "Dial-Up Deluxe Internet", k ? 64 : 71.5, "utilities", k ? {} : { notes: "The price of dial-up is rising." });
      if (k) { add(at(-2, k), "Streamflix", 16.99, "subscriptions"); add(at(-8, k), "Gym I Do Not Attend", 39, "health"); }
    }
    for (let k = 0; k < 16; k++) add(-3 - 7 * k, "Cat Snack Box", 12, "subscriptions");

    // Debts: one of each kind of deadline, payment rhythm, and a track-only one
    const debt = (id, name, balance, apr, min, freq, next, more = {}) => ({ id: "debt_" + id, name, balance, apr, min, freq, next, due: "", miss: "deferred", after: 0, held: 0, track: false, ...more });
    const debts = [
      debt("visa", "Regret Visa", 1240.55, 20.99, 55, "monthly", day(9)),
      debt("loan", "Puppetry degree loan", 8350, 5.4, 60, "biweekly", day(5)),
      debt("couch", "Couch shaped like a hot dog", 900, 0, 75, "monthly", day(14), { due: months(day(0), 8), miss: "deferred", after: 29.9, held: 84.2 }),
      debt("ring", "Medieval suit of armour", 2600, 0, 40, "semimonthly", day(6), { due: months(day(0), 2), miss: "rate", after: 24.9 }), // misses its date
      debt("gran", "Grandma (she has not forgotten)", 200, 0, 10, "weekly", day(2), { due: months(day(0), 5), miss: "goal" }),
      debt("leo", "Leo, one kidney (joking)", 50, 0, 0, "monthly", "", { track: true })
    ];

    // ---------- calendar and reminders ----------
    const events = [];
    const ev = (off, title, type = "event", time = "", end = "", more = {}) => events.push({ id: "cal_" + (events.length + 1), title, date: off === null ? "" : day(off), time, end, type, notes: "", done: false, createdAt: stamp(-30, 8), updatedAt: stamp(-30, 8), ...more });
    ev(0, "Stare at the lava lamp", "event", "09:00", "09:45");
    ev(0, "Standup (sitting down)", "event", "09:30", "10:00", { notes: "Overlaps with lava lamp time. Priorities." });
    ev(0, "Lunch with the goose lawyer", "event", "12:00", "13:30");
    ev(0, "National Sock Day", "other");
    ev(0, "Feed Doughlores the sourdough", "reminder", "00:05");
    ev(0, "Water the plastic plant", "reminder");
    ev(1, "Biscuit's vet appointment", "event", "15:15", "16:00", { notes: "Bring the small cowboy hat. She behaves better in it." });
    ev(2, "Midnight disco bowling", "event", "22:30", "01:30");
    ev(4, "An event with a remarkably long title so you can check that it wraps instead of escaping the card", "event", "18:00");
    ev(6, "Biscuit turns 7 (44 in cat years)", "birthday");
    ev(8, "Return library book from 2019", "reminder", "10:00");
    ev(11, "Llama yoga", "event", "07:00", "08:00");
    ev(16, "Escape room rematch", "event", "19:00", "20:00");
    ev(23, "Grandma's birthday (CALL HER)", "birthday");
    ev(38, "Goose court date", "other", "09:00");
    ev(70, "Regional ukulele semifinals", "event", "13:00", "17:00");
    ev(-3, "Apologize to upstairs neighbour", "reminder", "", "", { notes: "Re: ukulele." });
    ev(-9, "Cancel gym", "reminder", "17:00");
    ev(-5, "Buy cheese", "reminder", "", "", { done: true });
    ev(-16, "Buy backup cheese", "reminder", "", "", { done: true });
    ev(null, "Learn what a mortgage is", "reminder");
    ev(null, "Name the goose", "reminder");
    ev(-7, "Movie night: Llamageddon", "other", "20:00", "22:15");
    ev(-13, "Dentist", "event", "09:00", "09:40");
    ev(-21, "Hot dog couch delivery", "event", "08:00", "17:00");
    // In calendars Pat made
    ev(0, "Goose patrol", "event", "16:00", "16:30", { cal: "own_goose", notes: "Bring bread. Do not make eye contact." });
    ev(3, "Ukulele practice (windows closed)", "event", "18:00", "19:00", { cal: "own_uke" });
    ev(10, "Ukulele practice (windows closed)", "event", "18:00", "19:00", { cal: "own_uke" });
    ev(-34, "Improv class (was not told in advance)", "event", "18:30", "20:00");

    // ---------- daybook ----------
    const cats = [{ id: "cat_life", name: "Life" }, { id: "cat_goose", name: "Goose incidents" }, { id: "cat_biscuit", name: "Biscuit" }, { id: "cat_ideas", name: "Bad ideas" }];
    const entries = [];
    const write = (kind, off, title, body, cat = "", more = {}) => entries.push({ id: "jr_" + (entries.length + 1), kind, archived: false, cat, pin: "", title, body, createdAt: stamp(off, 21, 10), updatedAt: stamp(off, 21, 10), ...more });
    const j = (...a) => write("journal", ...a), note = (...a) => write("note", ...a);
    j(-1, "The goose knows my name", "<p>It honked twice when I left and once when I came back. That is <strong>a pattern</strong>.</p>", "cat_goose");
    j(-2, "A productive day, legally speaking", "<h2>What I did</h2><ul><li>Opened the budget</li><li>Looked at the budget</li><li>Closed the budget</li></ul><h3>What I learned</h3><p>Forty lemons is <em>too many</em> lemons. I have made <u>so much</u> lemonade.</p><ol><li>Buy fewer lemons</li><li>Sell lemonade</li><li>Retire</li></ol>", "cat_life", { updatedAt: stamp(-1, 8, 0) });
    j(-4, "", "<p>Forgot to add a title. Leaving it like this for science.</p>");
    j(-6, "Biscuit wore the hat", "<p>Eleven full seconds. A new record.</p>", "cat_biscuit");
    j(-8, "", "");
    j(-10, "Hot dog couch: a review", "<p>Comfort: 4/10. Shape: hot dog. Would I buy it again? I have not finished buying it the first time.</p>" + "<p>Guests do not know where to sit. I do not know where to sit. Biscuit sits in the bun. " + "She has never looked more at home, and I have never felt less at home, and yet here we all are, in the glow of the lava lamp, on a hot dog. ".repeat(4) + "</p>", "cat_life");
    // Two on one day, from before the one-a-day rule: shows the Combine offer
    j(-12, "Morning", "<p>Today I will be calm.</p>", "cat_life", { createdAt: stamp(-12, 7, 5), updatedAt: stamp(-12, 7, 5) });
    j(-12, "Evening", "<p>I was not calm.</p>", "cat_life", { createdAt: stamp(-12, 22, 40), updatedAt: stamp(-12, 22, 40) });
    j(-19, "Escape room", "<p>We did not escape. They let us out at closing. I would like to thank the staff.</p>", "cat_life");
    j(-27, "Day one of ukulele", "<p>Only one string left. Going great.</p>", "cat_ideas");
    j(-40, "Taxi, because goose", "<p>It stood on the path and looked at me the way a landlord looks at a nail hole.</p>", "cat_goose");
    j(-63, "Doughlores rises", "<p>The sourdough has doubled in size and, I believe, ambition.</p>", "cat_life");
    j(-98, "Llama Farm, week one", "<p>Nobody told me they spit. <strong>Everybody</strong> knew they spit.</p>", "cat_life");
    j(-150, "First goose sighting", "<p>There is a goose by the bus stop. Seems friendly.</p>", "cat_goose");
    j(-240, "New apartment", "<p>Cheap rent! Cold spot in the hallway. The door opens by itself, which is handy.</p>", "cat_life");
    j(-400, "Dear diary", "<p>I am going to write in here every day.</p>", "cat_life");
    j(-55, "A list of enemies", "<p>1. The goose.</p>", "cat_goose", { archived: true });

    note(-1, "Wi-Fi password", "<p>It's written on the back of the lava lamp. (It is not a real password.)</p>", "cat_life", { pin: "all" });
    note(-3, "Things the goose has stolen", "<ul><li>Half a bagel</li><li>One glove</li><li>My confidence</li></ul>", "cat_goose", { pin: "cat", sub: "An ongoing investigation" });
    note(-7, "Business ideas", "<ol><li>Hats for cats</li><li>Cats for hats</li><li>Lemonade (urgent)</li></ol>", "cat_ideas", { sub: "Investors welcome. Geese are not." });
    note(-15, "Lasagna, allegedly", "<h2>Ingredients</h2><p>Cheese. More cheese. The emergency cheese.</p><h2>Method</h2><p>Stack it. Bake it. Do not open the door to look at it, it can tell.</p>", "", { sub: "Serves four, or one after a long day" });
    // One of everything the editor can format, and one with Markdown nobody converted yet
    note(-5, "Goose protocol", "<h2>Goose protocol</h2><p>Read this <strong>before</strong> going outside. The <s>friendly</s> goose is <em>not</em> friendly.</p><h3>Supplies</h3><ul><li>Bread<ul><li>White, for peace</li><li>Rye, for war</li></ul></li><li>A very small cowboy hat</li></ul><h3>Steps</h3><ol><li>Open the door <u>slowly</u></li><li>Say the password, <code>honk_honk</code></li><li>Run</li></ol><h4>If it follows you</h4><blockquote><p>Do not look back. It can tell.</p></blockquote><pre>if goose is near:\n    drop bread\n    leave</pre><hr><p>Last incident: today.</p>", "cat_goose", { sub: "What to do, in order" });
    note(-9, "Pasted from somewhere", "<div># Lemon plan</div><div>- Sell **forty** lemons</div><div>- Keep one</div><div><br></div><div>\u2022 Name it</div>", "cat_ideas", { sub: "Format Markdown tidies this one up" });
    note(-30, "Biscuit's list of demands", "<p>Snacks at 5. Snacks at 5:10. A reason.</p>", "cat_biscuit");
    note(-80, "Passwords I will definitely remember", "<p>I did not remember them.</p>", "", { archived: true });

    return {
      app: "liferig",
      formatVersion: 1,
      exportedAt: now.toISOString(),
      data: {
        settings: { name: "Pat Placeholder", currency: "CAD" },
        debt: { debts, extra: 120, strategy: "avalanche", folded: false },
        spending: { transactions, budget: { extra: 900 }, accounts, bills, imports: [batch], rules: {} },
        journal: { entries, cats, useCats: true, view: "weeks", kind: "journal" },
        calendar: { version: 1, view: "month", events, calendars: [{ id: "own_goose", name: "Goose watch", color: "orange" }, { id: "own_uke", name: "Ukulele", color: "pink" }], colors: { other: "indigo" }, names: { other: "Odd occasions" }, removed: [] }
      }
    };
  }

  root.LiferigSample = Object.freeze({ makeSample });
  if (typeof module === "object" && module.exports) module.exports = root.LiferigSample;
})(typeof window !== "undefined" ? window : globalThis);
