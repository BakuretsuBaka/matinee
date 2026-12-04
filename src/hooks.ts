import { useEffect, useRef, useState } from 'react';

/** Run an async loader and track loading/error state; re-runs when deps change. */
export function useAsync<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: Error; loading: boolean }>({ loading: true });
  useEffect(() => {
    let alive = true;
    setState((s) => ({ data: s.data, loading: true }));
    fn().then(
      (data) => alive && setState({ data, loading: false }),
      (error) => alive && setState({ error, loading: false }),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

/** True once the element has scrolled near the viewport (used to lazy-load rows). */
export function useInView<T extends Element>(rootMargin = '400px') {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    if (!ref.current || inView) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setInView(true), { rootMargin });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [inView, rootMargin]);
  return [ref, inView] as const;
}

/** "3d ago", "2y ago": for archive.org times ("2015-03-02 12:00:00" in UTC, or ISO). */
export function timeAgo(date?: string) {
  if (!date) return '';
  const t = Date.parse(date.includes('T') ? date : date.replace(' ', 'T') + 'Z');
  if (!Number.isFinite(t)) return date.slice(0, 10);
  const days = Math.floor((Date.now() - t) / 86_400_000);
  if (days < 1) return 'today';
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
/** "1.2K views" (archive.org counts downloads, which for videos means plays). */
export const formatViews = (n?: number) => `${compact.format(n ?? 0)} view${n === 1 ? '' : 's'}`;

export function formatDuration(sec?: number) {
  if (!sec) return undefined;
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}
