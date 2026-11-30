import type { DB, TableName, Tables } from '../types';
import { SCHEMA, TABLES, emptyDB, fromRow, headers, toRow } from './schema';
import type { GoogleAuth } from './googleAuth';
import { APPS_SCRIPT_URL } from '../config';

export interface LoadResult { db: DB; warnings: string[] }

/** Everything the UI needs from a storage backend. All writes are whole-record and idempotent. */
export interface StorageService {
  readonly kind: 'google' | 'demo';
  readonly label: string;
  loadAll(): Promise<LoadResult>;
  /** Insert, or update if a row with this id already exists (prevents duplicates on retries). */
  upsert<T extends TableName>(table: T, rec: Tables[T]): Promise<void>;
  /** Same as upsert for many rows of one table; new rows are appended in a single request. */
  upsertMany<T extends TableName>(table: T, recs: Tables[T][]): Promise<void>;
  /** Delete rows by id across one or more tables in a single request. */
  remove(items: { table: TableName; ids: string[] }[]): Promise<void>;
  openUrl?: string;
}

// ---------------------------------------------------------------------------
// Demo storage — clearly labelled in the UI, keeps data in memory only.
// It exists so the interface can be tried before Google is configured. Nothing is saved.
// ---------------------------------------------------------------------------
export class DemoStorage implements StorageService {
  readonly kind = 'demo' as const;
  readonly label = 'Demo mode — nothing is saved';
  private seed: DB;
  constructor(seed: DB) { this.seed = seed; }
  async loadAll(): Promise<LoadResult> { return { db: structuredClone(this.seed), warnings: [] }; }
  async upsert(): Promise<void> { /* in-memory only */ }
  async upsertMany(): Promise<void> { /* in-memory only */ }
  async remove(): Promise<void> { /* in-memory only */ }
}

// ---------------------------------------------------------------------------
// Google Sheets storage — Sheets API v4 over fetch. Authorised either with the user's OAuth token, or
// (auth = null) through the Apps Script web app, which makes the same Sheets API call as the sheet's owner.
// ---------------------------------------------------------------------------
const GOOGLE_API = 'https://sheets.googleapis.com/v4/spreadsheets';
const SCRIPT_API = 'script:';
const base = (auth: GoogleAuth | null) => (auth ? GOOGLE_API : SCRIPT_API);

/** Sends {method, path, body} to the Apps Script and unwraps its {status, body} into a normal Response.
 *  The body is a plain string (text/plain), so the browser makes a simple request with no CORS preflight. */
async function viaScript(url: string, init: RequestInit): Promise<Response> {
  const r = await fetch(APPS_SCRIPT_URL, { method: 'POST', body: JSON.stringify({ method: init.method ?? 'GET', path: url.slice(SCRIPT_API.length), body: init.body ?? null }) });
  if (!r.ok) return r;
  const w = (await r.json()) as { status: number; body: string };
  return new Response(w.status === 204 ? null : w.body, { status: w.status });
}

export class SheetsError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

const q = (sheet: string) => `'${sheet.replace(/'/g, "''")}'`;
function colLetter(n: number): string { // 1 → A
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function parseSpreadsheetId(input: string): string | null {
  const s = input.trim();
  const m = s.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{20,})/);
  if (m) return m[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(s)) return s;
  return null;
}

