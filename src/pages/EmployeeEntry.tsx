import { useEffect, useRef, useState } from "react";
import EmployeeRequests from "../components/EmployeeRequests";
import NotesPanel from "../components/NotesPanel";
import { useAuth } from "../lib/auth";
import { supabase, POINT_FIELDS, LIGHT_FIELDS, COUNT_FIELDS } from "../lib/supabase";
import type { WorkEntry } from "../lib/supabase";
import { fetchAll, fetchEntry, todayDubai, timeWarnings, maxHours } from "../lib/data";
import { entryTitle, fieldsKey, setupFor, useClientFields } from "../lib/clientFields";
import type { ClientFields } from "../lib/clientFields";
import { Toast } from "../components/Toast";
import type { ToastKind } from "../components/Toast";
import { StateBadge, relativeAgo } from "../components/StateBadge";
import { Logo } from "../components/Logo";

const BEDROOM_SEED = ["3 BR", "4 BR", "5 BR", "6 BR", "Studio"];
const FLOOR_SEED   = ["SOG", "FF", "SF", "RF", "GF"];
const STATUS_OPTS  = ["DONE", "IN PROGRESS", "PENDING"];
const SUGGEST_COLS = ["cluster","phase","villa","bedroom_type","floor_type","description","client","status","apartment_number"] as const;

/* ---- "Same as last time" for the morning form ----
 *
 * A team works the same job for days, so the four fields that rarely change —
 * Cluster, Villa, Client and Description — open pre-filled with what this
 * employee entered last (owner request, 2026-12-19). They stay editable.
 * Kept on the device under the employee's own id, so another employee on a
 * shared tablet gets their own last values, never someone else's. */
const STICKY = ["cluster", "villa", "client", "description"] as const;
type Sticky = Partial<Record<(typeof STICKY)[number], string>>;
const stickyKey = (userId: string | null | undefined) => `sunstar-entry-last-${userId ?? "anon"}`;
function readSticky(userId: string | null | undefined): Sticky | null {
  try {
    const raw = localStorage.getItem(stickyKey(userId));
    const v = raw ? JSON.parse(raw) : null;
    if (!v || typeof v !== "object") return null;
    const out: Sticky = {};
    for (const k of STICKY) if (typeof v[k] === "string" && v[k].trim()) out[k] = v[k];
    return Object.keys(out).length ? out : null;
  } catch { return null; }
}
function writeSticky(userId: string | null | undefined, row: Sticky) {
  try {
    const out: Sticky = {};
    for (const k of STICKY) out[k] = (row[k] ?? "").toString().trim();
    localStorage.setItem(stickyKey(userId), JSON.stringify(out));
  } catch { /* storage unavailable */ }
}

/** Fresh morning form. Dates recompute at call time (not page load) so a
 *  tablet left open overnight still defaults to today's Dubai date. Times are
 *  pre-filled with the shift defaults (editable). Cluster, Villa, Client and
 *  Description start with this employee's last values when given (`last`);
 *  every other field is blank. */
function emptyNew(last?: Sticky | null): Partial<WorkEntry> {
  return {
    ...emptyBlank(),
    ...(last ?? {}),
  };
}
function emptyBlank(): Partial<WorkEntry> {
  return {
    cluster: "",
    phase: "",
    villa: "",
    bedroom_type: "",
    description: "",
    floor_type: "",
    start_date: todayDubai(),
    status: "IN PROGRESS",
    client: "",
    apartment_number: "",
    total_manpower: null,
    check_in_time: "07:00",
    check_out_time: "18:00",
    break_start_time: "13:00",
    break_end_time: "14:00",
  };
}

/* ---- Per-row draft of the "Fill actuals" form, kept on the tablet ----
 *
 * Keys are scoped by BOTH the employee's user id and the entry id so that two
 * employees sharing one tablet can never see each other's unsent drafts.
 * On sign-out, `clearAllDrafts()` wipes every sunstar-actuals-draft-* key —
 * nothing lingers for the next person who signs in. */
type Draft = { hours: number | ""; checkOut: string; breakStart: string; breakEnd: string; points: Record<string, number> };
const draftKey = (userId: string | null | undefined, id: string) =>
  `sunstar-actuals-draft-${userId ?? "anon"}-${id}`;
function readDraft(userId: string | null | undefined, id: string): Draft | null {
  try { const s = localStorage.getItem(draftKey(userId, id)); return s ? (JSON.parse(s) as Draft) : null; } catch { return null; }
}
function writeDraft(userId: string | null | undefined, id: string, d: Draft) {
  try { localStorage.setItem(draftKey(userId, id), JSON.stringify(d)); } catch { /* storage unavailable */ }
}
function clearDraft(userId: string | null | undefined, id: string) {
  try { localStorage.removeItem(draftKey(userId, id)); } catch { /* storage unavailable */ }
}
/** Wipe every actuals draft on this tablet (called on sign-out). */
function clearAllDrafts() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("sunstar-actuals-draft-")) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch { /* storage unavailable */ }
}

const byCreatedAsc = (a: WorkEntry, b: WorkEntry) =>
  String(a.created_at ?? "").localeCompare(String(b.created_at ?? ""));

type Tab = "queue" | "new" | "request";
type SuggestionMap = Partial<Record<string, string[]>>;

