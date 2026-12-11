// A small menu for one video: play it next, add it to the queue, or put it in a playlist (or a new one).
// Opened from the "⋯" on a card or the "Add to" button on the video page.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { playlists, sortedLists, usePlaylistStore, type QueueItem } from '../store/playlists';
import Icon from './Icon';

function Menu({ item, anchor, onClose }: { item: QueueItem; anchor: DOMRect; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const lists = sortedLists(usePlaylistStore((s) => s.lists));
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [note, setNote] = useState<string>();
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: anchor.left, top: anchor.bottom + 6 });

  // keep it on screen: below the button if it fits, else above; shifted left if it'd run off the right edge
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const left = Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8));
    const top = anchor.bottom + 6 + height > window.innerHeight - 8 ? Math.max(8, anchor.top - height - 6) : anchor.bottom + 6;
    setPos({ left, top });
  }, [anchor, naming, lists.length, note]);

  useEffect(() => {
    const down = (e: MouseEvent) => {
      const t = e.target as Element;
      // the button that opened it toggles it itself
      if (!ref.current?.contains(t) && !t.closest?.('[aria-haspopup="menu"]')) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', down, true);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', onClose, true);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('mousedown', down, true);
      document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', onClose, true);
      window.removeEventListener('resize', onClose);
    };
  }, [onClose]);

  const done = (text: string) => {
    setNote(text);
    setTimeout(onClose, 900);
  };
  const create = () => {
    const id = playlists.create(name, item);
    void id;
    done(`Added to “${name.trim() || 'Untitled playlist'}”`);
  };

  return createPortal(
    <div
      ref={ref}
      className="add-menu"
      role="menu"
      style={{ left: pos.left, top: pos.top }}
      onClick={(e) => e.stopPropagation()}
    >
      {note ? (
        <div className="add-menu-note"><Icon name="check" size={16} /> {note}</div>
      ) : (
        <>
          <button role="menuitem" onClick={() => { playlists.playNext(item); done('Will play next'); }}>
            <Icon name="skipNext" size={18} /> Play next
          </button>
          <button role="menuitem" onClick={() => { playlists.enqueue(item); done('Added to the queue'); }}>
            <Icon name="playlistAdd" size={18} /> Add to queue
          </button>
          <hr />
          <div className="add-menu-head">Playlists</div>
          {lists.map((p) => {
            const has = p.items.some((i) => i.identifier === item.identifier);
            return (
              <button
                key={p.id}
                role="menuitemcheckbox"
                aria-checked={has}
                onClick={() => (has ? playlists.drop(p.id, item.identifier) : playlists.add(p.id, item))}
              >
                <span className={`add-check ${has ? 'on' : ''}`}>{has && <Icon name="check" size={14} />}</span>
                <span className="add-menu-name">{p.name}</span>
                <em>{p.items.length}</em>
              </button>
            );
          })}
          {naming ? (
            <form
              className="add-menu-new"
              onSubmit={(e) => {
                e.preventDefault();
                create();
              }}
            >
              <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Playlist name" maxLength={80} />
              <button type="submit" className="btn primary small">Create</button>
            </form>
          ) : (
            <button role="menuitem" onClick={() => setNaming(true)}>
              <Icon name="plus" size={18} /> New playlist
            </button>
          )}
        </>
      )}
    </div>,
    document.body,
  );
}

/** A button that opens the menu for `item`. Safe inside a link (it doesn't follow it). */
export default function AddToMenu({ item, className, title = 'Play next, queue or add to a playlist', children }: { item: QueueItem; className?: string; title?: string; children?: ReactNode }) {
  const [anchor, setAnchor] = useState<DOMRect>();
  return (
    <>
      <button
        type="button"
        className={className}
        title={title}
        aria-label={title}
        aria-haspopup="menu"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setAnchor(anchor ? undefined : (e.currentTarget as HTMLElement).getBoundingClientRect());
        }}
      >
        {children ?? <Icon name="more" size={18} />}
      </button>
      {anchor && <Menu item={item} anchor={anchor} onClose={() => setAnchor(undefined)} />}
    </>
  );
}
