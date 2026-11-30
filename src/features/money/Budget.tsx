import { useEffect, useRef, useState } from 'react';
import { useData } from '../../storage/DataContext';
import { go } from '../../router';
import type { BudgetLine } from '../../types';
import { tk, tkS, uid } from '../../lib/format';
import { parseAmount, parseBudgetLines, parseCopiedItems } from '../../lib/parse';
import { newGoal } from '../goals/Goals';
import { Bar, Card, ConfirmButton, Empty, Icon, IconButton, PageHeader } from '../../components/ui';

/** Amount a line adds to the total: 0 for headings, ticked (done) lines and text that can't be read. */
const valueOf = (l: BudgetLine) => { if (l.heading || l.done || l.skip) return 0; const v = parseAmount(l.amount); return Number.isFinite(v) ? v : 0; };

type Place = 'place' | 'end' | 'hide';

/** Dropdown that lists every budget (name, item count, total). Search shows up once the list gets long. */
function BudgetPicker({ items, value, onPick, onNew, label = 'Budget' }: { items: { id: string; name: string; total: string; n: number }[]; value: string; onPick: (id: string) => void; onNew?: () => void; label?: string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  useEffect(() => {
    if (!open) { setQ(''); return; }
    box.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }); // show the open budget in the list
  }, [open]);
  const finePointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches; // no keyboard pop-up on phones
  const cur = items.find((i) => i.id === value);
  const shown = items.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()));
  const pick = (id: string) => { onPick(id); setOpen(false); };
  return (
    <div ref={box} className="relative w-full max-w-[520px]">
      <button type="button" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="flex min-h-12 w-full items-center gap-3 rounded-2xl border border-line bg-card px-4 text-left shadow-sm hover:border-pri-line">
        <span className="min-w-0 flex-1"><span className="block text-[12px] text-mute">{label} · {items.length} in total</span><span className="block truncate font-semibold">{cur?.name ?? 'Choose a budget'}</span></span>
        {cur && <span className="num shrink-0 text-pri-ink">{cur.total}</span>}
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={`shrink-0 text-mute transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {open && (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-40 flex max-h-[min(420px,52vh)] md:max-h-[min(440px,70vh)] flex-col overflow-hidden rounded-2xl border border-line bg-card shadow-pop">
          {items.length > 6 && (
            <div className="border-b border-line-soft p-2"><input className="input !min-h-10" autoFocus={finePointer} placeholder="Search budgets" aria-label="Search budgets" value={q} onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && shown[0]) pick(shown[0].id); }} /></div>
          )}
          <ul role="listbox" aria-label="Budgets" className="flex-1 overflow-y-auto p-1.5">
            {shown.map((i) => (
              <li key={i.id} role="option" aria-selected={i.id === value}>
                <button type="button" onClick={() => pick(i.id)} className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 py-2 text-left ${i.id === value ? 'bg-pri-soft text-pri-ink' : 'hover:bg-line-soft'}`}>
                  <span className="grid w-4 shrink-0 place-items-center">{i.id === value && <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>}</span>
                  <span className="min-w-0 flex-1"><span className="block wrap-any font-medium">{i.name}</span><span className="block text-[12px] text-mute">{i.n} item{i.n === 1 ? '' : 's'}</span></span>
                  <span className="num shrink-0 text-[14px]">{i.total}</span>
                </button>
              </li>
            ))}
            {!shown.length && <li className="px-3 py-4 text-center text-[14px] text-mute">No budget matches “{q}”</li>}
          </ul>
          {onNew && <button type="button" onClick={() => { setOpen(false); onNew(); }} className="border-t border-line-soft px-4 py-3 text-left text-[15px] font-medium text-pri-ink hover:bg-line-soft">+ New budget</button>}
        </div>
      )}
    </div>
  );
}

/** One small "View" button per section: where done / paused lines show — in place, at the end, or hidden.
 *  Only changes what you see; the saved order never changes. */
function ViewMenu({ doneN, pausedN, done, paused, onChange, className = '' }: { doneN: number; pausedN: number; done: Place; paused: Place; onChange: (k: 'done' | 'paused', p: Place) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('pointerdown', h); document.removeEventListener('keydown', k); };
  }, [open]);
  const changed = (doneN > 0 && done !== 'place') || (pausedN > 0 && paused !== 'place');
  const Row = ({ k, label, n, value, tone }: { k: 'done' | 'paused'; label: string; n: number; value: Place; tone: string }) => (
    <div className="flex flex-col gap-1.5">
      <span className="flex items-center gap-1.5 text-[12px] font-medium text-mute"><span className={`size-2 rounded-full ${tone}`} />{label} · {n}</span>
      <span className="grid grid-cols-3 gap-0.5 rounded-[10px] bg-line-soft p-0.5" role="radiogroup" aria-label={`${label} items`}>
        {([['place', 'In place'], ['end', 'At the end'], ['hide', 'Hide']] as const).map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onChange(k, v)}
            className={`h-8 rounded-lg px-2 text-[12px] font-medium whitespace-nowrap transition-colors ${value === v ? 'bg-card text-pri-ink shadow-[var(--shadow-card)]' : 'text-mute hover:text-ink'}`}>{l}</button>
        ))}
      </span>
    </div>
  );
  return (
    <span ref={box} className={`relative shrink-0 ${className}`}>
      <button type="button" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((o) => !o)} title="Show done / paused items in place, at the end, or hide them"
        className={`flex h-9 items-center gap-1.5 rounded-[10px] border px-2.5 text-[13px] font-medium transition-colors ${open || changed ? 'border-pri-line bg-pri-soft text-pri-ink' : 'border-line bg-card text-mute hover:text-ink'}`}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>
        View{changed && <span className="size-1.5 rounded-full bg-pri" />}
      </button>
      {open && (
        <div role="dialog" aria-label="Show items" className="absolute right-0 top-[calc(100%+6px)] z-40 flex w-[264px] flex-col gap-3 rounded-xl border border-line bg-card p-3 shadow-pop max-md:left-0 max-md:right-auto">
          {doneN > 0 && <Row k="done" label="Done" n={doneN} value={done} tone="bg-mint" />}
          {pausedN > 0 && <Row k="paused" label="Paused" n={pausedN} value={paused} tone="bg-rose" />}
          <span className="text-[11.5px] leading-snug text-faint">Only changes what you see — your saved order stays the same.</span>
        </div>
      )}
    </span>
  );
}