export default function EmployeeEntry() {
  const { employee, signOut } = useAuth();
  const [tab, setTab] = useState<Tab>("queue");
  const [notesOpen, setNotesOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; kind: ToastKind } | null>(null);
  const [suggestions, setSuggestions] = useState<SuggestionMap>({});
  // Which boxes each client needs filled (shown in red), and what the client calls them.
  const clientFields = useClientFields();
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flash = (msg: string, kind: ToastKind = "info") => {
    setToast({ msg, kind });
    clearTimeout(toastTimer.current); // an older toast's timer must not dismiss a newer one
    toastTimer.current = setTimeout(() => setToast(null), 3200);
  };

  /** Add one row's text values into the autocomplete lists (no refetch). */
  function mergeSuggestions(row: any) {
    if (!row) return;
    setSuggestions((prev) => {
      const next: SuggestionMap = { ...prev };
      SUGGEST_COLS.forEach((c) => {
        const v = row[c];
        if (v == null || String(v).trim() === "") return;
        const val = String(v).trim();
        const list = next[c] ?? [];
        if (!list.includes(val)) next[c] = [...list, val].sort((a, b) => a.localeCompare(b));
      });
      return next;
    });
  }

  // Load distinct text-column history for autocomplete. Employees can only
  // read their OWN entries now, so the org-wide history comes from a
  // SECURITY DEFINER function that returns identifier values only (no hours,
  // no prices). Falls back to a direct query (own rows) on older databases.
  async function loadSuggestions() {
    const cols = SUGGEST_COLS;
    const acc: Record<string, Set<string>> = {};
    const rpc = await supabase.rpc("sunstar_suggestions");
    if (!rpc.error && rpc.data && typeof rpc.data === "object") {
      for (const c of cols) {
        for (const v of ((rpc.data as Record<string, string[]>)[c] ?? [])) {
          if (v && String(v).trim() !== "") (acc[c] ||= new Set()).add(String(v).trim());
        }
      }
    } else {
      const { data, error } = await fetchAll<any>(() =>
        supabase.from("sunstar_work_entries").select(`id,${cols.join(",")}`).order("id"));
      if (error) return;
      (data ?? []).forEach((row: any) => {
        cols.forEach((c) => {
          const v = row[c];
          if (v == null || String(v).trim() === "") return;
          (acc[c] ||= new Set()).add(String(v).trim());
        });
      });
    }
    const out: SuggestionMap = {};
    // Seed bedroom/floor with defaults so first-time users see something
    (["bedroom_type"] as const).forEach((c) => {
      if (!acc[c]) acc[c] = new Set();
      BEDROOM_SEED.forEach((s) => acc[c].add(s));
    });
    (["floor_type"] as const).forEach((c) => {
      if (!acc[c]) acc[c] = new Set();
      FLOOR_SEED.forEach((s) => acc[c].add(s));
    });
    cols.forEach((c) => {
      if (acc[c]) out[c] = Array.from(acc[c]).sort((a, b) => a.localeCompare(b));
    });
    setSuggestions(out);
  }

  useEffect(() => {
    loadSuggestions();
    const ch = supabase
      .channel("we-suggestions-live")
      .on("postgres_changes",
        { event: "*", schema: "public", table: "sunstar_work_entries" },
        (p: any) => mergeSuggestions(p.new))
      .subscribe();
    return () => { supabase.removeChannel(ch); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen bg-gradient-to-b from-sky-50 via-white to-blue-50/40">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 shadow-card sticky top-0 z-20">
        <div className="max-w-6xl mx-auto flex items-center justify-between px-4 md:px-6 py-3 gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Logo size="sm" />
            <div className="border-l border-gray-200 pl-2 min-w-0">
              <div className="font-semibold text-brand-ink text-sm">Work Portal</div>
              <div className="text-xs text-gray-500 truncate">
                {employee?.full_name} · {employee?.employee_code}
              </div>
            </div>
          </div>
          <button onClick={() => setNotesOpen(true)}
            aria-label="Notes" className="bg-amber-100 hover:bg-amber-200 text-amber-900 px-3 py-2 rounded-lg text-sm font-semibold flex-shrink-0 ml-auto">📝<span className="hidden sm:inline"> Notes</span></button>
          <button
            onClick={() => { clearAllDrafts(); signOut(); }}
            className="bg-brand-ink hover:bg-black text-white px-3 py-2 rounded-lg text-sm font-medium flex-shrink-0"
          >
            Sign out
          </button>
        </div>

        {/* Tabs — big tap targets, equal-width on mobile */}
        <div className="max-w-6xl mx-auto px-4 md:px-6">
          <nav className="flex gap-1">
            {(["queue", "new", "request"] as Tab[]).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`flex-1 sm:flex-none px-2 sm:px-4 py-3 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px transition ${
                  tab === t
                    ? "border-brand-blue text-brand-blue"
                    : "border-transparent text-gray-500 hover:text-brand-ink"
                }`}
              >
                {t === "queue" ? "Queue" : t === "new" ? "+ New Entry" : "Request"}
              </button>
            ))}
          </nav>
        </div>
      </header>

      {toast && <Toast msg={toast.msg} kind={toast.kind} />}

      <main className="max-w-6xl mx-auto p-4 md:p-6">
        {tab === "request" && <EmployeeRequests flash={flash} sites={suggestions.client ?? []} />}
        {tab === "queue" && <QueueTab flash={flash} clientFields={clientFields} />}
        {tab === "new" && <NewEntryTab flash={flash} onDone={() => setTab("queue")} suggestions={suggestions} clientFields={clientFields} />}
      </main>
      {notesOpen && <NotesPanel sites={suggestions.client ?? []} onClose={() => setNotesOpen(false)} flash={flash} />}
    </div>
  );
}

/* ==============================
   QUEUE TAB
   ============================== */
