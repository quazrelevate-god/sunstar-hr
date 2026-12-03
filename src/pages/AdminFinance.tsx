import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import type { WorkEntry } from "../lib/supabase";
import { todayDubai } from "../lib/data";
import { Toast } from "../components/Toast";
import type { ToastKind } from "../components/Toast";
import {
  MONTH_NAMES, appRevenueByMonth, buildStatement, loanMonths, money, overlayKey, pct,
} from "../lib/finance";
import type { Cell, EditField, FinanceMonthRow, Loan, MonthCalc, Overlay, Totals } from "../lib/finance";

/*
 * Finance — the owners' Monthly Financial Performance Statement for one year.
 *
 * Six figures per month are typed (and saved for every admin); everything
 * else is worked out — see lib/finance.ts. Months not typed yet show a grey
 * estimate, so the rest of the year reads as a forecast. "What-if" mode lets
 * them try numbers without saving anything.
 */

const MONTHS_TABLE = "sunstar_finance_months";
const YEARS_TABLE = "sunstar_finance_years";
const LOANS_TABLE = "sunstar_loans";

/** "1,234.50" / "1234.5" → 1234.5; blank → null; junk → undefined. */
function parseAmount(s: string): number | null | undefined {
  const t = s.replace(/,/g, "").trim();
  if (!t) return null;
  if (!/^-?\d*\.?\d+$/.test(t)) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : undefined;
}

const SOURCE_CLS: Record<Cell["source"], string> = {
  typed: "text-brand-ink",
  app: "text-blue-700",
  estimate: "text-slate-400 italic",
  auto: "text-slate-600",
  whatif: "text-purple-800 bg-purple-100 font-semibold",
};

/** One editable amount. Shows the formatted figure; click to type. Clearing
 *  the box removes the typed value (back to the estimate / automatic one). */
