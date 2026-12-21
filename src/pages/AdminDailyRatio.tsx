import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import type { WorkEntry } from "../lib/supabase";
import { todayDubai } from "../lib/data";
import { clientKey } from "../lib/progress";
import { EXPENSE_PER_HOUR, LOW_RATIO } from "../lib/rate";
import { FINANCE_FEATURES } from "../lib/features";
import { loansFor, loanPeriod } from "../lib/finance";
import type { Loan } from "../lib/finance";
import type { RatioSheet } from "../lib/financeExport";
import type { ClientKind } from "../lib/registers";

/*
 * Daily Ratio Summary — one row per project (the entry's client name) with
 * total hours, AED per hour and the team leader (whoever logged the entries)
 * for the chosen day(s), then expenses (hours × 13) and what was achieved
 * (amount − expenses), like the owner's spreadsheet. Ratios under 15 are red;
 * the team leader is red when the ratio is under the 13/hr cost. Only finalized (priced) entries count: unpriced work has no
 * ratio yet. An entry's day is its End date (Start date if End is missing),
 * the same rule as the Finalized period filter. Opens on today every time.
 *
 * Rows open sorted by Ratio, lowest first (the projects that need attention
 * lead the sheet). Clicking a column heading sorts by that column; clicking
 * it again reverses the order. The downloads follow the order on screen.
 *
 * With FINANCE_FEATURES on there is a Day | Month switch: Month view hides the
 * day filters and adds the company's loan EMIs for that month to the expenses
 * (EMIs are monthly, so they only make sense against a whole month), and the
 * sheet can be downloaded as PDF or Excel.
 */

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const entryDate = (r: WorkEntry) => (r.end_date || r.start_date || "").toString().slice(0, 10);
const dmy = (iso: string) => iso.split("-").reverse().join("/");
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Shift a YYYY-MM-DD date by whole days (calendar maths in UTC, no DST surprises). */
function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return iso(new Date(Date.UTC(y, m - 1, d + n)));
}
const lastOfMonth = (y: number, m: number) => iso(new Date(Date.UTC(y, m, 0)));
/** 800, 14.7, 18 — trimmed decimals, as on the summary sheet. */
const num = (n: number, digits = 2) => n.toLocaleString("en-US", { maximumFractionDigits: digits });
/** 12,945.60 — money with two decimals. */
const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

type SortKey = "project" | "kind" | "hours" | "amount" | "ratio" | "leader";
type Sort = { key: SortKey; dir: "asc" | "desc" };
const DEFAULT_SORT: Sort = { key: "ratio", dir: "asc" };
const SORT_NAME: Record<SortKey, string> = { project: "Project", kind: "Type", hours: "Total Hrs", amount: "Amount", ratio: "Ratio", leader: "Team leader" };
const KIND_LABEL: Record<ClientKind, string> = { supplier: "Supplier", subcontractor: "Subcontractor" };

