import { useEffect, useMemo, useState } from "react";
import { supabase } from "../lib/supabase";
import { todayDubai } from "../lib/data";
import type { ToastKind } from "./Toast";
import { relativeAgo } from "./StateBadge";
import { T, booking, dmy, isLate, num } from "../lib/registers";
import type { InventoryItem, ToolRequest, Vehicle, VehicleRequest } from "../lib/registers";
import { WearSlider } from "../pages/AdminRegisters";

/*
 * Tool / vehicle requests in the admin Queue.
 *   To approve  → "Approve & delivered" when the tool or key is physically handed out
 *   Handover    → everything that is out; "Handover" when it comes back
 *                 (stock is free again; for tools the wear & tear is set then).
 *                 Past its last day it is marked LATE and stays here until cleared.
 *   History     → returned / rejected / cancelled.
 */

type Kind = "tools" | "transport";
type Req = (ToolRequest | VehicleRequest) & { qty?: number; item_id?: string; vehicle_id?: string; note?: string; purpose?: string; return_wear?: number | null };
type View = "approve" | "handover" | "history";

export function useRequestCounts() {
  const [c, setC] = useState({ tools: 0, transport: 0 });
  useEffect(() => {
    const today = todayDubai();
    const load = async () => {
      const [a, b] = await Promise.all([
        supabase.from(T.toolReq).select("status,to_date").in("status", ["requested", "delivered"]),
        supabase.from(T.vehicleReq).select("status,to_date").in("status", ["requested", "delivered"]),
      ]);
      const n = (rows: any[] | null) => (rows ?? []).filter((r) => r.status === "requested" || isLate(r, today)).length;
      setC({ tools: n(a.data), transport: n(b.data) });
    };
    load();
    const ch = supabase.channel("request-counts")
      .on("postgres_changes", { event: "*", schema: "public", table: T.toolReq }, load)
      .on("postgres_changes", { event: "*", schema: "public", table: T.vehicleReq }, load)
      .subscribe();
    window.addEventListener("sunstar-requests-changed", load);
    return () => { supabase.removeChannel(ch); window.removeEventListener("sunstar-requests-changed", load); };
  }, []);
  return c;
}

