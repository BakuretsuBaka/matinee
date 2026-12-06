import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { cleanError, useAccount } from '../api/account';
import { postReview, useReviews } from '../api/reviews';
import { displayTitle } from '../api/titles';
import { timeAgo as when } from '../hooks';
import { account } from '../api/account';
import Icon from './Icon';

/** Side panel (Shorts) with an item's archive.org reviews, and a box to add yours when logged in. */
export default function CommentsPanel({ identifier, title, onClose }: { identifier: string; title: string; onClose: () => void }) {
  const { reviews } = useReviews(identifier);
  return (
    <aside className="comments-panel" onKeyDown={(e) => e.stopPropagation()}>
      <header>
        <div>
          <h2>Comments{reviews ? ` · ${reviews.length}` : ''}</h2>
          <div className="comments-of">{displayTitle(title)}</div>
        </div>
        <button className="btn ghost small" onClick={onClose} aria-label="Close comments"><Icon name="close" /></button>
      </header>
      <Comments identifier={identifier} composerAtBottom />
    </aside>
  );
}

/**
 * An item's archive.org reviews ("comments") and, when logged in, a box to post yours. Used in the Shorts
 * side panel (composer pinned at the bottom) and on info / watch pages (composer on top, like YouTube).
 */
export function Comments({ identifier, composerAtBottom = false }: { identifier: string; composerAtBottom?: boolean }) {
  const { reviews, loading, error } = useReviews(identifier);
  const me = useAccount();
  const mine = me.loggedIn ? reviews?.find((r) => r.reviewer === me.screenname) : undefined;
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [stars, setStars] = useState(0);
  const [busy, setBusy] = useState(false);
  const [postError, setPostError] = useState<string>();
  const [showAll, setShowAll] = useState(false);
  // on info / watch pages, a long thread shouldn't push everything else off the page
  const INLINE_LIMIT = 5;
  const shown = composerAtBottom || showAll ? reviews : reviews?.slice(0, INLINE_LIMIT);

  // a new clip: start a fresh draft (or your existing comment, to edit)
  useEffect(() => {
    setSubject('');
    setBody('');
    setStars(0);
    setPostError(undefined);
    setShowAll(false);
  }, [identifier]);

  const canSend = !!subject.trim() && !!body.trim();
  const send = async () => {
    setBusy(true);
    setPostError(undefined);
    try {
      await postReview(identifier, { title: subject, body, stars: stars || undefined });
      setSubject('');
      setBody('');
      setStars(0);
    } catch (e) {
      setPostError(cleanError(e));
    } finally {
      setBusy(false);
    }
  };

  const list = (
    <div className="comments-list">
        {loading && <div className="spinner" />}
        {error && <p className="setting-hint">Couldn’t load comments: {error}</p>}
        {reviews?.length === 0 && <p className="setting-hint">No comments yet{me.loggedIn ? '. Be the first!' : '.'}</p>}
        {shown?.map((r, i) => (
          <article key={`${r.reviewer}-${i}`} className={`comment ${r.reviewer === me.screenname ? 'mine' : ''}`}>
            <div className="comment-avatar" aria-hidden>{r.reviewer.trim()[0]?.toUpperCase() ?? '?'}</div>
            <div className="comment-main">
            <div className="comment-head">
              <strong>{r.reviewer}</strong>
              <span>{when(r.date)}</span>
              {r.stars ? <span className="comment-stars" title={`${r.stars} of 5`}>{'★'.repeat(r.stars)}</span> : null}
            </div>
            {/* archive.org reviews have a subject; skip it when it's just the start of the text (older comments made here) */}
            {r.title && !r.body.startsWith(r.title) && <div className="comment-title">{r.title}</div>}
            <p>{r.body}</p>
            </div>
          </article>
        ))}
        {reviews && shown && reviews.length > shown.length && (
          <button className="btn ghost small comments-more" onClick={() => setShowAll(true)}>
            Show all {reviews.length} comments
          </button>
        )}
      </div>

  );
  const composer = (
      <footer>
        {me.loggedIn ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (canSend) send();
            }}
          >
            <input
              className="comment-subject"
              placeholder="Subject"
              value={subject}
              maxLength={255}
              onChange={(e) => setSubject(e.target.value)}
              aria-label="Subject"
            />
            <textarea
              placeholder={mine ? 'Edit your comment (replaces it)…' : `Comment as ${me.screenname}…`}
              value={body}
              maxLength={5000}
              rows={3}
              onChange={(e) => setBody(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && canSend) send();
              }}
            />
            <div className="comment-compose-row">
              <span className="star-picker" role="radiogroup" aria-label="Stars (optional)">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    className={n <= stars ? 'on' : ''}
                    onClick={() => setStars(stars === n ? 0 : n)}
                    aria-label={`${n} star${n > 1 ? 's' : ''}`}
                  >
                    ★
                  </button>
                ))}
              </span>
              <button className="btn primary small" type="submit" disabled={busy || !canSend}>
                {busy ? 'Posting…' : mine ? 'Replace' : 'Post'}
              </button>
            </div>
            {postError && <div className="status error">{postError}</div>}
            <div className="setting-hint">Posted as an archive.org review: one per video, public on archive.org.</div>
          </form>
        ) : (
          <p className="setting-hint">
            {account.available ? (
              <><Link className="link" to="/settings">Log in to archive.org in Settings</Link> to comment.</>
            ) : (
              'Posting comments works in the desktop app for now.'
            )}
          </p>
        )}
      </footer>
  );
  return (
    <div className={`comments ${composerAtBottom ? 'panel' : 'inline'}`}>
      {composerAtBottom ? list : composer}
      {composerAtBottom ? composer : list}
    </div>
  );
}