export default function AdminDailyRatio({ finalized, allRows }: { finalized: WorkEntry[]; allRows: WorkEntry[] }) {
  const today = todayDubai();
  const yesterday = addDays(today, -1);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [lo, hi] = from && to && from > to ? [to, from] : [from, to];
  const [mode, setMode] = useState<"day" | "month">("day");
  const [loans, setLoans] = useState<Loan[]>([]);
  const [busy, setBusy] = useState<"" | "pdf" | "xlsx">("");
  const [sort, setSort] = useState<Sort>(DEFAULT_SORT);
  /** Same column again → reverse; another column → that column, ascending. */
  const sortBy = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" }));
  // Supplier / Subcontractor tag per client (click the Type cell to change it).
  const [tags, setTags] = useState<Record<string, ClientKind>>({});
  useEffect(() => {
    supabase.from("sunstar_client_tags").select("client_key,kind").then(({ data }) =>
      setTags(Object.fromEntries(((data as { client_key: string; kind: ClientKind }[]) ?? []).map((t) => [t.client_key, t.kind]))));
  }, []);
  async function cycleTag(project: string) {
    const k = clientKey(project);
    const cur = tags[k];
    const next: ClientKind | undefined = !cur ? "supplier" : cur === "supplier" ? "subcontractor" : undefined;
    const before = tags;
    setTags((t) => { const n = { ...t }; if (next) n[k] = next; else delete n[k]; return n; });
    const { error } = next
      ? await supabase.from("sunstar_client_tags").upsert({ client_key: k, client_label: project, kind: next }, { onConflict: "client_key" })
      : await supabase.from("sunstar_client_tags").delete().eq("client_key", k);
    if (error) { setTags(before); alert(`Couldn't save the tag: ${error.message}`); }
  }
  const kindOf = (project: string) => tags[clientKey(project)];
  useEffect(() => {
    if (!FINANCE_FEATURES) return;
    supabase.from("sunstar_loans").select("*").order("sort").then(({ data }) => setLoans((data as Loan[]) ?? []));
  }, []);

  // Month / Year pickers just set the range to that whole month (or year).
  const [y0, m0] = [Number(lo.slice(0, 4)), Number(lo.slice(5, 7))];
  const wholeMonth = lo.slice(8) === "01" && hi === lastOfMonth(y0, m0) && lo.slice(0, 7) === hi.slice(0, 7);
  const wholeYear = lo === `${y0}-01-01` && hi === `${y0}-12-31`;
  const pickMonth = (y: number, m: number | null) => {
    if (m == null) { setFrom(`${y}-01-01`); setTo(`${y}-12-31`); return; }
    const mm = String(m).padStart(2, "0");
    setFrom(`${y}-${mm}-01`);
    setTo(lastOfMonth(y, m));
  };
  const years = useMemo(() => {
    const ys = new Set<number>([Number(today.slice(0, 4))]);
    for (const r of finalized) { const d = entryDate(r); if (d) ys.add(Number(d.slice(0, 4))); }
    return [...ys].sort((a, b) => b - a);
  }, [finalized, today]);

  const inRange = (r: WorkEntry) => { const d = entryDate(r); return !!d && d >= lo && d <= hi; };

  const summary = useMemo(() => {
    const byProject = new Map<string, { project: string; hours: number; amount: number; leaders: Set<string> }>();
    for (const r of finalized) {
      if (!inRange(r)) continue;
      const label = (r.client ?? "").toString().trim().replace(/\s+/g, " ") || "No client";
      const k = clientKey(label);
      const p = byProject.get(k) ?? { project: label, hours: 0, amount: 0, leaders: new Set<string>() };
      p.hours += Number(r.hours ?? 0) || 0;
      p.amount += Number(r.total_price ?? 0) || 0;
      const who = (r.employee_name ?? "").toString().trim().replace(/\s+/g, " ").toUpperCase();
      if (who) p.leaders.add(who);
      byProject.set(k, p);
    }
    const list = [...byProject.values()]
      .map((p) => ({ ...p, ratio: p.hours > 0 ? p.amount / p.hours : 0, leader: [...p.leaders].sort().join(" / ") }))
      .sort((a, b) => a.project.localeCompare(b.project, undefined, { sensitivity: "base", numeric: true }));
    const hours = list.reduce((s, p) => s + p.hours, 0);
    const amount = list.reduce((s, p) => s + p.amount, 0);
    const labour = hours * EXPENSE_PER_HOUR;
    // Loan EMIs count only against a whole month (Month view).
    const emis = FINANCE_FEATURES && mode === "month"
      ? loansFor(loans, y0, m0).map((l) => ({ name: l.name, period: loanPeriod(l), emi: Number(l.emi) || 0 }))
      : [];
    const expenses = labour + emis.reduce((s, e) => s + e.emi, 0);
    return { list, hours, amount, ratio: hours > 0 ? amount / hours : 0, labour, emis, expenses, achieve: amount - expenses };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finalized, lo, hi, mode, loans]);

  // The rows in the order chosen from the column headings. Equal values fall
  // back to the project name so the order never jumps about.
  const rows = useMemo(() => {
    const text = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
    const sign = sort.dir === "asc" ? 1 : -1;
    return [...summary.list].sort((a, b) => {
      const d = sort.key === "project" ? text(a.project, b.project)
        : sort.key === "leader" ? text(a.leader, b.leader)
        : sort.key === "kind" ? text(kindOf(a.project) ?? "~", kindOf(b.project) ?? "~")
        : a[sort.key] - b[sort.key];
      return d * sign || text(a.project, b.project);
    });
  }, [summary.list, sort, tags]);  // eslint-disable-line react-hooks/exhaustive-deps

  // Entries in these days that still wait for actuals or a price.
  const pending = useMemo(() => allRows.filter((r) => r.state !== "FINALIZED" && inRange(r)).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allRows, lo, hi]);

  const label = lo === hi
    ? `${dmy(lo)}${lo === today ? " (today)" : lo === yesterday ? " (yesterday)" : ""}`
    : wholeMonth ? `${MONTHS[m0 - 1]} ${y0}`
    : wholeYear ? `${y0}`
    : `${dmy(lo)} – ${dmy(hi)}`;

  const single = lo === hi;
  function switchMode(next: "day" | "month") {
    if (next === mode) return;
    setMode(next);
    if (next === "month") pickMonth(y0, m0);             // the month the current day sits in
    else { setFrom(today); setTo(today); }
  }
  async function download(kind: "pdf" | "xlsx") {
    setBusy(kind);
    try {
      const sheet: RatioSheet = {
        label, single, rows: rows.map((p) => ({ project: p.project, hours: p.hours, amount: p.amount, ratio: p.ratio, leader: p.leader, kind: kindOf(p.project) ? KIND_LABEL[kindOf(p.project)!] : "" })),
        hours: summary.hours, amount: summary.amount, ratio: summary.ratio, labour: summary.labour,
        emis: summary.emis, expenses: summary.expenses, achieve: summary.achieve,
        fileTag: single ? lo : wholeMonth ? lo.slice(0, 7) : `${lo}_to_${hi}`,
      };
      const x = await import("../lib/financeExport");
      if (kind === "pdf") x.downloadRatioPdf(sheet); else x.downloadRatioXlsx(sheet);
    } finally { setBusy(""); }
  }

  const chip = (active: boolean) =>
    `text-xs font-semibold px-3 py-1.5 rounded-md transition ${active ? "bg-white shadow-sm text-brand-blueDark" : "text-slate-500 hover:text-brand-ink"}`;
  const cell = "border border-slate-300 px-3 py-2";
  /** A column heading that sorts the sheet; shows ▲ / ▼ on the active column. */
  const sortHead = (key: SortKey, text: string, width = "") => {
    const on = sort.key === key;
    return (
      <th className={`border border-slate-300 p-0 ${width}`} aria-sort={on ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}>
        <button type="button" onClick={() => sortBy(key)}
          title={on ? `Sorted ${sort.dir === "asc" ? "low to high (A→Z)" : "high to low (Z→A)"} — click to reverse` : `Click to sort by ${SORT_NAME[key]}`}
          className={`w-full px-3 py-2 inline-flex items-center justify-center gap-1 font-bold hover:bg-slate-100 transition ${on ? "text-brand-blueDark" : ""}`}>
          {text}
          <span className={`text-[10px] ${on ? "" : "text-slate-300"}`} aria-hidden="true">{on ? (sort.dir === "asc" ? "▲" : "▼") : "↕"}</span>
        </button>
      </th>
    );
  };

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      {/* Filters — today by default */}
      <div className="bg-white rounded-2xl shadow-sm px-4 py-3 flex flex-wrap items-center gap-3">
        {FINANCE_FEATURES && (
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5" role="tablist" aria-label="View">
            <button type="button" role="tab" aria-selected={mode === "day"} className={chip(mode === "day")} onClick={() => switchMode("day")}>Day</button>
            <button type="button" role="tab" aria-selected={mode === "month"} className={chip(mode === "month")} onClick={() => switchMode("month")}>Month</button>
          </div>
        )}
        {mode === "day" && (
          <>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button type="button" className={chip(lo === today && hi === today)} onClick={() => { setFrom(today); setTo(today); }}>Today</button>
              <button type="button" className={chip(lo === yesterday && hi === yesterday)} onClick={() => { setFrom(yesterday); setTo(yesterday); }}>Yesterday</button>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-500">
              <input type="date" aria-label="From date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)}
                className="border border-slate-200 rounded-lg px-2 py-1 text-sm text-brand-ink focus:outline-none focus:ring-2 focus:ring-brand-blue/40" />
              to
              <input type="date" aria-label="To date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)}
                className="border border-slate-200 rounded-lg px-2 py-1 text-sm text-brand-ink focus:outline-none focus:ring-2 focus:ring-brand-blue/40" />
            </div>
          </>
        )}
        {mode === "month" ? (
          // Month view: a whole month only — this is where loan EMIs are added.
          <div className="flex items-center gap-1.5">
            <select aria-label="Month" value={m0} onChange={(e) => pickMonth(y0, Number(e.target.value))}
              className="border border-brand-blue rounded-lg px-2 py-1 text-sm bg-white text-brand-blueDark font-semibold">
              {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
            </select>
            <select aria-label="Year" value={y0} onChange={(e) => pickMonth(Number(e.target.value), m0)}
              className="border border-brand-blue rounded-lg px-2 py-1 text-sm bg-white text-brand-blueDark font-semibold">
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
        ) : !FINANCE_FEATURES && (
          <div className="flex items-center gap-1.5 ml-auto">
            <select aria-label="Month" value={wholeMonth ? m0 : ""}
              onChange={(e) => pickMonth(y0, e.target.value ? Number(e.target.value) : null)}
              className="border border-slate-200 rounded-lg px-2 py-1 text-sm bg-white">
              <option value="">{wholeYear ? "All months" : "Month…"}</option>
              {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
            </select>
            <select aria-label="Year" value={wholeMonth || wholeYear ? y0 : ""}
              onChange={(e) => e.target.value && pickMonth(Number(e.target.value), wholeMonth ? m0 : null)}
              className="border border-slate-200 rounded-lg px-2 py-1 text-sm bg-white">
              {!(wholeMonth || wholeYear) && <option value="">Year…</option>}
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </div>
        )}
        {FINANCE_FEATURES && (
          <div className="flex items-center gap-2 ml-auto">
            <button type="button" onClick={() => download("xlsx")} disabled={!!busy}
              className="border border-green-600 text-green-700 hover:bg-green-600 hover:text-white font-semibold px-3 py-1.5 rounded-lg text-sm transition disabled:opacity-50">
              {busy === "xlsx" ? "Preparing…" : "Excel"}
            </button>
            <button type="button" onClick={() => download("pdf")} disabled={!!busy}
              className="border border-brand-blue text-brand-blueDark hover:bg-brand-blue hover:text-white font-semibold px-3 py-1.5 rounded-lg text-sm transition disabled:opacity-50">
              {busy === "pdf" ? "Preparing…" : "PDF"}
            </button>
          </div>
        )}
      </div>

      {/* Summary sheet */}
      <div className="bg-white rounded-2xl shadow-sm p-4 md:p-6">
        <div className="flex flex-wrap items-center gap-2 mb-3 text-xs text-slate-600">
          <span className="font-semibold">Order</span>
          <select aria-label="Sort by" value={sort.key} onChange={(e) => setSort({ key: e.target.value as SortKey, dir: sort.dir })}
            className="border border-slate-200 rounded-lg px-2 py-1 text-sm bg-white text-brand-ink">
            {(Object.keys(SORT_NAME) as SortKey[]).map((k) => <option key={k} value={k}>{SORT_NAME[k]}</option>)}
          </select>
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5" role="group" aria-label="Sort direction">
            <button type="button" aria-pressed={sort.dir === "asc"} className={chip(sort.dir === "asc")} onClick={() => setSort({ ...sort, dir: "asc" })}>▲ Ascending</button>
            <button type="button" aria-pressed={sort.dir === "desc"} className={chip(sort.dir === "desc")} onClick={() => setSort({ ...sort, dir: "desc" })}>▼ Descending</button>
          </div>
          <span className="text-slate-400">or click a column heading</span>
        </div>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th colSpan={7} className="border border-slate-300 bg-amber-400 text-brand-ink text-2xl font-semibold tracking-wide py-2">
                DAILY RATIO SUMMARY
              </th>
            </tr>
            <tr>
              <th colSpan={7} className="border border-slate-300 bg-amber-50 text-brand-ink text-sm font-semibold py-1.5">{label}</th>
            </tr>
            <tr className="bg-slate-50">
              <th className={`${cell} w-16 text-center`}>SR.NO</th>
              {sortHead("project", "Project")}
              {sortHead("kind", "Type", "w-36")}
              {sortHead("hours", "Total Hrs", "w-28")}
              {sortHead("amount", "Amount", "w-32")}
              {sortHead("ratio", "Ratio", "w-24")}
              {sortHead("leader", "TEAM LEADER", "w-44")}
            </tr>
          </thead>
          <tbody>
            {summary.list.length === 0 ? (
              <tr>
                <td colSpan={7} className={`${cell} text-center text-slate-400 py-10`}>
                  No priced entries for {label}.
                  <div className="text-xs mt-1">Entries show here once they're finalized (priced) in the Queue.</div>
                </td>
              </tr>
            ) : rows.map((p, i) => {
              const low = p.ratio < LOW_RATIO, loss = p.ratio < EXPENSE_PER_HOUR;
              return (
                <tr key={p.project}>
                  <td className={`${cell} text-center`}>{i + 1}</td>
                  <td className={`${cell} uppercase`}>{p.project}</td>
                  <td className={`${cell} p-1 text-center`}>
                    <button type="button" onClick={() => cycleTag(p.project)} title="Click to change: Supplier → Subcontractor → none"
                      className={`text-xs font-bold rounded-full px-2.5 py-1 ${kindOf(p.project) === "supplier" ? "bg-violet-100 text-violet-800"
                        : kindOf(p.project) === "subcontractor" ? "bg-teal-100 text-teal-800" : "text-slate-400 border border-dashed border-slate-300 hover:bg-slate-50"}`}>
                      {kindOf(p.project) ? KIND_LABEL[kindOf(p.project)!] : "+ tag"}
                    </button>
                  </td>
                  <td className={`${cell} text-center tabular-nums`}>{num(p.hours)}</td>
                  <td className={`${cell} text-right tabular-nums`} title="Amount ÷ hours = ratio">{money(p.amount)}</td>
                  <td className={`${cell} text-center tabular-nums bg-sky-100 font-bold ${low ? "text-red-600" : "text-brand-ink"}`}
                    title={low ? `Below ${LOW_RATIO} AED/hr` : undefined}>
                    {num(p.ratio, 1)}
                  </td>
                  <td className={`${cell} text-xs uppercase ${loss ? "text-red-600 font-semibold" : ""}`}
                    title={loss ? `Ratio is below the ${EXPENSE_PER_HOUR} AED/hr cost` : undefined}>
                    {p.leader || "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            {([
              ["TOTAL AMOUNT", money(summary.amount), ""],
              ["TOTAL HOURS", num(summary.hours), ""],
              ["RATIO", summary.hours > 0 ? money(summary.ratio) : "—", "text-brand-blueDark"],
              ["PER HOUR EXPENSES", money(EXPENSE_PER_HOUR), "text-xs"],
              ...(summary.emis.length ? [[`HOURS EXPENSES (hours × ${EXPENSE_PER_HOUR})`, money(summary.labour), "text-xs"] as const] : []),
            ] as const).map(([name, value, cls]) => (
              <tr key={name}>
                <td colSpan={3} className={`${cell} text-right ${cls.includes("text-xs") ? "text-xs" : "font-semibold"}`}>{name}</td>
                <td colSpan={3} className={`${cell} text-center tabular-nums font-semibold ${cls}`}>{value}</td>
                <td className={cell} />
              </tr>
            ))}
            {/* Loan EMIs paid in this month (Month view only) */}
            {summary.emis.map((e, i) => (
              <tr key={e.name} className="text-xs">
                <td className={`${cell} text-center font-semibold`}>EMI-{i + 1}</td>
                <td colSpan={2} className={`${cell} uppercase`}>
                  {e.name} <span className="text-slate-500 normal-case">· EMI {e.period}</span>
                </td>
                <td colSpan={3} className={`${cell} text-center tabular-nums font-semibold`}>{money(e.emi)}</td>
                <td className={cell} />
              </tr>
            ))}
            <tr>
              <td colSpan={3} className={`${cell} text-right text-xs font-semibold`}>{single ? "PER DAY EXPENSES" : "TOTAL EXPENSES"}</td>
              <td colSpan={3} className={`${cell} text-center tabular-nums font-semibold text-xs`}>{money(summary.expenses)}</td>
              <td className={cell} />
            </tr>
            <tr>
              <td colSpan={3} className={`${cell} text-right text-xs font-bold`}>{single ? "PER DAY ACHIEVE" : "TOTAL ACHIEVE"}</td>
              <td colSpan={3} className={`${cell} text-center tabular-nums font-bold ${summary.emis.length ? "bg-yellow-200 text-base" : "text-xs"} ${summary.achieve < 0 ? "text-red-600" : "text-emerald-700"}`}>
                {money(summary.achieve)}
              </td>
              <td className={cell} />
            </tr>
          </tfoot>
        </table>
        {pending > 0 && (
          <div className="mt-3 text-xs text-amber-700">
            {pending} more entr{pending === 1 ? "y" : "ies"} on {lo === hi ? "this day" : "these days"} {pending === 1 ? "is" : "are"} still waiting for actuals or a price, so {pending === 1 ? "it isn't" : "they aren't"} counted yet.
          </div>
        )}
      </div>
    </div>
  );
}