function QueueTab({ flash, clientFields }: { flash: (m: string, k?: ToastKind) => void; clientFields: ClientFields[] }) {
  const { employee } = useAuth();
  const [rows, setRows] = useState<WorkEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);

  /**
   * Silent refresh: the "Loading…" screen only shows on first load (initial state).
   * Showing it on every refresh used to unmount the open "Fill actuals" forms and
   * wipe whatever the worker had typed.
   */
  /** While a full load() snapshot is in flight, realtime events are buffered
   *  and replayed after it lands — otherwise a slow multi-page load could
   *  resolve LAST and visually revert rows that realtime already updated. */
  const loadInFlight = useRef(false);
  const buffered = useRef<any[]>([]);

  async function load() {
    loadInFlight.current = true;
    const { data, error } = await fetchAll<WorkEntry>(() =>
      supabase
        .from("sunstar_work_entries")
        .select("*")
        .eq("state", "AWAITING_ACTUAL")
        .order("created_at", { ascending: true })
        .order("id", { ascending: true }));
    if (error) flash(error.message, "error");
    else setRows(data);
    setLoading(false);
    loadInFlight.current = false;
    const replay = buffered.current;
    buffered.current = [];
    for (const p of replay) applyChange(p);
  }

  /** Apply one realtime change to the list instead of reloading everything. */
  const seq = useRef<Record<string, number>>({});
  async function applyChange(p: any) {
    if (loadInFlight.current) { buffered.current.push(p); return; }
    const id: string | undefined = p.new?.id ?? p.old?.id;
    if (!id) return load();
    const mySeq = (seq.current[id] = (seq.current[id] ?? 0) + 1);
    if (p.eventType === "DELETE") {
      setRows((rs) => rs.filter((r) => r.id !== id));
      return;
    }
    const { data, error } = await fetchEntry(id);
    if (seq.current[id] !== mySeq) return; // a newer change for this row is already being applied
    if (error) return load();              // network hiccup: resync, never drop the row
    const fresh = data as WorkEntry | null;
    setRows((rs) => {
      if (!fresh || fresh.state !== "AWAITING_ACTUAL") return rs.filter((r) => r.id !== id);
      const exists = rs.some((r) => r.id === id);
      const next = exists ? rs.map((r) => (r.id === id ? fresh : r)) : [...rs, fresh];
      return next.sort(byCreatedAsc);
    });
  }

  useEffect(() => {
    load();
    const ch = supabase
      .channel("work-entries-live-employee")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "sunstar_work_entries" },
        (p: any) => { applyChange(p); },
      )
      .subscribe();
    // Tablet woke up / came back online: catch up on anything realtime missed.
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", load);
    return () => {
      supabase.removeChannel(ch);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", load);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function del(id: string) {
    if (!confirm("Delete this queued entry? This cannot be undone.")) return;
    // count check: if the row was submitted/finalized meanwhile, RLS filters it
    // out and nothing is deleted — don't show a false "deleted" toast.
    const { error, count } = await supabase
      .from("sunstar_work_entries")
      .delete({ count: "exact" })
      .eq("id", id);
    if (error) return flash(error.message, "error");
    clearDraft(employee?.auth_user_id, id);
    if (openId === id) setOpenId(null);
    if (count === 0) {
      flash("This job was already submitted or removed by someone else", "error");
    } else {
      flash("Entry deleted", "success");
    }
    load();
  }

  if (loading) {
    return <div className="p-6 text-center text-gray-500">Loading queue…</div>;
  }

  if (rows.length === 0) {
    return (
      <div className="bg-white rounded-3xl shadow-lg p-10 text-center">
        <div className="text-5xl mb-3">✓</div>
        <div className="text-xl font-bold text-brand-ink">All caught up</div>
        <div className="text-gray-600 mt-2">
          Nothing pending. You can head home 🏠
        </div>
        <div className="text-xs text-gray-400 mt-6">
          To add a new morning job, open the <b>+ New Entry</b> tab.
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="text-sm text-brand-ink/70 px-1">
        {rows.length} pending — fill actual hours and points before you leave the site.
      </div>
      {rows.map((r) => (
        <QueueRow
          key={r.id}
          row={r}
          clientFields={clientFields}
          open={openId === r.id}
          onToggle={() => setOpenId(openId === r.id ? null : r.id!)}
          onDelete={() => del(r.id!)}
          onFilled={() => {
            setOpenId(null);
            flash("Submitted — awaiting admin pricing", "success");
            load();
          }}
          flash={flash}
        />
      ))}
    </div>
  );
}