async function call<T>(auth: GoogleAuth | null, url: string, init: RequestInit = {}, attempt = 0): Promise<T> {
  let res: Response;
  try {
    res = auth
      ? await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${await auth.getToken()}`, 'Content-Type': 'application/json' } })
      : await viaScript(url, init);
  } catch {
    if (attempt < 2) { await sleep(800 * (attempt + 1)); return call<T>(auth, url, init, attempt + 1); }
    throw new SheetsError('Network error — check your internet connection.', 0);
  }
  if (res.status === 401 && attempt === 0 && auth) { auth.invalidate(); return call<T>(auth, url, init, 1); }
  if ((res.status === 429 || res.status >= 500) && attempt < 3) { await sleep(1000 * 2 ** attempt); return call<T>(auth, url, init, attempt + 1); }
  if (!res.ok) {
    let msg = `Google Sheets error ${res.status}`;
    try { const j = await res.json(); if (j?.error?.message) msg = j.error.message; } catch { /* ignore */ }
    if (res.status === 403) msg = `No permission to use this spreadsheet. (${msg})`;
    if (res.status === 404) msg = 'Spreadsheet not found. Check the link or ID.';
    throw new SheetsError(msg, res.status);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

interface SheetMeta { properties: { title: string }; sheets: { properties: { sheetId: number; title: string } }[] }
interface BatchGet { valueRanges: { range: string; values?: unknown[][] }[] }

export class GoogleSheetsStorage implements StorageService {
  readonly kind = 'google' as const;
  label = 'Google Sheets';
  readonly id: string;
  private auth: GoogleAuth | null;
  private api: string;
  private sheetIds = new Map<string, number>();
  private heads = new Map<TableName, string[]>();

  constructor(auth: GoogleAuth | null, spreadsheetId: string) {
    this.auth = auth;
    this.api = base(auth);
    this.id = spreadsheetId;
  }

  get openUrl(): string { return `https://docs.google.com/spreadsheets/d/${this.id}/edit`; }

  /** Create a fresh spreadsheet with every worksheet and header row. Returns its id. */
  static async create(auth: GoogleAuth, title: string): Promise<string> {
    const body = {
      properties: { title },
      sheets: TABLES.map((t) => ({ properties: { title: SCHEMA[t].sheet, gridProperties: { frozenRowCount: 1 } } })),
    };
    const r = await call<{ spreadsheetId: string }>(auth, base(auth), { method: 'POST', body: JSON.stringify(body) });
    const s = new GoogleSheetsStorage(auth, r.spreadsheetId);
    await s.ensureSchema();
    return r.spreadsheetId;
  }

  /** Worksheet ids (needed to delete rows) and the spreadsheet title. */
  private async loadMeta(): Promise<void> {
    const meta = await call<SheetMeta>(this.auth, `${this.api}/${this.id}?fields=properties.title,sheets.properties(sheetId,title)`);
    this.label = meta.properties.title;
    meta.sheets.forEach((s) => this.sheetIds.set(s.properties.title, s.properties.sheetId));
  }

  /** Adds any missing worksheets and header columns. Never deletes or reorders the user's data. */
  async ensureSchema(): Promise<void> {
    await this.loadMeta();
    const missing = TABLES.filter((t) => !this.sheetIds.has(SCHEMA[t].sheet));
    if (missing.length) {
      const r = await call<{ replies: { addSheet: { properties: { sheetId: number; title: string } } }[] }>(this.auth, `${this.api}/${this.id}:batchUpdate`, {
        method: 'POST',
        body: JSON.stringify({ requests: missing.map((t) => ({ addSheet: { properties: { title: SCHEMA[t].sheet, gridProperties: { frozenRowCount: 1 } } } })) }),
      });
      r.replies.forEach((x) => this.sheetIds.set(x.addSheet.properties.title, x.addSheet.properties.sheetId));
    }
    const ranges = TABLES.map((t) => `ranges=${encodeURIComponent(`${q(SCHEMA[t].sheet)}!1:1`)}`).join('&');
    const got = await call<BatchGet>(this.auth, `${this.api}/${this.id}/values:batchGet?${ranges}`);
    const fixes: { range: string; values: string[][] }[] = [];
    TABLES.forEach((t, i) => {
      const cur = (got.valueRanges[i]?.values?.[0] ?? []).map((x) => String(x).trim());
      const want = headers(t);
      const add = want.filter((h) => !cur.includes(h));
      const head = cur.length ? [...cur, ...add] : want;
      this.heads.set(t, head);
      if (!cur.length) fixes.push({ range: `${q(SCHEMA[t].sheet)}!A1`, values: [want] });
      else if (add.length) fixes.push({ range: `${q(SCHEMA[t].sheet)}!${colLetter(cur.length + 1)}1`, values: [add] });
    });
    if (fixes.length) {
      await call(this.auth, `${this.api}/${this.id}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data: fixes }) });
    }
  }

  /** Fast path: one request reads every sheet (header row included). Only when a sheet is missing (first run, or a
   *  new feature added a sheet) does it fall back to setting the sheets up first. */
  async loadAll(): Promise<LoadResult> {
    const ranges = TABLES.map((t) => `ranges=${encodeURIComponent(`${q(SCHEMA[t].sheet)}!A1:ZZ`)}`).join('&');
    const url = `${this.api}/${this.id}/values:batchGet?valueRenderOption=UNFORMATTED_VALUE&${ranges}`;
    let got: BatchGet;
    try {
      got = await call<BatchGet>(this.auth, url);
    } catch (e) {
      if (!(e instanceof SheetsError) || e.status !== 400) throw e; // 400 = a range names a sheet that doesn't exist yet
      await this.ensureSchema();
      got = await call<BatchGet>(this.auth, url);
    }
    // header rows: remember them, and add any column a newer version of the app needs
    const fixes: { range: string; values: string[][] }[] = [];
    TABLES.forEach((t, i) => {
      const cur = (got.valueRanges[i]?.values?.[0] ?? []).map((x) => String(x).trim());
      const want = headers(t);
      const add = want.filter((h) => !cur.includes(h));
      this.heads.set(t, cur.length ? [...cur, ...add] : want);
      if (!cur.length) fixes.push({ range: `${q(SCHEMA[t].sheet)}!A1`, values: [want] });
      else if (add.length) fixes.push({ range: `${q(SCHEMA[t].sheet)}!${colLetter(cur.length + 1)}1`, values: [add] });
    });
    if (fixes.length) await call(this.auth, `${this.api}/${this.id}/values:batchUpdate`, { method: 'POST', body: JSON.stringify({ valueInputOption: 'RAW', data: fixes }) });
    if (!this.sheetIds.size) void this.loadMeta().catch(() => { /* fetched again when a delete needs it */ });
    const db = emptyDB() as Record<TableName, unknown[]>;
    const warnings: string[] = [];
    TABLES.forEach((t, i) => {
      const vals = got.valueRanges[i]?.values ?? [];
      const head = (vals[0] ?? this.heads.get(t) ?? headers(t)).map((x) => String(x).trim());
      const seen = new Set<string>();
      let dup = 0;
      for (const row of vals.slice(1)) {
        const rec = fromRow(t, head, row);
        if (!rec) continue;
        if (seen.has(rec.id)) { dup++; continue; }
        seen.add(rec.id);
        db[t].push(rec);
      }
      if (dup) warnings.push(`${SCHEMA[t].sheet}: ignored ${dup} duplicate row${dup > 1 ? 's' : ''} (same id).`);
    });
    return { db: db as DB, warnings };
  }

  private head(t: TableName): string[] { return this.heads.get(t) ?? headers(t); }

  /** 1-based sheet row numbers for each id (row 1 is the header). */
  private async rowsOf(t: TableName, ids: string[]): Promise<Map<string, number[]>> {
    const idCol = colLetter(this.head(t).indexOf('id') + 1 || 1);
    const r = await call<{ values?: unknown[][] }>(this.auth, `${this.api}/${this.id}/values/${encodeURIComponent(`${q(SCHEMA[t].sheet)}!${idCol}:${idCol}`)}?valueRenderOption=UNFORMATTED_VALUE`);
    const out = new Map<string, number[]>();
    (r.values ?? []).forEach((v, i) => {
      const id = String(v?.[0] ?? '');
      if (i > 0 && ids.includes(id)) out.set(id, [...(out.get(id) ?? []), i + 1]);
    });
    return out;
  }

  private aligned<T extends TableName>(t: T, rec: Tables[T]): (string | number | boolean)[] {
    const want = headers(t), vals = toRow(t, rec), head = this.head(t);
    return head.map((h) => { const i = want.indexOf(h); return i >= 0 ? vals[i] : ''; });
  }

  async upsert<T extends TableName>(t: T, rec: Tables[T]): Promise<void> {
    if (!this.heads.size) await this.ensureSchema();
    const rows = (await this.rowsOf(t, [rec.id])).get(rec.id);
    const values = [this.aligned(t, rec)];
    if (rows?.length) {
      const n = rows[0];
      const range = `${q(SCHEMA[t].sheet)}!A${n}:${colLetter(this.head(t).length)}${n}`;
      await call(this.auth, `${this.api}/${this.id}/values/${encodeURIComponent(range)}?valueInputOption=RAW`, { method: 'PUT', body: JSON.stringify({ values }) });
    } else {
      const range = `${q(SCHEMA[t].sheet)}!A1`;
      await call(this.auth, `${this.api}/${this.id}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { method: 'POST', body: JSON.stringify({ values }) });
    }
  }

  async upsertMany<T extends TableName>(t: T, recs: Tables[T][]): Promise<void> {
    if (!recs.length) return;
    if (!this.heads.size) await this.ensureSchema();
    const found = await this.rowsOf(t, recs.map((r) => r.id));
    const fresh = recs.filter((r) => !found.get(r.id)?.length);
    for (const r of recs) if (found.get(r.id)?.length) await this.upsert(t, r);
    if (!fresh.length) return;
    const range = `${q(SCHEMA[t].sheet)}!A1`;
    await call(this.auth, `${this.api}/${this.id}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { method: 'POST', body: JSON.stringify({ values: fresh.map((r) => this.aligned(t, r)) }) });
  }

  async remove(items: { table: TableName; ids: string[] }[]): Promise<void> {
    if (!this.heads.size) await this.ensureSchema();
    if (!this.sheetIds.size) await this.loadMeta();
    const requests: { deleteDimension: { range: { sheetId: number; dimension: 'ROWS'; startIndex: number; endIndex: number } } }[] = [];
    for (const { table, ids } of items) {
      if (!ids.length) continue;
      const sheetId = this.sheetIds.get(SCHEMA[table].sheet);
      if (sheetId == null) continue;
      const found = await this.rowsOf(table, ids);
      const rows = [...found.values()].flat().sort((a, b) => b - a); // bottom-up keeps indexes valid
      rows.forEach((n) => requests.push({ deleteDimension: { range: { sheetId, dimension: 'ROWS', startIndex: n - 1, endIndex: n } } }));
    }
    if (!requests.length) return;
    await call(this.auth, `${this.api}/${this.id}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests }) });
  }
}
