import type { TableName, TrashItem, View } from '../types';
import { SCHEMA } from '../storage/schema';

/** Deleted things stay in the Recycle bin this long, then they are removed for good. */
export const TRASH_DAYS = 7;
const DAY = 86_400_000;
/** Google Sheets allows 50,000 characters per cell — long records (note pages) are split into parts. */
export const PART_SIZE = 40_000;

/** Tables whose rows never go to the bin. */
export const NO_TRASH: TableName[] = ['settings', 'trash'];

export const TABLE_LABEL: Record<TableName, [one: string, many: string]> = {
  settings: ['setting', 'settings'], plannedExpenses: ['planned expense', 'planned expenses'], goals: ['goal', 'goals'],
  goalItems: ['goal budget line', 'goal budget lines'], milestones: ['milestone', 'milestones'], deposits: ['deposit', 'deposits'],
  timeLog: ['time entry', 'time entries'], tasks: ['task', 'tasks'], wallets: ['account', 'accounts'], txns: ['transaction', 'transactions'],
  categories: ['category', 'categories'], budgets: ['budget', 'budgets'], budgetLines: ['budget line', 'budget lines'],
  reminders: ['reminder', 'reminders'], jobs: ['job application', 'job applications'], skills: ['skill', 'skills'], topics: ['topic', 'topics'],
  subtopics: ['subtopic', 'subtopics'], content: ['content idea', 'content ideas'], decisions: ['decision', 'decisions'],
  counters: ['counter', 'counters'], notebooks: ['notebook', 'notebooks'], noteSections: ['section', 'sections'], notePages: ['page', 'pages'],
  trash: ['item', 'items'],
};

/** Where a restored record lives in the app. */
export const TABLE_VIEW: Partial<Record<TableName, View>> = {
  plannedExpenses: 'plan', goals: 'goals', goalItems: 'goals', milestones: 'goals', deposits: 'goals', timeLog: 'goals', tasks: 'tasks',
  wallets: 'accounts', txns: 'money', categories: 'categories', budgets: 'budget', budgetLines: 'budget', reminders: 'reminders', jobs: 'jobs',
  skills: 'skills', topics: 'skills', subtopics: 'skills', content: 'content', decisions: 'review', counters: 'review',
  notebooks: 'notes', noteSections: 'notes', notePages: 'notes',
};

/** A short human name for a record, e.g. "Laptop" or "Bazar · ৳1,500". */
export function labelOf(table: TableName, rec: Record<string, unknown>): string {
  const s = (k: string) => String(rec[k] ?? '').trim();
  if (table === 'txns') return [s('category') || (rec.kind === 'move' ? 'Transfer' : ''), s('desc'), rec.amount ? `৳${Number(rec.amount).toLocaleString('en-IN')}` : ''].filter(Boolean).join(' · ');
  if (table === 'jobs') return [s('title'), s('company')].filter(Boolean).join(' at ');
  if (table === 'budgetLines') return [s('label'), s('amount') && `৳${s('amount')}`].filter(Boolean).join(' · ');
  if (table === 'deposits' || table === 'timeLog') return [s('date'), s('amount') || s('hours')].filter(Boolean).join(' · ');
  return s('name') || s('title') || s('label') || s('text') || 'Untitled';
}

/** The record split into ≤ PART_SIZE pieces for the sheet. */
export const splitData = (json: string): string[] => {
  const out: string[] = [];
  for (let i = 0; i < json.length; i += PART_SIZE) out.push(json.slice(i, i + PART_SIZE));
  return out.length ? out : [''];
};

export interface TrashRecord { table: TableName; recordId: string; top: boolean; label: string; rec: Record<string, unknown> | null }
export interface TrashBatch { batch: string; deletedAt: string; items: TrashRecord[]; rowIds: string[] }

/** Bin rows → one entry per delete action, newest first; split records are joined back together. */
export function groupTrash(rows: TrashItem[]): TrashBatch[] {
  const byBatch = new Map<string, TrashItem[]>();
  rows.forEach((r) => byBatch.set(r.batch, [...(byBatch.get(r.batch) ?? []), r]));
  const out: TrashBatch[] = [];
  byBatch.forEach((list, batch) => {
    const byRec = new Map<string, TrashItem[]>();
    list.forEach((r) => { const k = `${r.table}:${r.recordId}`; byRec.set(k, [...(byRec.get(k) ?? []), r]); });
    const items: TrashRecord[] = [];
    byRec.forEach((parts) => {
      parts.sort((a, b) => a.part - b.part);
      const p0 = parts[0];
      let rec: Record<string, unknown> | null = null;
      try { rec = JSON.parse(parts.map((x) => x.data).join('')); } catch { rec = null; }
      if (p0.table in SCHEMA) items.push({ table: p0.table as TableName, recordId: p0.recordId, top: parts.some((x) => x.top), label: p0.label, rec });
    });
    out.push({ batch, deletedAt: list.reduce((m, r) => (r.deletedAt > m ? r.deletedAt : m), ''), items, rowIds: list.map((r) => r.id) });
  });
  return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
}

export const expiresAt = (deletedAt: string): number => (Date.parse(deletedAt) || 0) + TRASH_DAYS * DAY;
export const daysLeft = (deletedAt: string): number => Math.max(0, Math.ceil((expiresAt(deletedAt) - Date.now()) / DAY));
export const isExpired = (deletedAt: string): boolean => !!deletedAt && Date.now() >= expiresAt(deletedAt);

/** For each table, the tables it hangs under (from the cascade rules), so a restore can bring the parent back too. */
export const PARENTS: Partial<Record<TableName, { table: TableName; key: string }[]>> = (() => {
  const m: Partial<Record<TableName, { table: TableName; key: string }[]>> = {};
  (Object.keys(SCHEMA) as TableName[]).forEach((parent) => {
    for (const c of SCHEMA[parent].cascade ?? []) m[c.table] = [...(m[c.table] ?? []), { table: parent, key: c.key }];
  });
  return m;
})();