function QueueRow({
  row,
  clientFields,
  open,
  onToggle,
  onDelete,
  onFilled,
  flash,
}: {
  row: WorkEntry;
  clientFields: ClientFields[];
  open: boolean;
  onToggle: () => void;
  onDelete: () => void;
  onFilled: () => void;
  flash: (m: string, k?: ToastKind) => void;
}) {
  const { employee } = useAuth();
  const uid = employee?.auth_user_id;
  // Restore any draft typed earlier on this tablet (survives refresh / reload).
  // Drafts are scoped to the signed-in user so a shared tablet can't leak.
  const [draft] = useState<Draft | null>(() => readDraft(uid, row.id!));
  const [hours, setHours] = useState<number | "">(draft?.hours ?? "");
  const [checkOut, setCheckOut] = useState<string>(draft?.checkOut ?? row.check_out_time ?? "");
  const [breakStart, setBreakStart] = useState<string>(draft?.breakStart ?? row.break_start_time ?? "");
  const [breakEnd, setBreakEnd] = useState<string>(draft?.breakEnd ?? row.break_end_time ?? "");
  const [points, setPoints] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    COUNT_FIELDS.forEach((p) => { init[p.key as string] = draft?.points?.[p.key as string] ?? 0; });
    return init;
  });
  const [saving, setSaving] = useState(false);

  // The counts this client needs (red on the owners' sheet) sit on top, in
  // red; the rest stay in the two foldable sections below.
  const setup = setupFor(clientFields, row.client);
  const redCounts = COUNT_FIELDS.filter((f) => setup.red(f.key as string));
  const restPoints = POINT_FIELDS.filter((f) => !setup.red(f.key as string));
  const restLights = LIGHT_FIELDS.filter((f) => !setup.red(f.key as string));

  // Point Counts / Light Types can be folded away to save screen space. The
  // last choice is remembered on this device; a section that already holds
  // typed values (restored draft) always opens so nothing is hidden by surprise.
  const filledIn = (fields: typeof COUNT_FIELDS) => fields.filter((f) => points[f.key as string]).length;
  const [pointsOpen, togglePoints] = useRememberedOpen(
    "sunstar-emp-points-open", restPoints.some((f) => draft?.points?.[f.key as string]),
  );
  const [lightsOpen, toggleLights] = useRememberedOpen(
    "sunstar-emp-lights-open", restLights.some((f) => draft?.points?.[f.key as string]),
  );

  // Only persist a draft after the worker actually TYPED something. The form
  // initializes check-out/break from the row, so without this flag every
  // rendered row wrote a "phantom draft" on mount — which then shadowed any
  // admin-side time corrections after a reload.
  const touched = useRef(draft != null);

  // Save a draft whenever anything is typed.
  useEffect(() => {
    if (!touched.current) return;
    const anyPoints = Object.values(points).some((v) => v);
    if (hours === "" && !checkOut && !breakStart && !breakEnd && !anyPoints) return;
    writeDraft(uid, row.id!, { hours, checkOut, breakStart, breakEnd, points });
  }, [uid, row.id, hours, checkOut, breakStart, breakEnd, points]);

  const setPt = (k: string, v: number) => { touched.current = true; setPoints((p) => ({ ...p, [k]: v })); };

  async function submit() {
    if (!hours || +hours <= 0) return flash("Enter actual hours (> 0)", "error");
    const cap = maxHours(row.total_manpower);
    if (+hours > cap) {
      return flash(`Actual hours look too high — max ${cap}h for ${row.total_manpower} people`, "error");
    }
    const warn = timeWarnings({
      check_in_time: row.check_in_time, check_out_time: checkOut,
      break_start_time: breakStart, break_end_time: breakEnd,
    });
    if (warn.length && !confirm(`${warn.join(". ")}.\n\nIs this correct (for example a night shift)?`)) return;

    setSaving(true);
    const update: any = {
      hours: +hours,
      check_out_time: checkOut || null,
      break_start_time: breakStart || null,
      break_end_time: breakEnd || null,
      state: "AWAITING_PRICE",
      actual_by_id: employee?.id ?? null,
    };
    COUNT_FIELDS.forEach((p) => { update[p.key as string] = points[p.key as string] ?? 0; });
    // Only update if the job is still waiting for actuals — stops two workers
    // overwriting each other's submission for the same job.
    const { error, count } = await supabase
      .from("sunstar_work_entries")
      .update(update, { count: "exact" })
      .eq("id", row.id!)
      .eq("state", "AWAITING_ACTUAL");
    setSaving(false);
    if (error) return flash(error.message, "error");
    clearDraft(uid, row.id!);
    if (count === 0) {
      flash("This job was already submitted or removed by someone else", "error");
      return;
    }
    onFilled();
  }

  // Summary line: only what was actually entered (a manpower job has no villa,
  // bedroom or floor), and the description once — not again when it is the heading.
  const said = (v: unknown) => (v ?? "").toString().trim();
  const place = [row.cluster, row.phase].map(said).filter(Boolean);
  const about = [said(row.villa) ? row.description : "", row.bedroom_type, row.floor_type].map(said).filter(Boolean);
  const countGrid = redCounts.length > 4 ? "grid-cols-3 sm:grid-cols-4 md:grid-cols-6" : "grid-cols-2 sm:grid-cols-3 md:grid-cols-4";

  return (
    <div className="bg-white rounded-2xl shadow-sm overflow-hidden">
      {/* Row summary — stacks on mobile so the summary never collides with the buttons */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-4 md:p-5 cursor-pointer" onClick={onToggle}>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="font-bold text-brand-ink text-base">
              {entryTitle(row, setup)}
              <span className="text-gray-400 font-normal">{place.map((p) => ` · ${p}`).join("")}</span>
            </div>
            <StateBadge state={row.state} />
          </div>
          <div className="text-sm text-gray-500 mt-0.5 break-words">
            {[...about, `Client: ${row.client || "—"}`].join(" · ")}
            {row.apartment_number ? ` · Apt ${row.apartment_number}` : ""}
          </div>
          <div className="text-xs text-gray-400 mt-1 flex gap-3 flex-wrap">
            {row.total_manpower != null && <span>Manpower {row.total_manpower}</span>}
            {row.check_in_time && <span>In {row.check_in_time.slice(0,5)}</span>}
            <span>queued {row.created_at ? relativeAgo(row.created_at) : ""}</span>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <button
            onClick={(e) => { e.stopPropagation(); onDelete(); }}
            className="min-h-[44px] min-w-[44px] border border-red-200 text-red-600 hover:bg-red-50 text-sm font-medium px-3 rounded-lg"
            title="Delete"
          >
            Delete
          </button>
          <button
            onClick={(e) => { e.stopPropagation(); onToggle(); }}
            className="min-h-[44px] flex-1 sm:flex-none bg-brand-blue hover:bg-brand-blueDark text-white font-semibold px-4 py-2 rounded-lg text-sm"
          >
            {open ? "Close" : "Fill actuals →"}
          </button>
        </div>
      </div>

      {/* Expanded form */}
      {open && (
        <div className="border-t bg-brand-blueSoft/40 p-4 md:p-5 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-2 md:grid-cols-4 gap-3">
            <NumField required label="Actual Hours *" v={hours}
              on={(n) => { touched.current = true; setHours(n); }} decimal />
            <Field label="Check-out">
              <input type="time" value={checkOut}
                onChange={(e) => { touched.current = true; setCheckOut(e.target.value); }}
                className="w-full border rounded-lg px-3 py-3 text-base" />
            </Field>
            <Field label="Break start">
              <input type="time" value={breakStart}
                onChange={(e) => { touched.current = true; setBreakStart(e.target.value); }}
                className="w-full border rounded-lg px-3 py-3 text-base" />
            </Field>
            <Field label="Break end">
              <input type="time" value={breakEnd}
                onChange={(e) => { touched.current = true; setBreakEnd(e.target.value); }}
                className="w-full border rounded-lg px-3 py-3 text-base" />
            </Field>
          </div>
          {redCounts.length > 0 && (
            <div>
              <div className="text-xs font-bold text-red-600 mb-2">Fill for this client</div>
              <div className={`grid ${countGrid} gap-3`}>
                {redCounts.map((p) => (
                  <NumField
                    red
                    key={p.key as string}
                    label={setup.label(p.key as string, p.label)}
                    v={points[p.key as string] ?? 0}
                    on={(v) => setPt(p.key as string, v)}
                    decimal={p.decimal}
                  />
                ))}
              </div>
            </div>
          )}
          {restPoints.length > 0 && (
            <FoldSection title={restPoints.length < POINT_FIELDS.length ? "Other point counts" : "Point Counts"}
              open={pointsOpen} onToggle={togglePoints} filled={filledIn(restPoints)}>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3">
                {restPoints.map((p) => (
                  <NumField
                    key={p.key as string}
                    label={setup.label(p.key as string, p.label)}
                    v={points[p.key as string] ?? 0}
                    on={(v) => setPt(p.key as string, v)}
                    decimal={p.decimal}
                  />
                ))}
              </div>
            </FoldSection>
          )}
          {restLights.length > 0 && (
            <FoldSection title={restLights.length < LIGHT_FIELDS.length ? "Other light types" : "Light Types"}
              open={lightsOpen} onToggle={toggleLights} filled={filledIn(restLights)}>
              <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-3">
                {restLights.map((p) => (
                  <NumField
                    key={p.key as string}
                    label={setup.label(p.key as string, p.label)}
                    v={points[p.key as string] ?? 0}
                    on={(v) => setPt(p.key as string, v)}
                    decimal={p.decimal}
                  />
                ))}
              </div>
            </FoldSection>
          )}
          <div className="text-xs text-gray-500">
            End date is stamped automatically when you submit.
          </div>
          <button
            onClick={submit}
            disabled={saving}
            className="w-full bg-brand-ink hover:bg-black disabled:opacity-50 text-white font-bold rounded-xl py-4 text-lg shadow"
          >
            {saving ? "Submitting…" : "✓ Submit for pricing"}
          </button>
        </div>
      )}
    </div>
  );
}

