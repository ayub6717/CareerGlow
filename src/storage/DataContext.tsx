import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { DB, TableName, Tables, TrashItem, View } from '../types';
import { SCHEMA, emptyDB } from './schema';
import { NO_TRASH, PARENTS, TABLE_LABEL, TABLE_VIEW, groupTrash, isExpired, labelOf, splitData } from '../lib/trash';
import type { StorageService } from './storage';
import { readSnapshot, writeSnapshot } from '../lib/cache';

type Op = { kind: 'upsert'; table: TableName; id: string } | { kind: 'upsertMany'; table: TableName; ids: string[] } | { kind: 'remove'; items: { table: TableName; ids: string[] }[] };
export type SaveState = 'idle' | 'saving' | 'saved' | 'error';
export interface ToastAction { label: string; run: () => void }
export interface Toast { id: number; text: string; tone: 'ok' | 'error'; action?: ToastAction }

interface Ctx {
  db: DB;
  storage: StorageService;
  loadState: 'loading' | 'ready' | 'error';
  /** True while the saved copy is on screen and fresh data is being fetched from the sheet. */
  syncing: boolean;
  loadError: string;
  warnings: string[];
  save: { state: SaveState; error: string; pending: number };
  retrySave: () => void;
  reload: () => Promise<void>;
  create: <T extends TableName>(table: T, recs: Tables[T] | Tables[T][], toast?: string) => void;
  update: <T extends TableName>(table: T, id: string, patch: Partial<Tables[T]>, opts?: { debounce?: boolean; toast?: string }) => void;
  /** Moves the record (and its children) to the Recycle bin. Deleting from the bin itself is permanent. */
  remove: (table: TableName, id: string, toast?: string, opts?: { bin?: boolean }) => void;
  /** Puts a deleted batch back exactly where it was (and its parent, if that was deleted too). */
  restoreTrash: (batch: string) => { view?: View; count: number };
  /** Deletes bin entries for good. */
  purgeTrash: (batches: string[]) => void;
  setSetting: (key: string, value: string | number, debounce?: boolean) => void;
  toasts: Toast[];
  notify: (text: string, tone?: 'ok' | 'error', action?: ToastAction) => void;
}

const DataContext = createContext<Ctx | null>(null);
const DEBOUNCE_MS = 700;

