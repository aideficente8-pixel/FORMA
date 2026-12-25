import { useMemo, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus,
  Check,
  CheckSquare,
  StickyNote,
  Calendar,
  Pin,
  Trash2,
  X,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type { NoteItem, NoteTag } from './types';
import './notes.css';
import './overview-notes.css';

const TAG_SWATCHES = [
  '#ddff3e',
  '#34d399',
  '#60a5fa',
  '#a78bfa',
  '#fb7185',
  '#fbbf24',
  '#22d3ee',
  '#f97316',
];

const shortDate = (isoOrDate: string) => {
  try {
    const d = isoOrDate.length === 10 ? new Date(`${isoOrDate}T12:00:00`) : new Date(isoOrDate);
    return new Intl.DateTimeFormat('it-IT', { day: 'numeric', month: 'short' }).format(d);
  } catch {
    return '';
  }
};

type Props = {
  notes: NoteItem[];
  noteTags: NoteTag[];
  onSave: (nextNotes: NoteItem[], nextTags: NoteTag[], label: string) => void;
  month: number;
  year: number;
  period: string;
};

export default function OverviewNotesStrip({ notes, noteTags, onSave, month, year, period }: Props) {
  const [filter, setFilter] = useState<'all' | 'task' | 'note' | string>('all');
  const [page, setPage] = useState(0);

  const [editor, setEditor] = useState<{ mode: 'new' | 'edit'; item?: NoteItem } | null>(null);
  const [draftKind, setDraftKind] = useState<'note' | 'task'>('note');
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [draftDueDate, setDraftDueDate] = useState('');
  const [draftTagIds, setDraftTagIds] = useState<string[]>([]);
  const [draftPinned, setDraftPinned] = useState(false);

  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState(TAG_SWATCHES[0]);

  const todayIso = useMemo(
    () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date()),
    []
  );

  const tagMap = useMemo(() => {
    const m = new Map<string, NoteTag>();
    for (const t of noteTags) m.set(t.id, t);
    return m;
  }, [noteTags]);

  const periodKey = period === 'Anno' ? String(year) : `${year}-${String(month + 1).padStart(2, '0')}`;
  const visibleNotes = useMemo(() => notes.filter(n =>
    n.kind !== 'task' ? Boolean(n.pinned) : !n.completed || new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(n.completedAt || n.updatedAt)).startsWith(periodKey)
  ), [notes, periodKey]);

  const taskCount = useMemo(
    () => visibleNotes.filter(n => n.kind === 'task').length,
    [visibleNotes]
  );
  const noteOnlyCount = useMemo(() => visibleNotes.filter(n => n.kind !== 'task').length, [visibleNotes]);

  const filtered = useMemo(() => {
    return visibleNotes
      .filter(n => {
        if (filter === 'task') return n.kind === 'task';
        if (filter === 'note') return n.kind !== 'task';
        if (filter !== 'all') return n.tagIds.includes(filter);
        return true;
      })
      .toSorted((a, b) => {
        const aDone = a.kind === 'task' && a.completed ? 1 : 0;
        const bDone = b.kind === 'task' && b.completed ? 1 : 0;
        if (aDone !== bDone) return aDone - bDone;
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [visibleNotes, filter]);

  const pageSize = 5;
  const maxPage = Math.max(0, Math.ceil(filtered.length / pageSize) - 1);
  const safePage = Math.min(page, maxPage);
  const visible = filtered.slice(safePage * pageSize, safePage * pageSize + pageSize);

  function openNew(kind: 'note' | 'task') {
    setEditor({ mode: 'new' });
    setDraftKind(kind);
    setDraftTitle('');
    setDraftContent('');
    setDraftDueDate(kind === 'task' ? todayIso : '');
    setDraftTagIds(filter !== 'all' && filter !== 'task' && filter !== 'note' ? [filter] : []);
    setDraftPinned(kind === 'note');
    setNewTagName('');
  }

  function openEdit(item: NoteItem) {
    setEditor({ mode: 'edit', item });
    setDraftKind(item.kind === 'task' ? 'task' : 'note');
    setDraftTitle(item.title);
    setDraftContent(item.content);
    setDraftDueDate(item.dueDate || '');
    setDraftTagIds(item.tagIds.filter(id => tagMap.has(id)));
    setDraftPinned(!!item.pinned);
    setNewTagName('');
  }

  function handleToggleTask(item: NoteItem) {
    const nextCompleted = !item.completed;
    const now = new Date().toISOString();
    const nextNotes = notes.map(n =>
      n.id === item.id ? { ...n, completed: nextCompleted, completedAt: nextCompleted ? now : undefined, updatedAt: now } : n
    );
    onSave(nextNotes, noteTags, nextCompleted ? `Task completato: ${item.title}` : `Task riaperto: ${item.title}`);
  }

  function handleToggleOverview(item: NoteItem) {
    onSave(notes.map(n => n.id === item.id ? { ...n, pinned: !n.pinned, updatedAt: new Date().toISOString() } : n),
      noteTags, item.pinned ? `Nota rimossa da Overview: ${item.title}` : `Nota mostrata in Overview: ${item.title}`);
  }

  function handleDelete(item: NoteItem) {
    if (!confirm(`Eliminare "${item.title}"?`)) return;
    onSave(
      notes.filter(n => n.id !== item.id),
      noteTags,
      item.kind === 'task' ? 'Task eliminato' : 'Nota eliminata'
    );
  }

  function handleQuickCreateTag() {
    const name = newTagName.trim();
    if (!name) return;
    const existing = noteTags.find(t => t.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      if (!draftTagIds.includes(existing.id)) setDraftTagIds(prev => [...prev, existing.id]);
      setNewTagName('');
      return;
    }
    const created: NoteTag = { id: crypto.randomUUID(), name, color: newTagColor };
    onSave(notes, [...noteTags, created], `Tag creato: ${name}`);
    setDraftTagIds(prev => [...prev, created.id]);
    setNewTagName('');
    setNewTagColor(TAG_SWATCHES[(noteTags.length + 1) % TAG_SWATCHES.length]);
  }

  function handleSave(e: FormEvent) {
    e.preventDefault();
    const title = draftTitle.trim();
    const content = draftContent.trim();
    if (!title && !content) return;
    const now = new Date().toISOString();

    if (editor?.mode === 'new') {
      const created: NoteItem = {
        id: crypto.randomUUID(),
        kind: draftKind,
        title: title || (draftKind === 'task' ? 'Nuovo task' : 'Nota senza titolo'),
        content,
        tagIds: draftTagIds,
        pinned: draftPinned,
        completed: draftKind === 'task' ? false : undefined,
        dueDate: draftDueDate || undefined,
        createdAt: now,
        updatedAt: now,
      };
      onSave([created, ...notes], noteTags, draftKind === 'task' ? 'Task aggiunto' : 'Nota aggiunta');
    } else if (editor?.item) {
      const updated = notes.map(n =>
        n.id === editor.item!.id
          ? {
              ...n,
              kind: draftKind,
              title: title || (draftKind === 'task' ? 'Task' : 'Nota senza titolo'),
              content,
              tagIds: draftTagIds,
              pinned: draftPinned,
              completed: draftKind === 'task' ? Boolean(n.completed) : undefined,
              completedAt: draftKind === 'task' ? n.completedAt : undefined,
              dueDate: draftDueDate || undefined,
              updatedAt: now,
            }
          : n
      );
      onSave(updated, noteTags, draftKind === 'task' ? 'Task aggiornato' : 'Nota aggiornata');
    }
    setEditor(null);
  }

  return (
    <section className="ov-notes-strip" aria-label="Task e Note rapide">
      <div className="ov-notes-bar">
        <div className="ov-notes-actions">
          <button type="button" className="ov-notes-btn task" onClick={() => openNew('task')}>
            <Plus size={12} /> Task
          </button>
          <button type="button" className="ov-notes-btn note" onClick={() => openNew('note')}>
            <Plus size={12} /> Nota
          </button>
        </div>
        <div className="ov-notes-filters" role="group" aria-label="Filtra note e task">
          <button
            type="button"
            className={`ov-nf-pill ${filter === 'all' ? 'active' : ''}`}
            onClick={() => {
              setFilter('all');
              setPage(0);
            }}
          >
            Tutti <span className="ov-nf-count">{visibleNotes.length}</span>
          </button>
          <button
            type="button"
            className={`ov-nf-pill ${filter === 'task' ? 'active' : ''}`}
            onClick={() => {
              setFilter('task');
              setPage(0);
            }}
          >
            <CheckSquare size={11} /> Task <span className="ov-nf-count">{taskCount}</span>
          </button>
          <button
            type="button"
            className={`ov-nf-pill ${filter === 'note' ? 'active' : ''}`}
            onClick={() => {
              setFilter('note');
              setPage(0);
            }}
          >
            <StickyNote size={11} /> Note <span className="ov-nf-count">{noteOnlyCount}</span>
          </button>

          {noteTags.map(tag => (
            <button
              key={tag.id}
              type="button"
              className={`ov-nf-pill is-tag ${filter === tag.id ? 'active' : ''}`}
              style={{ ['--tag-color' as string]: tag.color }}
              onClick={() => {
                setFilter(filter === tag.id ? 'all' : tag.id);
                setPage(0);
              }}
            >
              <span className="ov-nf-dot" />
              <span>{tag.name}</span>
            </button>
          ))}
        </div>

        {filtered.length > pageSize && <div className="ov-notes-pagination">
              <button
                type="button"
                className="ov-notes-nav-btn"
                disabled={safePage === 0}
                aria-label="Precedenti"
                onClick={() => setPage(p => Math.max(0, p - 1))}
              >
                <ChevronLeft size={13} />
              </button>
              <button
                type="button"
                className="ov-notes-nav-btn"
                disabled={safePage >= maxPage}
                aria-label="Successive"
                onClick={() => setPage(p => Math.min(maxPage, p + 1))}
              >
                <ChevronRight size={13} />
              </button>
        </div>}
      </div>

      <div className="ov-notes-grid">
        {visible.map(item => {
          const isTask = item.kind === 'task';
          const isDone = isTask && Boolean(item.completed);
          const attachedTags = item.tagIds
            .map(id => tagMap.get(id))
            .filter((t): t is NoteTag => Boolean(t));
          const accent = attachedTags[0]?.color || (isTask ? '#34d399' : '#ddff3e');
          const dateText = item.dueDate ? shortDate(item.dueDate) : shortDate(item.updatedAt);
          const isOverdue = isTask && !isDone && Boolean(item.dueDate && item.dueDate < todayIso);
          const isToday = isTask && !isDone && Boolean(item.dueDate && item.dueDate === todayIso);

          return (
            <article
              key={item.id}
              className={`ov-note-card ${isDone ? 'is-done' : ''}`}
              style={{ ['--card-accent' as string]: accent }}
              onClick={() => openEdit(item)}
            >
              <div className="ov-note-card-top">
                <div className="ov-note-left-meta">
                  {isTask ? (
                    <button
                      type="button"
                      className={`ov-task-check ${isDone ? 'checked' : ''}`}
                      aria-label={isDone ? 'Segna come da fare' : 'Segna come completato'}
                      onClick={e => {
                        e.stopPropagation();
                        handleToggleTask(item);
                      }}
                    >
                      {isDone && <Check size={11} strokeWidth={3} />}
                    </button>
                  ) : null}
                  <span className="ov-kind-badge">
                    {isTask ? (isDone ? 'Fatto' : 'Task') : item.pinned ? 'Fissata' : 'Nota'}
                  </span>
                </div>

                <span
                  className={`ov-note-date ${isOverdue ? 'overdue' : isToday ? 'today' : ''}`}
                  title={item.dueDate ? `Scadenza: ${item.dueDate}` : `Aggiornata: ${dateText}`}
                >
                  <Calendar size={10} />
                  {dateText}
                </span>
              </div>

              <h3 className="ov-note-title">{item.title}</h3>
              {item.content && <p className="ov-note-body">{item.content}</p>}

              <div className="ov-note-foot">
                <div className="ov-note-tags">
                  {attachedTags.slice(0, 2).map(tag => (
                    <span
                      key={tag.id}
                      className="ov-note-tag"
                      style={{ ['--tag-color' as string]: tag.color }}
                    >
                      <span className="ov-nf-dot" />
                      {tag.name}
                    </span>
                  ))}
                  {attachedTags.length > 2 && (
                    <span className="ov-note-date">+{attachedTags.length - 2}</span>
                  )}
                </div>

                {item.kind !== 'task' && <button
                  type="button"
                  className="ov-note-card-pin"
                  title="Rimuovi da Overview"
                  aria-label={`Rimuovi ${item.title} da Overview`}
                  onClick={e => { e.stopPropagation(); handleToggleOverview(item); }}
                ><Pin size={13} /></button>}
                <button
                  type="button"
                  className="ov-note-card-del"
                  title="Elimina"
                  aria-label={`Elimina ${item.title}`}
                  onClick={e => {
                    e.stopPropagation();
                    handleDelete(item);
                  }}
                >
                  <Trash2 size={11} />
                </button>
              </div>
            </article>
          );
        })}

      </div>

      {/* Create / Edit Modal */}
      {editor &&
        createPortal(
          <div className="modal-backdrop" onClick={() => setEditor(null)}>
            <section
              className="modal card note-editor-modal"
              role="dialog"
              aria-modal="true"
              aria-label={editor.mode === 'new' ? 'Nuova nota o task' : 'Modifica'}
              onClick={e => e.stopPropagation()}
            >
              <div className="between">
                <div className="ov-kind-switch" role="group" aria-label="Tipo elemento">
                  <button
                    type="button"
                    className={draftKind === 'note' ? 'active' : ''}
                    onClick={() => setDraftKind('note')}
                  >
                    <StickyNote size={13} /> Nota
                  </button>
                  <button
                    type="button"
                    className={draftKind === 'task' ? 'active task-mode' : ''}
                    onClick={() => {
                      setDraftKind('task');
                      if (!draftDueDate) setDraftDueDate(todayIso);
                    }}
                  >
                    <CheckSquare size={13} /> Task
                  </button>
                </div>
                <button
                  type="button"
                  className="round"
                  aria-label="Chiudi"
                  onClick={() => setEditor(null)}
                >
                  <X size={18} />
                </button>
              </div>

              <form className="note-editor-form" onSubmit={handleSave}>
                <input
                  type="text"
                  autoFocus
                  maxLength={140}
                  placeholder={draftKind === 'task' ? 'Cosa devi fare…' : 'Titolo della nota…'}
                  value={draftTitle}
                  onChange={e => setDraftTitle(e.target.value)}
                />
                <textarea
                  placeholder={draftKind === 'task' ? 'Dettagli o appunti del task (opzionale)…' : 'Scrivi qui la tua nota…'}
                  value={draftContent}
                  onChange={e => setDraftContent(e.target.value)}
                />

                <div className="ov-modal-date-row">
                  <label>
                    <Calendar size={14} />
                    <span>{draftKind === 'task' ? 'Scadenza' : 'Data (opzionale)'}</span>
                    <input
                      type="date"
                      value={draftDueDate}
                      onChange={e => setDraftDueDate(e.target.value)}
                    />
                  </label>
                </div>

                <div className="note-editor-tags-section">
                  <div className="note-editor-tags-head">
                    <span>Tag colorate</span>
                    <span>{draftTagIds.length} selezionate</span>
                  </div>

                  {noteTags.length > 0 && (
                    <div className="note-editor-tags-list">
                      {noteTags.map(tag => {
                        const selected = draftTagIds.includes(tag.id);
                        return (
                          <button
                            key={tag.id}
                            type="button"
                            className={`note-tag-toggle ${selected ? 'selected' : ''}`}
                            style={{ ['--tag-color' as string]: tag.color }}
                            onClick={() =>
                              setDraftTagIds(prev =>
                                selected ? prev.filter(id => id !== tag.id) : [...prev, tag.id]
                              )
                            }
                          >
                            <span className="notes-tag-dot" />
                            <span>{tag.name}</span>
                            {selected && <Check size={12} />}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="note-inline-new-tag">
                    <input
                      type="text"
                      maxLength={40}
                      placeholder="Crea nuovo tag…"
                      value={newTagName}
                      onChange={e => setNewTagName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (e.nativeEvent.isComposing) return;
                          handleQuickCreateTag();
                        }
                      }}
                    />
                    <div className="notes-swatches">
                      {TAG_SWATCHES.slice(0, 6).map(color => (
                        <button
                          key={color}
                          type="button"
                          className={`notes-swatch ${newTagColor === color ? 'active' : ''}`}
                          style={{ background: color }}
                          aria-label={`Colore ${color}`}
                          onClick={() => setNewTagColor(color)}
                        />
                      ))}
                      <input
                        type="color"
                        className="notes-color-input"
                        aria-label="Colore personalizzato tag"
                        value={newTagColor}
                        onChange={e => setNewTagColor(e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      className="secondary"
                      style={{ height: '30px', padding: '0 10px', fontSize: '11px' }}
                      disabled={!newTagName.trim()}
                      onClick={handleQuickCreateTag}
                    >
                      <Plus size={12} /> Aggiungi
                    </button>
                  </div>
                </div>

                <div className="note-editor-footer">
                  <button
                    type="button"
                    className={`notes-filter-chip ${draftPinned ? 'active' : ''}`}
                    onClick={() => setDraftPinned(v => !v)}
                  >
                    <Pin size={13} /> {draftKind === 'note' ? (draftPinned ? 'Visibile in Overview' : 'Mostra in Overview') : (draftPinned ? 'Fissato in alto' : 'Fissa in alto')}
                  </button>

                  <button
                    type="submit"
                    className="primary"
                    disabled={!draftTitle.trim() && !draftContent.trim()}
                  >
                    <Check size={15} /> {draftKind === 'task' ? 'Salva task' : 'Salva nota'}
                  </button>
                </div>
              </form>
            </section>
          </div>,
          document.body
        )}
    </section>
  );
}