/* ==============================
   NEW ENTRY TAB (morning form)
   ============================== */
function NewEntryTab({
  flash, onDone, suggestions, clientFields,
}: {
  flash: (m: string, k?: ToastKind) => void;
  onDone: () => void;
  suggestions: SuggestionMap;
  clientFields: ClientFields[];
}) {
  const { employee } = useAuth();
  const uid = employee?.id ?? null;
  const [form, setForm] = useState<Partial<WorkEntry>>(() => emptyNew(readSticky(uid)));
  /** True while Cluster / Villa / Client / Description still show the last entry's values. */
  const [prefilled, setPrefilled] = useState<boolean>(() => !!readSticky(uid));
  const [saving, setSaving] = useState(false);
  /** The last entry's values the form opened with (see `setClient`). */
  const carried = useRef<Sticky>(readSticky(uid) ?? {});

  // First time on this device (nothing remembered yet): take the four fields
  // from this employee's latest entry they can still read, unless they have
  // already started typing.
  useEffect(() => {
    if (!uid || readSticky(uid)) return;
    let stale = false;
    supabase.from("sunstar_work_entries").select("cluster,villa,client,description")
      .eq("employee_id", uid).order("created_at", { ascending: false }).limit(1)
      .then(({ data }) => {
        const row = (data ?? [])[0] as Sticky | undefined;
        if (stale || !row) return;
        const last: Sticky = {};
        for (const k of STICKY) if ((row[k] ?? "").toString().trim()) last[k] = (row[k] ?? "").toString().trim();
        if (!Object.keys(last).length) return;
        setForm((f) => {
          if (STICKY.some((k) => (f[k] ?? "").toString().trim())) return f;
          carried.current = last;
          return { ...f, ...last };
        });
        setPrefilled(true);
      });
    return () => { stale = true; };
  }, [uid]);

  function set<K extends keyof WorkEntry>(k: K, v: WorkEntry[K]) {
    setForm((f) => ({ ...f, [k]: v }));
  }

  // The boxes this client needs (red), and the client's own names for them.
  // Follows the Client box as it is typed.
  const setup = setupFor(clientFields, form.client);

  /** Changing the client. The form opens with yesterday's Cluster, Villa and
   *  Description; when the worker picks a DIFFERENT client that does not use
   *  one of them (not red — a manpower client has no villa), that leftover is
   *  emptied so it cannot be saved on the new client's job unnoticed. Only a
   *  value the worker has not touched is emptied, and it comes back if they
   *  return to the client it belongs to. */
  function setClient(v: string) {
    setForm((f) => {
      const next = { ...f, client: v };
      const was = carried.current;
      const same = fieldsKey(v) === fieldsKey(was.client);
      const s = setupFor(clientFields, v);
      for (const k of ["cluster", "villa", "description"] as const) {
        const mine = (was[k] ?? "").trim();
        if (!mine) continue;
        const now = (f[k] ?? "").toString().trim();
        if (same) { if (!now) next[k] = mine; }
        else if (s.active && !s.red(k) && now === mine) next[k] = "";
      }
      return next;
    });
  }

  /** Ref-based lock: prevents a rapid double-tap from firing two inserts before
   *  React's setSaving(true) actually disables the button. */
  const submitting = useRef(false);

  /** ILIKE treats % and _ as wildcards — escape them so a villa named "5%" can't
   *  over-match (or someone can't probe with patterns). */
  const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);

  async function submit() {
    if (submitting.current) return;
    // Only Villa and Check-in are required (owner, 2026-11-25): Client,
    // Description and Total Manpower may be left blank. Villa itself is not
    // asked of a client whose red boxes leave it out — manpower supply has no
    // villa (owner, 2026-12-20).
    if (setup.villaRequired && !form.villa?.trim()) return flash(`${setup.label("villa", "Villa")} is required`, "error");
    if (!form.check_in_time) return flash("Check-in time is required", "error");
    const warn = timeWarnings(form);
    if (warn.length && !confirm(`${warn.join(". ")}.\n\nIs this correct (for example a night shift)?`)) return;

    // Lock BEFORE the awaited duplicate check — a double-tap during that
    // network roundtrip used to fire two inserts. try/finally guarantees the
    // lock is released on every path (cancel, error, success).
    submitting.current = true;
    setSaving(true);
    try {
      // Duplicate check: warn if there's already an entry for the same
      // villa + client + start_date in ANY state. Prevents the common "manager
      // re-types the same job the next morning without realising it's already
      // logged" mistake seen in production. User can still confirm to proceed.
      // Uses a server function because employees can't read FINALIZED rows
      // (prices are admin-only) — the function answers state+hours only.
      const villa = (form.villa ?? "").trim();
      const client = (form.client ?? "").trim();
      const description = (form.description ?? "").trim();
      const title = entryTitle({ villa, description, client }, setup);
      const startDate = form.start_date || todayDubai();
      type DupRow = { id: string; state: string; hours: number | null };
      let dups: DupRow[] | null = null;
      let dupErr: { message: string } | null = null;
      const rpc = await supabase.rpc("sunstar_dup_check", {
        p_villa: villa, p_client: client, p_start: startDate,
      });
      if (!rpc.error) {
        dups = (rpc.data ?? null) as DupRow[] | null;
      } else {
        // Fallback (older DB without the function): direct query — sees only
        // the rows this user may read, which still catches queued duplicates.
        const direct = await supabase
          .from("sunstar_work_entries")
          .select("id, state, hours, created_at")
          .ilike("villa", escapeLike(villa))
          .ilike("client", escapeLike(client))
          .eq("start_date", startDate)
          .limit(3);
        dups = (direct.data ?? null) as DupRow[] | null;
        dupErr = direct.error;
      }
      if (dupErr) {
        // Non-blocking: if the check fails for any reason, proceed with insert.
        // The DB will still take the row, and the admin can clean up if needed.
        console.warn("Duplicate check failed:", dupErr.message);
      } else if (dups && dups.length > 0) {
        const stateLabel = (s: string) =>
          s === "AWAITING_ACTUAL" ? "waiting for actual hours"
          : s === "AWAITING_PRICE" ? "waiting for price"
          : "already finalized";
        const lines = dups.map((d) =>
          `• ${stateLabel(d.state)}${d.hours != null ? ` · actual ${d.hours}h` : ""}`
        ).join("\n");
        // Without a villa (manpower supply) the job is named by its description.
        const what = villa ? title : description || "An entry";
        const okDup = confirm(
          `${what}${client ? ` for "${client}"` : ""} on ${startDate} already exists (${dups.length}):\n\n${lines}\n\nCreate ANOTHER entry anyway?`
        );
        if (!okDup) return;
      }

      const payload = {
        state: "AWAITING_ACTUAL",
        cluster: (form.cluster ?? "").trim(),
        phase: (form.phase ?? "").trim(),
        villa,
        bedroom_type: (form.bedroom_type ?? "").trim(),
        description,
        floor_type: (form.floor_type ?? "").trim(),
        start_date: startDate,
        status: (form.status ?? "IN PROGRESS").trim() || "IN PROGRESS",
        client,
        apartment_number: form.apartment_number?.trim() ? form.apartment_number.trim() : null,
        total_manpower: form.total_manpower || null,
        check_in_time: form.check_in_time || null,
        check_out_time: form.check_out_time || null,
        break_start_time: form.break_start_time || null,
        break_end_time: form.break_end_time || null,
        employee_id: employee?.id ?? null,
        employee_name: employee?.full_name ?? null,
        created_by_id: employee?.id ?? null,
      };
      const { error } = await supabase.from("sunstar_work_entries").insert(payload);
      if (error) return flash(error.message, "error");
      flash(`Queued · ${title}`, "success");
      // Next entry opens with the same Cluster, Villa, Client and Description
      // (they rarely change day to day); everything else starts blank.
      const last: Sticky = { cluster: payload.cluster, villa, client, description: payload.description };
      writeSticky(uid, last);
      carried.current = readSticky(uid) ?? {};
      setForm(emptyNew(readSticky(uid)));
      setPrefilled(true);
      onDone();
    } finally {
      setSaving(false);
      submitting.current = false;
    }
  }

  const cx = (extra = "", red = false) =>
    `w-full border rounded-xl px-4 py-3 text-base focus:outline-none focus:ring-4 ${red ? RED_BOX : "focus:ring-brand-blue/30 focus:border-brand-blue"} ${extra}`;
  /** A box of this client's form: red when the client needs it filled. */
  const box = (key: string, extra = "") => cx(extra, setup.red(key));
  const name = (key: string, usual: string) => setup.label(key, usual);
  /** The usual example suits the usual name only ("e.g. 101" under "Level" would mislead). */
  const eg = (key: string, example: string) => (setup.renamed(key) ? "" : example);

  return (
    <div className="bg-white rounded-2xl md:rounded-3xl shadow-lg p-4 md:p-6 tap-lg">
      <div className="mb-4">
        <h1 className="text-xl md:text-2xl font-bold text-brand-ink font-serif">New Morning Entry</h1>
        <div className="text-xs md:text-sm text-gray-500 mt-1">
          Enter the job identifiers and times. Actual hours and point counts are filled later from the Queue tab.
        </div>
        {prefilled && STICKY.some((k) => (form[k] ?? "").toString().trim()) && (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-sky-50 border border-sky-100 px-3 py-2 text-xs md:text-sm text-sky-900">
            <span>{name("cluster", "Cluster")}, {name("villa", "Villa")}, Client and Description are filled from your last entry. Change them if today's job is different.</span>
            <button type="button"
              onClick={() => { carried.current = {}; setForm((f) => ({ ...f, cluster: "", villa: "", client: "", description: "" })); setPrefilled(false); }}
              className="font-semibold underline underline-offset-2 text-sky-800">Clear these four</button>
          </div>
        )}
      </div>

      {/* Mobile-first grid: 1 column on phones, 2 on larger phones, 3 on tablet+ */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {/* Client comes first: it decides which boxes below are red. */}
        <div className="sm:col-span-2 lg:col-span-3">
          <Field label={name("client", "Client")} red={setup.red("client")}>
            <SuggestInput value={form.client ?? ""} onChange={setClient}
              className={box("client")} placeholder="Client / project" options={suggestions.client ?? []} />
          </Field>
          {setup.active && (
            <div className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-red-600">
              <span aria-hidden="true" className="inline-block w-2 h-2 rounded-full bg-red-500" />
              Fill the red boxes for this client.
            </div>
          )}
        </div>

        <Field label={name("cluster", "Cluster")} red={setup.red("cluster")}>
          <SuggestInput value={form.cluster ?? ""} onChange={(v) => set("cluster", v)}
            className={box("cluster")} placeholder={eg("cluster", "e.g. V-14")} options={suggestions.cluster ?? []} />
        </Field>
        <Field label={name("phase", "Phase")} red={setup.red("phase")}>
          <SuggestInput value={form.phase ?? ""} onChange={(v) => set("phase", v)}
            className={box("phase")} placeholder={eg("phase", "e.g. PH-2")} options={suggestions.phase ?? []} />
        </Field>
        <Field label={`${name("villa", "Villa")}${setup.villaRequired ? " *" : ""}`} red={setup.red("villa")}>
          <SuggestInput value={form.villa ?? ""} onChange={(v) => set("villa", v)}
            className={box("villa")} placeholder={eg("villa", "e.g. 101")} options={suggestions.villa ?? []} />
        </Field>

        <Field label={name("bedroom_type", "Bedroom")} red={setup.red("bedroom_type")}>
          <SuggestInput value={form.bedroom_type ?? ""} onChange={(v) => set("bedroom_type", v)}
            className={box("bedroom_type")} placeholder={eg("bedroom_type", "e.g. 3 BR")} options={suggestions.bedroom_type ?? []} />
        </Field>
        <Field label={name("floor_type", "Floor")} red={setup.red("floor_type")}>
          <SuggestInput value={form.floor_type ?? ""} onChange={(v) => set("floor_type", v)}
            className={box("floor_type")} placeholder={eg("floor_type", "e.g. SOG")} options={suggestions.floor_type ?? []} />
        </Field>
        <Field label={name("description", "Description")} red={setup.red("description")}>
          <SuggestInput value={form.description ?? ""} onChange={(v) => set("description", v)}
            className={box("description")} placeholder={eg("description", "e.g. Slab Conduiting")} options={suggestions.description ?? []} />
        </Field>

        <Field label={name("status", "Status")} red={setup.red("status")}>
          <SuggestInput value={form.status ?? ""} onChange={(v) => set("status", v)}
            className={box("status")} placeholder="e.g. IN PROGRESS"
            options={Array.from(new Set([...(suggestions.status ?? []), ...STATUS_OPTS]))} />
        </Field>
        <Field label="Start Date">
          <input type="date" value={form.start_date ?? ""} onChange={(e) => set("start_date", e.target.value)} className={cx()} />
        </Field>

        <Field label={name("apartment_number", "Apartment")} red={setup.red("apartment_number")}>
          <SuggestInput value={form.apartment_number ?? ""} onChange={(v) => set("apartment_number", v)}
            className={box("apartment_number")} placeholder={eg("apartment_number", "e.g. 12A (optional)")} options={suggestions.apartment_number ?? []} />
        </Field>
        <Field label={name("total_manpower", "Total Manpower")} red={setup.red("total_manpower")}>
          <input
            type="text" inputMode="numeric" pattern="[0-9]*"
            value={form.total_manpower ?? ""}
            onChange={(e) => {
              const raw = e.target.value.replace(/[^0-9]/g, "");
              set("total_manpower", raw ? parseInt(raw, 10) : null);
            }}
            className={box("total_manpower", "font-semibold")}
            placeholder="e.g. 4"
          />
        </Field>
        <Field label="Check-in *">
          <input type="time" value={form.check_in_time ?? ""} onChange={(e) => set("check_in_time", e.target.value)} className={cx()} />
        </Field>
        <Field label="Check-out">
          <input type="time" value={form.check_out_time ?? ""} onChange={(e) => set("check_out_time", e.target.value)} className={cx()} />
        </Field>
        <Field label="Break start">
          <input type="time" value={form.break_start_time ?? ""} onChange={(e) => set("break_start_time", e.target.value)} className={cx()} />
        </Field>
        <Field label="Break end">
          <input type="time" value={form.break_end_time ?? ""} onChange={(e) => set("break_end_time", e.target.value)} className={cx()} />
        </Field>
      </div>

      <button
        onClick={submit}
        disabled={saving}
        className="mt-6 w-full bg-brand-blue hover:bg-brand-blueDark disabled:opacity-50 text-white font-bold rounded-2xl py-5 text-xl shadow-lg active:scale-[.99] transition"
      >
        {saving ? "Queueing…" : "✓ Queue for actuals"}
      </button>
      <div className="text-xs text-gray-500 text-center mt-2">
        You can edit anything before submitting. After submit, only the admin can change the entry.
      </div>
    </div>
  );
}

