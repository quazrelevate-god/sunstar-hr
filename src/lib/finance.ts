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
 *
 * Nothing is guessed. An empty cell counts as zero, and a month with nothing
 * typed stays blank and is left out of the total — the statement reads like
 * the owners' own Excel sheet (their layout, 2026-12-20). Loan EMIs come from
 * the loans list as soon as a month has figures.
 *
 * "Still to collect" and "Status" are columns on that sheet which the owners
 * keep for themselves: the app prints them empty and calculates nothing there.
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

/** typed = saved by the owners · empty = nothing typed (counts as zero) ·
 *  auto = from the loans list · whatif = unsaved what-if value */
export type Source = "typed" | "empty" | "auto" | "whatif";
export type Cell = { value: number | null; source: Source };

export type MonthCalc = {
  month: number;                       // 1–12
  revenue: Cell; opex: Cell; salaries: Cell; visa: Cell; received: Cell; other_payments: Cell;
  /** Loan EMIs paid that month; `auto` is what the loans list says. Empty
   *  until the month has figures. */
  emis: Cell & { auto: number };
  /** Something is typed for the month. A month without figures prints blank
   *  and is left out of the total. */
  entered: boolean;
  totalExpenses: number;
  profit: number;
  margin: number | null;
  netCash: number;
  /** Net cash added up from January to this month. */
  cumCash: number;
  /** The app's own finalized work for the month (a hint only), if any. */
  appRevenue: number | null;
};

export type Totals = {
  revenue: number; opex: number; salaries: number; visa: number; totalExpenses: number;
  profit: number; margin: number | null; received: number; emis: number; other_payments: number;
  netCash: number; cumCash: number;
};

export type Statement = {
  year: number;
  months: MonthCalc[];
  /** The last month with figures (0 = none yet). */
  lastEntered: number;
  /** Sums over the months that have figures. */
  total: Totals;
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
  /** Saved rows (other years are ignored). */
  rows: FinanceMonthRow[];
  loans: Loan[];
  /** The app's finalized work per "YYYY-MM" — shown as a hint, never counted. */
  appRevenue: Map<string, number>;
  overlay?: Overlay;
}): Statement {
  const { year, rows, loans, appRevenue, overlay = {} } = opts;
  const byMonth = new Map(rows.filter((r) => r.year === year).map((r) => [r.month, r]));

  /** A what-if value wins over the saved one; nothing typed = empty. */
  const cell = (m: number, f: EditField): Cell => {
    if (overlayKey(m, f) in overlay) return { value: overlay[overlayKey(m, f)], source: "whatif" };
    const typed = byMonth.get(m)?.[f];
    return typed != null ? { value: Number(typed), source: "typed" } : { value: null, source: "empty" };
  };
  const amount = (c: Cell) => c.value ?? 0;

  const months: MonthCalc[] = [];
  let cumCash = 0;
  for (let m = 1; m <= 12; m++) {
    const c = Object.fromEntries(INPUT_FIELDS.map((f) => [f, cell(m, f)])) as Record<InputField, Cell>;
    const typedEmi = cell(m, "emi_override");
    const entered = typedEmi.value != null || INPUT_FIELDS.some((f) => c[f].value != null);

    const auto = emiTotal(loans, year, m);
    const emis: MonthCalc["emis"] = typedEmi.value != null ? { ...typedEmi, auto }
      : entered ? { value: auto, source: "auto", auto }
      : { value: null, source: "empty", auto };

    const totalExpenses = round2(amount(c.opex) + amount(c.salaries) + amount(c.visa));
    const profit = round2(amount(c.revenue) - totalExpenses);
    const netCash = round2(amount(c.received) - totalExpenses - amount(emis) - amount(c.other_payments));
    cumCash = round2(cumCash + netCash);
    const app = appRevenue.get(ym(year, m));
    months.push({
      month: m, ...c, emis, entered, totalExpenses, profit,
      margin: amount(c.revenue) > 0 ? profit / amount(c.revenue) : null,
      netCash, cumCash,
      appRevenue: app != null && app > 0 ? round2(app) : null,
    });
  }

  const list = months.filter((x) => x.entered);
  const add = (pick: (x: MonthCalc) => number) => round2(list.reduce((s, x) => s + pick(x), 0));
  const revenue = add((x) => amount(x.revenue)), profit = add((x) => x.profit);
  const last = list[list.length - 1];
  return {
    year, months, lastEntered: last ? last.month : 0,
    total: {
      revenue, opex: add((x) => amount(x.opex)), salaries: add((x) => amount(x.salaries)), visa: add((x) => amount(x.visa)),
      totalExpenses: add((x) => x.totalExpenses), profit, margin: revenue > 0 ? profit / revenue : null,
      received: add((x) => amount(x.received)), emis: add((x) => amount(x.emis)), other_payments: add((x) => amount(x.other_payments)),
      netCash: add((x) => x.netCash), cumCash: last ? last.cumCash : 0,
    },
  };
}

/** "Jan–Nov" for the months that have figures ("Jan" for one, "" for none). */
export function enteredRange(st: Statement): string {
  const first = st.months.find((m) => m.entered);
  if (!first) return "";
  const a = MONTH_SHORT[first.month - 1], b = MONTH_SHORT[st.lastEntered - 1];
  return a === b ? a : `${a}–${b}`;
}

/** The app's finalized work per "YYYY-MM" (entry's End date, else Start date). */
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
