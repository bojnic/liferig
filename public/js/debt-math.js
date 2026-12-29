/* ============================================================
   Debt payoff math, separate from the screens so it can be tested
   on its own. Steps one week at a time, because a payment every two
   weeks and a payoff deadline don't fit neatly into months.
   Dates are whole-day numbers; rates are fractions (0.2 = 20%).
   ============================================================ */
(function () {
  "use strict";
  const EPS = 0.005, DAYS_PER_MONTH = 30.4375;
  const PER_YEAR = { weekly: 52, biweekly: 26, semimonthly: 24, monthly: 12 };
  const dayOf = (iso) => { const p = String(iso).split("-").map(Number); return Date.UTC(p[0], p[1] - 1, p[2]) / 86400000; };
  const isoOf = (day) => new Date(day * 86400000).toISOString().slice(0, 10);
  const monthlyEquivalent = (d) => d.min * PER_YEAR[d.freq] / 12;

  // How often a day of the month falls in [s, e). Short months use their last day.
  function dayHits(day, s, e, notBefore) {
    let hits = 0, prev = null;
    [s, e].forEach((x) => {
      const t = new Date(x * 86400000), y = t.getUTCFullYear(), m = t.getUTCMonth();
      if (prev === y * 12 + m) return;
      prev = y * 12 + m;
      const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const c = Date.UTC(y, m, Math.min(day, last)) / 86400000;
      if (c >= s && c < e && (notBefore == null || c >= notBefore)) hits++;
    });
    return hits;
  }
  function dueCount(freq, anchor, s, e) {
    if (freq === "weekly" || freq === "biweekly") {
      const k = freq === "weekly" ? 7 : 14;
      const upto = (x) => (x > anchor ? Math.floor((x - anchor - 1) / k) + 1 : 0);
      return upto(e) - upto(s);
    }
    if (freq === "semimonthly") return dayHits(15, s, e, anchor) + dayHits(30, s, e, anchor);
    return dayHits(new Date(anchor * 86400000).getUTCDate(), s, e, anchor);
  }

  // debts: { balance, apr, min, freq, next (day), promo: null | "deferred" | "rate", promoEnd (day), promoRate, held }
  // method: "snowball" | "avalanche" | "cfi" | "min"
  // A deadline debt is always given enough to clear before its date (less marginDays);
  // whatever is left follows the method.
  function simulate(debts, method, budget, start, opts) {
    const o = opts || {};
    const margin = o.marginDays == null ? 3 : o.marginDays;
    const paydays = o.paydays || [15, 30];
    const maxWeeks = o.maxWeeks || 2600; // 50 years
    const n = debts.length, idx = debts.map((_, i) => i);
    let bal = debts.map((d) => d.balance);
    const promo = debts.map((d) => (d.promoEnd != null ? d.promo : null));
    let held = debts.map((d, i) => (promo[i] === "deferred" ? d.held || 0 : 0));
    const meq = debts.map(monthlyEquivalent);
    const onlyMin = method === "min";
    const payoff = debts.map(() => null), interestBy = debts.map(() => 0);
    const weeks = [{ day: start, bal: bal, held: held, interest: 0, paid: 0 }];
    let interest = 0, deferred = 0, shortfall = 0, s = start;

    for (let w = 0; w < maxWeeks && bal.some((b) => b > EPS); w++) {
      const e = s + 7;
      const p = paydays.reduce((t, x) => t + dayHits(x, s, e), 0);
      const active = bal.map((b) => b > EPS);
      let after = [], poolMin = 0, weekInt = 0, paid = 0;
      const newHeld = debts.map(() => 0);
      // 1. a week of interest, then the regular payments due this week
      debts.forEach((d, i) => {
        const inPromo = promo[i] && s < d.promoEnd;
        const ic = bal[i] * (!promo[i] || inPromo ? d.apr : d.promoRate) * 7 / 365;
        weekInt += ic; interestBy[i] += ic;
        if (promo[i] === "deferred" && inPromo) newHeld[i] = held[i] + bal[i] * d.promoRate * 7 / 365;
        const due = dueCount(d.freq, d.next, s, e) * d.min;
        const pay = Math.min(bal[i] + ic, due);
        paid += pay;
        if (active[i]) poolMin += due - pay;
        after.push(bal[i] + ic - pay);
      });
      // 2. money beyond the regular payments
      const pool = onlyMin ? 0 : Math.max(0, p * (budget - meq.reduce((t, x, i) => t + (active[i] ? x : 0), 0)) / 2) + poolMin;
      // 3. what each deadline debt needs now to clear in time
      const need = debts.map((d, i) => {
        if (onlyMin || !promo[i] || s >= d.promoEnd || after[i] <= EPS) return 0;
        const left = d.promoEnd - s - margin;
        if (left <= 0) return after[i];
        if (!p) return 0;
        const gap = Math.max(0, after[i] - meq[i] * Math.floor(left / DAYS_PER_MONTH));
        return gap / Math.max(1, Math.floor(2 * left / DAYS_PER_MONTH));
      });
      const totalNeed = need.reduce((t, x) => t + x, 0);
      const scale = totalNeed > pool ? pool / totalNeed : 1;
      shortfall = Math.max(shortfall, totalNeed - pool);
      after = after.map((b, i) => b - need[i] * scale);
      let rest = pool - totalNeed * scale;
      paid += totalNeed * scale;
      // 4. the rest goes down the method's order
      if (!onlyMin) {
        const key = (i) => {
          const b = after[i], d = debts[i];
          let k;
          if (b <= EPS) k = 1e12;
          else if (method === "snowball") k = b;
          else if (method === "avalanche") k = b - (!promo[i] || e < d.promoEnd ? d.apr : d.promoRate) * 1e9;
          else k = b / (meq[i] > 0 ? meq[i] : 1e-9);
          return k + (i + 1) * 1e-6;
        };
        const keys = idx.map(key);
        idx.slice().sort((a, b) => keys[a] - keys[b]).forEach((i) => {
          const x = Math.min(after[i], Math.max(0, rest));
          after[i] -= x; rest -= x; paid += x;
        });
      }
      // 5. a deadline that passes with a balance left adds its held-back interest
      debts.forEach((d, i) => {
        if (after[i] < EPS) after[i] = 0;
        if (promo[i] && s <= d.promoEnd && d.promoEnd < e) {
          if (promo[i] === "deferred" && after[i] > 0) {
            after[i] += newHeld[i]; weekInt += newHeld[i]; deferred += newHeld[i]; interestBy[i] += newHeld[i];
          }
          newHeld[i] = 0;
        }
        if (payoff[i] == null && d.balance > 0 && after[i] <= EPS) payoff[i] = s;
      });
      interest += weekInt;
      bal = after; held = newHeld; s = e;
      weeks.push({ day: s, bal: bal, held: held, interest: weekInt, paid: paid });
    }
    const finished = debts.every((d, i) => d.balance <= 0 || payoff[i] != null);
    return {
      payoff: payoff, finished: finished, end: finished ? Math.max.apply(null, payoff.filter((x) => x != null).concat(start)) : null,
      interest: interest, interestBy: interestBy, deferred: deferred, shortfall: shortfall, weeks: weeks
    };
  }

  // Will debt i be clear by its deadline?
  function deadlineCheck(debt, i, sim, start, marginDays) {
    if (!debt.promo || debt.promoEnd == null) return null;
    if (debt.promoEnd < start) return { state: "passed" };
    const k = Math.floor((debt.promoEnd - start) / 7);
    const endWeek = sim.weeks[k + 1];
    if (endWeek && endWeek.bal[i] > EPS) {
      const added = debt.promo === "deferred" ? sim.weeks[k].held[i] + sim.weeks[k].bal[i] * debt.promoRate * 7 / 365 : 0;
      return { state: "miss", left: endWeek.bal[i] - added, added: added };
    }
    return { state: sim.payoff[i] > debt.promoEnd - (marginDays == null ? 3 : marginDays) ? "close" : "ok", day: sim.payoff[i] };
  }

  window.Liferig.debtMath = {
    simulate: simulate, dueCount: dueCount, deadlineCheck: deadlineCheck,
    monthlyEquivalent: monthlyEquivalent, dayOf: dayOf, isoOf: isoOf
  };
})();