/* ==============================
   Small field helpers
   ============================== */

/** Open/closed flag remembered on this device (closed by default). */
function useRememberedOpen(key: string, forceOpen: boolean) {
  const [open, setOpen] = useState<boolean>(() => {
    if (forceOpen) return true;
    try { return localStorage.getItem(key) === "1"; } catch { return false; }
  });
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try { localStorage.setItem(key, next ? "1" : "0"); } catch {}
  };
  return [open, toggle] as const;
}

/** Section title with a narrow Show/Hide button; when folded, a badge says
 *  how many boxes already hold a value. */
function FoldSection({ title, open, onToggle, filled, children }: {
  title: string; open: boolean; onToggle: () => void; filled: number; children: React.ReactNode;
}) {
  return (
    <div>
      <div className={`flex items-center gap-2 ${open ? "mb-2" : ""}`}>
        <span className="text-xs font-semibold text-gray-500">{title}</span>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          className="inline-flex items-center gap-1 rounded-full border border-slate-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-brand-blueDark hover:border-brand-blue hover:bg-brand-blueSoft"
        >
          {open ? "Hide" : "Show"}
          <span aria-hidden="true" className="text-[9px]">{open ? "▲" : "▼"}</span>
        </button>
        {!open && filled > 0 && (
          <span className="text-[11px] text-gray-500">{filled} filled</span>
        )}
      </div>
      {open && children}
    </div>
  );
}
/** The red of a box the client needs filled (owners' sheet, 2026-12-20). */
const RED_BOX = "border-red-400 bg-red-50 focus:ring-red-400/30 focus:border-red-500";