export default function RequestQueue({ kind, flash }: { kind: Kind; flash: (m: string, k?: ToastKind) => void }) {
  const today = todayDubai();
  const table = kind === "tools" ? T.toolReq : T.vehicleReq;
  const [reqs, setReqs] = useState<Req[]>([]);
  const [things, setThings] = useState<Map<string, InventoryItem | Vehicle>>(new Map());
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<View>("approve");
  const [busyId, setBusyId] = useState("");
  const [returning, setReturning] = useState<{ req: Req; wear: number } | null>(null);

  async function load() {
    const [r, t] = await Promise.all([
      supabase.from(table).select("*").order("created_at", { ascending: false }).limit(500),
      supabase.from(kind === "tools" ? T.inventory : T.vehicles).select("*"),
    ]);
    const err = r.error ?? t.error;
    if (err) flash(`Couldn't load the requests: ${err.message}`, "error");
    setReqs((r.data as Req[]) ?? []);
    setThings(new Map(((t.data as (InventoryItem | Vehicle)[]) ?? []).map((x) => [x.id, x])));
    setLoading(false);
  }
  useEffect(() => {
    setLoading(true);
    load();
    const ch = supabase.channel(`queue-${kind}`)
      .on("postgres_changes", { event: "*", schema: "public", table }, () => load())
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const approve = reqs.filter((r) => r.status === "requested");
  const out = reqs.filter((r) => r.status === "delivered").sort((a, b) => a.to_date.localeCompare(b.to_date));
  const late = out.filter((r) => isLate(r, today)).length;
  const history = reqs.filter((r) => !["requested", "delivered"].includes(r.status));
  const list = view === "approve" ? approve : view === "handover" ? out : history;

  // Free stock per tool (owned − out), to warn before approving.
  const free = useMemo(() => {
    const m = new Map<string, number>();
    if (kind !== "tools") return m;
    things.forEach((t) => m.set(t.id, (t as InventoryItem).quantity));
    for (const r of reqs) if (r.status === "delivered" && r.item_id) m.set(r.item_id, (m.get(r.item_id) ?? 0) - (r.qty ?? 0));
    return m;
  }, [reqs, things, kind]);
  const busyVehicles = new Set(out.map((r) => r.vehicle_id));

  async function act(r: Req, step: "deliver" | "reject") {
    setBusyId(r.id);
    const res = step === "deliver"
      ? await supabase.rpc(kind === "tools" ? "sunstar_tool_deliver" : "sunstar_vehicle_deliver", { p_id: r.id })
      : await supabase.from(table).update({ status: "rejected" }).eq("id", r.id).eq("status", "requested");
    setBusyId("");
    if (res.error) return flash(res.error.message, "error");
    flash(step === "deliver" ? "Approved & delivered — now in the handover queue" : "Request rejected", "success");
    load();
    window.dispatchEvent(new Event("sunstar-requests-changed"));
  }
  async function handover(r: Req, wear: number | null) {
    setBusyId(r.id);
    const res = kind === "tools"
      ? await supabase.rpc("sunstar_tool_return", { p_id: r.id, p_wear: wear })
      : await supabase.rpc("sunstar_vehicle_return", { p_id: r.id });
    setBusyId("");
    setReturning(null);
    if (res.error) return flash(res.error.message, "error");
    flash(kind === "tools" ? "Handed back — back in stock" : "Vehicle handed back", "success");
    load();
    window.dispatchEvent(new Event("sunstar-requests-changed"));
  }

  const name = (r: Req) => {
    const t = things.get((kind === "tools" ? r.item_id : r.vehicle_id) ?? "");
    if (!t) return "—";
    return kind === "tools" ? `${t.name}${(t as InventoryItem).model_no ? ` · ${(t as InventoryItem).model_no}` : ""}` : `${t.name}${(t as Vehicle).plate ? ` · ${(t as Vehicle).plate}` : ""}`;
  };
  const chip = (on: boolean) => `px-3 py-1.5 rounded-lg text-sm font-semibold transition ${on ? "bg-white shadow-sm text-brand-blueDark" : "text-slate-500 hover:text-brand-ink"}`;

  return (
    <div className="bg-white rounded-2xl shadow-sm p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-xl bg-slate-50 border border-slate-200 p-1" role="tablist">
          <button role="tab" aria-selected={view === "approve"} className={chip(view === "approve")} onClick={() => setView("approve")}>To approve ({approve.length})</button>
          <button role="tab" aria-selected={view === "handover"} className={chip(view === "handover")} onClick={() => setView("handover")}>
            Handover ({out.length}){late > 0 && <span className="ml-1.5 text-[10px] font-bold bg-red-600 text-white rounded-full px-1.5 py-0.5">{late} late</span>}
          </button>
          <button role="tab" aria-selected={view === "history"} className={chip(view === "history")} onClick={() => setView("history")}>History</button>
        </div>
        <div className="text-xs text-slate-500">
          {view === "approve" ? `Click “Approve & delivered” when the ${kind === "tools" ? "tool" : "key"} is handed to the worker.`
            : view === "handover" ? `Click “Handover” when it comes back. Clear this list every day — call the worker if something is late.`
            : "Requests already closed."}
        </div>
      </div>

      {loading ? <div className="py-10 text-center"><div className="spinner mx-auto" /></div>
        : list.length === 0 ? <div className="py-10 text-center text-slate-400 text-sm">Nothing here.</div>
        : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-sm">
              <thead className="bg-slate-50 text-xs text-left"><tr>
                {["Worker", kind === "tools" ? "Tool" : "Vehicle", ...(kind === "tools" ? ["Qty"] : []), "Site", "Dates", "Booking", "Note", view === "history" ? "Result" : "", ""].map((h, i) =>
                  <th key={i} className="border border-slate-200 px-2 py-1.5 font-semibold">{h}</th>)}
              </tr></thead>
              <tbody>
                {list.map((r) => {
                  const b = booking(r), lateNow = isLate(r, today);
                  const short = kind === "tools" && r.status === "requested" && (r.qty ?? 0) > (free.get(r.item_id ?? "") ?? 0);
                  const vehicleOut = kind === "transport" && r.status === "requested" && busyVehicles.has(r.vehicle_id);
                  return (
                    <tr key={r.id} className={lateNow ? "bg-red-50" : ""}>
                      <td className="border border-slate-200 px-2 py-1.5 font-semibold">{r.employee_name || "—"}
                        <div className="text-[11px] font-normal text-slate-400">asked {relativeAgo(r.created_at)}</div></td>
                      <td className="border border-slate-200 px-2 py-1.5">{name(r)}</td>
                      {kind === "tools" && <td className="border border-slate-200 px-2 py-1.5 text-center font-bold">{r.qty}</td>}
                      <td className="border border-slate-200 px-2 py-1.5">{r.site || "—"}</td>
                      <td className="border border-slate-200 px-2 py-1.5 whitespace-nowrap">{dmy(r.from_date)} → {dmy(r.to_date)}
                        {lateNow && <div className="text-[11px] font-bold text-red-600">LATE — was due {dmy(r.to_date)}</div>}</td>
                      <td className="border border-slate-200 px-2 py-1.5 text-xs whitespace-nowrap">{b.days} day{b.days === 1 ? "" : "s"} × {num(Number(r.hours_per_day))} h
                        <div className="font-semibold">= {num(b.hours)} h</div></td>
                      <td className="border border-slate-200 px-2 py-1.5 text-xs text-slate-600">{(kind === "tools" ? r.note : r.purpose) || ""}</td>
                      <td className="border border-slate-200 px-2 py-1.5 text-xs">
                        {view === "history" ? (r.status === "returned" ? `Returned ${dmy(r.returned_at)}${r.return_wear != null ? ` · ${r.return_wear}% worn` : ""}` : r.status === "rejected" ? "Rejected" : "Cancelled by worker")
                          : view === "handover" ? `Out since ${dmy(r.delivered_at)}`
                          : short ? <span className="text-red-600 font-semibold">Only {Math.max(0, free.get(r.item_id ?? "") ?? 0)} in stock</span>
                          : vehicleOut ? <span className="text-amber-700 font-semibold">Vehicle is out now</span> : ""}
                      </td>
                      <td className="border border-slate-200 px-2 py-1.5 whitespace-nowrap text-right">
                        {view === "approve" && <>
                          <button type="button" disabled={busyId === r.id || short || vehicleOut} onClick={() => act(r, "deliver")}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5 rounded-lg text-xs disabled:opacity-40">Approve & delivered</button>
                          <button type="button" disabled={busyId === r.id} onClick={() => confirm("Reject this request?") && act(r, "reject")}
                            className="ml-1.5 border border-slate-300 text-slate-600 hover:bg-slate-100 font-semibold px-3 py-1.5 rounded-lg text-xs">Reject</button>
                        </>}
                        {view === "handover" && (
                          <button type="button" disabled={busyId === r.id}
                            onClick={() => kind === "tools"
                              ? setReturning({ req: r, wear: (things.get(r.item_id ?? "") as InventoryItem | undefined)?.wear_pct ?? 0 })
                              : confirm(`${r.employee_name} handed back ${name(r)}?`) && handover(r, null)}
                            className="bg-brand-blue hover:bg-brand-blueDark text-white font-bold px-3 py-1.5 rounded-lg text-xs disabled:opacity-40">Handover</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

      {returning && (
        <div className="fixed inset-0 z-40 bg-black/40 flex items-center justify-center p-4" onClick={() => setReturning(null)}>
          <div className="bg-white rounded-2xl shadow-xl p-5 w-full max-w-md space-y-4" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Handover">
            <div>
              <div className="font-bold text-brand-ink text-lg">Handover</div>
              <div className="text-sm text-slate-600">{returning.req.employee_name} is handing back {returning.req.qty} × {name(returning.req)}.</div>
            </div>
            <div>
              <div className="text-xs font-semibold text-slate-600 mb-1">Wear & tear now</div>
              <WearSlider value={returning.wear} label="Wear and tear on return" onCommit={(v) => setReturning({ ...returning, wear: v })} />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReturning(null)} className="px-4 py-2 rounded-lg text-sm text-slate-600 hover:bg-slate-100">Cancel</button>
              <button type="button" disabled={busyId === returning.req.id} onClick={() => handover(returning.req, returning.wear)}
                className="bg-brand-blue text-white font-bold px-4 py-2 rounded-lg text-sm disabled:opacity-50">Confirm handover</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
