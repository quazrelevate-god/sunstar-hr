import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import type { WorkEntry } from "../lib/supabase";
import { Toast } from "../components/Toast";
import type { ToastKind } from "../components/Toast";
import {
  CLIENT_FIELDS_TABLE, LIGHT_DEFS, MARKABLE, MORNING_FIELDS, POINT_DEFS, fetchClientFields, fieldsKey, setupFor,
} from "../lib/clientFields";
import type { ClientFields, FieldDef } from "../lib/clientFields";

/*
 * Worker Form — which boxes of the phone form are red for each client, and
 * what the client calls them (owners' request, 2026-12-20).
 *
 * Left: every client (those with a setup, plus any client found in the
 * entries). Middle: tick a box to make it red; type a name if the client
 * calls it something else. Right: how the worker will see it. Every change
 * saves at once, for all devices.
 */

type ClientRow = { key: string; label: string; entries: number; last: string };

const BLANK = (key: string, label: string): ClientFields => ({ client_key: key, client_label: label, fields: [], labels: {} });
const VALID = new Set(MARKABLE.map((f) => f.key));
/** Saved in form order, known boxes only. */
const tidyFields = (keys: Iterable<string>) => { const s = new Set(keys); return MARKABLE.map((f) => f.key).filter((k) => s.has(k)); };