/** Required fields (label ends in "*") get a bold, dark label so they stand
 *  out; a box the client needs filled gets a red one. */
const labelCls = (label: string, size: string, red = false) =>
  red ? `${size} font-bold text-red-600`
  : label.trim().endsWith("*") ? `${size} font-bold text-brand-ink` : `${size} font-semibold text-gray-500`;

function Field({ label, red, children }: { label: string; red?: boolean; children: React.ReactNode }) {
  return (
    <label className="block">
      <div className={`${labelCls(label, "text-xs", red)} mb-1`}>{label}</div>
      {children}
    </label>
  );
}

function NumField({
  label, v, on, decimal, required, red,
}: { label: string; v: number | ""; on: (n: number) => void; decimal?: boolean; required?: boolean; red?: boolean }) {
  return (
    <label className="block">
      <div className={`${labelCls(label, "text-[11px]", red)} mb-1`}>{label}</div>
      <input
        type="number"
        inputMode={decimal ? "decimal" : "numeric"}
        min={0}
        step={decimal ? 0.5 : 1}
        required={required}
        value={v === 0 && !required ? "" : v}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === "") return on(0);
          const n = decimal ? parseFloat(raw) : parseInt(raw, 10);
          if (!Number.isFinite(n) || n < 0) return; // ignore negatives / junk
          on(n);
        }}
        className={`w-full border rounded-lg px-3 py-3 text-center text-base font-semibold focus:outline-none focus:ring-4 ${red ? RED_BOX : "focus:ring-brand-blue/30 focus:border-brand-blue"}`}
      />
    </label>
  );
}