/** Lines grouped under the heading above them. Lines before the first heading form a group without a title. */
function groupsOf(lines: BudgetLine[]) {
  const out: { head: BudgetLine | null; items: BudgetLine[] }[] = [];
  for (const l of lines) {
    if (l.heading) out.push({ head: l, items: [] });
    else { if (!out.length) out.push({ head: null, items: [] }); out[out.length - 1].items.push(l); }
  }
  return out;
}

/** No budgets yet → a simple start screen. Kept as its own component so the editor below always runs the same hooks. */
export default function Budget() {
  const { db, create } = useData();
  if (db.budgets.length) return <BudgetEditor />;
  const start = () => { const id = uid(); create('budgets', { id, name: 'New budget', order: 0 }); create('budgetLines', { id: uid(), budgetId: id, label: '', amount: '', order: 0, done: false, heading: false, skip: false }); };
  return (
    <div className="flex flex-col gap-[18px]">
      <PageHeader eyebrow="Money" title="Budget Calculator" />
      <Card><div className="empty flex flex-col items-center gap-3">Write items on the left, amounts on the right — the total adds itself up.<button className="btn btn-primary" onClick={start}>Start a budget</button></div></Card>
    </div>
  );
}

function BudgetEditor() {
  const { db, create, update, remove, notify, setSetting } = useData();
  const budgets = db.budgets.slice().sort((a, b) => a.order - b.order);
  // the open budget is remembered on this device, so coming back to the page opens the same one
  const [selId, setSelIdRaw] = useState(() => { try { return localStorage.getItem('lifenest.budget.sel') || ''; } catch { return ''; } });
  const setSelId = (id: string) => { setSelIdRaw(id); try { localStorage.setItem('lifenest.budget.sel', id); } catch { /* private mode */ } };
  const [paste, setPaste] = useState('');
  const [copyBox, setCopyBox] = useState<string | null>(null); // the "+ Add copied items" paste box (null = closed)
  // Per-section view of done lines: hide them, or show them at the end. Only changes what you see — the saved order stays.
  // old saved form was { hide, last } (done items only) — still understood
  type DoneView = { hide?: boolean; last?: boolean; done?: Place; paused?: Place };
  // Saved in the Google Sheet (Settings → budgetView), so it stays after a refresh, on every device and browser.
  // Older versions kept it in this browser only — that copy is still read as a fallback.
  const savedView = db.settings.find((x) => x.id === 'budgetView')?.value;
  const doneView: Record<string, DoneView> = (() => {
    try { if (savedView) return JSON.parse(savedView); } catch { /* bad cell → ignore */ }
    try { return JSON.parse(localStorage.getItem('lifenest.budget.doneView') || '{}'); } catch { return {}; }
  })();
  const setView = (id: string, v: DoneView) => {
    const heads = new Set([...db.budgetLines.filter((l) => l.heading).map((l) => l.id), ...db.budgets.map((b) => `top:${b.id}`)]);
    const next = Object.fromEntries(Object.entries({ ...doneView, [id]: v }).filter(([k]) => heads.has(k))); // forget deleted sections
    setSetting('budgetView', JSON.stringify(next), false);
  };
  // ---- drag & drop: grab the ⋮⋮ handle and drop the row anywhere (also onto a section title) ----
  const [drag, setDrag] = useState<{ id: string; dy: number; drop: number; lineY: number } | null>(null);
  const dragRef = useRef<{ id: string; startY: number; drop: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  // ---- multi-select: Ctrl+click (Windows) / ⌘+click (Mac) toggles a line, Shift+click selects a run, or use "Select" on phones ----
  const [picked, setPicked] = useState<string[]>([]);
  const [selectMode, setSelectMode] = useState(false);
  const anchorRef = useRef<string | null>(null);
  const dragMoved = useRef(false);
  useEffect(() => { setPicked([]); setSelectMode(false); }, [selId]); // switching budget clears the selection
  useEffect(() => {
    if (!picked.length && !selectMode) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { setPicked([]); setSelectMode(false); } };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [picked.length, selectMode]);
  const sel = budgets.find((b) => b.id === selId) ?? budgets[0];
  const linesOf = (id: string) => db.budgetLines.filter((l) => l.budgetId === id).sort((a, b) => a.order - b.order);
  /** Headings and lines ticked as done are not counted. */
  const totalOf = (id: string) => linesOf(id).reduce((a, l) => a + valueOf(l), 0);

  const newBudget = (name = '') => { const id = uid(); create('budgets', { id, name: name.trim() || 'New budget', order: (budgets.at(-1)?.order ?? -1) + 1 }); create('budgetLines', { id: uid(), budgetId: id, label: '', amount: '', order: 0, done: false, heading: false, skip: false }); setSelId(id); };
  /** New budget made from another one: same sections, items and (optionally) amounts. Ticks and pauses can start fresh. */
  const copyBudget = (fromId: string, name: string, keepAmounts: boolean, keepMarks: boolean) => {
    const src = linesOf(fromId);
    const id = uid();
    create('budgets', { id, name: name.trim() || 'New budget', order: (budgets.at(-1)?.order ?? -1) + 1 });
    const copied = src.map((l, i) => ({ ...l, id: uid(), budgetId: id, order: i, amount: keepAmounts || l.heading ? l.amount : '', done: keepMarks ? l.done : false, skip: keepMarks ? l.skip : false }));
    create('budgetLines', copied.length ? copied : [{ id: uid(), budgetId: id, label: '', amount: '', order: 0, done: false, heading: false, skip: false }], `Budget copied · ${src.filter((l) => !l.heading).length} items`);
    setSelId(id);
  };
  const [nb, setNb] = useState<null | { from: string; name: string; amounts: boolean; marks: boolean }>(null);
  const pickerItems = budgets.map((b) => ({ id: b.id, name: b.name || 'Untitled', total: tkS(totalOf(b.id)), n: linesOf(b.id).filter((l) => !l.heading).length }));
  const copyName = (n: string) => `${(n || 'Untitled').replace(/ \(copy\)$/, '')} (copy)`;
  const openNew = (from = '') => {
    if (!budgets.length) return newBudget();
    const src = budgets.find((b) => b.id === from);
    setNb({ from, name: src ? copyName(src.name) : '', amounts: true, marks: false });
  };
  const submitNew = () => {
    if (!nb) return;
    if (nb.from) copyBudget(nb.from, nb.name, nb.amounts, nb.marks);
    else newBudget(nb.name);
    setNb(null);
  };

  if (!sel) return null; // can't happen: Budget only renders this when there is a budget

  const lines = linesOf(sel.id), total = totalOf(sel.id);
  const items = lines.filter((l) => !l.heading);
  const groups = groupsOf(lines);
  const hasHeadings = lines.some((l) => l.heading);
  const bad = items.filter((l) => l.amount.trim() && !Number.isFinite(parseAmount(l.amount))).length;
  const open = items.filter((l) => !l.done && !l.skip);
  const skipped = items.filter((l) => l.skip && !l.done);
  const skipSum = skipped.reduce((a, l) => { const v = parseAmount(l.amount); return a + (Number.isFinite(v) ? v : 0); }, 0);
  const done = items.filter((l) => l.done);
  const doneSum = done.reduce((a, l) => { const v = parseAmount(l.amount); return a + (Number.isFinite(v) ? v : 0); }, 0);
  const counted = open.filter((l) => { const v = parseAmount(l.amount); return Number.isFinite(v) && v > 0; });
  const minus = open.filter((l) => { const v = parseAmount(l.amount); return Number.isFinite(v) && v < 0; });
  const added = counted.reduce((a, l) => a + parseAmount(l.amount), 0);
  const taken = minus.reduce((a, l) => a - parseAmount(l.amount), 0);
  /** Flip a line between add (+) and subtract (−) by adding or removing the leading minus. */
  const flip = (id: string, amount: string) => {
    const a = amount.trim();
    update('budgetLines', id, { amount: a.startsWith('-') ? a.slice(1).trim() : `-${a.replace(/^\+/, '')}` });
  };
  const nextOrder = (lines.at(-1)?.order ?? -1) + 1;
  const blank = (order: number, heading = false): BudgetLine => ({ id: uid(), budgetId: sel.id, label: '', amount: '', order, done: false, heading, skip: false });

  /** Add a line at the end of a section (right before the next heading). */
  const addLineIn = (head: BudgetLine) => {
    const g = groups.find((x) => x.head?.id === head.id);
    const after = g?.items.at(-1) ?? head;
    const next = lines.find((l) => l.order > after.order);
    create('budgetLines', blank(next ? (after.order + next.order) / 2 : after.order + 1));
  };
  /** Move a section title one place up / down — the lines below a title belong to it. */
  const move = (l: BudgetLine, dir: -1 | 1) => {
    const i = lines.findIndex((x) => x.id === l.id), j = i + dir;
    if (j < 0 || j >= lines.length) return;
    const other = lines[j];
    update('budgetLines', l.id, { order: other.order });
    update('budgetLines', other.id, { order: l.order === other.order ? l.order - dir : l.order });
  };

  /** Where would the row land? Index in `lines` before which it goes (lines.length = at the end). */
  const dropAt = (y: number, dragId: string) => {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])];
    const dragging = lines.find((l) => l.id === dragId);
    if (dragging?.heading) { // a whole section moves, so it can only land between sections
      // (lines without a section always stay at the top, so a section can't go above them)
      for (const el of rows) {
        if (el.dataset.heading !== '1' || el.dataset.row === dragId) continue;
        const r = el.getBoundingClientRect();
        if (y < r.top + r.height / 2) return lines.findIndex((l) => l.id === el.dataset.row);
      }
      return lines.length;
    }
    const moving = new Set(picked.includes(dragId) ? picked : [dragId]);
    for (const el of rows) {
      const id = el.dataset.row!, i = lines.findIndex((l) => l.id === id);
      if (id === dragId || moving.has(id)) continue;
      const r = el.getBoundingClientRect();
      // dropping onto a section title puts the line at the top of that section
      if (el.dataset.heading === '1' && !dragging?.heading && y >= r.top && y <= r.bottom) return i + 1;
      if (y < r.top + r.height / 2) return i;
    }
    return lines.length;
  };
  const lineYFor = (drop: number, dragId: string) => {
    const box = listRef.current?.getBoundingClientRect();
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-row]') ?? [])].filter((el) => el.dataset.row !== dragId);
    const target = lines[drop] && rows.find((el) => el.dataset.row === lines[drop].id);
    if (!box) return 0;
    if (target) return target.getBoundingClientRect().top - box.top - 3;
    const last = rows.at(-1);
    return last ? last.getBoundingClientRect().bottom - box.top + 2 : 0;
  };
  const startDrag = (e: React.PointerEvent, l: BudgetLine) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return; // that's a selection click, not a drag
    e.preventDefault();
    dragMoved.current = false;
    const i = lines.findIndex((x) => x.id === l.id);
    dragRef.current = { id: l.id, startY: e.clientY, drop: i };
    setDrag({ id: l.id, dy: 0, drop: i, lineY: lineYFor(i, l.id) });
  };
  useEffect(() => {
    if (!drag) return;
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current; if (!d) return;
      const drop = dropAt(e.clientY, d.id);
      d.drop = drop;
      if (Math.abs(e.clientY - d.startY) > 3) dragMoved.current = true;
      setDrag({ id: d.id, dy: e.clientY - d.startY, drop, lineY: lineYFor(drop, d.id) });
      if (e.clientY < 70) window.scrollBy(0, -12); else if (e.clientY > window.innerHeight - 70) window.scrollBy(0, 12); // scroll while dragging near the edge
    };
    const onUp = () => {
      const d = dragRef.current; dragRef.current = null; setDrag(null);
      if (!d) return;
      const cur = lines.find((x) => x.id === d.id);
      if (!cur) return;
      // a section title takes its lines with it; a selected line takes all the selected lines with it
      const sel = new Set(picked);
      const block = cur.heading ? [cur, ...(groups.find((g) => g.head?.id === cur.id)?.items ?? [])]
        : sel.has(cur.id) && sel.size > 1 ? lines.filter((x) => sel.has(x.id) && !x.heading) : [cur];
      const inBlock = new Set(block.map((x) => x.id));
      const rest = lines.filter((x) => !inBlock.has(x.id));
      const at = lines.slice(0, d.drop).filter((x) => !inBlock.has(x.id)).length;
      const next = [...rest.slice(0, at), ...block, ...rest.slice(at)];
      if (next.every((x, i) => x.id === lines[i].id)) return; // didn't move
      if (block.length > 1) setPicked([]);
      if (block.length === 1) {
        const p0 = next[at - 1], n0 = next[at + 1];
        update('budgetLines', cur.id, { order: p0 && n0 ? (p0.order + n0.order) / 2 : p0 ? p0.order + 1 : n0 ? n0.order - 1 : 0 });
      } else next.forEach((x, i) => { if (x.order !== i) update('budgetLines', x.id, { order: i }); });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
    window.addEventListener('pointercancel', onUp, { once: true });
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onUp); };
  }, [drag?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const handle = (l: BudgetLine, extra = '') => (
    <button type="button" data-grip aria-label={`Drag to move ${l.label || (l.heading ? 'section' : 'line')}`} title="Drag to move (selected lines move together)"
      onPointerDown={(e) => startDrag(e, l)} className={`grid h-9 w-5 shrink-0 cursor-grab touch-none place-items-center rounded-md text-faint hover:bg-line-soft hover:text-mute active:cursor-grabbing ${extra}`}>
      <Icon name="grip" size={16} />
    </button>
  );
  const dragStyle = (id: string): React.CSSProperties | undefined => (drag?.id === id ? { transform: `translateY(${drag.dy}px)`, position: 'relative', zIndex: 20 } : undefined);

  /** Click handling on a line: with Ctrl/⌘/Shift (or in Select mode) it selects instead of editing. */
  const rowMouseDown = (e: React.MouseEvent) => { if (e.ctrlKey || e.metaKey || e.shiftKey || selectMode) { if (!(e.target as HTMLElement).closest('[data-grip]')) e.preventDefault(); } };
  // ---- sweep select: press on a line and drag up/down over other lines (like selecting text) to select them all ----
  const sweepRef = useRef<{ start: string; base: string[]; active: boolean } | null>(null);
  const justSwept = useRef(false);
  const rowPointerDown = (e: React.PointerEvent, l: BudgetLine) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.shiftKey || drag) return;
    if ((e.target as HTMLElement).closest('[data-grip],button,select,input[type=checkbox]')) return;
    sweepRef.current = { start: l.id, base: e.ctrlKey || e.metaKey ? picked : [], active: false };
  };
  useEffect(() => {
    const rowOrder = () => [...(listRef.current?.querySelectorAll<HTMLElement>('li[data-row]') ?? [])].map((el) => el.dataset.row!);
    const onMove = (e: PointerEvent) => {
      const sw = sweepRef.current;
      if (!sw || !(e.buttons & 1)) { sweepRef.current = null; return; }
      const el = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('li[data-row]');
      const over = el && listRef.current?.contains(el) ? el.dataset.row! : null;
      if (!over || (!sw.active && over === sw.start)) return;
      if (!sw.active) { sw.active = true; (document.activeElement as HTMLElement | null)?.blur?.(); document.body.style.userSelect = 'none'; }
      window.getSelection()?.removeAllRanges();
      const order = rowOrder(), a = order.indexOf(sw.start), b = order.indexOf(over);
      if (a < 0 || b < 0) return;
      const [lo, hi] = a < b ? [a, b] : [b, a];
      anchorRef.current = sw.start;
      setPicked([...new Set([...sw.base, ...order.slice(lo, hi + 1)])]);
      // keep scrolling when the pointer reaches the top / bottom edge of the window
      if (e.clientY < 60) window.scrollBy(0, -18); else if (e.clientY > window.innerHeight - 60) window.scrollBy(0, 18);
    };
    const onUp = () => {
      const sw = sweepRef.current; sweepRef.current = null;
      if (sw?.active) { document.body.style.userSelect = ''; justSwept.current = true; setTimeout(() => { justSwept.current = false; }, 0); }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); document.body.style.userSelect = ''; };
  }, []);

  const rowClick = (e: React.MouseEvent, l: BudgetLine) => {
    if (justSwept.current) { e.preventDefault(); e.stopPropagation(); return; }
    const multi = e.ctrlKey || e.metaKey, run = e.shiftKey;
    if ((e.target as HTMLElement).closest('[data-grip]') && dragMoved.current) return; // end of a drag, not a click
    if (!multi && !run && !selectMode) { if (picked.length && !(e.target as HTMLElement).closest('[data-grip]')) setPicked([]); return; }
    e.preventDefault(); e.stopPropagation();
    if (run && anchorRef.current) {
      const order = [...(listRef.current?.querySelectorAll<HTMLElement>('li[data-row]') ?? [])].map((el) => el.dataset.row!);
      const a = order.indexOf(anchorRef.current), b = order.indexOf(l.id);
      if (a >= 0 && b >= 0) { const [lo, hi] = a < b ? [a, b] : [b, a]; setPicked((p) => [...new Set([...p, ...order.slice(lo, hi + 1)])]); return; }
    }
    anchorRef.current = l.id;
    setPicked((p) => (p.includes(l.id) ? p.filter((x) => x !== l.id) : [...p, l.id]));
  };
  const pickedLines = lines.filter((l) => picked.includes(l.id) && !l.heading);
  const bulk = (patch: Partial<BudgetLine>, msg: string) => { pickedLines.forEach((l) => update('budgetLines', l.id, patch)); notify(msg); };
  /** Move the selected lines to the end of a section ('' = the lines at the top without a section). */
  const moveSelectedTo = (headId: string) => {
    const inBlock = new Set(pickedLines.map((l) => l.id));
    const rest = lines.filter((x) => !inBlock.has(x.id));
    let at: number;
    if (!headId) { const firstHead = rest.findIndex((x) => x.heading); at = firstHead < 0 ? rest.length : firstHead; }
    else { const h = rest.findIndex((x) => x.id === headId); let j = h + 1; while (j < rest.length && !rest[j].heading) j++; at = j; }
    const next = [...rest.slice(0, at), ...pickedLines, ...rest.slice(at)];
    next.forEach((x, i) => { if (x.order !== i) update('budgetLines', x.id, { order: i }); });
    const name = headId ? lines.find((x) => x.id === headId)?.label || 'section' : 'the top';
    notify(`Moved ${pickedLines.length} item${pickedLines.length === 1 ? '' : 's'} to ${name}`);
    setPicked([]);
  };
  const [confirmDel, setConfirmDel] = useState(false);
  useEffect(() => { setConfirmDel(false); }, [picked.length]);

  const addPaste = () => {
    const rows = parseBudgetLines(paste);
    if (!rows.length) return;
    lines.filter((l) => !l.heading && !l.label.trim() && !l.amount.trim()).forEach((l) => remove('budgetLines', l.id, undefined, { bin: false }));
    create('budgetLines', rows.map((r, i) => ({ ...blank(nextOrder + i, !!r.heading), label: r.label, amount: r.amount })), `Added ${rows.length} line${rows.length === 1 ? '' : 's'}`);
    setPaste('');
  };
  /** "+ Add copied items": paste a list copied from anywhere — every line becomes an item (in the same order, amount empty)
   *  in a new "Copied items" section at the bottom, and the paste box goes away. */
  const addCopied = (text: string) => {
    const names = parseCopiedItems(text);
    if (!names.length) return false;
    lines.filter((l) => !l.heading && !l.label.trim() && !l.amount.trim()).forEach((l) => remove('budgetLines', l.id, undefined, { bin: false }));
    create('budgetLines', [{ ...blank(nextOrder, true), label: 'Copied items' }, ...names.map((n, i) => ({ ...blank(nextOrder + 1 + i), label: n }))], `Added ${names.length} copied item${names.length === 1 ? '' : 's'}`);
    setCopyBox(null);
    return true;
  };
  /** Pasting several lines into one Item box spreads them over new lines right below it. */
  const pasteIntoItem = (e: React.ClipboardEvent<HTMLInputElement>, l: BudgetLine) => {
    const names = parseCopiedItems(e.clipboardData.getData('text/plain'));
    if (names.length < 2) return;
    e.preventDefault();
    const next = lines.find((x) => x.order > l.order);
    const step = next ? (next.order - l.order) / (names.length + 1) : 1;
    if (!l.label.trim()) update('budgetLines', l.id, { label: names[0] });
    const rest = l.label.trim() ? names : names.slice(1);
    create('budgetLines', rest.map((n, i) => ({ ...blank(l.order + step * (i + 1)), label: n })), `Added ${rest.length} item${rest.length === 1 ? '' : 's'}`);
  };
  const toGoal = () => {
    const g = newGoal({ name: sel.name || 'New goal' });
    create('goals', g);
    create('goalItems', [...counted, ...minus].map((l, order) => ({ id: uid(), goalId: g.id, label: l.label || 'Item', amount: Math.round(parseAmount(l.amount)), order })), 'Savings goal created');
    go('goal', g.id);
  };

  const lineRow = (l: BudgetLine) => {
    const isPicked = picked.includes(l.id);
    const v = parseAmount(l.amount), raw = l.amount.trim(), ok = Number.isFinite(v), neg = raw.startsWith('-');
    return (
      <li key={l.id} data-row={l.id} style={dragStyle(l.id)} onMouseDownCapture={rowMouseDown} onPointerDown={(e) => rowPointerDown(e, l)} onClickCapture={(e) => rowClick(e, l)}
        className={`row-item !items-start !gap-2 !py-1.5 ${l.done ? 'opacity-60' : ''} ${l.skip && !l.done && !isPicked ? '-mx-1.5 rounded-xl !border-b-transparent bg-paused-bg px-1.5' : ''} ${isPicked ? '-mx-1.5 rounded-xl !border-b-transparent bg-pri-soft px-1.5 ring-2 ring-pri-line-strong' : ''} ${selectMode ? 'cursor-pointer' : ''} ${drag && drag.id !== l.id && isPicked && picked.includes(drag.id) ? 'opacity-30' : ''} ${drag?.id === l.id ? 'rounded-xl bg-card shadow-pop ring-1 ring-pri-line' : ''}`}>
        {drag?.id === l.id && isPicked && picked.length > 1 && <span className="absolute -top-2 right-2 z-10 rounded-full bg-pri px-2 py-0.5 text-[11px] font-semibold text-white shadow-pop">{picked.length} items</span>}
        {handle(l, 'mt-1 -ml-1 -mr-1')}
        {/* done = already spent: kept for reference, not counted */}
        <input type="checkbox" className={`checkbox mt-[11px] ${l.skip ? 'opacity-50' : ''}`} checked={!!l.done} onChange={() => update('budgetLines', l.id, { done: !l.done, skip: false }, { toast: l.done ? 'Back in the total' : 'Marked done — not counted any more' })}
          aria-label={l.done ? 'Done — untick to count it again' : 'Mark as done (already spent)'} title={l.done ? 'Done — not counted. Untick to count it again' : 'Mark as done (already spent)'} />
        {/* not now = keep it on the list but leave it out of the total (not done either) */}
        <button type="button" aria-pressed={!!l.skip} onClick={() => update('budgetLines', l.id, { skip: !l.skip, done: false }, { toast: l.skip ? 'Back in the total' : 'Not now — kept on the list, not counted' })}
          aria-label={l.skip ? 'Not needed now — tap to count it again' : 'Not needed now (keep it, don’t count it)'} title={l.skip ? 'Not now — not counted. Tap to count it again' : 'Not needed now — keep it on the list but don’t count it'}
          className={`mt-1 grid h-9 w-7 shrink-0 place-items-center rounded-lg transition-colors ${l.skip ? 'bg-paused-btn text-rose-ink' : 'text-faint hover:bg-line-soft hover:text-mute'}`}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M9 6.5v11M15 6.5v11" /></svg>
        </button>
        <button type="button" onClick={() => flip(l.id, l.amount)} aria-label={neg ? 'Subtracting — tap to add instead' : 'Adding — tap to subtract instead'} title={neg ? 'Subtract (tap to add)' : 'Add (tap to subtract)'}
          className={`mt-1 grid size-9 shrink-0 place-items-center rounded-[10px] text-[20px] font-semibold leading-none ${neg ? 'bg-rose-soft text-rose-ink' : 'bg-mint-soft text-mint-ink'} ${l.skip ? 'opacity-50' : ''}`}>{neg ? '−' : '+'}</button>
        <input className={`input flex-[1.4_1_0] ${l.done ? 'text-mute line-through decoration-2' : l.skip ? 'italic !border-paused-line !bg-transparent text-rose-ink/80' : ''}`} aria-label="Item" readOnly={selectMode} value={l.label} placeholder="e.g. Laptop" onPaste={(e) => pasteIntoItem(e, l)} onChange={(e) => update('budgetLines', l.id, { label: e.target.value }, { debounce: true })} />
        <div className="flex min-w-0 flex-[1_1_0] flex-col gap-0.5">
          <input className={`input num text-right ${l.done ? 'text-mute line-through decoration-2' : l.skip ? '!border-paused-line !bg-transparent text-rose-ink/80' : neg && ok ? 'text-rose-ink' : ''}`} aria-label="Amount" readOnly={selectMode} inputMode="decimal" value={l.amount} placeholder="৳ amount" aria-invalid={!!raw && !ok} onChange={(e) => update('budgetLines', l.id, { amount: e.target.value }, { debounce: true })} />
          {l.done ? <span className="text-right text-[12px] text-mint-ink">done<span className="max-md:hidden"> · not counted</span></span> : l.skip ? <span className="text-right text-[12px] font-medium text-rose-ink">paused<span className="max-md:hidden"> · not counted</span></span> : raw && <span className={`num text-right text-[12px] ${ok ? 'text-mute' : 'text-rose-ink'}`}>{!ok ? 'can’t read this' : /^-?[\d,]+$/.test(raw) ? '' : `= ${tk(v)}`}</span>}
        </div>
        <IconButton icon="x" label="Remove line" className="mt-1" onClick={() => remove('budgetLines', l.id, undefined, { bin: !!(l.label.trim() || l.amount.trim()) })} />
      </li>
    );
  };

  return (
    <div className="flex flex-col gap-[18px]">
      <PageHeader eyebrow="Money" title="Budget Calculator" actions={<button className="btn btn-ghost" aria-expanded={!!nb} onClick={() => (nb ? setNb(null) : openNew())}>+ New budget</button>} />
      {nb && (
        <Card className="flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2"><h2 className="h2">New budget</h2><IconButton icon="x" label="Close" onClick={() => setNb(null)} /></div>
          <div className="flex flex-col gap-2">
            <span className="lbl">Start from</span>
            <div className="seg" role="radiogroup" aria-label="Start from">
              <button type="button" className="chip" role="radio" aria-checked={!nb.from} aria-pressed={!nb.from} onClick={() => setNb({ ...nb, from: '', name: nb.name.endsWith('(copy)') ? '' : nb.name })}>Blank</button>
              <button type="button" className="chip" role="radio" aria-checked={!!nb.from} aria-pressed={!!nb.from} onClick={() => { if (nb.from) return; const b = budgets.find((x) => x.id === selId) ?? budgets[0]; setNb({ ...nb, from: b.id, name: nb.name ? nb.name : copyName(b.name) }); }}>Copy another budget</button>
            </div>
            {nb.from && (
              <BudgetPicker label="Copy from" items={pickerItems} value={nb.from}
                onPick={(id) => { const b = budgets.find((x) => x.id === id); setNb({ ...nb, from: id, name: !nb.name || nb.name.endsWith('(copy)') ? copyName(b?.name ?? '') : nb.name }); }} />
            )}
          </div>
          <label className="flex flex-col gap-1.5"><span className="lbl">Name</span>
            <input className="input" autoFocus placeholder="e.g. January bazar" value={nb.name} onChange={(e) => setNb({ ...nb, name: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') submitNew(); if (e.key === 'Escape') setNb(null); }} />
          </label>
          {nb.from && (
            <div className="flex flex-col gap-2">
              <label className="flex cursor-pointer items-center gap-3"><input type="checkbox" className="checkbox" checked={nb.amounts} onChange={(e) => setNb({ ...nb, amounts: e.target.checked })} /><span>Keep the amounts <span className="text-[13px] text-mute">— off copies only the item names</span></span></label>
              <label className="flex cursor-pointer items-center gap-3"><input type="checkbox" className="checkbox" checked={nb.marks} onChange={(e) => setNb({ ...nb, marks: e.target.checked })} /><span>Keep ✓ done and ⏸ paused marks <span className="text-[13px] text-mute">— off starts every item fresh</span></span></label>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button className="btn btn-primary" onClick={submitNew}>{nb.from ? 'Create copy' : 'Create budget'}</button>
            <button className="btn btn-quiet" onClick={() => setNb(null)}>Cancel</button>
          </div>
        </Card>
      )}
      <BudgetPicker items={pickerItems} value={sel.id} onPick={setSelId} onNew={() => openNew()} />

      <div className="flex flex-wrap items-start gap-5">
        <Card className="flex min-w-0 flex-[999_1_480px] flex-col gap-3">
          <div className="flex items-center gap-2">
            <input aria-label="Budget name" className="input input-ghost min-w-0 flex-1 !pl-0 font-display !text-[22px] font-semibold" value={sel.name} placeholder="Budget name" onChange={(e) => update('budgets', sel.id, { name: e.target.value }, { debounce: true })} />
            {(() => {
              // View menu for the lines that are not inside a section (the ones at the top)
              const top = groups[0] && !groups[0].head ? groups[0].items : [];
              const dN = top.filter((l) => l.done).length, pN = top.filter((l) => l.skip && !l.done).length;
              if (!dN && !pN) return null;
              const dv = doneView[`top:${sel.id}`] || {};
              const vd: Place = dv.done ?? 'place', vp: Place = dv.paused ?? 'place';
              return <ViewMenu doneN={dN} pausedN={pN} done={vd} paused={vp} onChange={(k, p) => setView(`top:${sel.id}`, { done: vd, paused: vp, [k]: p })} />;
            })()}
          </div>
          <div className="flex gap-2 text-[13px] text-mute"><span className="w-[88px] shrink-0" aria-hidden="true" /><span className="w-9 shrink-0 text-center">±</span><span className="flex-[1.4_1_0]">Item</span><span className="flex-[1_1_0] pr-11 text-right">Amount (৳)</span></div>

          <div ref={listRef} className={`relative flex flex-col gap-2.5 ${drag ? 'select-none' : ''}`}>
            {drag && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 z-30 h-[3px] rounded-full bg-pri" style={{ top: drag.lineY }} />}
            {groups.map((g, gi) => {
              const sub = g.items.reduce((a, l) => a + valueOf(l), 0);
              const n = g.items.filter((l) => valueOf(l) !== 0).length;
              const hi = g.head ? lines.findIndex((x) => x.id === g.head!.id) : -1;
              const vKey = g.head?.id ?? `top:${sel.id}`; // lines without a section use the budget's own setting
              const dv = doneView[vKey] || {};
              const vDone: Place = dv.done ?? (dv.hide ? 'hide' : dv.last ? 'end' : 'place');
              const vPaused: Place = dv.paused ?? 'place';
              const doneN = g.items.filter((l) => l.done).length;
              const pausedN = g.items.filter((l) => l.skip && !l.done).length;
              const kind = (l: BudgetLine) => (l.done ? vDone : l.skip ? vPaused : 'place');
              // order: normal lines (and those left "in place"), then paused at the end, then done at the end — hidden ones left out
              const shown = [
                ...g.items.filter((l) => kind(l) === 'place'),
                ...g.items.filter((l) => !l.done && l.skip && vPaused === 'end'),
                ...g.items.filter((l) => l.done && vDone === 'end'),
              ];
              const hiddenDone = vDone === 'hide' ? doneN : 0, hiddenPaused = vPaused === 'hide' ? pausedN : 0;
              const setPlace = (k: 'done' | 'paused', p: Place) => setView(vKey, { done: vDone, paused: vPaused, [k]: p });
              return (
                <section key={g.head?.id ?? `top${gi}`} style={g.head ? dragStyle(g.head.id) : undefined}
                  className={`${g.head ? 'rounded-xl border border-line-soft bg-bg/50 px-2.5 pb-1 pt-1.5' : ''} ${g.head && drag?.id === g.head.id ? 'shadow-pop ring-1 ring-pri-line' : ''} ${g.head && drag && drag.id !== g.head.id && !lines.find((x) => x.id === drag.id)?.heading && lines[drag.drop - 1]?.id === g.head.id ? 'ring-2 ring-pri-line-strong' : ''}`}>
                  {g.head && (
                    <div data-row={g.head.id} data-heading="1" className="flex flex-wrap items-center gap-1.5 border-b border-line-soft pb-1.5">
                      {/* on phones the title takes its own line; the controls wrap below it */}
                      <span className="flex min-w-0 flex-1 items-center gap-1.5 max-md:basis-full">
                        {handle(g.head, '-ml-1')}
                        <input className="input input-ghost min-w-0 flex-1 !pl-1 font-display !text-[17px] font-semibold" aria-label="Section title" value={g.head.label} placeholder="Section title, e.g. Chicken"
                          onChange={(e) => update('budgetLines', g.head!.id, { label: e.target.value }, { debounce: true })} />
                      </span>
                      {(doneN > 0 || pausedN > 0) && (
                        <ViewMenu doneN={doneN} pausedN={pausedN} done={vDone} paused={vPaused} onChange={setPlace} className="max-md:mr-auto" />
                      )}
                      <span className={`shrink-0 pl-1 text-right leading-tight ${doneN > 0 || pausedN > 0 ? '' : 'max-md:ml-auto'}`}>
                        <span className={`num block text-[16px] font-medium ${sub < 0 ? 'text-rose-ink' : 'text-pri-ink'}`}>{tk(sub)}</span>
                        <span className="block text-[12px] text-mute">{n} {n === 1 ? 'item' : 'items'}</span>
                      </span>
                      <span className="flex shrink-0 items-center">
                        <IconButton icon="up" label="Move section title up" onClick={() => move(g.head!, -1)} className={hi <= 0 ? 'invisible' : ''} />
                        <IconButton icon="down" label="Move section title down" onClick={() => move(g.head!, 1)} className={hi >= lines.length - 1 ? 'invisible' : ''} />
                        <IconButton icon="x" label="Remove section title (keeps its lines)" onClick={() => remove('budgetLines', g.head!.id, 'Title removed — lines kept')} />
                      </span>
                    </div>
                  )}
                  <ul>{shown.map(lineRow)}</ul>
                  {(hiddenDone > 0 || hiddenPaused > 0) && (
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 px-1 py-1 text-[13px]">
                      {hiddenDone > 0 && <button className="flex items-center gap-1.5 rounded-lg py-0.5 text-mint-ink hover:underline" onClick={() => setPlace('done', 'place')}>
                        <span className="grid size-[18px] place-items-center rounded-[5px] bg-mint text-[11px] text-white">✓</span>{hiddenDone} done hidden · show</button>}
                      {hiddenPaused > 0 && <button className="flex items-center gap-1.5 rounded-lg py-0.5 text-rose-ink hover:underline" onClick={() => setPlace('paused', 'place')}>
                        <span className="grid size-[18px] place-items-center rounded-[5px] bg-paused-btn text-[11px] font-bold">II</span>{hiddenPaused} paused hidden · show</button>}
                    </div>
                  )}
                  {g.head && <button className="btn btn-sm btn-quiet mb-1 !pl-1" onClick={() => addLineIn(g.head!)}><Icon name="plus" size={15} />Add line to {g.head.label.trim() || 'this section'}</button>}
                </section>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-2">
            <button className="btn btn-sm btn-ghost" onClick={() => create('budgetLines', blank(nextOrder))}>+ Add line</button>
            <button className="btn btn-sm btn-ghost" onClick={() => create('budgetLines', blank(nextOrder, true))} title="Group the lines below it under a title — each group shows its own subtotal">+ Add section title</button>
            <button className={`btn btn-sm ${selectMode ? 'btn-primary' : 'btn-ghost'}`} aria-pressed={selectMode} onClick={() => { setSelectMode((m) => !m); if (selectMode) setPicked([]); }} title="Tap lines to select several (on a computer you can also Ctrl/⌘+click)">{selectMode ? 'Done selecting' : 'Select'}</button>
            <button className="btn btn-sm btn-ghost" aria-expanded={copyBox !== null} onClick={() => setCopyBox((b) => (b === null ? '' : null))} title="Paste a list copied from anywhere — each line becomes an item">+ Add copied items</button>
          </div>
          {lines.length > 1 && !picked.length && <p className="-mt-1 text-[12px] text-faint max-md:hidden">Tip: Ctrl+click (⌘+click on Mac) to select several lines, Shift+click for a run, or drag across lines.</p>}
          {copyBox !== null && (
            <div className="flex flex-col gap-2 rounded-xl border border-dashed border-pri-line-strong bg-pri-tint p-3">
              <textarea className="input min-h-[96px]" autoFocus aria-label="Paste copied items" value={copyBox} placeholder={'Paste your list here — each line becomes an item\ne.g.\nRoom spray\nFace wash\nTissue'}
                onChange={(e) => setCopyBox(e.target.value)}
                onPaste={(e) => { const t = e.clipboardData.getData('text/plain'); if (t.trim() && addCopied(t)) e.preventDefault(); }}
                onKeyDown={(e) => { if (e.key === 'Escape') setCopyBox(null); }} />
              <div className="flex flex-wrap items-center gap-2">
                <button className="btn btn-sm btn-primary" disabled={!copyBox.trim()} onClick={() => addCopied(copyBox)}>Add items</button>
                <button className="btn btn-sm btn-quiet" onClick={() => setCopyBox(null)}>Cancel</button>
                <span className="text-[12px] text-mute">Pasting adds them right away · bullets like •, ✓, ² are removed · amounts stay empty</span>
              </div>
            </div>
          )}
          {pickedLines.length > 0 && (
            <div className="sticky bottom-[calc(84px+env(safe-area-inset-bottom))] z-30 -mx-1 flex flex-wrap items-center gap-1.5 rounded-2xl border border-pri-line bg-card p-2 shadow-pop md:bottom-4" role="toolbar" aria-label="Selected lines">
              <span className="px-1.5 text-[13px] font-semibold text-pri-ink">{pickedLines.length} selected</span>
              <button className="btn btn-sm btn-soft" onClick={() => bulk({ done: true, skip: false }, `${pickedLines.length} marked done`)}>✓ Done</button>
              <button className="btn btn-sm bg-paused-btn text-rose-ink hover:opacity-90" onClick={() => bulk({ skip: true, done: false }, `${pickedLines.length} paused`)}>II Pause</button>
              <button className="btn btn-sm btn-ghost" onClick={() => bulk({ skip: false, done: false }, `${pickedLines.length} back in the total`)} title="Remove done / paused">Normal</button>
              <select className="input !min-h-9 !w-auto py-1 text-[14px]" aria-label="Move selected to section" value="" onChange={(e) => e.target.value && moveSelectedTo(e.target.value === '__top' ? '' : e.target.value)}>
                <option value="">Move to…</option>
                {lines.some((x) => x.heading) && <option value="__top">Top (no section)</option>}
                {lines.filter((x) => x.heading).map((h) => <option key={h.id} value={h.id}>{h.label || 'Untitled section'}</option>)}
              </select>
              <button className="btn btn-sm btn-quiet btn-danger" onClick={() => { if (!confirmDel) return setConfirmDel(true); pickedLines.forEach((l) => remove('budgetLines', l.id, `${pickedLines.length} line${pickedLines.length === 1 ? '' : 's'} deleted`)); setPicked([]); }}>{confirmDel ? 'Tap again to delete' : 'Delete'}</button>
              <span className="ml-auto flex items-center gap-1" title="Drag any selected ⋮⋮ to move them together">
                <IconButton icon="x" label="Clear selection" onClick={() => { setPicked([]); setSelectMode(false); }} />
              </span>
            </div>
          )}
          <div className="flex items-end justify-between border-t border-line pt-3.5">
            <div><div className="lbl">Total</div><div className="text-[13px] text-mute">{counted.length} added{minus.length ? ` · ${minus.length} subtracted` : ''}{done.length ? ` · ${done.length} done` : ''}{skipped.length ? ` · ${skipped.length} paused` : ''}{bad ? ` · ${bad} not understood` : ''}</div>
              {done.length > 0 && <div className="num mt-1 text-[13px] text-mint-ink">✓ Done (not counted): {tk(doneSum)}</div>}
              {skipped.length > 0 && <div className="num mt-1 text-[13px] text-rose-ink">⏸ Paused (not counted): {tk(skipSum)}</div>}
              {minus.length > 0 && <div className="num mt-1 text-[13px] text-mute"><span className="text-mint-ink">+{tk(added)}</span> <span className="text-rose-ink">−{tk(taken)}</span></div>}</div>
            <div className="text-right"><div className={`num text-[30px] ${total < 0 ? 'text-rose-ink' : 'text-pri-ink'}`}>{tk(total)}</div>{Math.abs(total) >= 1e5 && <div className="text-[13px] text-mute">≈ {tkS(total)}</div>}
              {(done.length > 0 || skipped.length > 0) && (
                <div className="mt-1 text-[12.5px] leading-snug text-rose-ink/75" title="The whole budget, if the done and paused lines were counted too">
                  <div>Full budget <span className="num">{tk(total + doneSum + skipSum)}</span></div>
                  <div className="text-[12px]">−<span className="num">{tk(doneSum + skipSum)}</span> {done.length && skipped.length ? 'done & paused' : done.length ? 'done' : 'paused'}</div>
                </div>
              )}</div>
          </div>
        </Card>

        <aside className="flex min-w-0 flex-[1_1_300px] flex-col gap-[18px]">
          <Card className="flex flex-col gap-3">
            <h2 className="h2">Paste a list</h2>
            <textarea className="input" aria-label="Paste lines" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder={'# Fish\nrui: 700\nchingri: 200\n# Chicken\n2 farm: 1300'} />
            <button className="btn btn-soft" onClick={addPaste}>Add these lines</button>
            <p className="text-[13px] text-mute">One item per line. Start a line with # (e.g. “# Chicken”) to make a section title. Understands 120k, 1.5L, 2cr, 1,20,000, 50k+5k, 50k-5k and বাংলা digits. Put a minus in front (-5k) to subtract.</p>
          </Card>
          <Card className="flex flex-col gap-3">
            <h2 className="h2">Split</h2>
            {hasHeadings && total > 0 && (
              <div className="flex flex-col gap-2.5 border-b border-line-soft pb-3">
                <span className="text-[13px] font-medium text-mute">By section</span>
                {groups.map((g, gi) => ({ g, gi, v: g.items.reduce((a, l) => a + valueOf(l), 0) })).filter((x) => x.v !== 0).sort((a, b) => b.v - a.v).map(({ g, gi, v }) => (
                  <div key={g.head?.id ?? `top${gi}`} className="flex flex-col gap-1.5">
                    <div className="flex justify-between gap-2 text-[14px]"><span className="wrap-any font-medium">{g.head ? g.head.label || 'Untitled section' : 'No section'}</span><span className="num text-mute">{tk(v)} · {Math.round((v / total) * 100)}%</span></div>
                    <Bar thin pct={(v / total) * 100} color="var(--color-mint)" />
                  </div>
                ))}
              </div>
            )}
            {counted.length ? counted.map((l) => ({ l, v: parseAmount(l.amount) })).sort((a, b) => b.v - a.v).map(({ l, v }) => (
              <div key={l.id} className="flex flex-col gap-1.5"><div className="flex justify-between gap-2 text-[14px]"><span className="wrap-any">{l.label || 'Unnamed'}</span><span className="num text-mute">{Math.round((v / added) * 100)}%</span></div><Bar thin pct={(v / added) * 100} /></div>
            )) : <Empty>Add amounts to see the split.</Empty>}
            {minus.length > 0 && (
              <div className="flex flex-col gap-1.5 rounded-xl bg-rose-soft/60 px-3 py-2.5">
                <span className="text-[13px] font-medium text-rose-ink">Subtracted</span>
                {minus.map((l) => <div key={l.id} className="flex justify-between gap-2 text-[14px]"><span className="wrap-any">{l.label || 'Unnamed'}</span><span className="num text-rose-ink">{tk(parseAmount(l.amount))}</span></div>)}
              </div>
            )}
            <div className="h-px bg-line-soft" />
            <button className="btn btn-soft" onClick={toGoal} disabled={!counted.length}>Turn into a savings goal</button>
            <button className="btn btn-ghost" onClick={() => { openNew(sel.id); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Make a copy of this budget</button>
            <ConfirmButton onConfirm={() => { remove('budgets', sel.id, 'Budget deleted'); setSelId(''); }}>Delete this budget</ConfirmButton>
          </Card>
        </aside>
      </div>
    </div>
  );
}
