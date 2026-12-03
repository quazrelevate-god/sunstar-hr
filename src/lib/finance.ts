/*
 * Monthly finance statement — pure calculations, no UI and no database.
 *
 * The owners type six figures per month (invoiced revenue, operating
 * expenses, salaries, visa costs, payments received, other payments). The
 * rest is worked out:
 *
 *   Total expenses  = operating + salaries + visa
 *   Profit          = revenue − total expenses          (margin = profit ÷ revenue)
 *   Net cash        = received − total expenses − loan EMIs − other payments
 *   Cumulative cash = running total of net cash from January
 *   Still to collect= opening balance + running (revenue − received)
 *                     → positive means clients owe the company
 *
 * A figure that hasn't been typed yet is ESTIMATED as the average of the last
 * three entered months, so the rest of the year can be read as a forecast.
 * Loan EMIs come from the loans list (a known schedule, not an estimate).
 */

export type Loan = {
  id: string;
  name: string;
  emi: number;
  first_month: string;   // YYYY-MM-01
  last_month: string;    // YYYY-MM-01
  note: string;
  sort: number;
};

export const INPUT_FIELDS = ["revenue", "opex", "salaries", "visa", "received", "other_payments"] as const;
export type InputField = (typeof INPUT_FIELDS)[number];
/** Editable cells of a month: the six inputs plus the EMI override. */
export type EditField = InputField | "emi_override";

export type FinanceMonthRow = { year: number; month: number } & Record<EditField, number | null>;

/** typed = saved by the owners · app = from the app's finalized entries ·
 *  estimate = average of recent months · auto = from the loans list ·
 *  whatif = unsaved what-if value */
export type Source = "typed" | "app" | "estimate" | "auto" | "whatif";
export type Cell = { value: number; source: Source };

export type MonthCalc = {
  month: number;                       // 1–12
  revenue: Cell; opex: Cell; salaries: Cell; visa: Cell; received: Cell; other_payments: Cell;
  /** Loan EMIs paid that month; `auto` is what the loans list says. */
  emis: Cell & { auto: number };
  totalExpenses: number;
  profit: number;
  margin: number | null;
  netCash: number;
  cumCash: number;
  receivable: number;
  /** Every input is entered (typed / app / what-if) — nothing estimated. */
  complete: boolean;
  /** The app's own finalized revenue for the month (hint), if any. */
  appRevenue: number | null;
};

export type Totals = {
  revenue: number; opex: number; salaries: number; visa: number; totalExpenses: number;
  profit: number; margin: number | null; received: number; emis: number; other_payments: number;
  netCash: number; cumCash: number; receivable: number;
};

export type Statement = {
  year: number;
  opening: number;
  months: MonthCalc[];
  /** Months 1..actualThrough are complete (0 = none yet). */
  actualThrough: number;
  actual: Totals;       // sums over the complete months only
  projection: Totals;   // all twelve months, estimates included
};

export const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
export const MONTH_SHORT = MONTH_NAMES.map((m) => m.slice(0, 3));

const round2 = (n: number) => Math.round(n * 100) / 100;
export const ym = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;

/* ------------------------------------------------------------------ loans */

export function loanActive(loan: Loan, y: number, m: number): boolean {
  const k = ym(y, m);
  return loan.first_month.slice(0, 7) <= k && k <= loan.last_month.slice(0, 7);
}

/** Loans paying an EMI in that month, in list order. */
export function loansFor(loans: Loan[], y: number, m: number): Loan[] {
  return loans.filter((l) => loanActive(l, y, m)).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
}

export const emiTotal = (loans: Loan[], y: number, m: number) =>
  round2(loansFor(loans, y, m).reduce((s, l) => s + Number(l.emi || 0), 0));

/** Number of EMIs in a loan's schedule (inclusive of both months). */
export function loanMonths(loan: Pick<Loan, "first_month" | "last_month">): number {
  const [y1, m1] = loan.first_month.split("-").map(Number);
  const [y2, m2] = loan.last_month.split("-").map(Number);
  return Math.max(0, (y2 - y1) * 12 + (m2 - m1) + 1);
}

/** "Jan 2026 – Dec 2027" */
export function loanPeriod(loan: Pick<Loan, "first_month" | "last_month">): string {
  const f = (s: string) => `${MONTH_SHORT[Number(s.slice(5, 7)) - 1]} ${s.slice(0, 4)}`;
  return `${f(loan.first_month)} – ${f(loan.last_month)}`;
}

/* -------------------------------------------------------------- statement */

/** What-if overlay: key `${month}:${field}` → value (unsaved). */
export type Overlay = Record<string, number>;
export const overlayKey = (month: number, field: EditField) => `${month}:${field}`;