/** Free-text input with a touch-friendly suggestions popover.
 *
 * Opens on focus/tap and shows the most-recently-used values from history
 * (that match whatever is typed so far). Chosen because the native
 * <datalist> is inconsistent across mobile browsers and doesn't always
 * fire on tap-to-open. The popover closes on outside click, Escape, or
 * when the input blurs to something outside the wrapper.
 *
 * The `listId` prop is accepted but unused — kept so existing call-sites
 * compile without edits.
 */
function SuggestInput({
  value, onChange, className, placeholder, options, listId: _listId,
  inputMode, pattern,
}: {
  value: string;
  onChange: (v: string) => void;
  className?: string;
  placeholder?: string;
  options: string[];
  listId?: string;
  inputMode?: "text" | "numeric" | "decimal" | "tel" | "email" | "url" | "search";
  pattern?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) { if (e.key === "Escape") setOpen(false); }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const q = value.trim().toLowerCase();
  const matches = (q
    ? options.filter((o) => o.toLowerCase().includes(q) && o.toLowerCase() !== q)
    : options
  ).slice(0, 8);

  return (
    <div className="relative" ref={wrapRef}>
      <input
        value={value}
        onChange={(e) => { onChange(e.target.value); if (!open) setOpen(true); }}
        onFocus={() => setOpen(true)}
        className={className}
        placeholder={placeholder}
        autoComplete="off"
        inputMode={inputMode}
        pattern={pattern}
      />
      {open && matches.length > 0 && (
        <ul
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1 bg-white border border-slate-200 rounded-xl shadow-xl z-30 max-h-60 overflow-auto py-1"
        >
          {matches.map((o) => (
            <li key={o}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(o);
                  setOpen(false);
                }}
                className="w-full text-left px-4 py-3 text-base hover:bg-brand-blueSoft active:bg-brand-blueSoft/70 text-brand-ink"
              >
                {o}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
