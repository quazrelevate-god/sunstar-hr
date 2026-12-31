import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import type { ToastKind } from "./Toast";
import { todayDubai } from "../lib/data";
import { NOTES_BUCKET, T, dmy } from "../lib/registers";
import type { Note } from "../lib/registers";

/*
 * Daily notes — on the worker's and the admin's home page.
 * Pick a site, type a note or record a voice note (up to 2 minutes).
 * Ticking a note strikes it through; nothing is ever deleted.
 * A worker sees their own notes; the admin sees everyone's.
 * The notes picked by the filters download as Excel or Word.
 */

const MAX_SECS = 120;

function useRecorder(onDone: (b: Blob, secs: number) => void) {
  const [secs, setSecs] = useState<number | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
  const started = useRef(0);

  async function start() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("This browser can't record voice");
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const type = ["audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported?.(t));
    const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const parts: Blob[] = [];
    r.ondataavailable = (e) => e.data.size && parts.push(e.data);
    r.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      clearInterval(timer.current);
      const s = Math.max(1, Math.round((Date.now() - started.current) / 1000));
      setSecs(null);
      onDone(new Blob(parts, { type: (r.mimeType || type || "audio/webm").split(";")[0] }), s);
    };
    rec.current = r;
    started.current = Date.now();
    r.start();
    setSecs(0);
    timer.current = setInterval(() => {
      const s = Math.round((Date.now() - started.current) / 1000);
      setSecs(s);
      if (s >= MAX_SECS) r.stop();
    }, 500);
  }
  const stop = () => rec.current?.state === "recording" && rec.current.stop();
  useEffect(() => () => { clearInterval(timer.current); if (rec.current?.state === "recording") rec.current.stop(); }, []);
  return { recording: secs != null, secs: secs ?? 0, start, stop };
}

