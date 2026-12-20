import { useEffect, useState } from "react";
import { supabase, POINT_FIELDS, LIGHT_FIELDS } from "./supabase";

/*
 * Red fields per client (owners' request, 2026-12-20).
 *
 * The owners marked, on their per-client workbook, the boxes a worker has to
 * fill for each client — a manpower client needs Description / Client /
 * Manpower, a GINCO villa job needs Cluster / Villa / Bedroom / Description /
 * Client and one count. The phone form shows those boxes in red for the
 * client being entered, under the name the client uses for them ("Tower" and
 * "Level" instead of Cluster and Villa for China Railway).
 *
 * One row per client in sunstar_client_fields; admins edit it under
 * Admin > Worker Form. A client without a row — or with nothing marked —
 * gets the plain form.
 */

export const CLIENT_FIELDS_TABLE = "sunstar_client_fields";

export type ClientFields = {
  client_key: string;
  client_label: string;
  /** Columns of sunstar_work_entries shown in red for this client. */
  fields: string[];
  /** What a box is called for this client, when it differs from the usual name. */
  labels: Record<string, string>;
  updated_at?: string;
};

export type FieldDef = { key: string; label: string };

/** Boxes of the morning form that can be marked (dates and times are filled
 *  in for the worker, so they are left out). */
export const MORNING_FIELDS: FieldDef[] = [
  { key: "client", label: "Client" },
  { key: "cluster", label: "Cluster" },
  { key: "phase", label: "Phase" },
  { key: "villa", label: "Villa" },
  { key: "bedroom_type", label: "Bedroom" },
  { key: "floor_type", label: "Floor" },
  { key: "description", label: "Description" },
  { key: "status", label: "Status" },
  { key: "apartment_number", label: "Apartment" },
  { key: "total_manpower", label: "Total Manpower" },
];
export const POINT_DEFS: FieldDef[] = POINT_FIELDS.map((p) => ({ key: p.key as string, label: p.label }));
export const LIGHT_DEFS: FieldDef[] = LIGHT_FIELDS.map((p) => ({ key: p.key as string, label: p.label }));
/** Every box that can be marked. */
export const MARKABLE: FieldDef[] = [...MORNING_FIELDS, ...POINT_DEFS, ...LIGHT_DEFS];

/** Same client however it was typed: trimmed, single spaces, lower case.
 *  (The rule of `clientKey` in lib/progress.ts, repeated here so the worker's
 *  page does not pull in the invoice code.) */
export const fieldsKey = (client: string | null | undefined) =>
  (client ?? "").toString().trim().replace(/\s+/g, " ").toLowerCase();

/** What the forms need to know about one client. */
export type FieldSetup = {
  /** The client has at least one red box. */
  active: boolean;
  red: (key: string) => boolean;
  /** The client's own name for a box, else `fallback`. */
  label: (key: string, fallback: string) => string;
  /** The box carries a name of the client's own. */
  renamed: (key: string) => boolean;
  /** Villa must be filled: always, except for a client whose red boxes leave it out. */
  villaRequired: boolean;
};

const PLAIN: FieldSetup = {
  active: false, red: () => false, label: (_k, fallback) => fallback, renamed: () => false, villaRequired: true,
};

export function setupFor(list: ClientFields[], client: string | null | undefined): FieldSetup {
  const key = fieldsKey(client);
  const row = key ? list.find((c) => c.client_key === key) : undefined;
  if (!row) return PLAIN;
  const red = new Set(row.fields ?? []);
  const names = row.labels ?? {};
  const name = (k: string) => (typeof names[k] === "string" ? names[k].trim() : "");
  return {
    active: red.size > 0,
    red: (k) => red.has(k),
    label: (k, fallback) => name(k) || fallback,
    renamed: (k) => !!name(k),
    villaRequired: red.size === 0 || red.has("villa"),
  };
}

/** Heading for one job: "Villa 104", "Flat no 716", "LEVEL-5" (the value
 *  already says what it is), or the description / client when the job has no
 *  villa (manpower supply). */
export function entryTitle(
  row: { villa?: string | null; description?: string | null; client?: string | null },
  setup?: FieldSetup,
): string {
  const villa = (row.villa ?? "").toString().trim();
  if (!villa) return (row.description ?? "").toString().trim() || (row.client ?? "").toString().trim() || "Entry";
  const name = setup ? setup.label("villa", "Villa") : "Villa";
  return villa.toLowerCase().startsWith(name.toLowerCase()) ? villa : `${name} ${villa}`;
}

/* ------------------------------------------------------------- loading */

const CACHE = "sunstar-client-fields";

function readCache(): ClientFields[] {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE) ?? "[]");
    return Array.isArray(v) ? v.filter((r) => r && typeof r.client_key === "string" && Array.isArray(r.fields)) : [];
  } catch { return []; }
}

export async function fetchClientFields(): Promise<{ data: ClientFields[] | null; error: string | null }> {
  const { data, error } = await supabase.from(CLIENT_FIELDS_TABLE).select("*").order("client_label");
  if (error) return { data: null, error: error.message };
  const rows = ((data ?? []) as ClientFields[]).map((r) => ({ ...r, fields: r.fields ?? [], labels: r.labels ?? {} }));
  try { localStorage.setItem(CACHE, JSON.stringify(rows)); } catch { /* storage unavailable */ }
  return { data: rows, error: null };
}

/** The red-field setups, for a form. Starts from the copy kept on the device
 *  (so the red boxes are there at once, and on a weak signal), then refreshes —
 *  again whenever the page comes back to the front. A failed refresh keeps
 *  what is already shown. */
export function useClientFields(): ClientFields[] {
  const [list, setList] = useState<ClientFields[]>(readCache);
  useEffect(() => {
    let stale = false;
    const load = () => { fetchClientFields().then(({ data }) => { if (!stale && data) setList(data); }); };
    load();
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { stale = true; document.removeEventListener("visibilitychange", onVisible); };
  }, []);
  return list;
}