export function buildStatement(opts: {
  year: number;
  /** Saved rows for this year and (if any) the year before. */
  rows: FinanceMonthRow[];
  loans: Loan[];
  /** The app's finalized revenue per "YYYY-MM". */
  appRevenue: Map<string, number>;
  /** Owed by clients at 1 January of `year`. */
  opening: number;
  /** Today in Dubai (YYYY-MM-DD) — the running month is never taken from the app. */
  today: string;
  overlay?: Overlay;
}): Statement {
  const { year, rows, loans, appRevenue, opening, today, overlay = {} } = opts;
  const byKey = new Map(rows.map((r) => [ym(r.year, r.month), r]));
  const thisMonth = today.slice(0, 7);

  /** Entered value of an input for any month (this or last year), else null. */
  const entered = (y: number, m: number, f: InputField): Cell | null => {
    if (y === year && overlayKey(m, f) in overlay) return { value: overlay[overlayKey(m, f)], source: "whatif" };
    const typed = byKey.get(ym(y, m))?.[f];
    if (typed != null) return { value: Number(typed), source: "typed" };
    // The app knows the revenue of months that are fully over.
    if (f === "revenue" && ym(y, m) < thisMonth) {
      const app = appRevenue.get(ym(y, m));
      if (app != null && app > 0) return { value: round2(app), source: "app" };
    }
    return null;
  };

  /** Average of the last three entered months before (y, m), looking back a year. */
  const estimate = (y: number, m: number, f: InputField): number => {
    const found: number[] = [];
    let cy = y, cm = m;
    for (let i = 0; i < 12 && found.length < 3; i++) {
      cm--; if (cm === 0) { cm = 12; cy--; }
      const e = entered(cy, cm, f);
      if (e) found.push(e.value);
    }
    return found.length ? round2(found.reduce((s, v) => s + v, 0) / found.length) : 0;
  };

  const months: MonthCalc[] = [];
  let cumCash = 0, receivable = opening;
  for (let m = 1; m <= 12; m++) {
    const cell = (f: InputField): Cell => entered(year, m, f) ?? { value: estimate(year, m, f), source: "estimate" };
    const c = Object.fromEntries(INPUT_FIELDS.map((f) => [f, cell(f)])) as Record<InputField, Cell>;

    const auto = emiTotal(loans, year, m);
    const ovKey = overlayKey(m, "emi_override");
    const typedEmi = byKey.get(ym(year, m))?.emi_override;
    const emis: MonthCalc["emis"] = ovKey in overlay ? { value: overlay[ovKey], source: "whatif", auto }
      : typedEmi != null ? { value: Number(typedEmi), source: "typed", auto }
      : { value: auto, source: "auto", auto };

    const totalExpenses = round2(c.opex.value + c.salaries.value + c.visa.value);
    const profit = round2(c.revenue.value - totalExpenses);
    const netCash = round2(c.received.value - totalExpenses - emis.value - c.other_payments.value);
    cumCash = round2(cumCash + netCash);
    receivable = round2(receivable + c.revenue.value - c.received.value);
    const app = appRevenue.get(ym(year, m));
    months.push({
      month: m, ...c, emis, totalExpenses, profit,
      margin: c.revenue.value > 0 ? profit / c.revenue.value : null,
      netCash, cumCash, receivable,
      complete: INPUT_FIELDS.every((f) => c[f].source !== "estimate"),
      appRevenue: app != null && app > 0 ? round2(app) : null,
    });
  }

  let actualThrough = 0;
  while (actualThrough < 12 && months[actualThrough].complete) actualThrough++;

  const sum = (list: MonthCalc[]): Totals => {
    const add = (pick: (x: MonthCalc) => number) => round2(list.reduce((s, x) => s + pick(x), 0));
    const revenue = add((x) => x.revenue.value), profit = add((x) => x.profit);
    const last = list[list.length - 1];
    return {
      revenue, opex: add((x) => x.opex.value), salaries: add((x) => x.salaries.value), visa: add((x) => x.visa.value),
      totalExpenses: add((x) => x.totalExpenses), profit, margin: revenue > 0 ? profit / revenue : null,
      received: add((x) => x.received.value), emis: add((x) => x.emis.value), other_payments: add((x) => x.other_payments.value),
      netCash: add((x) => x.netCash), cumCash: last ? last.cumCash : 0, receivable: last ? last.receivable : opening,
    };
  };

  return { year, opening, months, actualThrough, actual: sum(months.slice(0, actualThrough)), projection: sum(months) };
}

/** The app's finalized revenue per "YYYY-MM" (entry's End date, else Start date). */
export function appRevenueByMonth(
  finalized: { end_date?: string | null; start_date?: string | null; total_price?: number | string | null }[],
): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of finalized) {
    const d = (r.end_date || r.start_date || "").toString().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(d)) continue;
    out.set(d, (out.get(d) ?? 0) + (Number(r.total_price ?? 0) || 0));
  }
  return out;
}

/** 12,945.60 */
export const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const pct = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(1)}%`);
