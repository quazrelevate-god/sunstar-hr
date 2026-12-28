import { useState } from "react";
import type { BackupResult } from "../lib/backup";

const LAST_KEY = "sunstar-last-backup";
function lastBackup(): { at: string; ok: boolean } | null {
  try { const v = localStorage.getItem(LAST_KEY); return v ? JSON.parse(v) : null; } catch { return null; }
}

// "💾 Backup" in the admin header: saves every table to this device.
export default function BackupPanel({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState("");
  const [result, setResult] = useState<BackupResult | null>(null);
  const [error, setError] = useState("");
  const last = lastBackup();

  async function start() {
    setBusy(true); setError(""); setResult(null);
    try {
      const { runBackup } = await import("../lib/backup");
      setResult(await runBackup(setStep));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false); setStep("");
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={busy ? undefined : onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-auto" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-bold text-brand-ink text-lg">💾 Backup all data</h2>
          {!busy && <button onClick={onClose} className="text-slate-400 hover:text-slate-700 text-xl leading-none">×</button>}
        </div>
        <div className="p-5 space-y-4 text-sm">
          <p className="text-slate-600">
            Saves <b>everything</b> to this computer: all work entries, employees, invoices, finance, registers,
            requests, notes and voice recordings. Two files land in your Downloads folder:
          </p>
          <ul className="list-disc pl-5 text-slate-600 space-y-1">
            <li><b>.json</b> — the complete copy, used to restore the data if anything is ever lost.</li>
            <li><b>.xlsx</b> — the same data, one sheet per table, to open in Excel.</li>
          </ul>
          <p className="text-slate-500 text-xs">Keep both files somewhere safe (a USB drive or Google Drive). Logins' passwords are not part of a backup.</p>

          <div className="text-xs text-slate-500">
            Last backup on this computer: {last ? <b className="text-slate-700">{new Date(last.at).toLocaleString()}</b> : <b className="text-red-600">never</b>}
          </div>

          {!result && (
            <button onClick={start} disabled={busy}
              className="w-full bg-brand-blue hover:bg-blue-700 disabled:opacity-60 text-white font-semibold py-3 rounded-xl">
              {busy ? (step || "Starting…") : "Back up now"}
            </button>
          )}

          {error && <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3">Backup failed: {error}. Nothing was changed — please try again.</div>}

          {result && (
            <div className="space-y-3">
              <div className={`rounded-lg p-3 border ${result.ok ? "bg-green-50 border-green-200 text-green-800" : "bg-amber-50 border-amber-200 text-amber-800"}`}>
                {result.ok
                  ? <>✅ Backup complete — every row was saved. Files: <b>{result.file}.json</b> and <b>.xlsx</b></>
                  : <>⚠️ Backup saved, but some counts did not match (see below). Please run it again.</>}
              </div>
              <table className="w-full text-xs">
                <thead><tr className="text-left text-slate-500"><th className="py-1">Table</th><th className="py-1 text-right">Rows saved</th></tr></thead>
                <tbody>
                  {result.counts.map((c) => (
                    <tr key={c.name} className="border-t border-slate-100">
                      <td className="py-1">{c.label}</td>
                      <td className={`py-1 text-right tabular-nums ${c.rows === c.expected ? "" : "text-red-600 font-semibold"}`}>
                        {c.rows.toLocaleString()}{c.rows !== c.expected && ` of ${c.expected.toLocaleString()}`}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t border-slate-100">
                    <td className="py-1">Voice recordings</td>
                    <td className={`py-1 text-right tabular-nums ${result.audio.failed.length ? "text-red-600 font-semibold" : ""}`}>
                      {result.audio.files}{result.audio.failed.length > 0 && ` (${result.audio.failed.length} failed)`}
                    </td>
                  </tr>
                </tbody>
              </table>
              <button onClick={onClose} className="w-full bg-slate-100 hover:bg-slate-200 text-brand-ink font-semibold py-2.5 rounded-xl">Close</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
