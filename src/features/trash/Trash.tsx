import { useMemo, useState } from 'react';
import { useData } from '../../storage/DataContext';
import { go } from '../../router';
import { Card, ConfirmButton, Empty, Icon, PageHeader } from '../../components/ui';
import { TABLE_LABEL, TRASH_DAYS, daysLeft, groupTrash, type TrashBatch } from '../../lib/trash';
import type { TableName } from '../../types';

const ICON: Partial<Record<TableName, string>> = {
  budgets: 'calc', budgetLines: 'calc', txns: 'wallet', wallets: 'wallet', categories: 'tag', plannedExpenses: 'wallet',
  goals: 'target', goalItems: 'target', milestones: 'target', deposits: 'target', timeLog: 'target', tasks: 'check',
  reminders: 'bell', jobs: 'briefcase', skills: 'briefcase', topics: 'briefcase', subtopics: 'briefcase',
  content: 'play', decisions: 'chart', counters: 'chart', notebooks: 'book', noteSections: 'book', notePages: 'book',
};

const cap = (w: string) => w[0].toUpperCase() + w.slice(1);
const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
};

/** What a bin entry holds: its main item(s) and a count of what came with them. */
function describe(b: TrashBatch) {
  let tops = b.items.filter((x) => x.top);
  // an account deleted with its transactions: the account is the main item, the transactions came with it
  const tables = [...new Set(tops.map((x) => x.table))];
  if (tables.length > 1) { const few = tables.sort((x, y) => tops.filter((t) => t.table === x).length - tops.filter((t) => t.table === y).length)[0]; tops = tops.filter((x) => x.table === few); }
  const main = tops.length ? tops : b.items.slice(0, 1);
  const kind = main[0]?.table;
  const title = main.length === 1 ? main[0].label || 'Untitled' : `${main.length} ${TABLE_LABEL[kind][1]}`;
  const counts = new Map<TableName, number>();
  b.items.filter((x) => !main.includes(x)).forEach((x) => counts.set(x.table, (counts.get(x.table) ?? 0) + 1));
  const extra = [...counts].map(([t, n]) => `${n} ${TABLE_LABEL[t][n === 1 ? 0 : 1]}`).join(', ');
  return { kind, title, extra, names: main.length > 1 ? main.map((x) => x.label || 'Untitled') : [] };
}

/** Recycle bin: deleted things wait here for 7 days. Restore puts them back where they were. */
export default function Trash() {
  const { db, restoreTrash, purgeTrash, notify } = useData();
  const batches = useMemo(() => groupTrash(db.trash), [db.trash]);
  const [q, setQ] = useState('');
  const list = batches.map((b) => ({ b, d: describe(b) })).filter(({ b, d }) => {
    const s = q.trim().toLowerCase();
    return !s || d.title.toLowerCase().includes(s) || b.items.some((x) => x.label.toLowerCase().includes(s));
  });

  const restore = (b: TrashBatch, title: string) => {
    const r = restoreTrash(b.batch);
    notify(`Restored “${title}”`, 'ok', r.view ? { label: 'Open', run: () => go(r.view!) } : undefined);
  };

  return (
    <div className="mx-auto flex w-full max-w-[820px] flex-col gap-4">
      <PageHeader eyebrow="Safety net" title="Recycle bin"
        actions={batches.length > 0 && <ConfirmButton confirmText="Tap again — deletes everything for good" onConfirm={() => { purgeTrash(batches.map((b) => b.batch)); notify('Recycle bin emptied'); }}>Empty bin</ConfirmButton>} />
      <p className="soft flex items-start gap-2.5 bg-pri-soft/60 text-[15px]">
        <Icon name="history" size={20} className="mt-0.5 shrink-0 text-pri-ink" />
        <span>Anything you delete waits here for {TRASH_DAYS} days, then it’s removed for good. <b className="font-semibold">Restore</b> puts it back exactly where it was — with everything that was inside it.</span>
      </p>
      {batches.length > 5 && <input className="input" placeholder="Search the bin" aria-label="Search the bin" value={q} onChange={(e) => setQ(e.target.value)} />}
      <Card className="!p-0">
        {list.length ? (
          <ul>
            {list.map(({ b, d }) => {
              const left = daysLeft(b.deletedAt);
              return (
                <li key={b.batch} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line-soft px-4 py-3 last:border-b-0 max-md:px-3.5">
                  <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-line-soft text-mute"><Icon name={ICON[d.kind] ?? 'trash'} size={20} /></span>
                  <div className="min-w-0 flex-1">
                    <div className="wrap-any font-medium">{d.title}</div>
                    <div className="text-[13px] text-mute">
                      {cap(TABLE_LABEL[d.kind][d.names.length ? 1 : 0])}{d.extra && ` · with ${d.extra}`} · deleted {ago(b.deletedAt)}
                    </div>
                    {d.names.length > 0 && <div className="mt-0.5 line-clamp-2 text-[13px] text-faint">{d.names.join(', ')}</div>}
                    <div className={`mt-0.5 text-[12px] ${left <= 1 ? 'text-rose-ink' : 'text-faint'}`}>{left <= 0 ? 'Removed on next load' : left === 1 ? 'Deleted for good tomorrow' : `Deleted for good in ${left} days`}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 max-md:w-full max-md:justify-end">
                    <button className="btn btn-sm btn-soft" onClick={() => restore(b, d.title)}><Icon name="refresh" size={16} />Restore</button>
                    <ConfirmButton confirmText="Tap again — can’t be undone" onConfirm={() => { purgeTrash([b.batch]); notify('Deleted for good'); }}>Delete forever</ConfirmButton>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : <Empty>{batches.length ? `Nothing in the bin matches “${q}”.` : 'The bin is empty. Things you delete will show up here.'}</Empty>}
      </Card>
    </div>
  );
}