export function DataProvider({ storage, children }: { storage: StorageService; children: ReactNode }) {
  const [db, setDb] = useState<DB>(emptyDB);
  const dbRef = useRef<DB>(db);
  const [loadState, setLoadState] = useState<Ctx['loadState']>('loading');
  const [loadError, setLoadError] = useState('');
  const [warnings, setWarnings] = useState<string[]>([]);
  const [save, setSave] = useState<Ctx['save']>({ state: 'idle', error: '', pending: 0 });
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [syncing, setSyncing] = useState(false);
  const readyRef = useRef(false);
  const cacheKey = storage.kind === 'google' ? `sheet:${(storage as unknown as { id: string }).id}` : null;

  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  const failed = useRef<Op[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const lastLoad = useRef(0);
  /** Bumped on every local change, so a refresh that was fetched before the change is never applied over it. */
  const edits = useRef(0);

  const commit = (next: DB) => { dbRef.current = next; setDb(next); };

  const notify = useCallback((text: string, tone: 'ok' | 'error' = 'ok', action?: ToastAction) => {
    const id = Date.now() + Math.random();
    const wrapped = action && { ...action, run: () => { setToasts((t) => t.filter((x) => x.id !== id)); action.run(); } };
    setToasts((t) => [...t.slice(-2), { id, text, tone, action: wrapped }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'error' || action ? 6500 : 2600);
  }, []);

  const refreshSave = useCallback((err?: string) => {
    const p = pending.current + timers.current.size;
    setSave((s) => ({
      pending: p,
      error: err ?? (failed.current.length ? s.error : ''),
      state: failed.current.length ? 'error' : p > 0 ? 'saving' : s.state === 'idle' ? 'idle' : 'saved',
    }));
  }, []);

  const run = useCallback((op: Op, toast?: string) => {
    pending.current++;
    refreshSave();
    queue.current = queue.current.then(async () => {
      try {
        if (op.kind === 'upsert') {
          const rec = (dbRef.current[op.table] as { id: string }[]).find((r) => r.id === op.id);
          if (rec) await storage.upsert(op.table, rec as never); // read latest at run time → coalesces fast edits
        } else if (op.kind === 'upsertMany') {
          const recs = (dbRef.current[op.table] as { id: string }[]).filter((r) => op.ids.includes(r.id));
          await storage.upsertMany(op.table, recs as never[]);
        } else {
          await storage.remove(op.items);
        }
        if (toast) notify(toast);
        pending.current--;
        setSave((s) => ({ ...s, state: 'saved' }));
        refreshSave();
      } catch (e) {
        pending.current--;
        failed.current.push(op);
        const msg = e instanceof Error ? e.message : 'Could not save.';
        notify(`Not saved: ${msg}`, 'error');
        refreshSave(msg);
      }
    });
  }, [storage, notify, refreshSave]);

  const schedule = useCallback((table: TableName, id: string, debounce: boolean, toast?: string) => {
    const key = `${table}:${id}`;
    const old = timers.current.get(key);
    if (old) clearTimeout(old);
    if (!debounce) { timers.current.delete(key); run({ kind: 'upsert', table, id }, toast); return; }
    timers.current.set(key, setTimeout(() => { timers.current.delete(key); run({ kind: 'upsert', table, id }, toast); }, DEBOUNCE_MS));
    refreshSave();
  }, [run, refreshSave]);

  const flushTimers = useCallback(() => {
    for (const [key, t] of timers.current) {
      clearTimeout(t);
      timers.current.delete(key);
      const [table, id] = key.split(':') as [TableName, string];
      run({ kind: 'upsert', table, id });
    }
  }, [run]);

  /** Permanently removes rows (no Recycle bin). */
  const hardRemove = useCallback((items: { table: TableName; ids: string[] }[], toast?: string) => {
    const list = items.filter((x) => x.ids.length);
    if (!list.length) return;
    edits.current++;
    const next = { ...dbRef.current } as Record<TableName, { id: string }[]>;
    list.forEach(({ table, ids }) => {
      const set = new Set(ids);
      next[table] = next[table].filter((r) => !set.has(r.id));
      ids.forEach((i) => { const k = `${table}:${i}`; const tm = timers.current.get(k); if (tm) { clearTimeout(tm); timers.current.delete(k); } });
    });
    commit(next as DB);
    run({ kind: 'remove', items: list }, toast);
  }, [run]);

  const load = useCallback(async (silent = false): Promise<boolean> => {
    if (!silent) {
      // save everything typed so far before reading the sheet again — otherwise the reload would bring back old values
      flushTimers();
      await queue.current;
      // Refresh button: keep the page on screen (with a "Syncing" note) instead of a blank loading screen
      if (readyRef.current) setSyncing(true); else setLoadState('loading');
    }
    const seq = edits.current;
    try {
      const r = await storage.loadAll();
      // Background refresh (tab focus): if you edited anything while it was loading, or a save is still on its way,
      // keep what's on screen — applying the older sheet copy is what made freshly typed values vanish.
      if (silent && (edits.current !== seq || pending.current > 0 || timers.current.size > 0 || failed.current.length > 0)) return false;
      commit(r.db);
      setWarnings(r.warnings);
      setLoadState('ready'); readyRef.current = true;
      setLoadError('');
      if (!silent) setSyncing(false);
      lastLoad.current = Date.now();
      // Recycle bin: anything deleted more than 7 days ago goes for good
      const old = r.db.trash.filter((t) => isExpired(t.deletedAt)).map((t) => t.id);
      if (old.length) hardRemove([{ table: 'trash', ids: old }]);
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not load your data.';
      if (silent) notify(`Couldn't refresh: ${msg}`, 'error');
      else if (readyRef.current) { setSyncing(false); notify(`Couldn't refresh: ${msg}`, 'error'); }
      else { setLoadError(msg); setLoadState('error'); }
      return false;
    }
  }, [storage, notify, flushTimers, hardRemove]);

  // Open instantly from the copy saved in this browser, then fetch fresh data from the sheet in the background.
  useEffect(() => {
    let alive = true;
    void (async () => {
      const snap = cacheKey ? await readSnapshot(cacheKey) : null;
      if (!alive) return;
      if (!snap) { await load(); return; }
      commit({ ...emptyDB(), ...snap.db }); // tables added since the copy was saved start empty
      setLoadState('ready'); readyRef.current = true; lastLoad.current = Date.now();
      setSyncing(true);
      // if you start editing before the fresh data arrives, wait until your edits are saved and fetch again
      for (let i = 0; i < 4 && alive; i++) {
        const seq = edits.current;
        if (await load(true)) break;
        if (edits.current === seq && failed.current.length === 0 && pending.current === 0 && timers.current.size === 0) break; // a real error (already shown)
        await new Promise((r) => setTimeout(r, 1500));
        await queue.current;
      }
      if (alive) setSyncing(false);
    })();
    return () => { alive = false; };
  }, [load, cacheKey]);

  // Keep the saved copy up to date (a moment after changes settle).
  useEffect(() => {
    if (!cacheKey || loadState !== 'ready') return;
    const t = setTimeout(() => { void writeSnapshot(cacheKey, dbRef.current); }, 1200);
    return () => clearTimeout(t);
  }, [db, loadState, cacheKey]);

  // Keep the UI in sync with edits made directly in the spreadsheet (on tab focus, if nothing is unsaved).
  useEffect(() => {
    if (storage.kind !== 'google') return;
    const onFocus = () => {
      if (document.visibilityState === 'hidden') { flushTimers(); return; }
      const busy = pending.current > 0 || timers.current.size > 0 || failed.current.length > 0;
      if (!busy && Date.now() - lastLoad.current > 30_000) void load(true);
    };
    document.addEventListener('visibilitychange', onFocus);
    window.addEventListener('focus', onFocus);
    return () => { document.removeEventListener('visibilitychange', onFocus); window.removeEventListener('focus', onFocus); };
  }, [storage.kind, load, flushTimers]);

  // Warn before closing the tab with unsaved changes.
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (pending.current + timers.current.size + failed.current.length > 0) { flushTimers(); e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [flushTimers]);

  const create: Ctx['create'] = useCallback((table, recs, toast) => {
    edits.current++;
    const list = (Array.isArray(recs) ? recs : [recs]) as { id: string }[];
    const cur = dbRef.current[table] as { id: string }[];
    const fresh = list.filter((r) => !cur.some((c) => c.id === r.id)); // no duplicate ids locally
    if (!fresh.length) return;
    commit({ ...dbRef.current, [table]: [...cur, ...fresh] } as DB);
    if (fresh.length > 1) run({ kind: 'upsertMany', table, ids: fresh.map((r) => r.id) }, toast); // one request for the batch
    else run({ kind: 'upsert', table, id: fresh[0].id }, toast);
  }, [run]);

  const update: Ctx['update'] = useCallback((table, id, patch, opts) => {
    edits.current++;
    const cur = dbRef.current[table] as { id: string }[];
    if (!cur.some((r) => r.id === id)) return;
    commit({ ...dbRef.current, [table]: cur.map((r) => (r.id === id ? { ...r, ...patch } : r)) } as DB);
    schedule(table, id, !!opts?.debounce, opts?.toast);
  }, [schedule]);

  /** Deletes done within a moment of each other (a bulk delete, an account with its transactions) share one bin entry and one toast. */
  const batchRef = useRef<{ id: string; at: number; tops: number; toast?: string; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const restoreRef = useRef<(batch: string) => { view?: View; count: number }>(() => ({ count: 0 }));

  const remove: Ctx['remove'] = useCallback((table, id, toast, opts) => {
    // collect cascading children (e.g. skill → topics → subtopics)
    const byTable = new Map<TableName, Set<string>>();
    const add = (t: TableName, i: string) => {
      const set = byTable.get(t) ?? new Set<string>();
      if (set.has(i)) return;
      set.add(i); byTable.set(t, set);
      for (const c of SCHEMA[t].cascade ?? []) {
        (dbRef.current[c.table] as unknown as Record<string, string>[]).filter((r) => r[c.key] === i).forEach((r) => add(c.table, r.id));
      }
    };
    add(table, id);
    const items = [...byTable].map(([t, ids]) => ({ table: t, ids: [...ids] }));
    if (NO_TRASH.includes(table) || opts?.bin === false) { hardRemove(items, toast); return; }
    const top = (dbRef.current[table] as { id: string }[]).find((r) => r.id === id);
    if (!top) return;

    // 1) copy everything into the Recycle bin first…
    const now = Date.now();
    let b = batchRef.current;
    if (!b || now - b.at > 400) b = batchRef.current = { id: `b${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, at: now, tops: 0, toast };
    b.at = now; b.tops++; if (toast) b.toast = toast;
    const deletedAt = new Date(now).toISOString();
    const rows: TrashItem[] = [];
    items.forEach(({ table: t, ids }) => {
      const recs = dbRef.current[t] as unknown as Record<string, unknown>[];
      ids.forEach((rid) => {
        const rec = recs.find((r) => r.id === rid);
        if (!rec) return;
        const label = labelOf(t, rec);
        splitData(JSON.stringify(rec)).forEach((data, part) => rows.push({ id: `${b!.id}-${t}-${rid}-${part}`, batch: b!.id, table: t, recordId: rid, top: t === table && rid === id, label, data, part, deletedAt }));
      });
    });
    edits.current++;
    commit({ ...dbRef.current, trash: [...dbRef.current.trash, ...rows] });
    if (rows.length > 1) run({ kind: 'upsertMany', table: 'trash', ids: rows.map((r) => r.id) });
    else if (rows.length) run({ kind: 'upsert', table: 'trash', id: rows[0].id });
    // 2) …then remove it from its own sheet
    hardRemove(items);

    // one toast per delete action, with Undo
    const bb = b;
    if (bb.timer) clearTimeout(bb.timer);
    bb.timer = setTimeout(() => {
      const what = bb.toast || (bb.tops === 1 ? `${TABLE_LABEL[table][0][0].toUpperCase()}${TABLE_LABEL[table][0].slice(1)} deleted` : `${bb.tops} items deleted`);
      notify(`${what} — moved to Recycle bin`, 'ok', { label: 'Undo', run: () => { restoreRef.current(bb.id); } });
    }, 120);
  }, [run, hardRemove, notify]);

  const restoreTrash: Ctx['restoreTrash'] = useCallback((batch) => {
    const all = groupTrash(dbRef.current.trash);
    const done = new Set<string>();
    let first: TableName | undefined, count = 0;
    const put = (bid: string) => {
      if (done.has(bid)) return;
      done.add(bid);
      const b = all.find((x) => x.batch === bid);
      if (!b) return;
      const inBatch = new Set(b.items.map((x) => `${x.table}:${x.recordId}`));
      // the parent (e.g. the budget of a line, the notebook of a page) was deleted separately → bring it back first
      for (const it of b.items) {
        if (!it.rec) continue;
        for (const p of PARENTS[it.table] ?? []) {
          const pid = String(it.rec[p.key] ?? '');
          if (!pid || inBatch.has(`${p.table}:${pid}`) || (dbRef.current[p.table] as { id: string }[]).some((r) => r.id === pid)) continue;
          const holder = all.find((x) => x.items.some((y) => y.table === p.table && y.recordId === pid));
          if (holder) put(holder.batch);
        }
      }
      const byTable = new Map<TableName, Record<string, unknown>[]>();
      b.items.forEach((it) => { if (it.rec) byTable.set(it.table, [...(byTable.get(it.table) ?? []), it.rec]); });
      byTable.forEach((recs, t) => create(t, recs as never));
      const topItem = b.items.find((x) => x.top) ?? b.items[0];
      if (!first && topItem) first = topItem.table;
      count += b.items.filter((x) => x.top).length || 1;
      hardRemove([{ table: 'trash', ids: b.rowIds }]);
    };
    put(batch);
    return { view: first ? TABLE_VIEW[first] : undefined, count };
  }, [create, hardRemove]);
  restoreRef.current = (batch) => { const r = restoreTrash(batch); if (r.count) notify('Restored'); return r; };

  const purgeTrash: Ctx['purgeTrash'] = useCallback((batches) => {
    const set = new Set(batches);
    hardRemove([{ table: 'trash', ids: dbRef.current.trash.filter((t) => set.has(t.batch)).map((t) => t.id) }]);
  }, [hardRemove]);

  const setSetting: Ctx['setSetting'] = useCallback((key, value, debounce = true) => {
    const v = String(value);
    if (dbRef.current.settings.some((s) => s.id === key)) update('settings', key, { value: v }, { debounce });
    else create('settings', { id: key, value: v });
  }, [create, update]);

  const retrySave = useCallback(() => {
    const ops = failed.current; failed.current = [];
    setSave((s) => ({ ...s, error: '' }));
    ops.forEach((op) => run(op));
  }, [run]);

  const value = useMemo<Ctx>(() => ({
    db, storage, loadState, syncing, loadError, warnings, save, retrySave, reload: async () => { await load(); }, create, update, remove, restoreTrash, purgeTrash, setSetting, toasts, notify,
  }), [db, storage, loadState, syncing, loadError, warnings, save, retrySave, load, create, update, remove, restoreTrash, purgeTrash, setSetting, toasts, notify]);

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData(): Ctx {
  const c = useContext(DataContext);
  if (!c) throw new Error('useData must be used inside DataProvider');
  return c;
}
