/* ============================================================
   Spending Tracker (MVP steps 3 & 4)
   - Manual add / edit / delete of expenses and income
   - CSV import: column mapping + preview, keyword
     auto-categorization, duplicate skipping, undo per batch
   - Monthly overview: budget progress, category breakdown,
     recent entries, month switcher
   - Pure parsing / summary helpers kept free of DOM code so
     they port easily to Dart later
   ============================================================ */
(function () {
  "use strict";
  const KEY = window.LiferigData.STORAGE.spending;
  const { esc, uid, plural, money, money0, toast } = window.Liferig;
  const MAX_ROWS = 5000;
  const PAGE_SIZE = 50;

  const CATEGORIES = [
    { key: "groceries", label: "Groceries" },
    { key: "dining", label: "Dining" },
    { key: "transport", label: "Transport" },
    { key: "housing", label: "Housing" },
    { key: "utilities", label: "Utilities" },
    { key: "shopping", label: "Shopping" },
    { key: "health", label: "Health" },
    { key: "entertainment", label: "Entertainment" },
    { key: "subscriptions", label: "Subscriptions" },
    { key: "debt", label: "Debt payments" },
    { key: "savings", label: "Savings" },
    { key: "insurance", label: "Insurance" },
    { key: "other", label: "Other" },
    { key: "income", label: "Paycheque", kind: "income" },
    { key: "reimbursement", label: "Reimbursement", kind: "income" },
    { key: "otherincome", label: "Other income", kind: "income" },
    { key: "transfer", label: "Transfer", kind: "transfer" },
    { key: "uncategorized", label: "Uncategorized", kind: "any" }
  ];
  // Transfers between the user's own accounts never count as spending or income
  const TYPE_LABELS = { expense: "Expense", income: "Income", transfer: "Transfer" };
  const catsFor = (type) => CATEGORIES.filter((c) => c.kind === "any" || (c.kind || "expense") === type);
  const catFits = (key, type) => catsFor(type).some((c) => c.key === key);
  const CAT_LABELS = {};
  CATEGORIES.forEach((c) => { CAT_LABELS[c.key] = c.label; });

  // General merchant keywords. The longest match wins. A keyword must start a
  // word; ones of 4 letters or fewer must be the whole word.
  const AUTO_RULES = {
    groceries: ["loblaws", "no frills", "nofrills", "sobeys", "costco", "freshco", "save on foods", "farm boy", "safeway", "superstore", "rcss", "co op grocery", "grocery", "bakery", "deli", "bread", "supermarket"],
    dining: ["tim hortons", "starbucks", "mcdonald", "uber eats", "ubereats", "doordash", "skip the dishes", "skipthedishes", "restaurant", "cafe", "pizza", "subway", "coffee", "grill", "juice", "chocolat", "pretzel", "a w", "wendy", "burger", "sushi", "conv stores"],
    transport: ["uber", "ubertrip", "lyft", "transit", "presto", "shell", "esso", "petro canada", "gas", "parking", "canadian oil", "husky"],
    subscriptions: ["netflix", "spotify", "prime member", "disney plus", "apple com bill", "google", "claude sub", "chatgpt", "samsung"],
    health: ["pharmacy", "shoppers drug mart", "rexall", "dental", "clinic", "optical"],
    utilities: ["hydro", "enbridge", "enmax", "epcor", "internet", "rogers", "bell canada", "telus mobility", "koodo", "fido", "storage"],
    shopping: ["amazon", "amzn", "walmart", "ikea", "winners", "best buy", "canadian tire", "dollarama"],
    entertainment: ["steam", "steamgames", "playstation", "xbox", "nintendo", "cineplex", "ticketmaster", "liquor"],
    insurance: ["insurance", "mutual ins"],
    debt: ["loan", "visa", "mastercard", "fairstone", "flexiti", "affirm", "klarna", "financeit"],
    housing: ["rent", "mortgage"],
    income: ["payroll", "paycheque", "salary", "direct deposit"],
    otherincome: ["interest"]
  };

  const state = { transactions: [], budget: { extra: 0 }, lastUsed: { category: "groceries", account: "", files: {}, maps: {} }, imports: [], rules: {}, bills: [], accounts: [] };

  const BILL_STEPS = {
    weekly: { days: 7, perYear: 52, label: "Weekly" }, biweekly: { days: 14, perYear: 26, label: "Every 2 weeks" },
    monthly: { months: 1, perYear: 12, label: "Monthly" }, quarterly: { months: 3, perYear: 4, label: "Every 3 months" },
    yearly: { months: 12, perYear: 1, label: "Yearly" }
  };

  // transient UI state (months are filled in after load(), once helpers exist)
  let ovMonth = "";
  let editingTxId = null;
  let formType = "expense";
  let pendingTxDeleteId = null;
  let txDeleteTimer = null;
  let txFilters = { month: "", category: "all", type: "all", account: "all", search: "" };
  let visibleLimit = PAGE_SIZE;
  let importCtx = null;   // { fileName, headers, rows }
  let lastBatchId = null;

  const $ = (id) => document.getElementById(id);
  const els = {
    amount: $("tx-amount"), date: $("tx-date"), desc: $("tx-desc"), cat: $("tx-cat"), notes: $("tx-notes"), account: $("tx-account"), to: $("tx-to"),
    save: $("tx-save"), cancel: $("tx-cancel"), error: $("tx-error"),
    typeBtns: Array.from(document.querySelectorAll(".seg-btn[data-txtype]")),
    tabs: Array.from(document.querySelectorAll("#page-spending .tab-btn")),
    txList: $("tx-list"), txMore: $("tx-more"),
    fMonth: $("tx-f-month"), fCat: $("tx-f-cat"), fType: $("tx-f-type"), fAccount: $("tx-f-account"), impAccount: $("imp-account"), fSearch: $("tx-f-search"),
    budget: $("ov-budget"),
    impFile: $("imp-file"), impDrop: $("imp-drop"), impPaste: $("imp-paste"),
    impDate: $("imp-date"), impDesc: $("imp-desc"), impAmountMode: $("imp-amount-mode"),
    impAmount: $("imp-amount"), impDebit: $("imp-debit"), impCredit: $("imp-credit"),
    impCategory: $("imp-category"), impFormat: $("imp-format"), impDefcat: $("imp-defcat"),
    impFlip: $("imp-flip"), impAuto: $("imp-auto"), impInternal: $("imp-internal"), impHistory: $("imp-history")
  };

  // ---------- date helpers ----------
  const pad2 = (n) => (n < 10 ? "0" : "") + n;
  const pad4 = (y) => String(y).padStart(4, "0");
  function monthKeyOf(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1); }
  function currentMonthKey() { return monthKeyOf(new Date()); }
  function todayIso() { const n = new Date(); return n.getFullYear() + "-" + pad2(n.getMonth() + 1) + "-" + pad2(n.getDate()); }
  function isoToDate(iso) { const p = String(iso).split("-").map(Number); return new Date(p[0], p[1] - 1, p[2]); }
  function validIso(iso) {
    const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return false;
    const dt = new Date(+m[1], +m[2] - 1, +m[3]);
    return dt.getFullYear() === +m[1] && dt.getMonth() === +m[2] - 1 && dt.getDate() === +m[3];
  }
  function monthLabel(key) {
    const p = String(key).split("-").map(Number);
    if (p.length < 2) return key;
    return new Date(p[0], p[1] - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }
  function shiftMonth(key, delta) {
    const p = String(key).split("-").map(Number);
    return monthKeyOf(new Date(p[0], p[1] - 1 + delta, 1));
  }
  function dayHeading(iso) {
    return isoToDate(iso).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  }
  function signed(n, decimals) {
    const d = decimals == null ? 2 : decimals;
    if (n < 0) return "-" + money(Math.abs(n), d);
    if (n > 0) return "+" + money(n, d);
    return money(0, d);
  }
  const entries = (n) => n + (n === 1 ? " entry" : " entries");

  // ---------- pure parsing helpers ----------
  function parseAmount(value) {
    let s = String(value == null ? "" : value).trim();
    if (!s) return NaN;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/[\u2212\u2013]/g, "-").replace(/[^\d.,+\-]/g, "");
    if (!s) return NaN;
    if (s.endsWith("-")) { neg = !neg; s = s.slice(0, -1); }
    else if (s.endsWith("+")) { s = s.slice(0, -1); }
    if (!s) return NaN;
    const lastComma = s.lastIndexOf(","), lastDot = s.lastIndexOf(".");
    if (lastComma > -1 && lastDot > -1) {
      if (lastComma > lastDot) s = s.replace(/\./g, "").replace(",", ".");
      else s = s.replace(/,/g, "");
    } else if (lastComma > -1) {
      if (/^-?\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, "");
      else s = s.replace(",", ".");
    } else if (lastDot > -1) {
      if (s.split(".").length - 1 > 1) {
        const parts = s.split(".");
        const dec = parts.pop();
        s = parts.join("") + "." + dec;
      }
    }
    const n = Number(s);
    if (!isFinite(n)) return NaN;
    return neg ? -Math.abs(n) : n;
  }

  const MONTH_ABBR = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  function parseDate(value, format) {
    let s = String(value == null ? "" : value).trim().replace(/^"|"$/g, "");
    if (!s) return null;
    // Drop time parts like "2026-12-01T14:30:00" or "2026-12-01 14:30"
    s = s.replace(/T\d{2}:\d{2}.*$/i, "");
    s = s.replace(/^(\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2})\s+\d{1,2}:\d{2}.*$/, "$1");
    let y, m, d, mt;
    if ((mt = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/))) {
      y = +mt[1]; m = +mt[2]; d = +mt[3];
    } else if ((mt = s.match(/^(\d{4})(\d{2})(\d{2})$/))) {
      y = +mt[1]; m = +mt[2]; d = +mt[3];
    } else if ((mt = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})$/))) {
      const a = +mt[1], b = +mt[2];
      y = +mt[3]; if (y < 100) y += 2000;
      let fmt = format || "auto";
      if (fmt === "auto") fmt = a > 12 ? "dmy" : "mdy";
      if (fmt === "dmy") { d = a; m = b; } else { m = a; d = b; }
    } else if ((mt = s.match(/^([A-Za-z]{3,})\.?\s+(\d{1,2}),?\s+(\d{4})$/))) {
      m = MONTH_ABBR[mt[1].slice(0, 3).toLowerCase()]; d = +mt[2]; y = +mt[3];
    } else if ((mt = s.match(/^(\d{1,2})\s+([A-Za-z]{3,})\.?,?\s+(\d{4})$/))) {
      d = +mt[1]; m = MONTH_ABBR[mt[2].slice(0, 3).toLowerCase()]; y = +mt[3];
    } else {
      return null;
    }
    if (!m || !y || !d || m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(y, m - 1, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return pad4(y) + "-" + pad2(m) + "-" + pad2(d);
  }

  function detectDelimiter(text) {
    const head = String(text || "").split(/\r?\n/).slice(0, 5).join("\n");
    let best = ",", bestCount = 0;
    [",", ";", "\t"].forEach((c) => {
      const n = head.split(c).length - 1;
      if (n > bestCount) { best = c; bestCount = n; }
    });
    return best;
  }

  // RFC-4180 style parser: quoted fields, escaped quotes, embedded newlines
  function parseCSV(text) {
    const src = String(text || "").replace(/^\uFEFF/, "");
    const delimiter = detectDelimiter(src);
    const rows = [];
    let row = [], field = "", inQuotes = false;
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      if (inQuotes) {
        if (ch === '"') {
          if (src[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else {
          field += ch;
        }
      } else if (ch === '"' && field === "") {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(field); field = "";
      } else if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && src[i + 1] === "\n") i++;
        row.push(field); field = "";
        rows.push(row); row = [];
      } else {
        field += ch;
      }
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }
    return rows.filter((r) => r.some((c) => String(c).trim() !== ""));
  }

  // Works out what each column is from what's in it, with its title as a hint.
  // Handles title lines above the table, files with no titles, separate money
  // in/out columns, balances, and banks that write money out as positive.
  const looksAmount = (v) => {
    const t = String(v == null ? "" : v).trim();
    return /^\(?\s*[-+\u2212\u2013]?\s*(CAD|USD|C?\$|\u20ac|\u00a3)?\s*[-+\u2212\u2013]?\s*(\d[\d., ]*|\.\d+)\s*(CAD|USD|CR|DR|\$|\u20ac)?\s*[-+]?\)?$/i.test(t) &&
      !(/^\d{7,}$/.test(t)) && !parseDate(t) && isFinite(parseAmount(t));
  };
  const OUT_WORD = /\b(debit|dr|withdraw\w*|purchase|spend|spent|sent|charge|fee|money out|paid out)\b/i;
  const IN_WORD = /\b(credit|cr|deposit|received?|refund|interest|money in|paid in|payroll|top up)\b/i;
  function detectLayout(all) {
    const has = (r, test) => r.some((c) => test(c));
    let k = all.slice(0, 30).findIndex((r) => r.length > 1 && has(r, (c) => !!parseDate(c)) && has(r, looksAmount));
    const found = k >= 0;
    if (!found) k = Math.min(1, all.length);
    const head = k > 0 && all[k - 1].filter((c) => String(c).trim()).length > 1 ? all[k - 1] : null;
    const rows = all.slice(k), n = Math.max(...rows.slice(0, 200).map((r) => r.length), head ? head.length : 0, 1);
    const headers = Array.from({ length: n }, (_, i) => String((head && head[i]) || "").trim() || "Column " + (i + 1));
    const title = headers.map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, "")), sample = rows.slice(0, 400);
    const cols = headers.map((h, i) => {
      const v = sample.map((r) => String(r[i] == null ? "" : r[i]).trim()), full = v.filter(Boolean);
      const part = (test) => (full.length ? full.filter(test).length / full.length : 0);
      return { i, v, full, date: part((x) => !!parseDate(x)), num: part(looksAmount), text: part((x) => /[a-z]{2}/i.test(x) && !parseDate(x)),
        kinds: new Set(full.map((x) => x.toLowerCase())).size, len: full.reduce((t, x) => t + Math.min(40, x.length), 0) / (full.length || 1) };
    });
    const named = (i, re) => re.test(title[i]);
    const best = (list, score) => list.map((c) => ({ c, s: score(c) })).sort((a, b) => b.s - a.s || a.c.i - b.c.i).map((x) => x.c)[0];

    const date = best(cols.filter((c) => c.date >= .7 && c.full.length), (c) => (named(c.i, /transact|trans|purchase/) ? 3 : 0) + (named(c.i, /date/) ? 2 : 0) - (named(c.i, /post|value|settle/) ? 1 : 0) + c.full.length / sample.length);
    const NOT_MONEY = /number|ref|cheque|check|card|id$|rate|quantity|qty|shares|points|account|time|code/;
    const nums = cols.filter((c) => c !== date && c.num >= .8 && c.full.length && !named(c.i, NOT_MONEY));
    const val = (c, r) => (c.v[r] ? parseAmount(c.v[r]) : 0);
    // A balance moves by the amount of each row, which also shows which way money went
    const trail = (bal, amt) => {
      let same = 0, flipped = 0, seen = 0;
      [1, -1].forEach((step) => {
        let a = 0, b = 0, t = 0;
        for (let r = 0; r < sample.length; r++) {
          const p = r - step;
          if (p < 0 || p >= sample.length || !bal.v[r] || !bal.v[p]) continue;
          const d = Math.round((val(bal, r) - val(bal, p)) * 100), m = Math.round(amt(r) * 100);
          if (!m) continue;
          t++; if (d === m) a++; else if (d === -m) b++;
        }
        if (a + b > same + flipped) { same = a; flipped = b; seen = t; }
      });
      return { good: seen > 1 && same + flipped >= seen * .6, flip: flipped > same };
    };
    let balance = nums.find((c) => named(c.i, /balance|solde|running/)) || null;
    let money = nums.filter((c) => c !== balance);

    // Separate money out / money in
    const outRe = /debit|withdraw|fundsout|moneyout|outflow|paidout|spent/, inRe = /credit|deposit|fundsin|moneyin|inflow|paidin|received/;
    const okCol = (c) => c !== date && !named(c.i, NOT_MONEY) && (c.num >= .8 || !c.full.length);
    let debit = cols.find((c) => okCol(c) && named(c.i, outRe)), credit = cols.find((c) => okCol(c) && named(c.i, inRe) && c !== debit);
    if (!(debit && credit)) {
      debit = credit = null;
      for (let a = 0; a < money.length && !debit; a++) for (let b = a + 1; b < money.length; b++) {
        const x = money[a], y = money[b], rowsWith = sample.map((_, r) => r).filter((r) => val(x, r) || val(y, r));
        const oneOnly = rowsWith.filter((r) => !val(x, r) !== !val(y, r)).length;
        if (rowsWith.length > 1 && oneOnly >= rowsWith.length * .95 && rowsWith.some((r) => val(x, r)) && rowsWith.some((r) => val(y, r))) { debit = x; credit = y; break; }
      }
      if (debit && balance) { const t = trail(balance, (r) => Math.abs(val(credit, r)) - Math.abs(val(debit, r))); if (t.good && t.flip) { const x = debit; debit = credit; credit = x; } }
    }
    const split = !!(debit && credit);
    const MONEY = /amount|amt|cad|value|total|sum|montant/;
    let amount = null;
    if (!split) {
      if (!balance && money.length > 1) {
        // Two unnamed number columns: the one that adds up from the other is the balance
        for (const b of money) for (const a of money) if (!balance && a !== b && !named(b.i, MONEY) && trail(b, (r) => val(a, r)).good) { balance = b; amount = a; }
        money = money.filter((c) => c !== balance);
      }
      amount = amount || best(money, (c) => (named(c.i, MONEY) ? 3 : 0) + c.full.length / sample.length + (c.full.some((x) => /[.,]\d\d\b/.test(x)) ? 1 : 0) + (c.full.some((x) => /^[-(\u2212]/.test(x)) ? 1 : 0));
    }

    const cat = cols.find((c) => named(c.i, /categor/));
    const status = cols.find((c) => named(c.i, /status|state$/) && c.text >= .8);
    const words2 = cols.filter((c) => c !== date && c !== cat && c !== status && c.text >= .5 && c.num < .5);
    const DESC = [/description|descr/, /merchant|payee/, /detail|narrative|particular|memo/, /name$|transaction$|text/];
    const desc = best(words2, (c) => {
      const d = DESC.findIndex((re) => named(c.i, re)), bad = named(c.i, /type|holder|currency|account|cardname|person|time|note/);
      return (d >= 0 ? 8 - d : 0) - (bad ? 6 : 0) + 3 * c.kinds / (c.full.length || 1) + c.len / 20;
    });

    // Which way is money out? Signs, a debit/credit column, the balance, then the names
    let sign = -1, flip = false;
    if (!split && amount) {
      const a = sample.map((_, r) => val(amount, r)).filter((x) => x), pos = a.filter((x) => x > 0).length, one = pos === a.length || !pos;
      const kind = one && cols.find((c) => c !== desc && c !== date && c.full.length >= sample.length * .9 && c.kinds <= 12 && c.full.filter((x) => OUT_WORD.test(x) !== IN_WORD.test(x)).length >= c.full.length * .95 && c.full.some((x) => OUT_WORD.test(x)));
      const t = balance && trail(balance, (r) => val(amount, r));
      if (kind) sign = kind.i;
      else if (t && t.good) flip = t.flip;
      else if (desc) {
        let normal = 0, turned = 0;
        sample.forEach((_, r) => {
          const v = val(amount, r), d = desc.v[r];
          if (!v || !d) return;
          const inn = /payroll|direct dep|deposit|refund|interest (paid|earned)|transfer (receive|in\b)|thank you|payment received/i.test(d);
          const out = !inn && (/transfer (send|out\b)|\bfee\b|purchase|withdraw/i.test(d) || (!isETransfer(d) && !!autoCategory(d, "expense")));
          if (inn || out) { if (out === v < 0) normal++; else turned++; }
        });
        flip = turned > normal * 2 && turned > 0;
      }
    }

    // 03/04 is ambiguous: look at the whole column
    let format = "auto";
    if (date) {
      const p = date.full.map((x) => x.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.]\d{2,4}/)).filter(Boolean);
      if (p.some((x) => +x[1] > 12)) format = "dmy";
      else if (p.some((x) => +x[2] > 12)) format = "mdy";
      else if (p.length) {
        const turns = (f) => { const d = date.full.map((x) => parseDate(x, f)).filter(Boolean); let up = 0, down = 0; d.forEach((x, i) => { if (i && x > d[i - 1]) up++; if (i && x < d[i - 1]) down++; }); return Math.min(up, down) + (d.some((x) => x > todayIso()) ? 1000 : 0); };
        format = turns("dmy") < turns("mdy") ? "dmy" : "mdy";
      }
    }
    const at = (c, or) => (c ? c.i : or);
    return {
      headers, rows, noTitles: !head, sign, sure: found && !!date && !!desc && (split || !!amount),
      map: { date: at(date, 0), desc: at(desc, Math.min(1, n - 1)), amountMode: split ? "split" : "single", amount: at(amount, Math.min(2, n - 1)),
        debit: at(debit, 0), credit: at(credit, 0), cat: at(cat, -1), format, flip },
      status: at(status, -1), internal: cols.filter((c) => c.text >= .5).map((c) => c.i)
    };
  }

  function matchCategory(raw) {
    const s = String(raw || "").trim().toLowerCase();
    if (!s) return null;
    for (const c of CATEGORIES) {
      if (c.key === s || c.label.toLowerCase() === s) return c.key;
    }
    const alias = {
      food: "groceries", restaurant: "dining", restaurants: "dining", coffee: "dining", eating: "dining",
      gas: "transport", fuel: "transport", transit: "transport", bills: "utilities", bill: "utilities",
      rent: "housing", salary: "income", payroll: "income", pay: "income", wages: "income", income: "income",
      medical: "health", drugs: "health", fun: "entertainment", subs: "subscriptions", subscription: "subscriptions",
      debt: "debt", loan: "debt", savings: "savings", transfers: "transfer", misc: "other"
    };
    return alias[s] || null;
  }
  const words = (t) => " " + String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim() + " ";
  function autoCategory(description, type) {
    const d = words(description);
    let best = null, len = 0;
    Object.keys(AUTO_RULES).forEach((cat) => {
      if (!catFits(cat, type)) return;
      AUTO_RULES[cat].forEach((w) => {
        if (w.length > len && d.indexOf(" " + w + (w.length <= 4 ? " " : "")) >= 0) { best = cat; len = w.length; }
      });
    });
    return best;
  }
  // Remembered choices, kept on this device only. Words with digits (store and
  // reference numbers) are ignored so the next visit still matches.
  const isETransfer = (d) => /e[-\u2010-\u2013]?\s?transfer|autodeposit/i.test(d);
  const canRemember = (d) => !/autodeposit/i.test(d); // could be anyone, so always ask
  const dirOf = (t) => t.dir || (t.type === "income" ? "in" : "out");
  const ruleKey = (dir, description) => {
    const w = words(description).trim().split(" ").filter((x) => x && !/\d/.test(x)).join(" ");
    return w ? dir + "|" + w : "";
  };
  function remember(dir, description, type, category, other) {
    const k = ruleKey(dir, description);
    if (k && canRemember(description) && category !== "uncategorized") state.rules[k] = { type: type, category: category, other: type === "transfer" && other ? other : "", kept: type !== "transfer" };
  }
  function fingerprint(date, dir, amount, description) {
    return date + "|" + dir + "|" + Number(amount).toFixed(2) + "|" + String(description || "").toLowerCase().replace(/\s+/g, " ").trim();
  }

  function summarize(month) {
    const txs = state.transactions.filter((t) => t.date.slice(0, 7) === month);
    let spent = 0, income = 0, expenseCount = 0, incomeCount = 0;
    const byCat = {};
    txs.forEach((t) => {
      if (t.type === "income") { income += t.amount; incomeCount++; }
      else if (t.type === "expense") {
        spent += t.amount; expenseCount++;
        byCat[t.category] = (byCat[t.category] || 0) + t.amount;
      }
    });
    const cats = Object.keys(byCat).map((k) => ({
      key: k, label: CAT_LABELS[k] || "Other", amount: byCat[k], pct: spent > 0 ? (byCat[k] / spent * 100) : 0
    })).sort((a, b) => b.amount - a.amount);
    return { txs: txs.slice().sort(sortTxDesc), spent, income, net: income - spent, cats, expenseCount, incomeCount, count: txs.length };
  }
  function sortTxDesc(a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return (b.createdAt || 0) - (a.createdAt || 0);
  }
  function defaultTxMonth() {
    const cur = currentMonthKey();
    if (state.transactions.some((t) => t.date.slice(0, 7) === cur)) return cur;
    const months = state.transactions.map((t) => t.date.slice(0, 7)).sort();
    return months.length ? months[months.length - 1] : cur;
  }

  // ---------- persistence ----------
  function save() {
    return window.Liferig.store(KEY, state);
  }
  function load() {
    let raw = {};
    try { raw = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (e) {}
    const list = Array.isArray(raw.transactions) ? raw.transactions : [];
    state.accounts = (Array.isArray(raw.accounts) ? raw.accounts : []).filter((a) => a && a.id && a.name)
      .map((a) => {
        const out = { id: String(a.id), name: String(a.name).slice(0, 40), savings: !!a.savings };
        if (a.start && validIso(a.start.date)) out.start = { date: a.start.date, amount: rawNum(a.start.amount) };
        if (out.start && a.check && validIso(a.check.date)) out.check = { date: a.check.date, bank: rawNum(a.check.bank), ok: !!a.check.ok };
        return out;
      });
    const acc = (id) => (hasAccount(id) ? id : "");
    state.transactions = list.map((t) => ({
      id: String((t && t.id) || ("tx_" + uid())),
      date: validIso(t && t.date) ? t.date : todayIso(),
      description: String((t && t.description) || "Transaction").slice(0, 80),
      amount: Math.abs(rawNum(t && t.amount)),
      type: t && TYPE_LABELS[t.type] ? t.type : "expense",
      category: CAT_LABELS[t && t.category] ? t.category : "uncategorized",
      notes: String((t && t.notes) || "").slice(0, 200),
      source: t && t.source === "csv" ? "csv" : "manual",
      batchId: t && t.batchId ? String(t.batchId) : null,
      dir: t && (t.dir === "in" || t.dir === "out") ? t.dir : null,
      account: acc(t && t.account),
      toAccount: t && t.type === "transfer" ? acc(t.toAccount) : "",
      seen: loadSeen(t),
      kept: !!(t && t.kept),       // you said it isn't a transfer
      sideOk: !!(t && t.sideOk),   // you said the missing side is fine
      apart: (t && Array.isArray(t.apart) ? t.apart : []).map(String).slice(0, 20), // not the same move as these
      createdAt: rawNum(t && t.createdAt)
    })).filter((t) => t.amount > 0);
    // "monthly" was one total for everything; budgetPlan() splits it the first time
    const b = raw.budget || {};
    state.budget = { extra: Math.max(0, rawNum(b.extra)) };
    if (b.extra === undefined && rawNum(b.monthly) > 0) state.budget.monthly = rawNum(b.monthly);
    const luc = raw.lastUsed && raw.lastUsed.category;
    state.lastUsed = { category: CAT_LABELS[luc] ? luc : "groceries", account: acc(raw.lastUsed && raw.lastUsed.account), files: {} };
    const files = (raw.lastUsed && raw.lastUsed.files) || {};
    Object.keys(files).slice(0, 30).forEach((k) => { if (acc(files[k])) state.lastUsed.files[k] = files[k]; });
    const maps = (raw.lastUsed && raw.lastUsed.maps) || {}, col = (v) => (Number.isInteger(v) && v >= -1 && v < 200 ? v : -1);
    state.lastUsed.maps = {};
    Object.keys(maps).slice(0, 30).forEach((k) => {
      const m = maps[k];
      if (m && typeof m === "object") state.lastUsed.maps[k] = { date: col(m.date), desc: col(m.desc), amount: col(m.amount), debit: col(m.debit), credit: col(m.credit), cat: col(m.cat), sign: col(m.sign),
        amountMode: m.amountMode === "split" ? "split" : "single", format: ["mdy", "dmy"].indexOf(m.format) >= 0 ? m.format : "auto", flip: !!m.flip };
    });
    state.rules = {};
    Object.keys(raw.rules && typeof raw.rules === "object" ? raw.rules : {}).forEach((k) => {
      const r = raw.rules[k];
      if (r && TYPE_LABELS[r.type] && catFits(r.category, r.type)) state.rules[k] = { type: r.type, category: r.category, other: acc(r.other), kept: !!r.kept };
    });
    state.bills = (Array.isArray(raw.bills) ? raw.bills : []).map((b) => ({
      id: String((b && b.id) || ("bill_" + uid())),
      name: String((b && b.name) || "Bill").slice(0, 60),
      match: String((b && b.match) || "").slice(0, 80),
      amount: Math.abs(rawNum(b && b.amount)),
      freq: b && BILL_STEPS[b.freq] ? b.freq : "monthly",
      next: validIso(b && b.next) ? b.next : todayIso(),
      category: b && catFits(b.category, "expense") ? b.category : "subscriptions",
      paused: !!(b && b.paused)
    })).filter((b) => b.amount > 0);
    state.imports = Array.isArray(raw.imports) ? raw.imports.slice(0, 10).map((b) => ({
      id: String((b && b.id) || ""),
      fileName: String((b && b.fileName) || "import.csv").slice(0, 80),
      importedAt: rawNum(b && b.importedAt),
      imported: Math.max(0, rawNum(b && b.imported)),
      duplicates: Math.max(0, rawNum(b && b.duplicates)),
      invalid: Math.max(0, rawNum(b && b.invalid)),
      undone: !!(b && b.undone),
      links: (Array.isArray(b && b.links) ? b.links : []).filter((l) => l && l.id).map((l) => ({ id: String(l.id), dir: l.dir === "in" ? "in" : "out", seen: !!l.seen, acc: !!l.acc, was: l.was && TYPE_LABELS[l.was.type] && catFits(l.was.category, l.was.type) ? { type: l.was.type, category: l.was.category, account: acc(l.was.account), kept: !!l.was.kept } : undefined }))
    })).filter((b) => b.id) : [];
  }
  // seen = which bank-file rows this transaction stands for: one "out" row, one
  // "in" row, or both for a transfer found in two files
  function loadSeen(t) {
    const from = t && t.seen && typeof t.seen === "object" ? t.seen : {}, seen = {};
    ["in", "out"].forEach((d) => { if (from[d]) seen[d] = String(from[d]).slice(0, 400); });
    if (t && t.key && !t.seen) seen[dirOf(t)] = String(t.key).slice(0, 400); // saved by an earlier version
    return seen;
  }
  function rawNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0; }

  // ---------- tabs ----------
  let tabNow = "overview", beforeImport = "overview";
  const leaveImport = () => switchTab(beforeImport);
  function switchTab(name) {
    if (txEditor.isInline()) txEditor.close();
    if (billEditor.isInline()) billEditor.close();
    const names = ["overview", "transactions", "bills", "debt", "import"];
    if (names.indexOf(name) === -1) name = "overview";
    // Import opens over the tabs: Android Back returns to the tab you were on
    if (name === "import" && tabNow !== "import") { beforeImport = tabNow; window.Liferig.openSub(leaveImport); }
    else if (name !== "import" && tabNow === "import") { window.Liferig.closeSub(leaveImport); if (!importCtx) clearImport(); }
    tabNow = name;
    $("tab-import").classList.toggle("dir-on", name === "import");
    els.tabs.forEach((b) => {
      const on = b.dataset.tab === name;
      b.classList.toggle("active", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
      // With large text the tabs can be wider than the screen: keep the current one in view
      if (on) b.parentNode.scrollLeft = b.offsetLeft + (b.offsetWidth - b.parentNode.clientWidth) / 2;
    });
    names.forEach((p) => { $("sp-panel-" + p).hidden = (p !== name); });
    if (name === "overview") renderOverview(); // debts or bills may have changed
    document.dispatchEvent(new CustomEvent("liferig:tabchange", { detail: { tab: name } }));
  }
  $("tab-import").addEventListener("click", () => switchTab("import"));
  els.tabs.forEach((b) => b.addEventListener("click", () => {
    const moved = b.dataset.tab !== tabNow;
    switchTab(b.dataset.tab);
    if (moved) window.Liferig.glideName(b, $("sp-panel-" + tabNow));
  }));

  // ---------- overview ----------
  function renderOverview() {
    const hasAny = state.transactions.length > 0 || state.bills.length > 0 || state.accounts.some((a) => a.start) || window.Liferig.getDebtSummary().count > 0;
    $("sp-empty").hidden = hasAny;
    $("sp-overview").hidden = !hasAny;
    if (!hasAny) return;

    const sum = summarize(ovMonth), plan = budgetPlan(ovMonth);
    $("ov-month").textContent = monthLabel(ovMonth);
    $("ov-this").hidden = ovMonth === currentMonthKey();
    $("ov-prev").classList.toggle("dir-on", ovMonth < currentMonthKey());
    $("ov-next").classList.toggle("dir-on", ovMonth > currentMonthKey());

    $("ov-spent").textContent = money0(sum.spent);
    $("ov-spent-sub").textContent = plan.toCome >= 0.5 ? "plus " + money0(plan.toCome) + " to come" : plural(sum.expenseCount, "expense");
    $("ov-income").textContent = money0(sum.income);
    $("ov-income-sub").textContent = sum.incomeCount === 1 ? "1 income entry" : sum.incomeCount + " income entries";
    const netEl = $("ov-net");
    netEl.textContent = signed(sum.net, 0);
    netEl.classList.toggle("val-neg", sum.net < 0);
    netEl.classList.toggle("val-pos", sum.net > 0 && sum.incomeCount + sum.expenseCount > 0);
    $("ov-net-sub").textContent = plan.toCome >= 0.5 ? signed(sum.net - plan.toCome, 0) + " after what\u2019s to come" : "income minus spending";

    // saved
    const pots = state.accounts.filter((a) => a.savings);
    $("ov-saved-stat").hidden = !pots.length;
    if (pots.length) {
      const saved = savedIn(ovMonth);
      $("ov-saved").textContent = (saved < 0 ? "-" : "") + money0(Math.abs(saved));
      $("ov-saved").classList.toggle("val-neg", saved < 0);
      $("ov-saved-sub").textContent = "into " + pots.map((a) => a.name).join(", ") + ", minus what came out";
    }

    // budget: bills and debt payments set themselves, you choose the rest
    const extra = plan.extra, over = plan.left < 0;
    const leftEl = $("ov-left"), barFill = $("ov-bar-fill"), meta = $("ov-budget-meta");
    const when = ovMonth < currentMonthKey() ? "" : " to come";
    $("ov-b-bills").textContent = money0(plan.bills);
    $("ov-b-bills-sub").textContent = !state.bills.length ? "Add them in the Bills tab" : (plan.billsLeft >= 0.5 ? money0(plan.billsLeft) + when : plan.bills ? "All paid" : "");
    $("ov-b-debt").textContent = money0(plan.debt);
    $("ov-b-debt-sub").textContent = plan.debtLeft >= 0.5 ? money0(plan.debtLeft) + when : "";
    $("ov-b-total").textContent = money0(plan.total);
    if (document.activeElement !== els.budget) els.budget.value = extra > 0 ? extra : "";
    leftEl.classList.toggle("val-neg", extra > 0 && over);
    barFill.classList.remove("warn", "over");
    $("ov-bar-wrap").hidden = !(extra > 0);
    if (extra > 0) {
      const pctUsed = Math.max(0, plan.other / extra * 100);
      leftEl.textContent = (over ? "-" : "") + money0(Math.abs(plan.left));
      $("ov-left-sub").textContent = "of " + money0(extra) + ", after bills and debt";
      barFill.style.width = Math.min(100, pctUsed).toFixed(1) + "%";
      if (over) barFill.classList.add("over");
      else if (pctUsed >= 75) barFill.classList.add("warn");
      meta.innerHTML = "<strong>" + esc(money0(plan.other)) + "</strong> of " + esc(money0(extra)) + " spent on everything else \u00b7 " +
        (over ? esc(money0(-plan.left)) + " over" : esc(money0(plan.left)) + " left");
    } else {
      leftEl.textContent = "—";
      $("ov-left-sub").textContent = "Set an amount below";
      meta.innerHTML = "<strong>" + esc(money0(plan.other)) + "</strong> spent on everything else. Enter an amount above to see what\u2019s left.";
    }

    // category breakdown
    const catList = $("ov-cat-list"), catEmpty = $("ov-cat-empty");
    if (!sum.cats.length) {
      catEmpty.hidden = false;
      catList.innerHTML = "";
    } else {
      catEmpty.hidden = true;
      catList.innerHTML = sum.cats.map((c) =>
        '<div class="cat-row">' +
          '<div class="cat-name">' + esc(c.label) + '</div>' +
          '<div class="cat-amt">' + esc(money0(c.amount)) + ' · ' + Math.round(c.pct) + '%</div>' +
          '<div class="cat-bar"><div class="cat-bar-fill" style="width:' + Math.max(2, Math.min(100, c.pct)).toFixed(1) + '%"></div></div>' +
        '</div>'
      ).join("");
    }

    // recent transactions (latest 5 of the selected month)
    const recent = sum.txs.slice(0, 5);
    $("ov-recent-empty").hidden = recent.length > 0;
    $("ov-recent").innerHTML = recent.length ? renderTxGroups(recent, { showActions: false, showDate: false }) : "";
    renderFixes();
    renderBalances();
    const d = window.Liferig.getDebtSummary();
    $("ov-debt").hidden = !d.count;
    if (d.count) {
      $("ov-debt-total").textContent = money0(d.totalDebt);
      $("ov-debt-pay").textContent = d.planCount ? money0(d.budget) : "\u2014";
      $("ov-debt-free").textContent = !d.planCount ? "\u2014" : d.finished ? d.dateLabel : "Not on track";
      $("ov-debt-sub").textContent = !d.planCount ? "No debts in the payoff plan" : !d.finished ? "Payments are too low" : d.missed.length ? "Misses the payoff date for " + d.missed.join(", ") : d.strategy + " plan";
    }
  }
  $("ov-debt-open").addEventListener("click", () => switchTab("debt"));

  // ---------- transaction list rendering ----------
  function txRowHtml(t, opts) {
    const isInc = t.type === "income";
    const cat = CAT_LABELS[t.category] || "Other";
    const subParts = [];
    if (opts.showDate) subParts.push(t.date);
    const from = accName(t.account), to = accName(t.toAccount);
    if (t.type === "transfer" && (from || to)) subParts.push((from || "?") + " \u2192 " + (to || "?"));
    else if (from) subParts.push(from);
    if (t.notes) subParts.push(t.notes);
    if (t.source === "csv") subParts.push("Imported");
    const actions = opts.showActions
      ? '<div class="tx-actions">' +
          (pendingTxDeleteId === t.id
            ? '<button type="button" class="btn small danger" data-tx-del="' + esc(t.id) + '">Delete?</button>' +
              '<button type="button" class="btn secondary small" data-tx-nodel="' + esc(t.id) + '">Cancel</button>'
            : '<button type="button" class="btn secondary small" data-tx-edit="' + esc(t.id) + '">Edit</button>' +
              '<button type="button" class="btn secondary small" data-tx-del="' + esc(t.id) + '">Delete</button>') +
        '</div>'
      : "";
    return '<div class="tx-row" data-tx-row="' + esc(t.id) + '">' +
      '<div class="tx-main">' +
        '<div class="tx-title"><span>' + esc(t.description) + '</span><span class="badge">' + esc(cat) + '</span></div>' +
        (subParts.length ? '<div class="tx-sub">' + esc(subParts.join(" · ")) + '</div>' : "") +
      '</div>' +
      '<div class="tx-amt ' + (isInc ? "income" : "expense") + '">' + esc(t.type === "transfer" ? money(t.amount, 2) : signed(isInc ? t.amount : -t.amount, 2)) + '</div>' +
      actions +
    '</div>';
  }

  function renderTxGroups(list, opts) {
    const groups = [];
    list.forEach((t) => {
      const last = groups[groups.length - 1];
      if (last && last.date === t.date) last.items.push(t);
      else groups.push({ date: t.date, items: [t] });
    });
    return groups.map((g) => {
      let dayNet = 0;
      g.items.forEach((t) => { dayNet += t.type === "income" ? t.amount : (t.type === "expense" ? -t.amount : 0); });
      return '<div class="tx-day">' +
        '<div class="tx-day-head">' +
          '<span>' + esc(dayHeading(g.date)) + '</span>' +
          '<span class="tx-day-total' + (dayNet > 0 ? " amt-income" : "") + '">' + esc(signed(dayNet, 2)) + '</span>' +
        '</div>' +
        '<div class="tx-day-rows">' + g.items.map((t) => txRowHtml(t, opts)).join("") + '</div>' +
      '</div>';
    }).join("");
  }

  function catOptions(type, selected) {
    return catsFor(type).map((c) => '<option value="' + c.key + '"' + (c.key === selected ? " selected" : "") + '>' + esc(c.label) + '</option>').join("");
  }
  function fillCategorySelect(sel, mode) {
    sel.innerHTML = (mode === "all" ? '<option value="all">All categories</option>' : "") +
      CATEGORIES.map((c) => '<option value="' + c.key + '">' + esc(c.label) + '</option>').join("");
  }

  function filteredTxs() {
    const q = txFilters.search.trim().toLowerCase();
    return state.transactions.filter((t) => {
      if (txFilters.month !== "all" && t.date.slice(0, 7) !== txFilters.month) return false;
      if (txFilters.category !== "all" && t.category !== txFilters.category) return false;
      if (txFilters.type !== "all" && t.type !== txFilters.type) return false;
      if (txFilters.account === "none") { if (t.account && (t.type !== "transfer" || t.toAccount)) return false; }
      else if (txFilters.account !== "all" && t.account !== txFilters.account && t.toAccount !== txFilters.account) return false;
      if (q) {
        const hay = (t.description + " " + accName(t.account) + " " + accName(t.toAccount) + " " + (t.notes || "") + " " + (CAT_LABELS[t.category] || "")).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    }).sort(sortTxDesc);
  }

  function renderTransactions() {
    txEditor.park();
    // month filter options: months that have data, plus the current month
    const set = {};
    state.transactions.forEach((t) => { set[t.date.slice(0, 7)] = true; });
    set[currentMonthKey()] = true;
    if (txFilters.month !== "all") set[txFilters.month] = true;
    const months = Object.keys(set).sort().reverse();
    els.fMonth.innerHTML = '<option value="all">All time</option>' +
      months.map((mk) => '<option value="' + esc(mk) + '">' + esc(monthLabel(mk)) + '</option>').join("");
    els.fMonth.value = txFilters.month;
    els.fCat.value = txFilters.category;
    els.fType.value = txFilters.type;
    if (document.activeElement !== els.fSearch) els.fSearch.value = txFilters.search;

    const all = filteredTxs();
    let spent = 0, income = 0;
    all.forEach((t) => { if (t.type === "income") income += t.amount; else if (t.type === "expense") spent += t.amount; });
    $("tx-summary").innerHTML = "<strong>" + esc(plural(all.length, "transaction")) + "</strong> · Spent " +
      esc(money0(spent)) + " · Income " + esc(money0(income));

    const shown = all.slice(0, visibleLimit);
    $("tx-empty").hidden = all.length > 0;
    if (all.length === 0) {
      $("tx-empty").textContent = state.transactions.length
        ? "No transactions match these filters."
        : "No transactions yet.";
    }
    els.txList.innerHTML = shown.length ? renderTxGroups(shown, { showActions: true, showDate: false }) : "";
    if (all.length > visibleLimit) {
      els.txMore.hidden = false;
      els.txMore.textContent = "Show more (" + (all.length - visibleLimit) + " remaining)";
    } else {
      els.txMore.hidden = true;
    }
    if (txEditor.isInline()) placeUnderTx($("tx-panel"));
  }
  function placeUnderTx(panel) {
    const row = Array.from(els.txList.querySelectorAll("[data-tx-row]")).find((r) => r.dataset.txRow === editingTxId);
    if (row) row.after(panel); else txEditor.close();
  }

  // ---------- manual add / edit / delete ----------
  function setFormType(type) {
    formType = TYPE_LABELS[type] ? type : "expense";
    const cur = els.cat.value;
    els.cat.innerHTML = catOptions(formType, catFits(cur, formType) ? cur : (formType === "expense" ? state.lastUsed.category : ""));
    const moving = formType === "transfer";
    $("tx-cat-field").hidden = moving;
    $("tx-error").hidden = true;
    $("tx-to-field").hidden = !moving;
    $("tx-account-label").textContent = moving ? "From" : (formType === "income" ? "Paid into" : "Paid from");
    els.typeBtns.forEach((b) => {
      const on = b.dataset.txtype === formType;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  els.typeBtns.forEach((b) => b.addEventListener("click", () => setFormType(b.dataset.txtype)));

  function txError(msg, field) {
    els.error.textContent = msg;
    els.error.hidden = false;
    if (field) field.focus();
  }
  const txEditor = window.Liferig.makeEditor($("tx-panel"), () => { editingTxId = null; });
  function setAccounts(from, to) {
    document.querySelectorAll("#tx-panel .acc-new").forEach((x) => x.remove());
    els.account.value = hasAccount(from) ? from : "";
    els.to.value = hasAccount(to) ? to : "";
  }
  function resetTxForm() {
    catTouched = false;
    editingTxId = null;
    els.amount.value = "";
    els.desc.value = "";
    els.notes.value = "";
    setAccounts(state.lastUsed.account, "");
    els.date.value = todayIso();
    setFormType("expense");
    els.cat.value = catFits(state.lastUsed.category, "expense") ? state.lastUsed.category : "groceries";
    $("tx-form-title").textContent = "Add transaction";
    els.save.textContent = "Add transaction";
    els.error.hidden = true;
    els.error.textContent = "";
  }

  function saveTx() {
    const amount = parseAmount(els.amount.value);
    const date = els.date.value;
    const moving = formType === "transfer";
    const description = els.desc.value.trim().replace(/\s+/g, " ") || (moving ? "Transfer" : "");
    const category = moving ? "transfer" : (CAT_LABELS[els.cat.value] ? els.cat.value : "uncategorized");
    const account = hasAccount(els.account.value) ? els.account.value : "";
    const toAccount = moving && hasAccount(els.to.value) ? els.to.value : "";
    const notes = els.notes.value.trim();

    if (!(isFinite(amount) && amount > 0)) return txError("Enter an amount greater than 0.", els.amount);
    if (!validIso(date)) return txError("Pick a valid date.", els.date);
    if (!description) return txError("Add a short description.", els.desc);
    if (els.account.value === "__new" || (moving && els.to.value === "__new")) return txError("Finish adding the new account first.");
    if (moving && account && account === toAccount) return txError("From and To have to be different accounts.", els.to);
    const cleanAmount = Math.round(amount * 100) / 100;

    if (editingTxId) {
      const t = state.transactions.find((x) => x.id === editingTxId);
      if (t) {
        t.amount = cleanAmount; t.date = date; t.description = description.slice(0, 80);
        t.type = formType; t.category = category; t.notes = notes.slice(0, 200);
        t.account = account; t.toAccount = toAccount;
        t.kept = !moving;
        if (moving && !t.dir) t.dir = "out";
        if (t.source === "csv") remember(dirOf(t), description, formType, category, dirOf(t) === "in" ? account : toAccount);
      }
      if (formType === "expense") state.lastUsed.category = category;
      save(); txEditor.close(); renderAll();
      toast("Transaction updated");
    } else {
      state.transactions.push({
        id: "tx_" + uid(), date, description: description.slice(0, 80), amount: cleanAmount,
        type: formType, category, notes: notes.slice(0, 200), source: "manual", batchId: null, createdAt: Date.now(),
        account, toAccount, seen: {}, kept: !moving, sideOk: false, apart: []
      });
      if (account) state.lastUsed.account = account;
      if (formType === "expense") state.lastUsed.category = category;
      ovMonth = date.slice(0, 7);
      if (txFilters.month !== "all") txFilters.month = ovMonth;
      visibleLimit = PAGE_SIZE;
      save(); txEditor.close(); renderAll();
      document.dispatchEvent(new CustomEvent("liferig:datachange"));
      toast("Transaction added");
    }
  }

  function startEditTx(id) {
    const t = state.transactions.find((x) => x.id === id);
    if (!t) return;
    txEditor.close();
    clearPendingTxDelete();
    renderTransactions();
    els.error.hidden = true;
    editingTxId = id;
    els.amount.value = t.amount;
    els.date.value = t.date;
    els.desc.value = t.description;
    els.notes.value = t.notes || "";
    setFormType(t.type);
    setAccounts(t.account, t.toAccount);
    els.cat.value = catFits(t.category, t.type) ? t.category : "uncategorized";
    $("tx-form-title").textContent = "Edit transaction";
    els.save.textContent = "Save changes";
    txEditor.openInline(placeUnderTx);
  }

  function clearPendingTxDelete() {
    clearTimeout(txDeleteTimer);
    pendingTxDeleteId = null;
  }

  let catTouched = false;
  els.cat.addEventListener("change", () => { catTouched = true; });
  els.desc.addEventListener("input", () => {
    if (editingTxId || catTouched) return;
    const rule = state.rules[ruleKey(formType === "income" ? "in" : "out", els.desc.value)];
    const guess = rule && rule.type === formType ? rule.category : autoCategory(els.desc.value, formType);
    if (guess) els.cat.value = guess;
  });
  els.save.addEventListener("click", saveTx);
  els.cancel.addEventListener("click", () => txEditor.close());
  [els.amount, els.date, els.desc, els.notes].forEach((input) => {
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); saveTx(); }
    });
  });

  els.txList.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn || btn.closest("#tx-panel")) return;
    if (btn.dataset.txEdit) {
      startEditTx(btn.dataset.txEdit);
    } else if (btn.dataset.txNodel) {
      clearPendingTxDelete();
      renderTransactions();
    } else if (btn.dataset.txDel) {
      const t = state.transactions.find((x) => x.id === btn.dataset.txDel);
      if (!t) return;
      if (pendingTxDeleteId !== t.id) {
        clearPendingTxDelete();
        pendingTxDeleteId = t.id;
        renderTransactions();
        txDeleteTimer = setTimeout(() => {
          if (pendingTxDeleteId === t.id) { pendingTxDeleteId = null; renderTransactions(); }
        }, 4000);
        return;
      }
      clearPendingTxDelete();
      state.transactions = state.transactions.filter((x) => x.id !== t.id);
      if (editingTxId === t.id) txEditor.close();
      save(); renderAll();
      toast("Transaction removed");
    }
  });

  // ---------- filters ----------
  els.fMonth.addEventListener("change", () => { txFilters.month = els.fMonth.value; visibleLimit = PAGE_SIZE; renderTransactions(); });
  els.fCat.addEventListener("change", () => { txFilters.category = els.fCat.value; visibleLimit = PAGE_SIZE; renderTransactions(); });
  els.fType.addEventListener("change", () => { txFilters.type = els.fType.value; visibleLimit = PAGE_SIZE; renderTransactions(); });
  els.fAccount.addEventListener("change", () => { txFilters.account = els.fAccount.value; visibleLimit = PAGE_SIZE; renderTransactions(); });
  els.fSearch.addEventListener("input", () => { txFilters.search = els.fSearch.value; visibleLimit = PAGE_SIZE; renderTransactions(); });
  els.txMore.addEventListener("click", () => { visibleLimit += PAGE_SIZE; renderTransactions(); });

  // ---------- overview events ----------
  $("ov-prev").addEventListener("click", () => { ovMonth = shiftMonth(ovMonth, -1); renderOverview(); });
  $("ov-next").addEventListener("click", () => { ovMonth = shiftMonth(ovMonth, 1); renderOverview(); });
  $("ov-this").addEventListener("click", () => { ovMonth = currentMonthKey(); renderOverview(); });
  els.budget.addEventListener("change", () => {
    const v = parseAmount(els.budget.value);
    state.budget.extra = isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : 0;
    save(); renderOverview();
    toast(state.budget.extra > 0 ? "Budget saved" : "Budget removed");
  });
  $("ov-view-all").addEventListener("click", () => {
    txFilters.month = ovMonth;
    txFilters.category = "all"; txFilters.type = "all"; txFilters.account = "all"; txFilters.search = "";
    visibleLimit = PAGE_SIZE;
    renderTransactions();
    switchTab("transactions");
  });

  // ---------- empty state buttons ----------
  $("sp-empty-add").addEventListener("click", () => window.Liferig.addTransaction());
  $("sp-add").addEventListener("click", () => window.Liferig.addTransaction());
  $("sp-empty-import").addEventListener("click", () => switchTab("import"));

  // ---------- accounts ----------
  // Expense: account = paid from. Income: account = where it arrived.
  // Transfer: account = from, toAccount = to. Blank means not known.
  const hasAccount = (id) => state.accounts.some((a) => a.id === id);
  const accName = (id) => { const a = state.accounts.find((x) => x.id === id); return a ? a.name : ""; };
  const isSavings = (id) => state.accounts.some((a) => a.id === id && a.savings);
  function accOptions(selected, blank, skip) {
    return '<option value="">' + esc(blank) + '</option>' +
      state.accounts.filter((a) => a.id !== skip).map((a) => '<option value="' + esc(a.id) + '"' + (a.id === selected ? " selected" : "") + '>' + esc(a.name) + '</option>').join("") +
      '<option value="__new">New account\u2026</option>';
  }
  function fillAccountSelects() {
    const keep = (sel, blank) => { const v = sel.value; sel.innerHTML = accOptions(hasAccount(v) ? v : "", blank); };
    keep(els.account, "Not set");
    keep(els.to, "Not set");
    keep(els.impAccount, "Choose account");
    if (["all", "none"].indexOf(txFilters.account) < 0 && !hasAccount(txFilters.account)) txFilters.account = "all";
    els.fAccount.innerHTML = '<option value="all">All accounts</option>' + state.accounts.map((a) => '<option value="' + esc(a.id) + '">' + esc(a.name) + '</option>').join("") + '<option value="none">No account</option>';
    els.fAccount.value = txFilters.account;
    $("tx-f-account-field").hidden = !state.accounts.length;
  }
  function addAccount(name, savings) {
    const clean = String(name || "").trim().replace(/\s+/g, " ").slice(0, 40);
    if (!clean) { toast("Give the account a name"); return ""; }
    const same = state.accounts.find((a) => a.name.toLowerCase() === clean.toLowerCase());
    if (same) return same.id;
    const a = { id: "acc_" + uid(), name: clean, savings: !!savings };
    state.accounts.push(a);
    save();
    fillAccountSelects();
    renderAccounts();
    return a.id;
  }
  // "New account..." in any account list opens a small box right under it
  document.addEventListener("change", (e) => {
    const sel = e.target;
    if (!sel.classList || !sel.classList.contains("acc-select")) return;
    const old = sel.nextElementSibling;
    if (old && old.classList.contains("acc-new")) old.remove();
    if (sel.value !== "__new") return;
    e.stopImmediatePropagation();
    const box = document.createElement("div");
    box.className = "acc-new";
    box.innerHTML = '<input type="text" maxlength="40" autocomplete="off" placeholder="Account name" aria-label="New account name">' +
      '<label class="check"><input type="checkbox"> Savings</label><button type="button" class="btn small">Add</button>';
    sel.after(box);
    const input = box.querySelector("input");
    const add = () => {
      const id = addAccount(input.value, box.querySelector('[type="checkbox"]').checked);
      if (!id) { input.focus(); return; }
      box.remove();
      if (!Array.from(sel.options).some((o) => o.value === id)) sel.insertBefore(new Option(accName(id), id), sel.lastElementChild);
      sel.value = id;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    };
    box.querySelector("button").addEventListener("click", (ev) => { ev.stopPropagation(); add(); });
    input.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); add(); } });
    input.focus();
  }, true);

  let pendingAccDelete = "";
  function renderAccounts() {
    $("acc-empty").hidden = state.accounts.length > 0;
    renderSlate();
    $("acc-list").innerHTML = state.accounts.map((a) => '<div class="acc-row">' +
      '<input type="text" maxlength="40" autocomplete="off" aria-label="Account name" value="' + esc(a.name) + '" data-acc-name="' + esc(a.id) + '">' +
      '<label class="check"><input type="checkbox" data-acc-savings="' + esc(a.id) + '"' + (a.savings ? " checked" : "") + '> Savings</label>' +
      '<button type="button" class="btn small ' + (pendingAccDelete === a.id ? "danger" : "secondary") + '" data-acc-del="' + esc(a.id) + '">' + (pendingAccDelete === a.id ? "Remove?" : "Remove") + '</button>' +
    '</div>').join("");
  }
  $("acc-list").addEventListener("change", (e) => {
    const d = e.target.dataset, a = state.accounts.find((x) => x.id === (d.accName || d.accSavings));
    if (!a) return;
    if (d.accName) a.name = e.target.value.trim().replace(/\s+/g, " ").slice(0, 40) || a.name;
    else a.savings = e.target.checked;
    save(); fillAccountSelects(); renderAll();
  });
  $("acc-list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-acc-del]");
    if (!btn) return;
    const id = btn.dataset.accDel;
    if (pendingAccDelete !== id) {
      pendingAccDelete = id;
      setTimeout(() => { if (pendingAccDelete === id) { pendingAccDelete = ""; renderAccounts(); } }, 4000);
      renderAccounts();
      return;
    }
    // Its transactions stay, just without an account
    pendingAccDelete = "";
    state.accounts = state.accounts.filter((a) => a.id !== id);
    state.transactions.forEach((t) => { if (t.account === id) t.account = ""; if (t.toAccount === id) t.toAccount = ""; });
    Object.keys(state.rules).forEach((k) => { if (state.rules[k].other === id) state.rules[k].other = ""; });
    if (state.lastUsed.account === id) state.lastUsed.account = "";
    save(); fillAccountSelects(); renderAll();
    toast("Account removed");
  });
  const addFromSettings = () => {
    if (!addAccount($("acc-name").value, $("acc-savings").checked)) return;
    $("acc-name").value = ""; $("acc-savings").checked = false;
  };
  $("acc-add").addEventListener("click", addFromSettings);
  $("acc-name").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addFromSettings(); } });

  // Money into savings accounts minus money out of them, from transfers only
  function savedIn(month) {
    return state.transactions.reduce((sum, t) => {
      if (t.type !== "transfer" || t.date.slice(0, 7) !== month) return sum;
      const into = isSavings(t.toAccount), out = isSavings(t.account);
      return into === out ? sum : sum + (into ? t.amount : -t.amount);
    }, 0);
  }


  // ---------- transfers to check ----------
  const flowIn = (t) => (t.type === "transfer" ? t.toAccount : t.account);
  // Does this row read like money moving between accounts?
  function readsLikeTransfer(t) {
    const w = words(t.description);
    if (/ fees? /.test(w)) return false;
    return isETransfer(t.description) || / (transfer|transfers|xfer|tfr|trf) /.test(w) ||
      state.accounts.some((a) => a.id !== t.account && a.name.length > 4 && w.indexOf(words(a.name)) >= 0);
  }
  function transferChecks() {
    const none = { twice: [], pairs: [], singles: [], blank: [], missing: [], waiting: [], count: 0 };
    if (state.accounts.length < 2) return none;
    const day = {}, like = {};
    state.transactions.forEach((t) => { day[t.id] = dn(t.date); like[t.id] = t.type !== "transfer" && readsLikeTransfer(t); });

    // Seen in one bank's file, but not in the other's even though that file covers the day
    function lost(t) {
      if (t.type !== "transfer" || !t.account || !t.toAccount || !t.seen.in === !t.seen.out) return false;
      const other = t.seen.in ? t.account : t.toAccount;
      let first = Infinity, last = -Infinity;
      state.transactions.forEach((x) => {
        [["out", x.account], ["in", flowIn(x)]].forEach((side) => {
          if (!x.seen[side[0]] || side[1] !== other) return;
          const d = dn(sideDate(x, side[0]));
          first = Math.min(first, d); last = Math.max(last, d);
        });
      });
      return first <= day[t.id] && last > day[t.id] + 3;
    }

    // 0. One bank row that came in twice, on slightly different days, from two files
    const used = {}, twice = [], rows = {}, from = {};
    state.imports.forEach((b) => b.links.forEach((l) => { if (l.seen) from[l.id + l.dir] = b.id; }));
    state.transactions.forEach((t) => ["in", "out"].forEach((d) => {
      const a = d === "in" ? flowIn(t) : t.account;
      if (!t.seen[d] || !a || !(t.type === "transfer" || like[t.id])) return;
      const k = d + a + cents(t.amount);
      (rows[k] = rows[k] || []).push({ t: t, day: dn(sideDate(t, d)), batch: from[t.id + d] || t.batchId, alone: !t.seen[d === "in" ? "out" : "in"], dir: d });
    }));
    Object.keys(rows).forEach((k) => rows[k].sort((a, b) => a.day - b.day).forEach((x, i, l) => {
      const y = l.slice(i + 1).find((z) => z.t !== x.t && z.day > x.day && (z.day - x.day === 1 || (z.day - x.day <= 3 && [x, z].some((e) => e.alone && lost(e.t)))) && z.batch !== x.batch && (x.alone || z.alone) && !used[z.t.id] && x.t.apart.indexOf(z.t.id) < 0);
      if (!y || used[x.t.id]) return;
      // Keep the one that already has both sides
      const keep = y.alone ? x : y, extra = y.alone ? y : x;
      used[x.t.id] = used[y.t.id] = true;
      twice.push({ keep: keep.t, extra: extra.t, dir: x.dir });
    }));

    // 1. Money out of one account and into another that are really one move
    const ins = {};
    state.transactions.forEach((t) => {
      if (t.type === "income" || (t.type === "transfer" && !t.seen.out)) (ins[cents(t.amount)] = ins[cents(t.amount)] || []).push(t);
    });
    const found = [];
    state.transactions.forEach((o) => {
      if (!(o.type === "expense" || (o.type === "transfer" && !o.seen.in))) return;
      (ins[cents(o.amount)] || []).forEach((i) => {
        if (i === o || o.apart.indexOf(i.id) >= 0) return;
        const gap = Math.abs(day[o.id] - day[i.id]), om = o.type === "transfer", im = i.type === "transfer";
        if (gap > 7 || (gap > 3 && !((om || like[o.id]) && (im || like[i.id])))) return;
        const from = o.account, to = flowIn(i);
        if (from && to && from === to) return;
        if (om && o.toAccount && to && o.toAccount !== to) return;
        if (im && i.account && from && i.account !== from) return;
        if (om && im) { if (!(o.seen.out && i.seen.in)) return; }
        else if (om) { if (!like[i.id] && !(o.toAccount && o.toAccount === to)) return; }
        else if (im) { if (!like[o.id] && !(i.account && i.account === from)) return; }
        else if (!like[o.id] && !like[i.id]) return;
        found.push({ out: o, in: i, gap: gap });
      });
    });
    const pairs = [];
    const options = {};
    found.forEach((p) => [p.out.id, p.in.id].forEach((id) => { options[id] = (options[id] || 0) + 1; }));
    found.sort((a, b) => a.gap - b.gap).forEach((p) => {
      if (used[p.out.id] || used[p.in.id]) return;
      used[p.out.id] = used[p.in.id] = true;
      // Clear enough to join without looking at each one
      p.sure = p.gap <= 3 && !!p.out.account && !!flowIn(p.in) && [p.out, p.in].every((t) => t.type === "transfer" || like[t.id]) && options[p.out.id] === 1 && options[p.in.id] === 1;
      pairs.push(p);
    });

    // 2. Income or spending that reads like a transfer. Rows with the same name are asked about once.
    const groups = {}, bills = state.bills.map(billName).filter((n) => n.trim());
    state.transactions.forEach((t) => {
      if (used[t.id] || t.kept || !like[t.id]) return;
      const dir = t.type === "income" ? "in" : "out", k = canRemember(t.description) ? ruleKey(dir, t.description) : "";
      if (k && state.rules[k] && state.rules[k].kept) return;
      if (dir === "out" && bills.some((n) => billWords(t.description).indexOf(n) >= 0)) return;
      const g = k ? k + "|" + t.account : t.id;
      (groups[g] = groups[g] || { id: g, dir: dir, own: t.account, list: [] }).list.push(t);
    });

    // 3. Transfers with an account missing, or seen in only one of the two banks' files
    const blank = [], missing = [], waiting = [];
    state.transactions.forEach((t) => {
      if (t.type !== "transfer" || used[t.id]) return;
      if (!t.account || !t.toAccount) { blank.push(t); return; }
      if (t.sideOk || !t.seen.in === !t.seen.out) return;
      (lost(t) ? missing : waiting).push(t);
    });
    const newest = (a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
    const singles = Object.keys(groups).map((k) => groups[k]);
    singles.forEach((g) => g.list.sort(newest));
    singles.sort((a, b) => newest(a.list[0], b.list[0]));
    pairs.sort((a, b) => newest(a.out, b.out));
    [blank, missing, waiting].forEach((l) => l.sort(newest));
    return { twice, pairs, singles, blank, missing, waiting, count: twice.length + pairs.length + singles.length + blank.length + missing.length };
  }

  let fixPick = {}, fixAll = false, fixUndo = null;
  const fixState = () => JSON.stringify([state.transactions, state.rules, state.imports, state.accounts]);
  const fixLine = (t, dir, note, on) => '<div class="fix-line"><span>' + esc(t.description) + '<span class="payoff-meta">' + esc(shortDay(on || t.date) + (note ? " \u00b7 " + note : "")) + '</span></span><span>' + esc(dir ? signed(dir === "in" ? t.amount : -t.amount, 2) : money(t.amount, 2)) + '</span></div>';
  function fixSelect(id, which, label, value, skip) {
    const el = "fix-" + which + "-" + id.replace(/[^\w]+/g, "_");
    return '<div class="fix-sel"><label for="' + esc(el) + '">' + label + '</label><select class="acc-select" id="' + esc(el) + '" data-fix-pick="' + esc(id) + '" data-which="' + which + '">' + accOptions(value, "Choose account", skip) + '</select></div>';
  }
  // From and To for a row: your pick, what's known, or a good guess
  function fixAccounts(id, own, dir, t) {
    const p = fixPick[id] || {}, mine = p.own || own;
    let other = p.other;
    if (!other) {
      const w = words(t.description), rule = state.rules[ruleKey(dir, t.description)];
      const named = state.accounts.find((a) => a.id !== mine && a.name.length > 4 && w.indexOf(words(a.name)) >= 0);
      const rest = state.accounts.filter((a) => a.id !== mine);
      other = named ? named.id : rule && rule.other && rule.other !== mine ? rule.other : mine && rest.length === 1 ? rest[0].id : "";
    }
    return { own: mine || "", other: other || "" };
  }
  function renderFixes() {
    const c = transferChecks(), items = [];
    const btn = (act, id, text, second) => '<button type="button" class="btn small' + (second ? " secondary" : "") + '" data-fix="' + act + '" data-id="' + esc(id) + '">' + text + '</button>';
    const clear = c.pairs.filter((p) => p.sure).length;
    if (clear > 1) items.push('<div class="fix-item"><div class="fix-q">' + clear + ' transfers match</div><div class="payoff-meta">Same amount, two of your accounts, within 3 days.</div><div class="fix-acts">' + btn("joinall", "", "Join all " + clear) + '</div></div>');
    c.twice.forEach((p) => items.push('<div class="fix-item"><div class="fix-q">Is this the same one, listed twice?</div>' +
      [p.keep, p.extra].map((t) => fixLine(t, p.dir, accName(p.dir === "in" ? flowIn(t) : t.account), sideDate(t, p.dir))).join("") +
      '<div class="fix-acts">' + btn("drop", p.keep.id + "+" + p.extra.id, "Yes, remove the extra") + btn("apart", p.keep.id + "+" + p.extra.id, "No, separate", true) + '</div></div>'));
    c.pairs.forEach((p) => items.push('<div class="fix-item"><div class="fix-q">Is this one transfer?</div>' +
      fixLine(p.out, "out", accName(p.out.account) || "No account") + fixLine(p.in, "in", accName(flowIn(p.in)) || "No account") +
      '<div class="fix-acts">' + btn("join", p.out.id + "+" + p.in.id, "Yes, join them") + btn("apart", p.out.id + "+" + p.in.id, "No, separate", true) + '</div></div>'));
    c.singles.forEach((g) => {
      const t = g.list[0], a = fixAccounts(g.id, g.own, g.dir, t), what = g.dir === "in" ? "income" : "spending";
      items.push('<div class="fix-item"><div class="fix-q">Is this a transfer? It\u2019s marked as ' + what + '.</div>' +
        fixLine(t, g.dir, accName(g.own)) +
        (g.list.length > 1 ? '<div class="payoff-meta">Your answer also covers ' + (g.list.length - 1) + ' more with this name</div>' : "") +
        (g.own ? "" : fixSelect(g.id, "own", g.dir === "in" ? "Into" : "From", a.own, "")) +
        fixSelect(g.id, "other", g.dir === "in" ? "From" : "To", a.other, a.own) +
        '<div class="fix-acts">' + btn("move", g.id, "Yes, it\u2019s a transfer") + btn("keep", g.id, "No, it\u2019s " + what, true) + '</div></div>');
    });
    c.blank.forEach((t) => {
      const p = fixPick[t.id] || {}, from = t.account || p.own || "", to = t.toAccount || p.other || "";
      items.push('<div class="fix-item"><div class="fix-q">Which accounts was this transfer between?</div>' + fixLine(t, "", (accName(t.account) || "?") + " \u2192 " + (accName(t.toAccount) || "?")) +
        (t.account ? "" : fixSelect(t.id, "own", "From", from, to)) + (t.toAccount ? "" : fixSelect(t.id, "other", "To", to, from)) +
        '<div class="fix-acts">' + btn("fill", t.id, "Save") + btn("edit", t.id, "Edit", true) + '</div></div>');
    });
    c.missing.forEach((t) => {
      const other = accName(t.seen.in ? t.account : t.toAccount);
      items.push('<div class="fix-item"><div class="fix-q">Not found in ' + esc(other) + '\u2019s file</div>' + fixLine(t, "", accName(t.account) + " \u2192 " + accName(t.toAccount)) +
        '<div class="fix-acts">' + btn("edit", t.id, "Edit") + btn("fine", t.id, "It\u2019s fine", true) + '</div></div>');
    });
    const more = items.length > 4 && !fixAll ? items.length - 3 : 0;
    let html = (more ? items.slice(0, 3) : items).join("") + (more ? '<div class="fix-item"><button type="button" class="btn secondary small" data-fix="all">Show ' + more + ' more</button></div>' : "");
    if (c.waiting.length) {
      const by = {};
      c.waiting.forEach((t) => { const id = t.seen.in ? t.account : t.toAccount; (by[id] = by[id] || []).push(t); });
      Object.keys(by).forEach((id) => {
        html += '<details class="fix-item fix-wait"><summary>' + plural(by[id].length, "transfer") + ' waiting for ' + esc(accName(id)) + '\u2019s file</summary>' +
          by[id].map((t) => fixLine(t, "", accName(t.account) + " \u2192 " + accName(t.toAccount))).join("") + '</details>';
      });
    }
    const canUndo = !!fixUndo && fixUndo.after === fixState();
    if (!html && canUndo) html = '<div class="mini-empty">All transfers are sorted.</div>';
    $("ov-fix").hidden = !html;
    $("fix-undo").hidden = !canUndo;
    $("fix-list").innerHTML = html;
  }

  // Two halves become one transfer, kept as the row the money left from
  function joinHalves(o, i) {
    const from = o.account || (i.type === "transfer" ? i.account : ""), to = flowIn(i) || (o.type === "transfer" ? o.toAccount : "");
    if (o.source === "csv") remember("out", o.description, "transfer", "transfer", to);
    if (i.source === "csv") remember("in", i.description, "transfer", "transfer", from);
    o.type = "transfer"; o.category = "transfer"; o.dir = "out"; o.kept = false;
    o.account = from; o.toAccount = to;
    if (i.seen.in) o.seen.in = i.seen.in;
    if (i.notes && o.notes.indexOf(i.notes) < 0) o.notes = (o.notes ? o.notes + " \u00b7 " : "") + i.notes;
    o.notes = o.notes.slice(0, 200);
    // Undoing either import still works
    state.imports.forEach((b) => {
      b.links.forEach((l) => { if (l.id === i.id) l.id = o.id; });
      if (b.id === i.batchId && !b.undone) b.links.push({ id: o.id, dir: "in", seen: true, acc: true });
    });
    state.transactions = state.transactions.filter((t) => t !== i);
  }
  function makeTransfer(t, dir, own, other) {
    t.type = "transfer"; t.category = "transfer"; t.dir = dir; t.kept = false;
    t.account = dir === "in" ? other : own;
    t.toAccount = dir === "in" ? own : other;
    // The other bank's half may already be here
    const near = (x) => x !== t && x.type === "transfer" && cents(x.amount) === cents(t.amount) && x.account === t.account && x.toAccount === t.toAccount &&
      Math.abs(dn(x.date) - dn(t.date)) <= 3 && x.seen[dir === "in" ? "out" : "in"] && !x.seen[dir] && t.seen[dir];
    const half = state.transactions.find(near);
    if (half) joinHalves(dir === "in" ? half : t, dir === "in" ? t : half);
  }
  $("fix-list").addEventListener("change", (e) => {
    const d = e.target.dataset;
    if (!d.fixPick || e.target.value === "__new") return;
    (fixPick[d.fixPick] = fixPick[d.fixPick] || {})[d.which] = e.target.value;
    renderFixes();
  });
  $("fix-list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-fix]");
    if (!btn) return;
    const act = btn.dataset.fix, id = btn.dataset.id, find = (x) => state.transactions.find((t) => t.id === x);
    if (act === "all") { fixAll = true; renderFixes(); return; }
    if (act === "edit") { showTx(id); return; }
    const before = fixState();
    let msg = "Saved";
    if (act === "joinall") {
      const l = transferChecks().pairs.filter((p) => p.sure);
      l.forEach((p) => joinHalves(p.out, p.in));
      msg = plural(l.length, "transfer") + " joined";
    } else if (act === "drop") {
      const p = id.split("+"), keep = find(p[0]), extra = find(p[1]);
      if (!keep || !extra) return;
      ["in", "out"].forEach((d) => { if (!keep.seen[d] && extra.seen[d]) keep.seen[d] = extra.seen[d]; });
      if (keep.type === "transfer" && extra.type === "transfer") { keep.account = keep.account || extra.account; keep.toAccount = keep.toAccount || extra.toAccount; }
      state.imports.forEach((b) => { b.links = b.links.filter((l) => l.id !== extra.id); });
      state.transactions = state.transactions.filter((t) => t !== extra);
      msg = "Extra one removed";
    } else if (act === "join" || act === "apart") {
      const p = id.split("+"), o = find(p[0]), i = find(p[1]);
      if (!o || !i) return;
      if (act === "join") { joinHalves(o, i); msg = "Joined into one transfer"; } else { o.apart.push(i.id); i.apart.push(o.id); }
    } else if (act === "move" || act === "keep") {
      const g = transferChecks().singles.find((x) => x.id === id);
      if (!g) return;
      const first = g.list[0];
      if (act === "keep") {
        g.list.forEach((t) => { t.kept = true; });
        const k = canRemember(first.description) ? ruleKey(g.dir, first.description) : "";
        if (k) state.rules[k] = { type: first.type, category: first.category, other: "", kept: true };
      } else {
        const a = fixAccounts(g.id, g.own, g.dir, first);
        if (!a.own || !a.other) { toast("Choose the account first"); btn.closest(".fix-item").querySelector("select").focus(); return; }
        if (a.own === a.other) { toast("From and To have to be different"); return; }
        if (canRemember(first.description)) remember(g.dir, first.description, "transfer", "transfer", a.other);
        g.list.slice().forEach((t) => makeTransfer(t, g.dir, a.own, a.other));
        msg = g.list.length > 1 ? plural(g.list.length, "transfer") + " fixed" : "Marked as a transfer";
      }
    } else if (act === "fill") {
      const t = find(id), p = fixPick[id] || {}, from = t && (t.account || p.own), to = t && (t.toAccount || p.other);
      if (!t) return;
      if (!from || !to) { toast("Choose both accounts first"); return; }
      if (from === to) { toast("From and To have to be different"); return; }
      t.account = from; t.toAccount = to;
    } else if (act === "fine") {
      const t = find(id);
      if (!t) return;
      t.sideOk = true;
    }
    fixUndo = { before: before, after: fixState() };
    save(); renderAll();
    toast(msg);
  });
  $("fix-undo").addEventListener("click", () => {
    if (!fixUndo || fixUndo.after !== fixState()) return;
    const old = JSON.parse(fixUndo.before);
    state.transactions = old[0]; state.rules = old[1]; state.imports = old[2]; state.accounts = old[3];
    fixUndo = null;
    save(); renderAll();
    toast("Undone");
  });
  function showTx(id) {
    const t = state.transactions.find((x) => x.id === id);
    if (!t) return;
    txFilters.month = t.date.slice(0, 7);
    txFilters.category = "all"; txFilters.type = "all"; txFilters.account = "all"; txFilters.search = "";
    els.fSearch.value = "";
    visibleLimit = 1000;
    renderTransactions();
    fillAccountSelects();
    switchTab("transactions");
    startEditTx(id);
  }

  // ---------- account balances ----------
  // Each account can start from a balance on a chosen day. Only money moved from
  // that day on changes it, so older history can stay as it is.
  // A transfer can leave one bank and reach the other on different days.
  function sideDate(t, dir) {
    if (t.type !== "transfer" || !t.seen.in || !t.seen.out) return t.date;
    const d = t.seen[dir].slice(0, 10);
    return validIso(d) ? d : t.date;
  }
  function moves(id) {
    const list = [];
    state.transactions.forEach((t) => {
      if (t.type !== "income" && t.account === id) list.push({ t: t, c: -cents(t.amount), date: sideDate(t, "out") });
      if (t.type !== "expense" && flowIn(t) === id) list.push({ t: t, c: cents(t.amount), date: sideDate(t, "in") });
    });
    return list;
  }
  const balanceAt = (a, through) => moves(a.id).reduce((sum, m) => (m.date >= a.start.date && m.date <= through ? sum + m.c : sum), Math.round(a.start.amount * 100));
  const signedMoney = (c) => (c < 0 ? "-" : "") + money(Math.abs(c) / 100, 2);
  function checkOf(a) {
    if (!a.start || !a.check) return null;
    const diff = Math.round(a.check.bank * 100) - balanceAt(a, a.check.date);
    return { ok: a.check.ok || diff === 0, diff: diff };
  }
  // What could explain the bank having more (diff > 0) or less than the app?
  function reasons(a, diff) {
    const size = Math.abs(diff), out = [], all = moves(a.id), day = (t) => shortDay(t.date);
    const say = (t, why) => { if (out.length < 4) out.push("<strong>" + esc(t.description) + "</strong>, " + esc(day(t)) + ": " + why); };
    all.filter((m) => m.c === -diff && m.date >= a.start.date && m.date <= a.check.date).forEach((m) => say(m.t, m.c < 0 ? "may still be pending at the bank, or counted twice." : "may not have arrived yet, or is counted twice."));
    all.filter((m) => m.c === diff && m.date < a.start.date && dn(m.date) >= dn(a.start.date) - 5).forEach((m) => say(m.t, "is from just before your first day, but may have gone through after it."));
    state.transactions.filter((t) => cents(t.amount) === size && t.date >= a.start.date && t.date <= a.check.date).forEach((t) => {
      if (t.type === "transfer" ? (t.account && t.toAccount) || t.account === a.id || t.toAccount === a.id : t.account) return;
      if (t.type === "transfer" || (t.type === "income") === (diff > 0)) say(t, "has no account set.");
    });
    all.filter((m) => m.t.type === "transfer" && m.c * 2 === -diff && m.date >= a.start.date && m.date <= a.check.date).forEach((m) => say(m.t, "may have From and To the wrong way around."));
    return out;
  }
  let balOpen = "";
  function renderBalances() {
    const today = todayIso(), on = state.accounts.filter((a) => a.start);
    $("ov-accounts").hidden = !state.accounts.length;
    $("bal-start").hidden = on.length > 0;
    let total = 0;
    $("bal-list").innerHTML = on.length ? state.accounts.map((a) => {
      const id = esc(a.id), open = balOpen === a.id, ck = checkOf(a), later = a.start && a.start.date > today;
      let sub = "No starting balance", cls = "payoff-meta", c = 0;
      if (a.start) {
        c = balanceAt(a, today); total += c;
        sub = later ? "Starts " + shortDay(a.start.date) : "Since " + shortDay(a.start.date);
        if (ck) { sub = ck.ok ? "Matched your bank " + shortDay(a.check.date) : "Off by " + money(Math.abs(ck.diff) / 100, 2) + " on " + shortDay(a.check.date); cls += ck.ok ? " bal-ok" : " bal-off"; }
      }
      let result = "";
      if (ck && open) {
        if (ck.ok) result = '<div class="bal-result bal-ok">Matches your bank.</div>';
        else {
          const why = reasons(a, ck.diff);
          result = '<div class="bal-result"><div class="bal-off">The bank has ' + esc(money(Math.abs(ck.diff) / 100, 2)) + (ck.diff > 0 ? " more" : " less") + " than the app.</div>" +
            (why.length ? "<ul><li>" + why.join("</li><li>") + "</li></ul>" : "<ul><li>Nothing that size is in the app. Import " + esc(a.name) + "\u2019s latest file, or look for something still pending.</li></ul>") +
            (transferChecks().count ? "<ul><li>There are also transfers to check above.</li></ul>" : "") +
            '<button type="button" class="btn secondary small" data-bal-use="' + id + '">Use the bank\u2019s number</button></div>';
        }
      }
      return '<div class="bal-item"><button type="button" class="debt-line" data-bal="' + id + '" aria-expanded="' + open + '">' +
        '<span class="debt-line-main"><span class="debt-name">' + esc(a.name) + '</span><span class="' + cls + '">' + esc(sub) + '</span></span>' +
        '<span class="debt-line-amt">' + (a.start ? esc(signedMoney(c)) : "\u2014") + '</span><span class="chev"></span></button>' +
        (open ? '<div class="bal-body">' + (!a.start || later ? '<button type="button" class="btn secondary small" data-bal-set="1">' + (later ? "Change" : "Set") + ' starting balance</button>'
          : '<div class="bal-check"><label for="bal-bank">What does your bank say now?</label><input type="text" inputmode="decimal" autocomplete="off" id="bal-bank" placeholder="0.00"></div>' +
            '<button type="button" class="btn small" data-bal-check="' + id + '">Check</button>' + result) + '</div>' : "") +
        '</div>';
    }).join("") + (on.length > 1 ? '<div class="bal-total"><span>Total</span><span>' + esc(signedMoney(total)) + '</span></div>' : "") : "";
    const first = on.map((a) => a.start.date).sort()[0];
    const lost = first ? state.transactions.filter((t) => t.type !== "transfer" && !t.account && t.date >= first && t.date <= today).length : 0;
    $("bal-note").hidden = !lost;
    $("bal-note").innerHTML = lost ? esc(plural(lost, "transaction")) + (lost === 1 ? " has" : " have") + ' no account, so these balances leave ' + (lost === 1 ? "it" : "them") + ' out. <button type="button" class="link-btn" data-bal-lost="1">Show</button>' : "";
  }
  function checkBank(id) {
    const a = state.accounts.find((x) => x.id === id), v = parseAmount($("bal-bank").value);
    if (!a || !a.start) return;
    if (!isFinite(v)) { toast("Enter the balance from your bank"); $("bal-bank").focus(); return; }
    const today = todayIso(), bank = Math.round(v * 100);
    a.check = { date: today, bank: bank / 100, ok: bank === balanceAt(a, today) };
    save(); renderBalances();
  }
  $("ov-accounts").addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    const d = btn.dataset;
    if (btn.id === "bal-start" || d.balSet) openSlate();
    else if (d.bal) { balOpen = balOpen === d.bal ? "" : d.bal; renderBalances(); const b = $("ov-accounts").querySelector('[data-bal="' + CSS.escape(d.bal) + '"]'); if (b) b.focus({ preventScroll: true }); }
    else if (d.balCheck) checkBank(d.balCheck);
    else if (d.balUse) {
      const a = state.accounts.find((x) => x.id === d.balUse), ck = a && checkOf(a);
      if (!ck) return;
      a.start.amount = Math.round(a.start.amount * 100 + ck.diff) / 100;
      a.check.ok = true;
      save(); renderAll();
      toast("Balance updated");
    } else if (d.balLost) {
      txFilters.month = "all"; txFilters.category = "all"; txFilters.type = "all"; txFilters.account = "none"; txFilters.search = "";
      els.fSearch.value = ""; visibleLimit = PAGE_SIZE;
      fillAccountSelects(); renderTransactions(); switchTab("transactions");
    }
  });
  $("ov-accounts").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.id === "bal-bank") { e.preventDefault(); checkBank(balOpen); }
  });

  // Settings: one first day for every account, and what each held going into it
  function renderSlate() {
    const on = state.accounts.filter((a) => a.start), days = on.map((a) => a.start.date).filter((d, i, l) => l.indexOf(d) === i);
    $("slate").hidden = !state.accounts.length;
    if (!state.accounts.length) $("slate-form").hidden = true;
    $("slate-open").hidden = !$("slate-form").hidden;
    $("slate-open").textContent = on.length ? "Change" : "Set balances";
    $("slate-status").textContent = on.length ? "Counting from " + days.sort().map((d) => isoToDate(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })).join(", ") : "Start from balances you know, and leave the past as it is";
  }
  function slateHint() {
    const d = $("slate-date").value, today = todayIso();
    const ahead = validIso(d) ? dn(d) - dn(today) : 0;
    $("slate-hint").textContent = ahead > 1 ? "That\u2019s " + ahead + " days away. Come back the night before or that morning, so nothing you spend until then is missed."
      : "Enter each balance as it was before anything happened that day. Older transactions stay, but don\u2019t change these.";
  }
  function openSlate() {
    window.Liferig.navigate("settings");
    const on = state.accounts.filter((a) => a.start), today = todayIso();
    const y = Number(today.slice(0, 4)), m = Number(today.slice(5, 7)), next = iso(Date.UTC(y, m, 1) / DAY);
    $("slate-date").value = on.length ? on.map((a) => a.start.date).sort().pop() : (dn(next) - dn(today) <= 7 ? next : today);
    $("slate-rows").innerHTML = state.accounts.map((a) => '<div class="slate-row"><label for="slate-' + esc(a.id) + '">' + esc(a.name) + '</label>' +
      '<input type="text" inputmode="decimal" autocomplete="off" placeholder="0.00" id="slate-' + esc(a.id) + '" data-slate="' + esc(a.id) + '" value="' + (a.start ? a.start.amount.toFixed(2) : "") + '"></div>').join("");
    $("slate-error").hidden = true;
    $("slate-form").hidden = false;
    slateHint(); renderSlate();
    $("slate").scrollIntoView({ block: "center" });
  }
  $("slate-open").addEventListener("click", openSlate);
  $("slate-date").addEventListener("change", slateHint);
  $("slate-cancel").addEventListener("click", () => { $("slate-form").hidden = true; renderSlate(); });
  $("slate-save").addEventListener("click", () => {
    const err = (msg, el) => { $("slate-error").textContent = msg; $("slate-error").hidden = false; if (el) el.focus(); };
    const date = $("slate-date").value, rows = Array.from($("slate-rows").querySelectorAll("[data-slate]"));
    if (!validIso(date)) return err("Pick the first day to count.", $("slate-date"));
    const bad = rows.find((r) => r.value.trim() && !isFinite(parseAmount(r.value)));
    if (bad) return err("Enter a number, or leave it blank to skip that account.", bad);
    if (!rows.some((r) => r.value.trim())) return err("Enter at least one balance.", rows[0]);
    rows.forEach((r) => {
      const a = state.accounts.find((x) => x.id === r.dataset.slate);
      if (!a) return;
      if (!r.value.trim()) { delete a.start; delete a.check; return; }
      const start = { date: date, amount: Math.round(parseAmount(r.value) * 100) / 100 };
      if (!a.start || a.start.date !== start.date || a.start.amount !== start.amount) { a.start = start; delete a.check; }
    });
    save();
    $("slate-form").hidden = true;
    renderAll();
    toast("Balances saved");
  });

  // ---------- CSV import ----------
  function fillColumnSelect(sel, headers, includeNone, selected) {
    sel.innerHTML = (includeNone ? '<option value="">— none —</option>' : "") +
      headers.map((h, i) => '<option value="' + i + '">' + esc(h) + '</option>').join("");
    sel.value = selected == null || selected < 0 ? (includeNone ? "" : "0") : String(selected);
  }

  function readMapping() {
    const idx = (sel) => (sel.value === "" || sel.value == null ? -1 : Number(sel.value));
    return {
      dateCol: idx(els.impDate), descCol: idx(els.impDesc), catCol: idx(els.impCategory),
      amountMode: els.impAmountMode.value, amountCol: idx(els.impAmount),
      debitCol: idx(els.impDebit), creditCol: idx(els.impCredit),
      format: els.impFormat.value, defCat: CAT_LABELS[els.impDefcat.value] ? els.impDefcat.value : "uncategorized",
      flip: els.impFlip.checked, auto: els.impAuto.checked, leaveOut: els.impInternal.checked
    };
  }

  // Choices made in the preview, by row number
  let picks = {}, previewLimit = 0;
  let isSame = {}, notSame = {}; // answers to "is this the one you already added?"

  function computeImport() {
    const m = readMapping();
    const rows = importCtx ? importCtx.rows : [];
    const here = hasAccount(els.impAccount.value) ? els.impAccount.value : "";
    // Rows already in the app from an earlier import. Each one stands for a single
    // row, so two identical purchases in one file are both kept.
    const sideAcc = (t, dir) => (t.type === "transfer" && dir === "in" ? t.toAccount : t.account);
    const fitsHere = (id) => !id || !here || id === here;
    const used = {}, exact = {};
    state.transactions.forEach((t) => {
      const seen = Object.keys(t.seen).length ? t.seen : { [dirOf(t)]: fingerprint(t.date, dirOf(t), t.amount, t.description) };
      Object.keys(seen).forEach((d) => { (exact[seen[d]] = exact[seen[d]] || []).push({ t: t, dir: d }); });
    });
    const links = [];
    const skipped = [];
    const candidates = [], errors = [];
    let duplicates = 0, invalid = 0, left = 0;
    const hits = [];
    rows.forEach((r, i) => {
      const line = i + 2; // header is line 1
      const date = parseDate(r[m.dateCol], m.format);
      const desc = String(r[m.descCol] == null ? "" : r[m.descCol]).trim().replace(/\s+/g, " ");
      let magnitude = NaN, type = "expense";
      if (m.amountMode === "split") {
        const outAmt = parseAmount(r[m.debitCol]);
        const inAmt = parseAmount(r[m.creditCol]);
        if (isFinite(outAmt) && Math.abs(outAmt) > 0) { magnitude = Math.abs(outAmt); type = "expense"; }
        else if (isFinite(inAmt) && Math.abs(inAmt) > 0) { magnitude = Math.abs(inAmt); type = "income"; }
      } else {
        const amt = parseAmount(r[m.amountCol]);
        if (isFinite(amt) && amt !== 0) {
          magnitude = Math.abs(amt);
          const kind = importCtx.sign >= 0 ? String(r[importCtx.sign] || "") : "";
          if (kind && OUT_WORD.test(kind) !== IN_WORD.test(kind)) type = OUT_WORD.test(kind) !== m.flip ? "expense" : "income";
          else if (m.flip) type = amt > 0 ? "expense" : "income";
          else type = amt < 0 ? "expense" : "income";
        }
      }
      if (!date || !desc || !isFinite(magnitude)) {
        invalid++;
        if (errors.length < 8) {
          errors.push({ line, why: !date ? "unreadable date" : (!desc ? "missing description" : "unreadable amount") });
        }
        return;
      }
      // Moves inside one bank, and rows that never went through
      const state1 = importCtx.status >= 0 ? String(r[importCtx.status] || "") : "";
      if (m.leaveOut && (/cancel|declin|reject|fail|void|expired/i.test(state1) || importCtx.internal.some((c) => /^\W*internal[ _-]?transfer/i.test(String(r[c] || "").trim())))) { left++; return; }
      const pending = /pending|authori/i.test(state1);
      const dir = type === "income" ? "in" : "out";
      const amount = Math.round(magnitude * 100) / 100;
      const key = fingerprint(date, dir, amount, desc);
      const hit = (exact[key] || []).find((x) => !used[x.t.id + x.dir] && fitsHere(sideAcc(x.t, x.dir)));
      if (hit) {
        used[hit.t.id + hit.dir] = true;
        hits.push(sideAcc(hit.t, hit.dir));
        duplicates++;
        skipped.push({ date, description: desc, amount });
        // Importing an old file again fills in accounts it didn't have
        if ((here && !sideAcc(hit.t, hit.dir)) || !hit.t.seen[hit.dir]) links.push({ t: hit.t, dir: hit.dir, key: key });
        return;
      }

      // Type and category: this row's own choice, then a remembered one, then a guess
      const rule = canRemember(desc) ? state.rules[ruleKey(dir, desc)] : null;
      const fromFile = m.catCol >= 0 ? matchCategory(r[m.catCol]) : null;
      let category = "", ask = false, other = "";
      const pick = picks[i];
      if (pick) { type = pick.type; category = pick.category; other = pick.other || ""; ask = !type; }
      else if (rule) { type = rule.type; category = rule.category; other = rule.other || ""; }
      else if (fromFile === "transfer" || /internal transfer/i.test(desc)) { type = "transfer"; category = "transfer"; }
      else if (isETransfer(desc)) { type = ""; ask = true; }
      else {
        if (fromFile && catFits(fromFile, type)) category = fromFile;
        if (!category && m.auto) category = autoCategory(desc, type) || "";
        if (!category) category = type === "income" ? "otherincome" : m.defCat;
      }
      if (other === here || !hasAccount(other)) other = "";
      // With only two accounts there is just one it can be
      if (type === "transfer" && !other && here && state.accounts.length === 2 && !(pick && pick.other === "")) other = state.accounts.find((a) => a.id !== here).id;
      candidates.push({ row: i, date, description: desc.slice(0, 80), full: desc, amount, type, category, other, dir, key, ask, pending, byRule: !pick && !!rule });
    });

    // Banks sometimes list the same row a day or two apart in different files.
    // If this file covers the day we already have, but no longer shows it there,
    // the nearby row with the same amount and name is that one.
    const alike = (a, b) => { const k = ruleKey("", a); return (k && k === ruleKey("", b)) || (isETransfer(a) && isETransfer(b)); };
    if (here) {
      const days = candidates.concat(skipped).map((c) => c.date).sort(), first = days[0], last = days[days.length - 1];
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        if (notSame[c.row]) continue;
        let best = null;
        state.transactions.forEach((t) => {
          const key = t.seen[c.dir], on = key && key.slice(0, 10);
          if (!on || !validIso(on) || used[t.id + c.dir] || cents(t.amount) !== cents(c.amount) || sideAcc(t, c.dir) !== here) return;
          const gap = Math.abs(dn(on) - dn(c.date));
          if (gap > 3 || !(alike(key.split("|").slice(3).join("|"), c.full) || alike(t.description, c.full))) return;
          if (!best || gap < best.gap) best = { t: t, on: on, gap: gap };
        });
        if (!best) continue;
        const covered = best.on >= first && best.on <= last;
        if (!covered && (best.gap > 1 || !isETransfer(c.full))) continue; // files side by side: likely two separate rows
        used[best.t.id + c.dir] = true;
        if (covered) {
          duplicates++; hits.push(here);
          skipped.push({ date: c.date, description: c.description, amount: c.amount });
          candidates.splice(i--, 1);
        } else { c.match = best.t; c.again = best.on; c.same = !!isSame[c.row]; c.ask = !c.same; }
      }
    }

    // Rows that look like something already in the app: one you typed in yourself,
    // or the other half of a transfer that came from another account's file
    const dayNo = (d) => Date.parse(d + "T00:00:00Z") / 86400000;
    const shared = (a, b) => { const w = words(b); return words(a).trim().split(" ").some((x) => x.length > 2 && !/\d/.test(x) && w.indexOf(" " + x + " ") >= 0); };
    candidates.forEach((c) => {
      if (notSame[c.row] || c.match) return;
      // A row you marked as income or spending yourself is not a transfer
      const moving = c.type === "transfer" || !c.type || (c.byRule && isETransfer(c.full));
      let best = null;
      state.transactions.forEach((t) => {
        if (used[t.id + c.dir] || t.seen[c.dir] || Math.round(t.amount * 100) !== Math.round(c.amount * 100)) return;
        const gap = Math.abs(dayNo(t.date) - dayNo(c.date));
        // The other half may have been saved as income or spending in the other account
        const half = t.type !== "transfer" && dirOf(t) !== c.dir;
        if (gap > 3 || (!half && !fitsHere(sideAcc(t, c.dir)))) return;
        const back = c.dir === "in" ? "out" : "in";
        if (t.type === "transfer") {
          if (!moving) return;
          if (here && sideAcc(t, back) === here) return;       // moved the other way
          if (t.seen[back] && !(here && sideAcc(t, back))) return; // can't tell which accounts
        } else if (half) {
          if (!here || !t.account || t.account === here || !moving || !readsLikeTransfer(t) || !(c.type === "transfer" || isETransfer(c.full))) return;
        } else if (Object.keys(t.seen).length) return;
        const sure = half ? !t.kept : t.type === "transfer" || shared(t.description, c.full);
        const score = gap + (half ? 5 : 0) + (sure ? 0 : 10);
        if (!best || score < best.score) best = { t: t, score: score, sure: sure && (!moving || c.type === "transfer" || !c.type), half: half };
      });
      if (!best) return;
      used[best.t.id + c.dir] = true;
      c.match = best.t;
      c.half = !!best.half;
      c.same = best.sure || !!isSame[c.row];
      c.ask = !c.same;
    });
    const fresh = candidates.filter((c) => !c.match);
    candidates.forEach((c) => { if (c.match && c.same && !c.again) links.push({ t: c.match, dir: c.dir, key: c.key, half: c.half }); });
    return { candidates, fresh, links, here, errors, left, hits, duplicates, invalid, skipped, need: candidates.filter((c) => c.ask).length, total: rows.length };
  }

  let askedRows = {};
  function importMatchHtml(c) {
    const t = c.match, joined = t.type === "transfer" && Object.keys(t.seen).length;
    const when = isoToDate(t.date).toLocaleDateString(undefined, { month: "short", day: "numeric" });
    const what = c.again ? "You already imported \u201c" + t.description + "\u201d, " + shortDay(c.again)
      : c.half ? "Other side of \u201c" + t.description + "\u201d in " + accName(t.account) + ", " + when + ". It\u2019s marked as " + (t.type === "income" ? "income" : "spending") + " there."
      : joined ? "Other side of your transfer" + (accName(t.account) && c.dir === "in" ? " from " + accName(t.account) : accName(t.toAccount) && c.dir === "out" ? " to " + accName(t.toAccount) : "") + ", " + when
      : "You already added \u201c" + t.description + "\u201d, " + when;
    return '<div class="imp-row' + (c.ask ? " ask" : "") + '">' +
      '<div class="imp-row-main"><div class="debt-name">' + esc(c.description) + '</div><div class="tx-sub">' + esc(c.date) + '</div></div>' +
      '<div class="tx-amt' + (c.dir === "in" ? " income" : "") + '">' + esc(signed(c.dir === "in" ? c.amount : -c.amount, 2)) + '</div>' +
      '<div class="imp-match">' + esc(what) + '</div>' +
      '<select class="imp-match" data-imp-same="' + c.row + '" aria-label="Is ' + esc(c.description) + ' the same one?">' +
        (c.same ? "" : '<option value="" selected>Is it the same one?</option>') +
        '<option value="same"' + (c.same ? " selected" : "") + '>' + ((joined && !c.again) || c.half ? "Same transfer, join them" : "Same one, don\u2019t add it again") + '</option>' +
        '<option value="new">Different, add it</option>' +
      '</select>' +
    '</div>';
  }
  function importRowHtml(c) {
    if (c.match) return importMatchHtml(c);
    return '<div class="imp-row' + (c.ask ? " ask" : "") + '">' +
      '<div class="imp-row-main"><div class="debt-name">' + esc(c.description) + '</div><div class="tx-sub">' + esc(c.date) + '</div></div>' +
      '<div class="tx-amt' + (c.dir === "in" ? " income" : "") + '">' + esc(signed(c.dir === "in" ? c.amount : -c.amount, 2)) + '</div>' +
      '<select data-imp-type="' + c.row + '" aria-label="Type for ' + esc(c.description) + '">' +
        (c.type ? "" : '<option value="" selected>Choose type</option>') +
        // money in can't be an expense, and money out can't be income
        ["expense", "income", "transfer"].filter((t) => t !== (c.dir === "in" ? "expense" : "income")).map((t) => '<option value="' + t + '"' + (t === c.type ? " selected" : "") + '>' + TYPE_LABELS[t] + '</option>').join("") +
      '</select>' +
      (c.type === "transfer" ? '<select class="acc-select" data-imp-other="' + c.row + '" aria-label="Other account for ' + esc(c.description) + '">' +
        accOptions(c.other, c.dir === "in" ? "From which account?" : "To which account?", els.impAccount.value) + '</select>'
      : '<select data-imp-cat="' + c.row + '" aria-label="Category for ' + esc(c.description) + '"' + (c.type ? "" : " disabled") + '>' +
        (c.type ? catOptions(c.type, c.category) : '<option value="">Category</option>') +
      '</select>') +
    '</div>';
  }
  // A choice also applies to this file's other rows with the same description,
  // except autodeposits, which are asked about one by one.
  function pickImport(row, type, category, other) {
    const all = computeImport().candidates;
    const c = all.find((x) => x.row === row);
    if (!c) return;
    const cat = catFits(category, type) ? category : (type === "transfer" ? "transfer" : type === "income" ? "otherincome" : (autoCategory(c.full, type) || "uncategorized"));
    const k = ruleKey(c.dir, c.full);
    all.forEach((x) => {
      if (x.row === row || (k && canRemember(c.full) && ruleKey(x.dir, x.full) === k)) picks[x.row] = { type: type, category: cat, chosen: true, other: type === "transfer" ? other : undefined };
    });
    renderImportPreview();
  }
  function resetPicks() { picks = {}; isSame = {}; notSame = {}; askedRows = {}; previewLimit = 0; }

  function renderImportPreview() {
    if (!importCtx) return null;
    const m = readMapping();
    $("imp-amount-wrap").hidden = m.amountMode !== "single";
    $("imp-debit-wrap").hidden = m.amountMode !== "split";
    $("imp-credit-wrap").hidden = m.amountMode !== "split";
    $("imp-flip-line").hidden = m.amountMode !== "single";
    const res = computeImport();
    const matched = res.candidates.length - res.fresh.length;
    $("imp-counts").textContent = [res.fresh.length + " new", matched ? matched + " matched" : "", res.duplicates ? res.duplicates + " already here" : "", res.left ? res.left + " left out" : "", res.invalid ? res.invalid + " unreadable" : ""].filter(Boolean).join(" \u00b7 ");
    const days = res.candidates.concat(res.skipped).map((c) => c.date).sort(), sumOf = (d) => res.candidates.reduce((t, c) => (c.dir === d ? t + c.amount : t), 0);
    $("imp-sum").innerHTML = days.length ? "<div><span>Dates</span>" + esc(shortDay(days[0]) + (days[0] === days[days.length - 1] ? "" : " \u2013 " + shortDay(days[days.length - 1]))) + "</div><div><span>Money in</span>" + esc(money(sumOf("in"), 2)) + "</div><div><span>Money out</span>" + esc(money(sumOf("out"), 2)) + "</div>" : "";
    // Rows that need a choice come first
    res.candidates.forEach((c) => { if (c.ask || c.match) askedRows[c.row] = true; });
    const ordered = res.candidates.slice().sort((a, b) => (askedRows[b.row] ? 1 : 0) - (askedRows[a.row] ? 1 : 0) || a.row - b.row);
    const eAsk = res.candidates.some((c) => c.ask && !c.match);
    $("imp-need").hidden = res.need === 0 && !!res.here;
    $("imp-need").textContent = !res.here ? "Which account is this file from? You\u2019ll only be asked once."
      : plural(res.need, "row") + (res.need === 1 ? " needs" : " need") + " an answer before you can import." + (eAsk ? " Choose Transfer for money moved between your own accounts." : "");
    const show = previewLimit + ordered.filter((c) => askedRows[c.row]).length, rest = ordered.length - show;
    $("imp-preview").innerHTML = ordered.length ? ordered.slice(0, show).map(importRowHtml).join("")
      : '<div class="mini-empty">' + (res.duplicates ? "Everything in this file is already in the app." : "No transactions found.") + '</div>';
    $("imp-more").hidden = rest <= 0;
    $("imp-more").textContent = previewLimit ? "Show more (" + rest + " left)" : show ? "See the other " + plural(rest, "row") : "See all " + plural(rest, "row");
    const errEl = $("imp-errors");
    const dupHtml = res.skipped.length
      ? "<details><summary>" + plural(res.skipped.length, "row") + " already logged</summary><ul>" + res.skipped.slice(0, 50).map((d) => "<li>" + esc(d.date + " \u00b7 " + d.description + " \u00b7 " + money(d.amount, 2)) + "</li>").join("") + "</ul></details>"
      : "";
    if (res.errors.length || dupHtml) {
      errEl.hidden = false;
      errEl.innerHTML = dupHtml + (res.errors.length ? "Unreadable rows:<ul>" + res.errors.map((e) => '<li>Line ' + e.line + ": " + esc(e.why) + "</li>").join("") + "</ul>" +
        (res.invalid > res.errors.length ? "<div>…and " + (res.invalid - res.errors.length) + " more.</div>" : "") : "");
    } else {
      errEl.hidden = true;
      errEl.innerHTML = "";
    }
    const runBtn = $("imp-run");
    const known = new Set(res.links.map((l) => l.t.id)).size;
    $("imp-clear").textContent = res.fresh.length || known ? "Cancel" : "Choose another file";
    runBtn.hidden = !!res.here && !res.fresh.length && !known;
    runBtn.disabled = (!res.fresh.length && !known) || res.need > 0 || !res.here;
    runBtn.textContent = res.fresh.length ? "Import " + plural(res.fresh.length, "transaction") : (known ? "Update " + plural(known, "transaction") + " you already have" : "Nothing to import");
    return res;
  }

  function loadImportText(text, fileName) {
    const all = parseCSV(text);
    const f = all.length ? detectLayout(all) : null;
    if (!f || !f.rows.length || f.headers.length < 2) { toast("There are no transactions in that file"); return; }
    if (f.rows.length > MAX_ROWS) { toast("Too many rows \u2014 the limit is " + MAX_ROWS.toLocaleString()); return; }
    importCtx = { fileName: fileName || "pasted.csv", headers: f.headers, rows: f.rows, sign: f.sign, status: f.status, internal: f.internal, noTitles: f.noTitles, edited: false };
    resetPicks();
    // Columns you corrected before for this bank's files win over the guess
    const fixed = state.lastUsed.maps[fileLayout()];
    const g = fixed || f.map;
    if (fixed) importCtx.sign = fixed.sign;
    document.querySelectorAll(".imp-account-field .acc-new").forEach((x) => x.remove());
    fillColumnSelect(els.impDate, f.headers, false, g.date);
    fillColumnSelect(els.impDesc, f.headers, false, g.desc);
    fillColumnSelect(els.impAmount, f.headers, false, g.amount);
    fillColumnSelect(els.impDebit, f.headers, false, g.debit);
    fillColumnSelect(els.impCredit, f.headers, false, g.credit);
    fillColumnSelect(els.impCategory, f.headers, true, g.cat);
    els.impAmountMode.value = g.amountMode;
    els.impFormat.value = g.format;
    els.impFlip.checked = !!g.flip;
    els.impAuto.checked = true;
    els.impInternal.checked = true;
    els.impDefcat.value = "uncategorized";
    els.impAccount.value = guessAccount();
    $("imp-file-info").textContent = importCtx.fileName;
    $("imp-lost").hidden = f.sure || !!fixed;
    $("imp-advanced").open = !f.sure && !fixed;
    $("imp-step-pick").hidden = true;
    $("imp-step-done").hidden = true;
    $("imp-step-map").hidden = false;
    renderImportPreview();
  }

  const fileLayout = () => (importCtx.noTitles ? "untitled " : "") + importCtx.headers.join("|").toLowerCase().slice(0, 300);
  // The account this bank's files went to last time, the file's own name, rows
  // already in the app, or the only account there is
  function guessAccount() {
    const known = importCtx.noTitles ? "" : state.lastUsed.files[fileLayout()];
    if (hasAccount(known)) return known;
    const flat = (t) => String(t).toLowerCase().replace(/[^a-z0-9]/g, "");
    const named = state.accounts.filter((a) => flat(a.name).length > 3 && flat(importCtx.fileName).indexOf(flat(a.name)) >= 0);
    if (named.length === 1) return named[0].id;
    els.impAccount.value = "";
    const votes = {};
    computeImport().hits.forEach((id) => { if (id) votes[id] = (votes[id] || 0) + 1; });
    const top = Object.keys(votes).sort((a, b) => votes[b] - votes[a]);
    if (top.length && votes[top[0]] >= 2 && (!top[1] || votes[top[0]] > votes[top[1]] * 2)) return top[0];
    if (hasAccount(state.lastUsed.files[fileLayout()])) return state.lastUsed.files[fileLayout()];
    return state.accounts.length === 1 ? state.accounts[0].id : "";
  }

  function handleImportFile(file) {
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { toast("That file is too large (limit 2 MB)"); return; }
    const reader = new FileReader();
    reader.onload = () => loadImportText(String(reader.result || ""), file.name);
    reader.onerror = () => toast("Could not read that file");
    reader.readAsText(file);
  }

  function clearImport() {
    resetPicks();
    importCtx = null;
    $("imp-step-pick").hidden = false;
    $("imp-step-map").hidden = true;
    $("imp-step-done").hidden = true;
    $("imp-file-info").textContent = "";
    els.impPaste.value = "";
    els.impFile.value = "";
  }

  function runImport() {
    if (!importCtx) return;
    const res = renderImportPreview();
    if (!res || (!res.fresh.length && !res.links.length)) { toast("Nothing new to import"); return; }
    if (res.need || !res.here) return;
    const batchId = "imp_" + uid();
    const now = Date.now();
    const here = res.here;
    state.lastUsed.files[fileLayout()] = here;
    if (importCtx.edited) {
      const m = readMapping();
      state.lastUsed.maps[fileLayout()] = { date: m.dateCol, desc: m.descCol, amount: m.amountCol, debit: m.debitCol, credit: m.creditCol, cat: m.catCol, sign: importCtx.sign, amountMode: m.amountMode, format: m.format, flip: m.flip };
    }
    res.fresh.forEach((c, i) => {
      if (picks[c.row]) remember(c.dir, c.full, c.type, c.category, c.other);
      const moving = c.type === "transfer";
      state.transactions.push({
        dir: c.dir, seen: { [c.dir]: c.key }, kept: !moving && !!picks[c.row], sideOk: false, apart: [],
        account: moving && c.dir === "in" ? c.other : here, toAccount: moving ? (c.dir === "in" ? here : c.other) : "",
        id: "tx_" + uid(), date: c.date, description: c.description, amount: c.amount, type: c.type,
        category: c.category, notes: c.pending ? "Pending" : "", source: "csv", batchId, createdAt: now + i
      });
    });
    // Rows that were already in the app: note the bank row and fill in the account
    const done = [];
    res.links.forEach((l) => {
      if (l.half) {
        const t = l.t, was = { type: t.type, category: t.category, account: t.account, kept: !!t.kept }, side = dirOf(t);
        t.dir = side; t.type = "transfer"; t.category = "transfer"; t.kept = false;
        t.toAccount = side === "in" ? was.account : here;
        t.account = side === "in" ? here : was.account;
        t.seen[l.dir] = l.key;
        if (t.source === "csv") remember(side, t.description, "transfer", "transfer", here);
        done.push({ id: t.id, dir: l.dir, seen: true, acc: false, was: was });
        return;
      }
      const field = l.t.type === "transfer" && l.dir === "in" ? "toAccount" : "account";
      const mark = { id: l.t.id, dir: l.dir, seen: !l.t.seen[l.dir], acc: !l.t[field] };
      if (mark.seen) l.t.seen[l.dir] = l.key;
      if (mark.acc) l.t[field] = here;
      done.push(mark);
    });
    const batch = {
      id: batchId, fileName: importCtx.fileName || "pasted.csv", importedAt: now,
      imported: res.fresh.length, duplicates: res.duplicates + res.candidates.length - res.fresh.length, invalid: res.invalid, undone: false, links: done
    };
    state.imports.unshift(batch);
    if (state.imports.length > 10) state.imports.length = 10;
    lastBatchId = batchId;
    const months = res.fresh.map((c) => c.date.slice(0, 7)).sort();
    if (months.length) { ovMonth = months[months.length - 1]; txFilters.month = ovMonth; }
    visibleLimit = PAGE_SIZE;
    save();
    showImportDone(batch);
    renderAll();
    toast(batch.imported ? "Imported " + plural(batch.imported, "transaction") : "Transactions updated");
  }

  function showImportDone(batch) {
    const parts = ["<strong>Imported " + plural(batch.imported, "transaction") + "</strong> from " + esc(batch.fileName) + "."];
    if (batch.duplicates) parts.push(plural(batch.duplicates, "row") + (batch.duplicates === 1 ? " was" : " were") + " already in the app.");
    if (batch.invalid) parts.push(plural(batch.invalid, "row") + " couldn\u2019t be read.");
    const checks = transferChecks().count;
    if (checks) parts.push(plural(checks, "transfer") + " to check on the Overview tab.");
    $("imp-result").innerHTML = parts.join(" ");
    importCtx = null;
    $("imp-step-map").hidden = true;
    $("imp-step-done").hidden = false;
    $("imp-undo-last").hidden = false;
    $("imp-undo-last").disabled = false;
  }

  function undoImport(batchId) {
    const batch = state.imports.find((b) => b.id === batchId);
    if (!batch || batch.undone) return;
    const before = state.transactions.length;
    state.transactions = state.transactions.filter((t) => t.batchId !== batchId);
    (batch.links || []).forEach((l) => {
      const t = state.transactions.find((x) => x.id === l.id);
      if (!t) return;
      if (l.seen) delete t.seen[l.dir];
      if (l.was) { t.type = l.was.type; t.category = l.was.category; t.account = l.was.account; t.toAccount = ""; t.kept = l.was.kept; return; }
      if (l.acc) t[t.type === "transfer" && l.dir === "in" ? "toAccount" : "account"] = "";
    });
    batch.links = [];
    batch.undone = true;
    if (batchId === lastBatchId) {
      $("imp-result").innerHTML = "<strong>Import undone.</strong> " + plural(before - state.transactions.length, "transaction") + " from " + esc(batch.fileName) + " were removed.";
      $("imp-undo-last").hidden = true;
    }
    save(); renderAll();
    toast("Import undone — " + plural(before - state.transactions.length, "transaction") + " removed");
  }

  function renderImportHistory() {
    const wrap = $("imp-history-wrap");
    if (!state.imports.length) { wrap.hidden = true; els.impHistory.innerHTML = ""; return; }
    wrap.hidden = false;
    els.impHistory.innerHTML = state.imports.map((b) => {
      const when = new Date(b.importedAt || Date.now()).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
      const details = plural(b.imported, "transaction") +
        (b.duplicates ? " · " + b.duplicates + " duplicate" + (b.duplicates === 1 ? "" : "s") + " skipped" : "") +
        (b.invalid ? " · " + b.invalid + " invalid" : "") +
        (b.undone ? " · undone" : "");
      return '<div class="imp-hist-row">' +
        '<div class="imp-hist-main">' +
          '<div class="imp-hist-title">' + esc(b.fileName) + '</div>' +
          '<div class="tx-sub">' + esc(when) + ' · ' + esc(details) + '</div>' +
        '</div>' +
        (b.undone ? "" : '<button type="button" class="btn secondary small" data-undo-batch="' + esc(b.id) + '">Undo</button>') +
      '</div>';
    }).join("");
  }

  // import events
  els.impFile.addEventListener("change", () => {
    const f = els.impFile.files && els.impFile.files[0];
    handleImportFile(f);
    els.impFile.value = "";
  });
  els.impDrop.addEventListener("dragover", (e) => { e.preventDefault(); els.impDrop.classList.add("dragover"); });
  els.impDrop.addEventListener("dragleave", () => els.impDrop.classList.remove("dragover"));
  els.impDrop.addEventListener("drop", (e) => {
    e.preventDefault();
    els.impDrop.classList.remove("dragover");
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleImportFile(f);
  });
  window.addEventListener("dragover", (e) => {
    if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") >= 0) e.preventDefault();
  });
  window.addEventListener("drop", (e) => {
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) e.preventDefault();
  });
  els.impPaste.addEventListener("paste", () => setTimeout(() => $("imp-paste-btn").click()));
  $("imp-paste-btn").addEventListener("click", () => {
    const text = els.impPaste.value;
    if (!text.trim()) { toast("Paste some CSV text first"); return; }
    loadImportText(text, "pasted.csv");
  });
  [
    els.impDate, els.impDesc, els.impAmountMode, els.impAmount, els.impDebit, els.impCredit,
    els.impCategory, els.impFormat, els.impDefcat, els.impFlip, els.impAuto, els.impInternal
  ].forEach((el) => el.addEventListener("change", () => { importCtx.edited = true; if (el === els.impAmountMode || el === els.impFlip || el === els.impAmount) importCtx.sign = -1; resetPicks(); renderImportPreview(); }));
  ["tx-account", "tx-to"].forEach((id) => $(id).addEventListener("change", () => { $("tx-error").hidden = true; }));
  els.impAccount.addEventListener("change", () => { isSame = {}; notSame = {}; renderImportPreview(); });
  $("imp-preview").addEventListener("change", (e) => {
    const t = e.target.dataset.impType, c = e.target.dataset.impCat;
    const o = e.target.dataset.impOther, same = e.target.dataset.impSame;
    if (o != null) pickImport(Number(o), "transfer", "transfer", e.target.value);
    else if (same != null) {
      delete isSame[same]; delete notSame[same];
      if (e.target.value) (e.target.value === "new" ? notSame : isSame)[same] = true;
      askedRows[same] = true;
      renderImportPreview();
    } else if (t != null && e.target.value) pickImport(Number(t), e.target.value, "");
    else if (c != null) pickImport(Number(c), $("imp-preview").querySelector('[data-imp-type="' + c + '"]').value, e.target.value);
  });
  $("imp-more").addEventListener("click", () => { previewLimit += PAGE_SIZE; renderImportPreview(); });
  $("imp-run").addEventListener("click", runImport);
  $("imp-clear").addEventListener("click", clearImport);
  $("imp-another").addEventListener("click", clearImport);
  $("imp-view-tx").addEventListener("click", () => switchTab("transactions"));
  $("imp-undo-last").addEventListener("click", () => { if (lastBatchId) undoImport(lastBatchId); });
  els.impHistory.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-undo-batch]");
    if (btn) undoImport(btn.dataset.undoBatch);
  });

  // fill: optional starting values, e.g. from a bill
  window.Liferig.addTransaction = (fill) => {
    txEditor.close();
    resetTxForm();
    if (fill) {
      els.amount.value = fill.amount; els.desc.value = fill.description; els.date.value = fill.date;
      els.cat.value = fill.category; catTouched = true;
    }
    txEditor.openWindow(els.amount);
  };

  // ---------- bills and subscriptions ----------
  // A bill never adds a transaction by itself. It works out its charge dates from
  // one real date, and looks for a matching expense 3 days before to 5 days after.
  const billEditor = window.Liferig.makeEditor($("bill-panel"), () => { editingBillId = null; });
  let editingBillId = null, pendingBillDelete = null, billDeleteTimer = null;
  const DAY = 86400000;
  const dn = (iso) => { const p = iso.split("-").map(Number); return Date.UTC(p[0], p[1] - 1, p[2]) / DAY; };
  const iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);
  const cents = (n) => Math.round(n * 100);
  function addMonths(day, k) { // counts from the original date, so the 31st survives February
    const d = new Date(day * DAY), y = d.getUTCFullYear(), m = d.getUTCMonth() + k;
    return Date.UTC(y, m, Math.min(d.getUTCDate(), new Date(Date.UTC(y, m + 1, 0)).getUTCDate())) / DAY;
  }
  function chargeDay(b, k) { const u = BILL_STEPS[b.freq], a = dn(b.next); return u.days ? a + u.days * k : addMonths(a, u.months * k); }
  function lastCharge(b, today) { // number of the latest charge date up to today
    const u = BILL_STEPS[b.freq], a = dn(b.next), A = new Date(a * DAY), T = new Date(today * DAY);
    if (u.days) return Math.floor((today - a) / u.days);
    const k = Math.floor(((T.getUTCFullYear() - A.getUTCFullYear()) * 12 + T.getUTCMonth() - A.getUTCMonth()) / u.months);
    return chargeDay(b, k) > today ? k - 1 : k;
  }
  // Compare names without store or reference numbers; "Spotify P49772" still matches "Spotify"
  function billWords(t) {
    const all = words(t).trim().split(" ").filter(Boolean);
    return " " + (all.filter((w) => !/\d/.test(w)).join(" ") || all.join(" ")) + " ";
  }
  const billName = (b) => billWords(b.match || b.name);
  function billCharge(b, day) { // what was logged around this charge date, in cents
    const mine = billName(b);
    if (!mine.trim()) return null;
    const near = state.transactions.filter((t) => t.type === "expense" && dn(t.date) >= day - 3 && dn(t.date) <= day + 5 && billWords(t.description).indexOf(mine) >= 0).map((t) => cents(t.amount));
    if (near.indexOf(cents(b.amount)) >= 0) return cents(b.amount);
    // Bills that share a name are told apart by amount
    const others = state.bills.filter((x) => x.id !== b.id && (billName(x).indexOf(mine) >= 0 || mine.indexOf(billName(x)) >= 0)).map((x) => cents(x.amount));
    const left = near.filter((c) => others.indexOf(c) < 0);
    return left.length ? Math.max.apply(null, left) : null;
  }
  function billState(b) {
    const today = dn(todayIso()), T = new Date(today * DAY);
    const monthStart = Date.UTC(T.getUTCFullYear(), T.getUTCMonth(), 1) / DAY;
    const monthEnd = Date.UTC(T.getUTCFullYear(), T.getUTCMonth() + 1, 0) / DAY;
    // Only expect charges from the first date you gave, and from when you started logging
    const first = state.transactions.reduce((m, t) => (t.date < m ? t.date : m), "9999-12-31");
    const from = Math.max(dn(b.next), dn(first));
    let k = lastCharge(b, today);
    let paid = null;
    // Charged up to 3 days early: count the coming charge as done
    const coming = chargeDay(b, k + 1), gap = coming - chargeDay(b, k);
    if (coming - 3 <= today && (gap > 8 || billCharge(b, chargeDay(b, k)) != null)) {
      paid = billCharge(b, coming);
      if (paid != null) k++;
    }
    const last = chargeDay(b, k), next = chargeDay(b, k + 1);
    if (paid == null) paid = billCharge(b, last);
    let status = "upcoming";
    if (b.paused) status = "paused";
    else if (paid != null) status = paid === cents(b.amount) ? "paid" : "changed";
    else if (last < from) status = "upcoming";
    else status = today - last > 5 ? "missing" : "due";
    let left = 0;
    if (!b.paused) {
      for (let j = k + 1; chargeDay(b, j) <= monthEnd; j++) left++;
      if (last >= monthStart && last >= from && paid == null) left++;
    }
    return { last: iso(last), next: iso(next), paid: paid, status: status, left: left, toCome: left * cents(b.amount) / 100 };
  }
  const billsToCome = () => state.bills.reduce((t, b) => t + billState(b).toCome, 0);
  // Debt payments between two dates, leaving out loans you also entered as a bill
  function debtPayments(from, to) {
    const free = state.bills.filter((b) => !b.paused && b.category === "debt"), asBill = {};
    const list = window.Liferig.getDebtPayments(from, to);
    [true, false].forEach((sameName) => list.forEach((p) => {
      if (asBill[p.title]) return;
      const i = free.findIndex((b) => cents(b.amount) === cents(p.amount) &&
        (!sameName || billName(b).trim().split(" ").some((w) => w.length > 2 && billWords(p.title).indexOf(" " + w + " ") >= 0)));
      if (i >= 0) { asBill[p.title] = true; free.splice(i, 1); }
    }));
    return list.filter((p) => !asBill[p.title]);
  }
  function debtToCome() {
    const t = todayIso(), used = {};
    return debtPayments(t, monthEndOf(t.slice(0, 7))).reduce((s, p) => {
      // Already paid a little early?
      const hit = state.transactions.find((x) => !used[x.id] && x.type === "expense" && x.category === "debt" && cents(x.amount) === cents(p.amount) && dn(x.date) >= dn(p.date) - 3 && x.date <= t);
      if (hit) { used[hit.id] = true; return s; }
      return s + p.amount;
    }, 0);
  }
  const monthEndOf = (m) => iso(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0) / DAY);

  // A month's budget: bills + debt payments + the amount you set for everything else.
  // Paid items count at what was charged, the rest at what's expected.
  function budgetPlan(month) {
    const now = currentMonthKey(), first = month + "-01", end = monthEndOf(month);
    const spent = state.transactions.filter((t) => t.type === "expense" && t.date >= first && t.date <= end);
    const used = {}, sum = (list) => list.reduce((c, t) => c + cents(t.amount), 0) / 100;
    state.bills.forEach((b) => {
      const mine = billName(b);
      if (!mine.trim()) return;
      for (let k = lastCharge(b, dn(first) - 5); chargeDay(b, k) <= dn(end) + 3; k++) {
        const day = chargeDay(b, k), c = billCharge(b, day);
        const t = c != null && spent.find((x) => !used[x.id] && cents(x.amount) === c && dn(x.date) >= day - 3 && dn(x.date) <= day + 5 && billWords(x.description).indexOf(mine) >= 0);
        if (t) used[t.id] = true;
      }
    });
    const billsPaid = sum(spent.filter((t) => used[t.id]));
    const debtPaid = sum(spent.filter((t) => !used[t.id] && t.category === "debt"));
    const other = sum(spent.filter((t) => !used[t.id] && t.category !== "debt"));
    const billsLeft = month < now ? 0 : month === now ? billsToCome() : window.Liferig.getBillDates(first, end).reduce((t, x) => t + x.amount, 0);
    const debtLeft = month < now ? 0 : month === now ? debtToCome() : debtPayments(first, end).reduce((t, x) => t + x.amount, 0);
    // Include the plan's extra payment, even before it's made
    const debt = month < now ? debtPaid : Math.max(debtPaid + debtLeft, debtPayments(first, end).reduce((t, x) => t + x.amount, 0) + window.Liferig.getPlanExtra());
    const bills = billsPaid + billsLeft;
    if (state.budget.monthly) {
      const split = month === now ? bills + debt : null;
      if (split == null) budgetPlan(now);
      else {
        state.budget = { extra: Math.max(0, Math.round(state.budget.monthly - split)) };
        save();
      }
    }
    const extra = state.budget.extra;
    return { bills, billsLeft, debt, debtLeft, toCome: billsLeft + debtLeft, other, extra, left: extra - other, total: bills + debt + extra };
  }
  window.Liferig.getBillDates = (from, to) => {
    const items = [];
    state.bills.forEach((b) => {
      if (b.paused) return;
      for (let k = Math.max(0, lastCharge(b, dn(from))); chargeDay(b, k) <= dn(to); k++) {
        if (chargeDay(b, k) >= dn(from)) items.push({ date: iso(chargeDay(b, k)), title: b.name, amount: b.amount });
      }
    });
    return items;
  };
  window.Liferig.openBills = () => { window.Liferig.navigate("spending"); switchTab("bills"); };

  function billRowHtml(b) {
    const st = billState(b);
    const label = { paused: ["mute", "Paused"], paid: ["ok", "Paid"], changed: ["warn", "Charged " + money((st.paid || 0) / 100, 2)], upcoming: ["mute", "Upcoming"], missing: ["warn", "Not seen yet"], due: ["", "Due now"] }[st.status];
    const waiting = st.status === "missing" || st.status === "due";
    const sub = [BILL_STEPS[b.freq].label, waiting ? "due " + shortDay(st.last) : (b.paused ? "" : "next " + shortDay(st.next)), CAT_LABELS[b.category]].filter(Boolean).join(" \u00b7 ");
    const id = esc(b.id);
    return '<div class="tx-row" data-bill-row="' + id + '">' +
      '<div class="tx-main"><div class="tx-title"><span>' + esc(b.name) + '</span><span class="status ' + label[0] + '">' + esc(label[1]) + '</span></div>' +
        '<div class="tx-sub">' + esc(sub) + '</div></div>' +
      '<div class="tx-amt">' + esc(money(b.amount, 2)) + '</div>' +
      '<div class="tx-actions">' + (pendingBillDelete === b.id
        ? '<button type="button" class="btn small danger" data-bill-del="' + id + '">Delete?</button><button type="button" class="btn secondary small" data-bill-nodel="1">Cancel</button>'
        : (waiting ? '<button type="button" class="btn small" data-bill-log="' + id + '">Log it</button>' : "") +
          '<button type="button" class="btn secondary small" data-bill-edit="' + id + '">Edit</button><button type="button" class="btn secondary small" data-bill-del="' + id + '">Delete</button>') +
      '</div></div>';
  }
  const shortDay = (d) => isoToDate(d).toLocaleDateString(undefined, { month: "short", day: "numeric", year: d.slice(0, 4) === todayIso().slice(0, 4) ? undefined : "numeric" });
  function renderBills() {
    billEditor.park();
    const has = state.bills.length > 0;
    $("bill-empty").hidden = has;
    const debts = debtToCome();
    $("bill-stats").hidden = !has && !debts;
    const active = state.bills.filter((b) => !b.paused);
    $("bill-month").textContent = money0(active.reduce((t, b) => t + b.amount * BILL_STEPS[b.freq].perYear / 12, 0));
    $("bill-month-sub").textContent = "average, " + plural(active.length, "bill");
    $("bill-left").textContent = money0(billsToCome());
    $("bill-debt").textContent = money0(debts);
    $("bill-check").textContent = state.bills.filter((b) => ["missing", "changed"].indexOf(billState(b).status) >= 0).length;
    const when = (b) => { const st = billState(b); return b.paused ? "9999" : (st.status === "missing" || st.status === "due" ? st.last : st.next); };
    $("bill-list").innerHTML = state.bills.slice().sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0)).map(billRowHtml).join("");
    if (billEditor.isInline()) placeUnderBill($("bill-panel"));
  }
  function placeUnderBill(panel) {
    const row = Array.from($("bill-list").children).find((r) => r.dataset.billRow === editingBillId);
    if (row) row.after(panel); else billEditor.close();
  }
  function fillBill(b) {
    $("bill-name").value = b ? b.name : "";
    $("bill-amount").value = b ? b.amount : "";
    $("bill-freq").value = b ? b.freq : "monthly";
    $("bill-next").value = b ? billState(b).next : "";
    $("bill-cat").innerHTML = catOptions("expense", b ? b.category : "subscriptions");
    $("bill-match").value = b ? b.match : "";
    $("bill-paused").checked = !!(b && b.paused);
    $("bill-form-title").textContent = b ? "Edit bill" : "Add bill";
    $("bill-save").textContent = b ? "Save changes" : "Add bill";
    $("bill-error").hidden = true;
  }
  function saveBill() {
    const fail = (msg, id) => { $("bill-error").textContent = msg; $("bill-error").hidden = false; $(id).focus(); };
    const name = $("bill-name").value.trim().replace(/\s+/g, " ");
    const amount = parseAmount($("bill-amount").value);
    const freq = $("bill-freq").value, next = $("bill-next").value;
    if (!name) return fail("Give the bill a name.", "bill-name");
    if (!(isFinite(amount) && amount > 0)) return fail("Enter an amount greater than 0.", "bill-amount");
    if (!validIso(next)) return fail("Pick the next charge date.", "bill-next");
    const old = editingBillId ? state.bills.find((b) => b.id === editingBillId) : null;
    const keep = old && old.freq === freq && next === billState(old).next;
    const data = {
      name: name.slice(0, 60), match: $("bill-match").value.trim().slice(0, 80), amount: Math.round(amount * 100) / 100,
      freq: freq, next: keep ? old.next : next, category: $("bill-cat").value, paused: $("bill-paused").checked
    };
    if (old) Object.assign(old, data);
    else state.bills.push(Object.assign({ id: "bill_" + uid() }, data));
    save();
    billEditor.close();
    renderAll();
    toast(old ? "Bill updated" : "Bill added");
  }
  $("bill-add").addEventListener("click", () => { billEditor.close(); fillBill(null); billEditor.openWindow($("bill-name")); });
  $("bill-save").addEventListener("click", saveBill);
  $("bill-cancel").addEventListener("click", () => billEditor.close());
  ["bill-name", "bill-amount", "bill-match"].forEach((id) => $(id).addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); saveBill(); } }));
  $("bill-list").addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn || btn.closest("#bill-panel")) return;
    const d = btn.dataset, find = (id) => state.bills.find((b) => b.id === id);
    clearTimeout(billDeleteTimer);
    const armed = pendingBillDelete;
    pendingBillDelete = null;
    if (d.billEdit) {
      const b = find(d.billEdit);
      billEditor.close();
      fillBill(b);
      renderBills();
      editingBillId = b.id;
      billEditor.openInline(placeUnderBill);
    } else if (d.billLog) {
      const b = find(d.billLog);
      window.Liferig.addTransaction({ amount: b.amount, description: b.match || b.name, date: billState(b).last, category: b.category });
    } else if (d.billDel && armed === d.billDel) {
      if (editingBillId === d.billDel) billEditor.close();
      state.bills = state.bills.filter((b) => b.id !== d.billDel);
      save(); renderAll();
      toast("Bill removed");
    } else {
      if (d.billDel) {
        pendingBillDelete = d.billDel;
        billDeleteTimer = setTimeout(() => { pendingBillDelete = null; renderBills(); }, 4000);
      }
      renderBills();
    }
  });

  // Snapshot for the Home screen (current-month totals + budget)
  window.Liferig.getSpendingSummary = () => {
    const month = currentMonthKey();
    const sum = summarize(month);
    return {
      month: month, monthLabel: monthLabel(month), hasAny: state.transactions.length > 0 || state.bills.length > 0,
      hasSavings: state.accounts.some((a) => a.savings), saved: savedIn(month),
      plan: budgetPlan(month), balance: state.accounts.some((a) => a.start && a.start.date <= todayIso()) ? state.accounts.reduce((c, a) => (a.start ? c + balanceAt(a, todayIso()) : c), 0) / 100 : null, count: sum.count, spent: sum.spent, income: sum.income, net: sum.net
    };
  };

  // ---------- render all + init ----------
  function renderAll() {
    renderAccounts();
    renderOverview();
    renderTransactions();
    renderBills();
    renderImportHistory();
  }

  document.addEventListener("liferig:currencychange", renderAll);
  // Debt payments and dates may have changed while another page was open
  document.addEventListener("liferig:pagechange", (e) => {
    if (!e.detail || e.detail.page !== "spending") return;
    // Coming from the menu or Home starts on Overview; Back returns to the tab you left
    if (!e.detail.back) switchTab("overview"); else renderOverview();
    renderBills();
  });
  // Coming back later, or on a new day
  document.addEventListener("liferig:resume", (e) => {
    if (e.detail.home) { ovMonth = currentMonthKey(); switchTab("overview"); }
    renderAll();
  });
  window.Liferig.openFinances = (tab) => { window.Liferig.navigate("spending"); switchTab(tab); };
  window.Liferig.importing = () => !!importCtx && tabNow === "import" && !$("page-spending").hidden;

  // Re-read saved data after a backup import / full reset
  window.Liferig.onReload(() => {
    clearPendingTxDelete();
    clearImport();
    fixPick = {}; fixAll = false; fixUndo = null; balOpen = "";
    $("slate-form").hidden = true;
    lastBatchId = null;
    txEditor.close();
    billEditor.close();
    load();
    fillAccountSelects();
    txFilters = { month: defaultTxMonth(), category: "all", type: "all", account: "all", search: "" };
    ovMonth = defaultTxMonth();
    visibleLimit = PAGE_SIZE;
    resetTxForm();
    if (document.activeElement === els.fSearch) els.fSearch.blur();
    els.fSearch.value = "";
    renderAll();
  });

  load();
  fillAccountSelects();
  fillCategorySelect($("tx-f-cat"), "all");
  fillCategorySelect($("imp-defcat"), "form");
  txFilters.month = defaultTxMonth();
  ovMonth = defaultTxMonth();
  resetTxForm();
  renderAll();
  if (window.Liferig.startTab) switchTab(window.Liferig.startTab);
})();