function NumCell({ cell, cellKey, onCommit, title, flag }: {
  cell: Cell;
  cellKey: string;
  onCommit: (v: number | null) => void;
  title?: string;
  /** Small amber dot (e.g. typed EMI differs from the loans list). */
  flag?: boolean;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const editing = draft !== null;
  const owns = cell.source === "typed" || cell.source === "whatif";
  // Clicking or tabbing into a cell selects the whole figure, so typing
  // replaces it (spreadsheet behaviour). The mouse-up that follows a click
  // would otherwise drop the selection and leave just a caret.
  const ref = useRef<HTMLInputElement>(null);
  const selectOnMouseUp = useRef(false);
  useLayoutEffect(() => { if (editing) ref.current?.select(); }, [editing]);

  function commit() {
    if (draft === null) return;
    const v = parseAmount(draft);
    setDraft(null);
    if (v === undefined) return;                       // junk: keep what was there
    if (v === null ? !owns : owns && v === cell.value) return;   // nothing changed
    onCommit(v);
  }

  return (
    <div className="relative">
      <input
        ref={ref}
        data-cell={cellKey}
        inputMode="decimal"
        value={editing ? draft : money(cell.value)}
        placeholder={money(cell.value)}
        title={title}
        onFocus={() => { setDraft(owns ? String(cell.value) : ""); selectOnMouseUp.current = true; }}
        onMouseUp={(e) => { if (selectOnMouseUp.current) { selectOnMouseUp.current = false; e.preventDefault(); ref.current?.select(); } }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => { selectOnMouseUp.current = false; commit(); }}
        onKeyDown={(e) => {
          selectOnMouseUp.current = false;
          if (e.key === "Escape") { setDraft(null); (e.target as HTMLInputElement).blur(); }
          if (e.key === "Enter") {
            e.preventDefault();
            // Enter moves down the column, like a spreadsheet.
            const [m, f] = cellKey.split(":");
            const next = document.querySelector<HTMLInputElement>(`input[data-cell="${Number(m) + 1}:${f}"]`);
            if (next) next.focus(); else (e.target as HTMLInputElement).blur();
          }
        }}
        className={`w-full text-right tabular-nums rounded px-1.5 py-1 border border-transparent outline-none
          hover:border-dashed hover:border-sky-400 focus:border-sky-500 focus:bg-sky-50 focus:not-italic focus:text-brand-ink
          placeholder:text-slate-300 placeholder:italic ${editing ? "" : SOURCE_CLS[cell.source]}`}
      />
      {flag && !editing && <span className="absolute left-0.5 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-amber-500 pointer-events-none" />}
    </div>
  );
}

const neg = (v: number) => (v < 0 ? "text-red-600" : "");

export default function AdminFinance({ finalized }: { finalized: WorkEntry[] }) {
  const today = todayDubai();
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [rows, setRows] = useState<FinanceMonthRow[]>([]);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [openings, setOpenings] = useState<Record<number, number | null>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(0);            // writes in flight
  const [whatIf, setWhatIf] = useState(false);
  const [overlay, setOverlay] = useState<Overlay>({});
  const [busy, setBusy] = useState<"" | "pdf" | "xlsx">("");
  const [toast, setToast] = useState<{ msg: string; kind: ToastKind } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flash = (msg: string, kind: ToastKind = "info") => {
    setToast({ msg, kind });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  };

  // This year plus the one before: January's estimates and the receivables
  // carried in both look back into the previous year.
  useEffect(() => {
    let stale = false;
    setLoading(true);
    Promise.all([
      supabase.from(MONTHS_TABLE).select("*").in("year", [year - 1, year]),
      supabase.from(LOANS_TABLE).select("*").order("sort"),
      supabase.from(YEARS_TABLE).select("*").in("year", [year - 1, year]),
    ]).then(([m, l, y]) => {
      if (stale) return;
      const err = m.error ?? l.error ?? y.error;
      setLoadError(err ? err.message : "");
      setRows((m.data as FinanceMonthRow[]) ?? []);
      setLoans((l.data as Loan[]) ?? []);
      setOpenings(Object.fromEntries(((y.data as { year: number; opening_receivable: number | null }[]) ?? [])
        .map((r) => [r.year, r.opening_receivable])));
      setLoading(false);
    });
    return () => { stale = true; };
  }, [year]);

  const appRevenue = useMemo(() => appRevenueByMonth(finalized), [finalized]);

  // Receivables carried in: typed for the year, else last year's closing balance.
  const openingDefault = useMemo(() => {
    if (!rows.some((r) => r.year === year - 1)) return 0;
    return buildStatement({
      year: year - 1, rows, loans, appRevenue, opening: Number(openings[year - 1] ?? 0), today,
    }).projection.receivable;
  }, [rows, loans, appRevenue, openings, year, today]);
  const openingTyped = openings[year] != null;
  const opening = openingTyped ? Number(openings[year]) : openingDefault;

  const st = useMemo(
    () => buildStatement({ year, rows, loans, appRevenue, opening, today, overlay: whatIf ? overlay : {} }),
    [year, rows, loans, appRevenue, opening, today, whatIf, overlay],
  );

  const years = useMemo(() => {
    const ys = new Set<number>([thisYear - 1, thisYear, thisYear + 1, year]);
    for (const r of rows) ys.add(r.year);
    return [...ys].sort((a, b) => b - a);
  }, [rows, thisYear, year]);

  /* ------------------------------------------------------------- saving */

  async function write(run: () => PromiseLike<{ error: { message: string } | null }>, undo: () => void) {
    setSaving((n) => n + 1);
    const { error } = await run();
    setSaving((n) => n - 1);
    if (error) { undo(); flash(`Couldn't save: ${error.message}`, "error"); }
  }

  function commitCell(month: number, field: EditField, value: number | null) {
    if (whatIf) {
      setOverlay((o) => {
        const next = { ...o };
        if (value == null) delete next[overlayKey(month, field)]; else next[overlayKey(month, field)] = value;
        return next;
      });
      return;
    }
    if (value != null && value < 0 && field !== "other_payments") return flash("That figure can't be negative", "error");
    const before = rows;
    setRows((rs) => {
      const blank = { year, month, revenue: null, opex: null, salaries: null, visa: null, received: null, other_payments: null, emi_override: null };
      const has = rs.some((r) => r.year === year && r.month === month);
      return has
        ? rs.map((r) => (r.year === year && r.month === month ? { ...r, [field]: value } : r))
        : [...rs, { ...blank, [field]: value }];
    });
    write(
      () => supabase.from(MONTHS_TABLE).upsert({ year, month, [field]: value }, { onConflict: "year,month" }),
      () => setRows(before),
    );
  }

  function commitOpening(value: number | null) {
    if (whatIf) return flash("Turn off What-if to change the receivables carried in", "info");
    const before = openings;
    setOpenings((o) => ({ ...o, [year]: value }));
    write(
      () => supabase.from(YEARS_TABLE).upsert({ year, opening_receivable: value }, { onConflict: "year" }),
      () => setOpenings(before),
    );
  }

  function patchLoan(id: string, patch: Partial<Loan>) {
    const before = loans;
    setLoans((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));
    write(() => supabase.from(LOANS_TABLE).update(patch).eq("id", id), () => setLoans(before));
  }
  async function addLoan() {
    const first = `${today.slice(0, 7)}-01`;
    const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
    const end = new Date(Date.UTC(y, m - 1 + 11, 1)).toISOString().slice(0, 10);
    const { data, error } = await supabase.from(LOANS_TABLE)
      .insert({ name: "New loan", emi: 0, first_month: first, last_month: end, sort: Math.max(0, ...loans.map((l) => l.sort)) + 1 })
      .select().single();
    if (error) return flash(`Couldn't add the loan: ${error.message}`, "error");
    setLoans((ls) => [...ls, data as Loan]);
  }
  async function removeLoan(l: Loan) {
    if (!confirm(`Remove "${l.name}" from the loans list?\n\nIts EMI will no longer be counted in any month. This can't be undone.`)) return;
    const { error } = await supabase.from(LOANS_TABLE).delete().eq("id", l.id);
    if (error) return flash(`Couldn't remove the loan: ${error.message}`, "error");
    setLoans((ls) => ls.filter((x) => x.id !== l.id));
  }

  function toggleWhatIf() {
    if (whatIf && Object.keys(overlay).length && !confirm("Leave What-if mode? The numbers you tried will be discarded (nothing was saved).")) return;
    setOverlay({});
    setWhatIf((w) => !w);
  }

  async function download(kind: "pdf" | "xlsx") {
    setBusy(kind);
    try {
      const x = await import("../lib/financeExport");
      const tag = whatIf && Object.keys(overlay).length ? "WHAT-IF" : "";
      if (kind === "pdf") x.downloadStatementPdf(st, loans, tag); else x.downloadStatementXlsx(st, loans, tag);
    } catch (e: any) {
      flash(`Couldn't create the file: ${e?.message ?? e}`, "error");
    } finally { setBusy(""); }
  }

  /* --------------------------------------------------------------- view */

  const th = "border border-slate-300 px-2 py-1.5 font-semibold";
  const td = "border border-slate-200 px-1 py-0.5";
  const calc = "border border-slate-200 px-2 py-1 text-right tabular-nums bg-slate-50/70";
  const actualLabel = st.actualThrough === 0 ? "Actual so far" : `Actual · Jan–${MONTH_NAMES[st.actualThrough - 1].slice(0, 3)}`;
  const nowMonth = year === thisYear ? Number(today.slice(5, 7)) : 0;

  const input = (m: MonthCalc, field: EditField, cell: Cell, title?: string, flag?: boolean) => (
    <td className={td}>
      <NumCell cell={cell} cellKey={`${m.month}:${field}`} title={title} flag={flag}
        onCommit={(v) => commitCell(m.month, field, v)} />
    </td>
  );
  const sourceTitle = (c: Cell) =>
    c.source === "estimate" ? "Estimate — average of the last three entered months. Type the real figure to replace it."
    : c.source === "whatif" ? "What-if value — not saved. Clear the box to go back."
    : undefined;

  const totalsRow = (label: string, t: Totals, cls: string, hint: string) => (
    <tr className={`font-semibold ${cls}`} title={hint}>
      <td className="border border-slate-300 px-2 py-1.5 text-left whitespace-nowrap">{label}</td>
      {[t.revenue, t.opex, t.salaries, t.visa, t.totalExpenses].map((v, i) => (
        <td key={i} className="border border-slate-300 px-2 py-1.5 text-right tabular-nums">{money(v)}</td>
      ))}
      <td className={`border border-slate-300 px-2 py-1.5 text-right tabular-nums ${neg(t.profit)}`}>{money(t.profit)}</td>
      <td className="border border-slate-300 px-2 py-1.5 text-right tabular-nums">{pct(t.margin)}</td>
      {[t.received, t.emis, t.other_payments].map((v, i) => (
        <td key={i} className="border border-slate-300 px-2 py-1.5 text-right tabular-nums">{money(v)}</td>
      ))}
      <td className={`border border-slate-300 px-2 py-1.5 text-right tabular-nums ${neg(t.netCash)}`}>{money(t.netCash)}</td>
      <td className={`border border-slate-300 px-2 py-1.5 text-right tabular-nums ${neg(t.cumCash)}`}>{money(t.cumCash)}</td>
      <td className={`border border-slate-300 px-2 py-1.5 text-right tabular-nums ${neg(t.receivable)}`}>{money(t.receivable)}</td>
    </tr>
  );

  const headline: [string, number, string][] = [
    [st.actualThrough ? `Profit · Jan–${MONTH_NAMES[st.actualThrough - 1].slice(0, 3)}` : "Profit so far", st.actual.profit, "Revenue − operating − salaries − visa, for the months fully entered"],
    ["Net cash so far", st.actual.netCash, "Payments received − all payments out (expenses, EMIs, other), for the months fully entered"],
    ["Still to collect", st.actual.receivable, "What clients owe the company at the end of the last fully entered month"],
    ["Full-year profit (projected)", st.projection.profit, "Entered months + estimates for the rest of the year"],
  ];

  return (
    <div className="space-y-4">
      {toast && <Toast msg={toast.msg} kind={toast.kind} />}

      {/* Toolbar */}
      <div className="bg-white rounded-2xl shadow-sm px-4 py-3 flex flex-wrap items-center gap-3">
        <div>
          <div className="font-bold text-brand-ink text-lg leading-tight">Monthly Financial Performance</div>
          <div className="text-xs text-slate-500">Click any figure to type. Grey = estimate until the real number is entered.</div>
        </div>
        <select aria-label="Year" value={year} onChange={(e) => { setOverlay({}); setYear(Number(e.target.value)); }}
          className="border border-brand-blue rounded-lg px-2.5 py-1.5 text-sm bg-white text-brand-blueDark font-semibold">
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </select>
        <button type="button" onClick={toggleWhatIf} aria-pressed={whatIf}
          title="Try numbers without saving anything"
          className={`px-3 py-1.5 rounded-lg text-sm font-semibold border transition ${
            whatIf ? "bg-purple-600 border-purple-600 text-white" : "border-slate-300 text-slate-600 hover:border-purple-400 hover:text-purple-700"}`}>
          {whatIf ? "What-if: ON" : "What-if"}
        </button>
        <span className="text-xs text-slate-400">{saving > 0 ? "Saving…" : whatIf ? "" : "All changes saved"}</span>
        <div className="flex items-center gap-2 ml-auto">
          <button type="button" onClick={() => download("xlsx")} disabled={!!busy || loading}
            className="border border-green-600 text-green-700 hover:bg-green-600 hover:text-white font-semibold px-3 py-1.5 rounded-lg text-sm transition disabled:opacity-50">
            {busy === "xlsx" ? "Preparing…" : "Excel"}
          </button>
          <button type="button" onClick={() => download("pdf")} disabled={!!busy || loading}
            className="border border-brand-blue text-brand-blueDark hover:bg-brand-blue hover:text-white font-semibold px-3 py-1.5 rounded-lg text-sm transition disabled:opacity-50">
            {busy === "pdf" ? "Preparing…" : "PDF"}
          </button>
        </div>
      </div>

      {whatIf && (
        <div className="rounded-xl bg-purple-50 border border-purple-200 px-4 py-2 text-sm text-purple-900 flex flex-wrap items-center gap-3">
          <b>What-if mode.</b> Change any figure to see the effect — nothing is saved. Purple cells are your trial numbers.
          {Object.keys(overlay).length > 0 && (
            <button type="button" onClick={() => setOverlay({})} className="ml-auto text-xs font-semibold underline">Reset trial numbers</button>
          )}
        </div>
      )}
      {loadError && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-2 text-sm text-red-800">Couldn't load the finance data: {loadError}</div>
      )}

      {/* Headline numbers */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {headline.map(([label, v, hint]) => (
          <div key={label} title={hint} className="bg-white rounded-xl border border-slate-200/70 shadow-sm px-4 py-2.5">
            <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">{label}</div>
            <div className={`text-xl font-extrabold tabular-nums ${v < 0 ? "text-red-600" : "text-brand-ink"}`}>AED {money(v)}</div>
          </div>
        ))}
      </div>

      {/* Statement */}
      <div className="bg-white rounded-2xl shadow-sm p-3 md:p-4">
        <div className="overflow-x-auto">
          <table className={`w-full min-w-[1220px] border-collapse text-[13px] ${loading ? "opacity-50" : ""}`}>
            <thead>
              <tr>
                <th colSpan={14} className="border border-slate-300 bg-amber-400 text-brand-ink text-lg font-bold tracking-wide py-1.5">
                  MONTHLY FINANCIAL PERFORMANCE STATEMENT – {year}
                </th>
              </tr>
              <tr className="text-xs uppercase tracking-wide">
                <th className="border border-slate-300 bg-white" />
                <th colSpan={7} className={`${th} bg-green-200`}>Profit — what was earned</th>
                <th colSpan={5} className={`${th} bg-orange-200`}>Cash — what moved through the bank</th>
                <th className={`${th} bg-rose-200`}>Receivables</th>
              </tr>
              <tr className="bg-slate-50 text-xs">
                <th className={`${th} text-left w-28`}>Month</th>
                <th className={th} title="Invoices raised in the month">Revenue invoiced</th>
                <th className={th} title="Running costs other than salaries and visas">Operating expenses</th>
                <th className={th}>Salaries</th>
                <th className={th} title="Manpower visa costs paid in the month">Visa costs</th>
                <th className={`${th} bg-slate-100`} title="Operating + salaries + visa">Total expenses</th>
                <th className={`${th} bg-slate-100`} title="Revenue − total expenses">Profit</th>
                <th className={`${th} bg-slate-100`} title="Profit ÷ revenue">Margin</th>
                <th className={th} title="Money that reached the bank in the month (may be for earlier invoices)">Payments received</th>
                <th className={th} title="From the loans list below. Type a figure only if the month was different.">Loan EMIs</th>
                <th className={th} title="Any other payment out — purchases, deposits, one-offs">Other payments</th>
                <th className={`${th} bg-slate-100`} title="Payments received − total expenses − loan EMIs − other payments">Net cash</th>
                <th className={`${th} bg-slate-100`} title="Net cash added up from January">Cumulative cash</th>
                <th className={`${th} bg-slate-100`} title="Carried in + invoiced − received, running. Positive = clients owe the company.">Still to collect</th>
              </tr>
            </thead>
            <tbody>
              {st.months.map((m) => {
                const soft = m.complete ? "" : "italic text-slate-500";
                const emiFlag = m.emis.source === "typed" && Math.abs(m.emis.value - m.emis.auto) > 0.004;
                return (
                  <tr key={m.month} className={m.month === nowMonth ? "bg-sky-50/60" : ""}>
                    <td className={`border border-slate-200 px-2 py-1 whitespace-nowrap ${m.complete ? "font-medium" : "text-slate-500"}`}>
                      {MONTH_NAMES[m.month - 1]}
                      {m.month === nowMonth && <span className="ml-1 text-[10px] text-sky-600 font-semibold">now</span>}
                    </td>
                    {input(m, "revenue", m.revenue,
                      m.revenue.source === "app" ? "From the app's finalized work for this month. Type the invoiced amount to replace it."
                      : m.appRevenue != null && m.revenue.source === "typed" ? `Typed. The app's finalized work this month: AED ${money(m.appRevenue)}`
                      : sourceTitle(m.revenue))}
                    {input(m, "opex", m.opex, sourceTitle(m.opex))}
                    {input(m, "salaries", m.salaries, sourceTitle(m.salaries))}
                    {input(m, "visa", m.visa, sourceTitle(m.visa))}
                    <td className={`${calc} ${soft}`}>{money(m.totalExpenses)}</td>
                    <td className={`${calc} font-semibold ${soft} ${neg(m.profit)}`}>{money(m.profit)}</td>
                    <td className={`${calc} ${soft}`}>{pct(m.margin)}</td>
                    {input(m, "received", m.received, sourceTitle(m.received))}
                    {input(m, "emi_override", m.emis,
                      emiFlag ? `Typed for this month. The loans list says AED ${money(m.emis.auto)} — clear the box to use it.`
                      : m.emis.source === "auto" ? "From the loans list. Type a figure only if this month was different."
                      : sourceTitle(m.emis), emiFlag)}
                    {input(m, "other_payments", m.other_payments, sourceTitle(m.other_payments))}
                    <td className={`${calc} font-semibold ${soft} ${neg(m.netCash)}`}>{money(m.netCash)}</td>
                    <td className={`${calc} ${soft} ${neg(m.cumCash)}`}>{money(m.cumCash)}</td>
                    <td className={`${calc} font-semibold ${soft} ${neg(m.receivable)}`}>{money(m.receivable)}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              {st.actualThrough > 0 && totalsRow(actualLabel, st.actual, "bg-slate-100", "Only the months where every figure has been entered")}
              {totalsRow("Full-year projection", st.projection, "bg-amber-50", "All twelve months: entered figures plus estimates")}
            </tfoot>
          </table>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-600">
          <label className="flex items-center gap-2">
            <span className="font-semibold">Receivables carried in (1 Jan {year})</span>
            <span className="w-32 border border-slate-200 rounded-lg">
              <NumCell cell={{ value: opening, source: openingTyped ? "typed" : "estimate" }} cellKey="0:opening"
                title={openingTyped ? "What clients owed at the start of the year" : "Taken from last year's closing balance (0 if none). Type the real figure."}
                onCommit={commitOpening} />
            </span>
          </label>
          <span><b className="text-brand-ink">Black</b> = typed</span>
          <span><b className="text-blue-700">Blue</b> = from the app's finalized work</span>
          <span><i className="text-slate-400">Grey italic</i> = estimate (average of the last 3 entered months)</span>
          <span className="inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-amber-500" /> EMI typed differently from the loans list</span>
          <span>Clear a box to remove what you typed.</span>
        </div>
      </div>

      {/* Loans */}
      <div className="bg-white rounded-2xl shadow-sm p-3 md:p-4">
        <div className="flex items-center justify-between mb-2">
          <div>
            <div className="font-bold text-brand-ink">Loans (monthly EMIs)</div>
            <div className="text-xs text-slate-500">Each loan's EMI is counted in every month from its first to its last EMI — here and in the Daily Ratio month view.</div>
          </div>
          <button type="button" onClick={addLoan} disabled={whatIf}
            className="bg-brand-ink text-white font-bold px-3 py-1.5 rounded-lg text-sm disabled:opacity-40">+ Add loan</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse text-sm">
            <thead className="bg-slate-50 text-xs text-left">
              <tr>
                <th className={th}>Loan</th>
                <th className={`${th} w-32 text-right`}>EMI per month</th>
                <th className={`${th} w-40`}>First EMI</th>
                <th className={`${th} w-40`}>Last EMI</th>
                <th className={`${th} w-20 text-center`}>EMIs</th>
                <th className={`${th} w-32 text-right`}>Total payable</th>
                <th className={th}>Note</th>
                <th className={`${th} w-10`} />
              </tr>
            </thead>
            <tbody>
              {loans.length === 0 && (
                <tr><td colSpan={8} className="border border-slate-200 px-3 py-6 text-center text-slate-400">No loans yet.</td></tr>
              )}
              {loans.map((l) => (
                <LoanRow key={l.id} loan={l} disabled={whatIf} onPatch={(p) => patchLoan(l.id, p)} onRemove={() => removeLoan(l)} flash={flash} />
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/** One loan, edited in place; each field saves when you leave it. */
function LoanRow({ loan, disabled, onPatch, onRemove, flash }: {
  loan: Loan; disabled: boolean; onPatch: (p: Partial<Loan>) => void; onRemove: () => void;
  flash: (m: string, k?: ToastKind) => void;
}) {
  const [name, setName] = useState(loan.name);
  const [note, setNote] = useState(loan.note);
  useEffect(() => { setName(loan.name); setNote(loan.note); }, [loan.name, loan.note]);
  const td = "border border-slate-200 px-1 py-0.5";
  const box = "w-full rounded px-1.5 py-1 border border-transparent outline-none hover:border-dashed hover:border-sky-400 focus:border-sky-500 focus:bg-sky-50 disabled:opacity-60";
  const months = loanMonths(loan);

  function setMonth(which: "first_month" | "last_month", v: string) {
    if (!/^\d{4}-\d{2}$/.test(v)) return;
    const next = { ...loan, [which]: `${v}-01` };
    if (next.first_month > next.last_month) return flash("The first EMI can't be after the last EMI", "error");
    onPatch({ [which]: `${v}-01` });
  }

  return (
    <tr>
      <td className={td}>
        <input value={name} disabled={disabled} onChange={(e) => setName(e.target.value)} className={`${box} font-semibold`}
          onBlur={() => { const t = name.trim(); if (!t) return setName(loan.name); if (t !== loan.name) onPatch({ name: t }); }} />
      </td>
      <td className={td}>
        {disabled ? <div className="px-1.5 py-1 text-right tabular-nums opacity-60">{money(Number(loan.emi))}</div> : (
          <NumCell cell={{ value: Number(loan.emi), source: "typed" }} cellKey={`loan-${loan.id}:emi`}
            onCommit={(v) => { if (v == null || v < 0) return flash("Enter the EMI amount", "error"); onPatch({ emi: v }); }} />
        )}
      </td>
      <td className={td}>
        <input type="month" value={loan.first_month.slice(0, 7)} disabled={disabled} onChange={(e) => setMonth("first_month", e.target.value)} className={box} />
      </td>
      <td className={td}>
        <input type="month" value={loan.last_month.slice(0, 7)} disabled={disabled} onChange={(e) => setMonth("last_month", e.target.value)} className={box} />
      </td>
      <td className="border border-slate-200 px-2 py-1 text-center tabular-nums bg-slate-50/70">{months}</td>
      <td className="border border-slate-200 px-2 py-1 text-right tabular-nums bg-slate-50/70">{money(Number(loan.emi) * months)}</td>
      <td className={td}>
        <input value={note} disabled={disabled} onChange={(e) => setNote(e.target.value)} placeholder="optional" className={`${box} text-xs text-slate-600`}
          onBlur={() => { if (note.trim() !== loan.note) onPatch({ note: note.trim() }); }} />
      </td>
      <td className="border border-slate-200 text-center">
        <button type="button" onClick={onRemove} disabled={disabled} title="Remove this loan"
          className="w-7 h-7 rounded-full text-slate-400 hover:bg-red-50 hover:text-red-600 disabled:opacity-40">×</button>
      </td>
    </tr>
  );
}
