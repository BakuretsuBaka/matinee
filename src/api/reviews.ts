// Comments = archive.org reviews. Read from each item's metadata; posted through the logged-in account
// (electron/account.cjs). archive.org keeps one review per account per item, so posting again replaces it.
import { useEffect, useSyncExternalStore } from 'react';
import { getItem, type Review } from './archive';
import type { ReviewInput } from '../global';

interface Entry {
  reviews?: Review[];
  error?: string;
  loading: boolean;
}

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const EMPTY: Entry = { loading: true };

function set(id: string, e: Entry) {
  entries.set(id, e);
  listeners.forEach((l) => l());
}

function load(id: string) {
  if (entries.has(id)) return;
  set(id, { loading: true });
  getItem(id).then(
    (item) => set(id, { reviews: item.reviews, loading: false }),
    (e) => set(id, { error: e instanceof Error ? e.message : String(e), loading: false }),
  );
}

/** Comments on an item (loaded on first use, shared by every place that shows them). */
export function useReviews(id: string | undefined): Entry {
  useEffect(() => {
    if (id) load(id);
  }, [id]);
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => (id ? entries.get(id) ?? EMPTY : EMPTY),
  );
}

/** Post (or replace) your comment; shows up straight away, archive.org's own listing catches up later. */
export async function postReview(id: string, input: ReviewInput): Promise<void> {
  const saved = await window.native!.account.review(id, input);
  const mine: Review = {
    reviewer: saved.screenname,
    title: saved.title,
    body: saved.body,
    stars: saved.stars,
    date: new Date().toISOString().replace('T', ' ').slice(0, 19),
  };
  const others = (entries.get(id)?.reviews ?? []).filter((r) => r.reviewer !== saved.screenname);
  set(id, { reviews: [mine, ...others], loading: false });
}
