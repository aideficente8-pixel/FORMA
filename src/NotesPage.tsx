import { useMemo, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  StickyNote,
  Plus,
  Search,
  Pin,
  Pencil,
  Trash2,
  Tag as TagIcon,
  X,
  Check,
  CheckSquare,
  Calendar,
} from 'lucide-react';
import type { NoteItem, NoteTag } from './types';
import './notes.css';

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

const formatDate = (iso: string) => {
  try {
    return new Intl.DateTimeFormat('it-IT', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '';
  }
};

type Props = {
  notes: NoteItem[];
  noteTags: NoteTag[];
  onSave: (nextNotes: NoteItem[], nextTags: NoteTag[], label: string) => void;
};

export default function NotesPage({ notes, noteTags, onSave }: Props) {
  const [section, setSection] = useState<'notes' | 'tasks'>('notes');
  const [taskStatus, setTaskStatus] = useState<'all' | 'active' | 'done'>('all');
  const [query, setQuery] = useState('');
  const [selectedTagId, setSelectedTagId] = useState<'all' | 'pinned' | string>('all');
  const [showTagCreator, setShowTagCreator] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newTagColor, setNewTagColor] = useState(TAG_SWATCHES[0]);

  const [editorNote, setEditorNote] = useState<NoteItem | 'new' | null>(null);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [draftTagIds, setDraftTagIds] = useState<string[]>([]);
  const [draftPinned, setDraftPinned] = useState(false);
  const [draftDueDate, setDraftDueDate] = useState('');

  const [modalTagName, setModalTagName] = useState('');
  const [modalTagColor, setModalTagColor] = useState(TAG_SWATCHES[1]);

  const tagMap = useMemo(() => {
    const map = new Map<string, NoteTag>();
    for (const t of noteTags) map.set(t.id, t);
    return map;
  }, [noteTags]);

  const noteItems = notes.filter(n => n.kind !== 'task');
  const taskItems = notes.filter(n => n.kind === 'task');
  const currentItems = section === 'tasks' ? taskItems : noteItems;
  const pinnedCount = noteItems.filter(n => n.pinned).length;

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return currentItems
      .filter(n => {
        if (section === 'tasks' && taskStatus !== 'all' && Boolean(n.completed) !== (taskStatus === 'done')) return false;
        if (selectedTagId === 'pinned' && !n.pinned) return false;
        if (selectedTagId !== 'all' && selectedTagId !== 'pinned' && !n.tagIds.includes(selectedTagId)) {
          return false;
        }
        if (q) {
          const tagNames = n.tagIds
            .map(id => tagMap.get(id)?.name || '')
            .join(' ')
            .toLowerCase();
          return (
            n.title.toLowerCase().includes(q) ||
            n.content.toLowerCase().includes(q) ||
            tagNames.includes(q)
          );
        }
        return true;
      })
      .toSorted((a, b) => {
        if (section === 'tasks' && Boolean(a.completed) !== Boolean(b.completed)) return a.completed ? 1 : -1;
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      });
  }, [notes, section, taskStatus, query, selectedTagId, tagMap]);

  function openNewNote() {
    setEditorNote('new');
    setDraftTitle('');
    setDraftContent('');
    setDraftTagIds(
      selectedTagId !== 'all' && selectedTagId !== 'pinned' ? [selectedTagId] : []
    );
    setDraftPinned(false);
    setDraftDueDate('');
    setModalTagName('');
  }

  function openEditNote(note: NoteItem) {
    setEditorNote(note);
    setDraftTitle(note.title);
    setDraftContent(note.content);
    setDraftTagIds(note.tagIds.filter(id => tagMap.has(id)));
    setDraftPinned(!!note.pinned);
    setDraftDueDate(note.dueDate || '');
    setModalTagName('');
  }

  function handleCreateTag(e: FormEvent) {
    e.preventDefault();
    const name = newTagName.trim();
    if (!name) return;
    if (noteTags.some(t => t.name.toLowerCase() === name.toLowerCase())) {
      setNewTagName('');
      return;
    }
    const created: NoteTag = { id: crypto.randomUUID(), name, color: newTagColor };
    onSave(notes, [...noteTags, created], `Tag creato: ${name}`);
    setNewTagName('');
    setNewTagColor(TAG_SWATCHES[(noteTags.length + 1) % TAG_SWATCHES.length]);
    setShowTagCreator(false);
  }

  function handleQuickCreateTagInModal() {
    const name = modalTagName.trim();
    if (!name) return;
    const existing = noteTags.find(t => t.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      if (!draftTagIds.includes(existing.id)) setDraftTagIds([...draftTagIds, existing.id]);
      setModalTagName('');
      return;
    }
    const created: NoteTag = { id: crypto.randomUUID(), name, color: modalTagColor };
    onSave(notes, [...noteTags, created], `Tag creato: ${name}`);
    setDraftTagIds(prev => [...prev, created.id]);
    setModalTagName('');
    setModalTagColor(TAG_SWATCHES[(noteTags.length + 2) % TAG_SWATCHES.length]);
  }

  function handleDeleteTag(tag: NoteTag) {
    if (!confirm(`Eliminare il tag "${tag.name}"? Le note resteranno invariate.`)) return;
    const nextTags = noteTags.filter(t => t.id !== tag.id);
    const nextNotes = notes.map(n =>
      n.tagIds.includes(tag.id)
        ? { ...n, tagIds: n.tagIds.filter(id => id !== tag.id) }
        : n
    );
    if (selectedTagId === tag.id) setSelectedTagId('all');
    onSave(nextNotes, nextTags, `Tag eliminato: ${tag.name}`);
  }

  function handleSaveNote(e: FormEvent) {
    e.preventDefault();
    const title = draftTitle.trim();
    const content = draftContent.trim();
    if (!title && !content) return;
    const now = new Date().toISOString();

    if (editorNote === 'new') {
      const created: NoteItem = {
        id: crypto.randomUUID(),
        kind: section === 'tasks' ? 'task' : 'note',
        title: title || (section === 'tasks' ? 'Nuovo task' : 'Nota senza titolo'),
        content,
        tagIds: draftTagIds,
        pinned: draftPinned,
        completed: section === 'tasks' ? false : undefined,
        dueDate: section === 'tasks' ? draftDueDate || undefined : undefined,
        createdAt: now,
        updatedAt: now,
      };
      onSave([created, ...notes], noteTags, section === 'tasks' ? 'Task aggiunto' : 'Nota aggiunta');
    } else if (editorNote) {
      const updated = notes.map(n =>
        n.id === editorNote.id
          ? {
              ...n,
              title: title || (editorNote.kind === 'task' ? 'Task' : 'Nota senza titolo'),
              content,
              tagIds: draftTagIds,
              pinned: draftPinned,
              dueDate: editorNote.kind === 'task' ? draftDueDate || undefined : undefined,
              updatedAt: now,
            }
          : n
      );
      onSave(updated, noteTags, editorNote.kind === 'task' ? 'Task aggiornato' : 'Nota aggiornata');
    }
    setEditorNote(null);
  }

  function handleTogglePin(note: NoteItem) {
    const nextNotes = notes.map(n =>
      n.id === note.id ? { ...n, pinned: !n.pinned } : n
    );
    onSave(nextNotes, noteTags, note.kind === 'task'
      ? (note.pinned ? 'Task rimosso dai fissati' : 'Task fissato in alto')
      : (note.pinned ? 'Nota rimossa da Overview' : 'Nota mostrata in Overview'));
  }

  function handleToggleTask(task: NoteItem) {
    const completed = !task.completed;
    const now = new Date().toISOString();
    onSave(notes.map(n => n.id === task.id ? { ...n, completed, completedAt: completed ? now : undefined, updatedAt: now } : n), noteTags,
      completed ? `Task completato: ${task.title}` : `Task riaperto: ${task.title}`);
  }

  function handleDeleteNote(note: NoteItem) {
    if (!confirm(`Eliminare ${note.kind === 'task' ? 'il task' : 'la nota'} "${note.title}"?`)) return;
    onSave(
      notes.filter(n => n.id !== note.id),
      noteTags,
      note.kind === 'task' ? 'Task eliminato' : 'Nota eliminata'
    );
  }

  return (
    <section className="notes-page">
      {/* Header */}
      <div className="notes-header">
        <div className="notes-header-left">
          <div className="notes-header-ico">
            <StickyNote size={20} />
          </div>
          <div>
            <h2>Note e Tasks</h2>
            <p>
              {noteItems.length} note · {taskItems.length} task · {noteTags.length} tag
            </p>
          </div>
        </div>

        <div className="notes-header-actions">
          <div className="notes-search">
            <Search size={15} />
            <input
              type="search"
              placeholder="Cerca note, task o tag…"
              value={query}
              onChange={e => setQuery(e.target.value)}
              aria-label="Cerca note e task"
            />
          </div>
          <button
            type="button"
            className="secondary"
            onClick={() => setShowTagCreator(v => !v)}
          >
            <TagIcon size={14} /> Nuovo tag
          </button>
          <button type="button" className="primary" onClick={openNewNote}>
            <Plus size={15} /> {section === 'tasks' ? 'Nuovo task' : 'Nuova nota'}
          </button>
        </div>
      </div>

      {/* Inline Tag Creator */}
      {showTagCreator && (
        <form className="notes-tag-creator" onSubmit={handleCreateTag}>
          <div className="notes-tag-creator-fields">
            <input
              type="text"
              autoFocus
              maxLength={40}
              placeholder="Nome del tag (es. Lavoro, Idee, Casa…)"
              value={newTagName}
              onChange={e => setNewTagName(e.target.value)}
              required
            />
            <div className="notes-swatches" role="group" aria-label="Colore tag">
              {TAG_SWATCHES.map(color => (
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
                aria-label="Colore personalizzato"
                value={newTagColor}
                onChange={e => setNewTagColor(e.target.value)}
              />
            </div>
            {newTagName.trim() && (
              <span
                className="notes-tag-preview"
                style={{ ['--tag-color' as string]: newTagColor }}
              >
                <span className="notes-tag-dot" />
                {newTagName.trim()}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="submit" className="primary" style={{ height: '34px', padding: '0 14px', fontSize: '12px' }}>
              <Check size={14} /> Crea tag
            </button>
            <button
              type="button"
              className="secondary"
              style={{ height: '34px', padding: '0 12px', fontSize: '12px' }}
              onClick={() => setShowTagCreator(false)}
            >
              Annulla
            </button>
          </div>
        </form>
      )}

      <div className="notes-section-tabs" role="group" aria-label="Note e Tasks">
        <button type="button" className={section === 'notes' ? 'active' : ''} aria-pressed={section === 'notes'} onClick={() => { setSection('notes'); setSelectedTagId('all'); }}><StickyNote size={15} /> Note <span>{noteItems.length}</span></button>
        <button type="button" className={section === 'tasks' ? 'active' : ''} aria-pressed={section === 'tasks'} onClick={() => { setSection('tasks'); setSelectedTagId('all'); }}><CheckSquare size={15} /> Tasks <span>{taskItems.length}</span></button>
      </div>

      {section === 'tasks' && <div className="notes-task-status" role="group" aria-label="Stato task">
        {([
          ['all', 'Tutte', taskItems.length],
          ['active', 'In corso', taskItems.filter(n => !n.completed).length],
          ['done', 'Fatte', taskItems.filter(n => n.completed).length],
        ] as const).map(([key, label, count]) => <button type="button" key={key} className={taskStatus === key ? 'active' : ''} aria-pressed={taskStatus === key} onClick={() => setTaskStatus(key)}>{label} <span>{count}</span></button>)}
      </div>}

      {/* Tag Filters Bar */}
      <div className="notes-tags-bar" role="group" aria-label="Filtra per tag">
        <button
          type="button"
          className={`notes-filter-chip ${selectedTagId === 'all' ? 'active' : ''}`}
          onClick={() => setSelectedTagId('all')}
        >
          Tutte <span className="notes-chip-count">{currentItems.length}</span>
        </button>

        {section === 'notes' && pinnedCount > 0 && (
          <button
            type="button"
            className={`notes-filter-chip ${selectedTagId === 'pinned' ? 'active' : ''}`}
            onClick={() => setSelectedTagId('pinned')}
          >
            <Pin size={12} /> In Overview <span className="notes-chip-count">{pinnedCount}</span>
          </button>
        )}

        {noteTags.map(tag => {
          const count = currentItems.filter(n => n.tagIds.includes(tag.id)).length;
          const isActive = selectedTagId === tag.id;
          return (
            <div
              key={tag.id}
              className={`notes-tag-pill-wrap ${isActive ? 'active' : ''}`}
              style={{ ['--tag-color' as string]: tag.color }}
            >
              <button
                type="button"
                className="notes-tag-pill-btn"
                onClick={() => setSelectedTagId(isActive ? 'all' : tag.id)}
              >
                <span className="notes-tag-dot" />
                <span>{tag.name}</span>
                <span className="notes-chip-count">{count}</span>
              </button>
              <button
                type="button"
                className="notes-tag-del"
                title={`Elimina tag ${tag.name}`}
                aria-label={`Elimina tag ${tag.name}`}
                onClick={() => handleDeleteTag(tag)}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
      </div>

      {/* Notes Grid or Empty State */}
      {filteredNotes.length > 0 ? (
        <div className="notes-grid">
          {filteredNotes.map(note => {
            const attachedTags = note.tagIds
              .map(id => tagMap.get(id))
              .filter((t): t is NoteTag => Boolean(t));
            const accentColor = attachedTags[0]?.color || (note.pinned ? '#ddff3e' : undefined);

            return (
              <article
                key={note.id}
                className={`note-card ${note.pinned ? 'is-pinned' : ''} ${note.kind === 'task' ? 'is-task' : ''} ${note.completed ? 'is-done' : ''}`}
                style={accentColor ? { ['--note-accent' as string]: accentColor } : undefined}
                onClick={() => openEditNote(note)}
              >
                <div className="note-card-head">
                  <div className="note-card-heading">
                    {note.kind === 'task' && <button type="button" className={`notes-task-check ${note.completed ? 'checked' : ''}`} aria-label={note.completed ? `Riapri ${note.title}` : `Completa ${note.title}`} onClick={e => { e.stopPropagation(); handleToggleTask(note); }}>{note.completed && <Check size={12} />}</button>}
                    <h3 className="note-card-title">{note.title}</h3>
                  </div>
                  <div className="note-card-actions" onClick={e => e.stopPropagation()}>
                    <button
                      type="button"
                      className={`note-icon-btn ${note.pinned ? 'pinned' : ''}`}
                      title={note.kind === 'task' ? (note.pinned ? 'Rimuovi dai fissati' : 'Fissa in alto') : (note.pinned ? 'Rimuovi da Overview' : 'Mostra in Overview')}
                      aria-label={note.kind === 'task' ? (note.pinned ? 'Rimuovi dai fissati' : 'Fissa in alto') : (note.pinned ? 'Rimuovi da Overview' : 'Mostra in Overview')}
                      onClick={() => handleTogglePin(note)}
                    >
                      <Pin size={13} />
                    </button>
                    <button
                      type="button"
                      className="note-icon-btn"
                      title={note.kind === 'task' ? 'Modifica task' : 'Modifica nota'}
                      aria-label={`Modifica ${note.title}`}
                      onClick={() => openEditNote(note)}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="note-icon-btn delete"
                      title={note.kind === 'task' ? 'Elimina task' : 'Elimina nota'}
                      aria-label={`Elimina ${note.title}`}
                      onClick={() => handleDeleteNote(note)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                {note.content && <p className="note-card-body">{note.content}</p>}
                {note.kind === 'task' && <p className="notes-task-meta"><CheckSquare size={12} /> {note.completed ? 'Fatto' : 'In corso'}{note.dueDate && <> · <Calendar size={12} /> {note.dueDate}</>}</p>}

                {attachedTags.length > 0 && (
                  <div className="note-card-tags">
                    {attachedTags.map(tag => (
                      <span
                        key={tag.id}
                        className="note-tag-badge"
                        style={{ ['--tag-color' as string]: tag.color }}
                      >
                        <span className="notes-tag-dot" />
                        {tag.name}
                      </span>
                    ))}
                  </div>
                )}

                <div className="note-card-footer">
                  <span>Aggiornata · {formatDate(note.updatedAt)}</span>
                  {note.pinned && <span style={{ color: '#ddff3e', fontWeight: 600 }}>Fissata</span>}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="notes-empty">
          <div className="notes-empty-ico">
            <StickyNote size={24} />
          </div>
          <h3>{currentItems.length ? 'Nessun elemento trovato' : section === 'tasks' ? 'Nessun task ancora' : 'Nessuna nota ancora'}</h3>
          <p>
            {currentItems.length
              ? 'Prova a cambiare filtro o testo di ricerca.'
              : section === 'tasks'
              ? 'Crea un task qui o in Overview: lo vedrai in entrambe le sezioni.'
              : 'Scrivi appunti, promemoria o liste e organizzali con tag colorate sincronizzate sul tuo account.'}
          </p>
          <button type="button" className="primary" onClick={openNewNote}>
            <Plus size={15} /> {section === 'tasks' ? 'Crea un task' : 'Scrivi una nota'}
          </button>
        </div>
      )}

      {/* Note Editor Modal */}
      {editorNote !== null &&
        createPortal(
          <div className="modal-backdrop" onClick={() => setEditorNote(null)}>
            <section
              className="modal card note-editor-modal"
              role="dialog"
              aria-modal="true"
              aria-label={editorNote === 'new' ? (section === 'tasks' ? 'Nuovo task' : 'Nuova nota') : editorNote.kind === 'task' ? 'Modifica task' : 'Modifica nota'}
              onClick={e => e.stopPropagation()}
            >
              <div className="between">
                <h2>{editorNote === 'new' ? (section === 'tasks' ? 'Nuovo task' : 'Nuova nota') : editorNote.kind === 'task' ? 'Modifica task' : 'Modifica nota'}</h2>
                <button
                  type="button"
                  className="round"
                  aria-label="Chiudi editor nota"
                  onClick={() => setEditorNote(null)}
                >
                  <X size={18} />
                </button>
              </div>

              <form className="note-editor-form" onSubmit={handleSaveNote}>
                <input
                  type="text"
                  autoFocus
                  maxLength={140}
                  placeholder={section === 'tasks' ? 'Cosa devi fare…' : 'Titolo della nota…'}
                  value={draftTitle}
                  onChange={e => setDraftTitle(e.target.value)}
                />
                <textarea
                  placeholder={section === 'tasks' ? 'Dettagli del task…' : 'Scrivi qui la tua nota…'}
                  value={draftContent}
                  onChange={e => setDraftContent(e.target.value)}
                />

                {(section === 'tasks' || (editorNote !== 'new' && editorNote.kind === 'task')) && <label className="notes-task-date"><Calendar size={14} /> Scadenza<input type="date" value={draftDueDate} onChange={e => setDraftDueDate(e.target.value)} /></label>}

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
                      placeholder="Crea e assegna un nuovo tag…"
                      value={modalTagName}
                      onChange={e => setModalTagName(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (e.nativeEvent.isComposing) return;
                          handleQuickCreateTagInModal();
                        }
                      }}
                    />
                    <div className="notes-swatches">
                      {TAG_SWATCHES.slice(0, 6).map(color => (
                        <button
                          key={color}
                          type="button"
                          className={`notes-swatch ${modalTagColor === color ? 'active' : ''}`}
                          style={{ background: color }}
                          aria-label={`Colore ${color}`}
                          onClick={() => setModalTagColor(color)}
                        />
                      ))}
                      <input
                        type="color"
                        className="notes-color-input"
                        aria-label="Colore personalizzato tag"
                        value={modalTagColor}
                        onChange={e => setModalTagColor(e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      className="secondary"
                      style={{ height: '30px', padding: '0 10px', fontSize: '11px' }}
                      disabled={!modalTagName.trim()}
                      onClick={handleQuickCreateTagInModal}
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
                    <Pin size={13} /> {section === 'notes' ? (draftPinned ? 'Visibile in Overview' : 'Mostra in Overview') : (draftPinned ? 'Fissato in alto' : 'Fissa in alto')}
                  </button>

                  <button
                    type="submit"
                    className="primary"
                    disabled={!draftTitle.trim() && !draftContent.trim()}
                  >
                    <Check size={15} /> Salva {section === 'tasks' ? 'task' : 'nota'}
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