export default function AdminWorkerForm({ allRows }: { allRows: WorkEntry[] }) {
  const [list, setList] = useState<ClientFields[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [sel, setSel] = useState("");
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState(0);
  const [toast, setToast] = useState<{ msg: string; kind: ToastKind } | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flash = (msg: string, kind: ToastKind = "info") => {
    setToast({ msg, kind });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  };

  useEffect(() => {
    let stale = false;
    fetchClientFields().then(({ data, error }) => {
      if (stale) return;
      setLoadError(error ?? "");
      setList(data ?? []);
      setLoading(false);
    });
    return () => { stale = true; };
  }, []);

  // Every client: the ones with a setup, plus any client found in the entries.
  const clients = useMemo<ClientRow[]>(() => {
    const m = new Map<string, ClientRow>();
    for (const r of allRows) {
      const key = fieldsKey(r.client);
      if (!key) continue;
      const day = (r.start_date ?? "").toString();
      const had = m.get(key);
      if (!had) m.set(key, { key, label: (r.client ?? "").trim().replace(/\s+/g, " "), entries: 1, last: day });
      else { had.entries++; if (day > had.last) had.last = day; }
    }
    for (const c of list) {
      const had = m.get(c.client_key);
      if (had) had.label = c.client_label; else m.set(c.client_key, { key: c.client_key, label: c.client_label, entries: 0, last: "" });
    }
    return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
  }, [allRows, list]);

  useEffect(() => {
    if (!sel && clients.length) setSel(clients[0].key);
  }, [sel, clients]);

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? clients.filter((c) => c.label.toLowerCase().includes(s)) : clients;
  }, [clients, q]);

  const client = clients.find((c) => c.key === sel);
  const current = useMemo(
    () => list.find((c) => c.client_key === sel) ?? (client ? BLANK(client.key, client.label) : null),
    [list, sel, client],
  );
  const setup = useMemo(() => setupFor(current ? [current] : [], current?.client_label), [current]);

  /* ------------------------------------------------------------- saving */

  async function save(next: ClientFields) {
    const before = list;
    const row: ClientFields = {
      client_key: next.client_key, client_label: next.client_label,
      fields: tidyFields(next.fields), labels: next.labels,
    };
    setList((l) => (l.some((c) => c.client_key === row.client_key)
      ? l.map((c) => (c.client_key === row.client_key ? row : c)) : [...l, row]));
    setSaving((n) => n + 1);
    const { error } = await supabase.from(CLIENT_FIELDS_TABLE).upsert(row, { onConflict: "client_key" });
    setSaving((n) => n - 1);
    if (error) { setList(before); flash(`Couldn't save: ${error.message}`, "error"); }
  }

  function toggle(key: string) {
    if (!current) return;
    const has = current.fields.includes(key);
    save({ ...current, fields: has ? current.fields.filter((k) => k !== key) : [...current.fields, key] });
  }
  function rename(key: string, text: string) {
    if (!current) return;
    const name = text.trim().replace(/\s+/g, " ").slice(0, 40);
    if ((current.labels[key] ?? "") === name) return;
    const labels = { ...current.labels };
    if (name) labels[key] = name; else delete labels[key];
    save({ ...current, labels });
  }
  function setMany(keys: string[], on: boolean) {
    if (!current) return;
    const s = new Set(current.fields);
    keys.forEach((k) => (on ? s.add(k) : s.delete(k)));
    save({ ...current, fields: [...s] });
  }
  function copyFrom(otherKey: string) {
    const other = list.find((c) => c.client_key === otherKey);
    if (!current || !other) return;
    const has = current.fields.length > 0 || Object.keys(current.labels).length > 0;
    if (has && !confirm(`Replace the setup of "${current.client_label}" with the one of "${other.client_label}"?`)) return;
    save({ ...current, fields: other.fields.filter((k) => VALID.has(k)), labels: { ...other.labels } });
    flash(`Copied from ${other.client_label}`, "success");
  }
  function clearAll() {
    if (!current) return;
    if (!confirm(`Remove every red box and every name of "${current.client_label}"?\n\nWorkers will see the plain form for this client.`)) return;
    save({ ...current, fields: [], labels: {} });
  }

  /* --------------------------------------------------------------- view */

  const redCount = (key: string) => list.find((c) => c.client_key === key)?.fields.length ?? 0;
  const others = list.filter((c) => c.client_key !== sel && (c.fields.length > 0 || Object.keys(c.labels).length > 0));

  const section = (title: string, hint: string, defs: FieldDef[], allToggle = false) => {
    const keys = defs.map((d) => d.key);
    const on = keys.filter((k) => current!.fields.includes(k)).length;
    return (
      <div>
        <div className="flex items-baseline gap-3 mb-1.5">
          <div className="font-bold text-brand-ink text-sm">{title}</div>
          <div className="text-xs text-slate-500">{hint}</div>
          {allToggle && (
            <button type="button" onClick={() => setMany(keys, on < keys.length)}
              className="ml-auto text-xs font-semibold text-brand-blueDark underline underline-offset-2">
              {on < keys.length ? "Tick all" : "Untick all"}
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-x-6 gap-y-1">
          {defs.map((d) => {
            const red = current!.fields.includes(d.key);
            return (
              <div key={d.key} className={`flex items-center gap-2 rounded-lg px-2 py-1 ${red ? "bg-red-50" : ""}`}>
                <label className="flex items-center gap-2 w-44 flex-shrink-0 cursor-pointer">
                  <input type="checkbox" checked={red} onChange={() => toggle(d.key)}
                    aria-label={`${d.label} — red`} className="w-4 h-4 accent-red-600" />
                  <span className={`text-sm ${red ? "font-bold text-red-700" : "text-slate-700"}`}>{d.label}</span>
                </label>
                <NameBox key={`${sel}:${d.key}:${current!.labels[d.key] ?? ""}`}
                  value={current!.labels[d.key] ?? ""} label={`${d.label} — name for this client`}
                  onCommit={(v) => rename(d.key, v)} />
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {toast && <Toast msg={toast.msg} kind={toast.kind} />}

      <div className="bg-white rounded-2xl shadow-sm px-4 py-3 flex flex-wrap items-center gap-3">
        <div>
          <div className="font-bold text-brand-ink text-lg leading-tight">Worker Form</div>
          <div className="text-xs text-slate-500">
            Tick the boxes a worker must fill for each client. They show in red on the phone. Type a name where the client calls a box something else.
          </div>
        </div>
        <span className="ml-auto text-xs text-slate-400">{saving > 0 ? "Saving…" : "All changes saved"}</span>
      </div>

      {loadError && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-2 text-sm text-red-800">Couldn't load the setups: {loadError}</div>
      )}

      <div className={`grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[280px_minmax(0,1fr)_300px] 2xl:grid-cols-[300px_minmax(0,1fr)_330px] gap-4 ${loading ? "opacity-50" : ""}`}>
        {/* Clients */}
        <div className="bg-white rounded-2xl shadow-sm p-3 self-start">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search client" aria-label="Search client"
            className="w-full border rounded-lg px-3 py-2 text-sm mb-2 focus:outline-none focus:ring-2 focus:ring-brand-blue/40 focus:border-brand-blue" />
          <div className="max-h-[70vh] overflow-y-auto -mx-1 px-1 space-y-0.5">
            {shown.length === 0 && <div className="text-sm text-slate-400 px-2 py-6 text-center">No client found.</div>}
            {shown.map((c) => {
              const n = redCount(c.key);
              return (
                <button key={c.key} type="button" onClick={() => setSel(c.key)} aria-pressed={c.key === sel}
                  className={`w-full text-left rounded-lg px-2.5 py-2 transition ${c.key === sel ? "bg-brand-blueSoft ring-1 ring-brand-blue/40" : "hover:bg-slate-50"}`}>
                  <div className="text-sm font-semibold text-brand-ink break-words leading-snug">{c.label}</div>
                  <div className="mt-0.5 flex items-center gap-2 text-[11px]">
                    {n > 0
                      ? <span className="font-bold text-red-600">{n} red</span>
                      : <span className="text-slate-400">plain form</span>}
                    {c.last && <span className="text-slate-400">last entry {c.last}</span>}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Boxes */}
        {current ? (
          <div className="bg-white rounded-2xl shadow-sm p-4 space-y-5 self-start">
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0">
                <div className="font-bold text-brand-ink text-base break-words">{current.client_label}</div>
                <div className="text-xs text-slate-500">
                  {setup.active
                    ? setup.villaRequired ? "Villa is compulsory for this client (it is ticked)." : "Villa can be left empty for this client (it is not ticked)."
                    : "Nothing ticked: workers see the plain form, and Villa is compulsory."}
                </div>
              </div>
              <div className="ml-auto flex items-center gap-2">
                {others.length > 0 && (
                  <select value="" aria-label="Copy the setup of another client" onChange={(e) => { if (e.target.value) copyFrom(e.target.value); }}
                    className="border border-slate-300 rounded-lg px-2 py-1.5 text-sm bg-white text-slate-700 max-w-[220px]">
                    <option value="">Copy from another client…</option>
                    {others.map((o) => <option key={o.client_key} value={o.client_key}>{o.client_label}</option>)}
                  </select>
                )}
                <button type="button" onClick={clearAll} disabled={!setup.active && Object.keys(current.labels).length === 0}
                  className="border border-slate-300 text-slate-600 hover:border-red-300 hover:text-red-600 rounded-lg px-3 py-1.5 text-sm font-semibold disabled:opacity-40">
                  Clear
                </button>
              </div>
            </div>

            {section("Morning entry", "filled when the job is queued", MORNING_FIELDS)}
            {section("End of day · counts", "filled with the actual hours", POINT_DEFS)}
            {section("End of day · light types", "filled with the actual hours", LIGHT_DEFS, true)}
          </div>
        ) : (
          <div className="bg-white rounded-2xl shadow-sm p-10 text-center text-slate-400 self-start">
            {loading ? "Loading…" : "No client yet. A client appears here after its first entry."}
          </div>
        )}

        {/* Preview */}
        {current && (
          <div className="bg-white rounded-2xl shadow-sm p-4 self-start lg:col-span-2 xl:col-span-1 xl:sticky xl:top-4">
            <div className="text-xs font-semibold text-slate-500 mb-2">How the worker sees it</div>
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-3 max-w-sm">
              <div className="text-[11px] font-semibold text-slate-500">Morning entry</div>
              <div className="space-y-1.5">
                {MORNING_FIELDS.map((d) => {
                  const red = setup.red(d.key);
                  const name = `${setup.label(d.key, d.label)}${d.key === "villa" && setup.villaRequired ? " *" : ""}`;
                  return (
                    <div key={d.key}>
                      <div className={`text-[11px] mb-0.5 ${red ? "font-bold text-red-600" : "font-semibold text-slate-400"}`}>{name}</div>
                      <div className={`h-7 rounded-lg border ${red ? "border-red-400 bg-red-50" : "border-slate-200 bg-white"}`} />
                    </div>
                  );
                })}
              </div>
              <div className="text-[11px] font-semibold text-slate-500 pt-1">End of day</div>
              {[...POINT_DEFS, ...LIGHT_DEFS].some((d) => setup.red(d.key)) ? (
                <div className="grid grid-cols-3 gap-1.5">
                  {[...POINT_DEFS, ...LIGHT_DEFS].filter((d) => setup.red(d.key)).map((d) => (
                    <div key={d.key}>
                      <div className="text-[10px] font-bold text-red-600 mb-0.5 leading-tight">{setup.label(d.key, d.label)}</div>
                      <div className="h-7 rounded-lg border border-red-400 bg-red-50" />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="text-[11px] text-slate-400">No red count. All counts stay folded away.</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** The client's own name for a box; saved when the box is left (or on Enter). */
function NameBox({ value, label, onCommit }: { value: string; label: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <input value={text} onChange={(e) => setText(e.target.value)} aria-label={label} maxLength={40}
      placeholder="same name"
      onBlur={() => onCommit(text)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") { setText(value); }
      }}
      className="min-w-0 flex-1 border border-slate-200 rounded-lg px-2 py-1 text-sm placeholder:text-slate-300 focus:outline-none focus:ring-2 focus:ring-brand-blue/40 focus:border-brand-blue" />
  );
}