function VoicePlayer({ path }: { path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState("");
  if (url) return <audio src={url} controls autoPlay className="h-9 w-full max-w-xs" />;
  return (
    <button type="button" className="text-xs font-semibold text-brand-blueDark border border-brand-blue/40 rounded-full px-3 py-1 hover:bg-brand-blueSoft"
      onClick={async () => {
        const { data, error } = await supabase.storage.from(NOTES_BUCKET).createSignedUrl(path, 3600);
        if (error || !data) setErr(error?.message ?? "Couldn't load"); else setUrl(data.signedUrl);
      }}>
      ▶ Play voice note{err && <span className="text-red-600 ml-1">({err})</span>}
    </button>
  );
}

export default function NotesPanel({ admin, sites, onClose, flash }: {
  admin?: boolean; sites: string[]; onClose: () => void; flash: (m: string, k?: ToastKind) => void;
}) {
  const { employee } = useAuth();
  const [notes, setNotes] = useState<Note[]>([]);
  const [loading, setLoading] = useState(true);
  const [site, setSite] = useState(() => localStorage.getItem("sunstar-notes-site") ?? "");
  const [body, setBody] = useState("");
  const [voice, setVoice] = useState<{ blob: Blob; secs: number; url: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [show, setShow] = useState<"open" | "done" | "all">("all");
  const [who, setWho] = useState<"mine" | "all">(admin ? "all" : "mine");
  const [siteFilter, setSiteFilter] = useState("");
  const [busy, setBusy] = useState<"" | "xlsx" | "docx">("");
  const recorder = useRecorder((blob, secs) => setVoice({ blob, secs, url: URL.createObjectURL(blob) }));

  async function load() {
    const { data, error } = await supabase.from(T.notes).select("*").order("created_at", { ascending: false }).limit(500);
    if (error) flash(`Couldn't load notes: ${error.message}`, "error");
    setNotes((data as Note[]) ?? []);
    setLoading(false);
  }
  useEffect(() => {
    load();
    const ch = supabase.channel("notes-live").on("postgres_changes", { event: "*", schema: "public", table: T.notes }, () => load()).subscribe();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => { supabase.removeChannel(ch); window.removeEventListener("keydown", esc); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function save() {
    if (!employee) return;
    if (!body.trim() && !voice) return flash("Type a note or record one", "error");
    setSaving(true);
    let audio_path: string | null = null;
    if (voice) {
      const ext = voice.blob.type.includes("mp4") ? "m4a" : voice.blob.type.includes("ogg") ? "ogg" : "webm";
      audio_path = `${employee.id}/${Date.now()}.${ext}`;
      const up = await supabase.storage.from(NOTES_BUCKET).upload(audio_path, voice.blob, { contentType: voice.blob.type });
      if (up.error) { setSaving(false); return flash(`Couldn't upload the voice note: ${up.error.message}`, "error"); }
    }
    const { error } = await supabase.from(T.notes).insert({
      author_id: employee.id, author_name: employee.full_name, site: site.trim(), body: body.trim(),
      audio_path, audio_secs: voice?.secs ?? null,
    });
    setSaving(false);
    if (error) return flash(`Couldn't save the note: ${error.message}`, "error");
    localStorage.setItem("sunstar-notes-site", site.trim());
    setBody("");
    setVoice(null);
    flash("Note saved", "success");
    load();
  }
  async function toggle(n: Note) {
    const done = !n.done;
    setNotes((xs) => xs.map((x) => (x.id === n.id ? { ...x, done } : x)));
    const { error } = await supabase.from(T.notes).update({ done, done_at: done ? new Date().toISOString() : null }).eq("id", n.id);
    if (error) { flash(error.message, "error"); load(); }
  }

  const pick = (list: Note[]) => list.filter((n) =>
    (show === "all" || (show === "done") === n.done)
    && (who === "all" || n.author_id === employee?.id)
    && (!siteFilter || n.site === siteFilter))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const shown = useMemo(() => pick(notes), [notes, show, who, siteFilter, employee]);   // eslint-disable-line react-hooks/exhaustive-deps

  /** Everything the filters pick, read afresh: the list on screen stops at the newest 500. */
  async function download(kind: "xlsx" | "docx") {
    setBusy(kind);
    try {
      const PAGE = 1000, all: Note[] = [];
      for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabase.from(T.notes).select("*")
          .order("created_at", { ascending: false }).order("id").range(from, from + PAGE - 1);
        if (error) throw error;
        all.push(...(data as Note[]));
        if (data.length < PAGE) break;
      }
      const list = pick(all);
      if (!list.length) return flash("No notes to download here", "error");
      const scope = [
        show === "open" ? "To do" : show === "done" ? "Done" : "All notes",
        siteFilter || "All sites",
        who === "all" ? "Everyone" : (employee?.full_name ?? ""),
      ].filter(Boolean).join(" · ");
      const file = `Sunstar_Notes_${todayDubai()}`;
      if (kind === "xlsx") (await import("../lib/registersExport")).downloadNotes(list, scope, file);
      else await (await import("../lib/notesDocx")).downloadNotesDocx(list, scope, file);
    } catch (e: any) { flash(`Couldn't create the file: ${e?.message ?? e}`, "error"); }
    finally { setBusy(""); }
  }
  const groups = useMemo(() => {
    const m = new Map<string, Note[]>();
    for (const n of shown) {
      const d = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dubai" }).format(new Date(n.created_at));
      m.set(d, [...(m.get(d) ?? []), n]);
    }
    // Within a day, open notes first; ticked ones sink below, struck through.
    return [...m.entries()].map(([d, list]) => [d, [...list.filter((n) => !n.done), ...list.filter((n) => n.done)]] as [string, Note[]]);
  }, [shown]);
  const allSites = [...new Set([...sites, ...notes.map((n) => n.site).filter(Boolean)])].sort();
  const openCount = notes.filter((n) => !n.done && (who === "all" || n.author_id === employee?.id)).length;
  const chip = (on: boolean) => `px-2.5 py-1 rounded-md text-xs font-semibold ${on ? "bg-white shadow-sm text-brand-blueDark" : "text-slate-500"}`;

  return (
    <div className="fixed inset-0 z-40 bg-black/30 flex justify-end" onClick={onClose}>
      <aside className="bg-white w-full max-w-lg h-full shadow-2xl flex flex-col" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Notes">
        <div className="px-4 py-3 border-b flex items-center justify-between">
          <div>
            <div className="font-bold text-brand-ink text-lg">📝 Notes</div>
            <div className="text-xs text-slate-500">{openCount} open · tick a note when it's done</div>
          </div>
          <button type="button" onClick={onClose} className="w-9 h-9 rounded-full hover:bg-slate-100 text-xl" aria-label="Close notes">×</button>
        </div>

        {/* New note */}
        <div className="p-4 border-b space-y-2 bg-amber-50/40">
          <input list="note-sites" value={site} onChange={(e) => setSite(e.target.value)} placeholder="Site / location"
            aria-label="Site" className="w-full border border-slate-300 rounded-lg px-3 py-2 text-[15px] font-semibold focus:outline-none focus:ring-2 focus:ring-brand-blue/40" />
          <datalist id="note-sites">{allSites.map((s) => <option key={s} value={s} />)}</datalist>
          <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={3} placeholder="Type a note…" aria-label="Note"
            className="w-full border border-slate-300 rounded-lg px-3 py-2 text-[15px] focus:outline-none focus:ring-2 focus:ring-brand-blue/40" />
          {voice && (
            <div className="flex items-center gap-2">
              <audio src={voice.url} controls className="h-9 flex-1" />
              <button type="button" onClick={() => setVoice(null)} className="text-xs text-red-600 font-semibold">Remove</button>
            </div>
          )}
          <div className="flex items-center gap-2">
            {recorder.recording ? (
              <button type="button" onClick={recorder.stop} className="bg-red-600 text-white font-bold px-4 py-2 rounded-lg text-sm animate-pulse">
                ■ Stop · {recorder.secs}s / {MAX_SECS}s
              </button>
            ) : (
              <button type="button" disabled={!!voice} onClick={() => recorder.start().catch((e) => flash(e.message ?? "Microphone not allowed", "error"))}
                className="border border-red-300 text-red-700 font-semibold px-4 py-2 rounded-lg text-sm hover:bg-red-50 disabled:opacity-40">🎤 Record voice</button>
            )}
            <button type="button" onClick={save} disabled={saving || recorder.recording}
              className="ml-auto bg-brand-blue text-white font-bold px-5 py-2 rounded-lg text-sm disabled:opacity-50">{saving ? "Saving…" : "Save note"}</button>
          </div>
        </div>

        {/* List */}
        <div className="px-4 pt-3 flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
            <button className={chip(show === "open")} onClick={() => setShow("open")}>To do</button>
            <button className={chip(show === "done")} onClick={() => setShow("done")}>Done</button>
            <button className={chip(show === "all")} onClick={() => setShow("all")}>All</button>
          </div>
          {admin && (
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
              <button className={chip(who === "all")} onClick={() => setWho("all")}>Everyone</button>
              <button className={chip(who === "mine")} onClick={() => setWho("mine")}>Mine</button>
            </div>
          )}
          <select value={siteFilter} onChange={(e) => setSiteFilter(e.target.value)} aria-label="Filter by site"
            className="border border-slate-200 rounded-lg px-2 py-1 text-xs bg-white max-w-[160px]">
            <option value="">All sites</option>
            {allSites.map((s) => <option key={s}>{s}</option>)}
          </select>
          <div className="ml-auto flex items-center gap-1.5" title="Downloads the notes listed below">
            <span className="text-xs text-slate-500">Download</span>
            {([["xlsx", "Excel", "border-green-600 text-green-700 hover:bg-green-600"], ["docx", "Word", "border-brand-blue text-brand-blueDark hover:bg-brand-blue"]] as const).map(([k, label, cls]) => (
              <button key={k} type="button" onClick={() => download(k)} disabled={!!busy || shown.length === 0} aria-label={`Download notes as ${label}`}
                className={`border ${cls} hover:text-white font-semibold px-2.5 py-1 rounded-lg text-xs transition disabled:opacity-50`}>
                {busy === k ? "Preparing…" : label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {loading ? <div className="spinner mx-auto" />
            : groups.length === 0 ? <div className="text-center text-sm text-slate-400 py-8">No notes here.</div>
            : groups.map(([day, list]) => (
              <div key={day}>
                <div className="text-[11px] uppercase tracking-wider font-bold text-slate-400 mb-1.5">{dmy(day)}</div>
                <ul className="space-y-2">
                  {list.map((n) => (
                    <li key={n.id} className={`rounded-xl border px-3 py-2 flex gap-3 ${n.done ? "bg-slate-50 border-slate-200" : "bg-white border-amber-200"}`}>
                      <input type="checkbox" checked={n.done} onChange={() => toggle(n)} aria-label={n.done ? "Mark as not done" : "Mark as done"}
                        className="mt-1 w-5 h-5 accent-emerald-600 flex-shrink-0" />
                      <div className={`min-w-0 flex-1 space-y-1 ${n.done ? "opacity-60" : ""}`}>
                        <div className="text-xs text-slate-500 flex flex-wrap gap-x-2">
                          {n.site && <span className="font-bold text-brand-ink">{n.site}</span>}
                          {admin && <span>{n.author_name}</span>}
                          <span>{new Date(n.created_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" })}</span>
                        </div>
                        {n.body && <div className={`text-[15px] whitespace-pre-wrap break-words ${n.done ? "line-through" : ""}`}>{n.body}</div>}
                        {n.audio_path && <div className={n.done ? "line-through" : ""}><VoicePlayer path={n.audio_path} />{n.audio_secs ? <span className="text-xs text-slate-400 ml-2">{n.audio_secs}s</span> : null}</div>}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
        </div>
      </aside>
    </div>
  );
}
