import { useRef, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { search, type SearchItem, type SortKey } from '../api/archive';
import { useAsync, useInView } from '../hooks';
import PosterCard from './PosterCard';
import Icon from './Icon';

/** Horizontally scrolling shelf with arrow buttons. */
export function Shelf({ title, link, children }: { title: string; link?: string; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const scroll = (dir: number) => scroller.current?.scrollBy({ left: dir * scroller.current.clientWidth * 0.85, behavior: 'smooth' });
  return (
    <section className="row">
      <h2>{link ? <Link to={link}>{title} <span className="more">Explore all <Icon name="chevronRight" size={14} /></span></Link> : title}</h2>
      <div className="row-wrap">
        <button className="row-arrow left" onClick={() => scroll(-1)} aria-label="Scroll left"><Icon name="chevronLeft" size={34} /></button>
        <div className="row-scroller" ref={scroller}>{children}</div>
        <button className="row-arrow right" onClick={() => scroll(1)} aria-label="Scroll right"><Icon name="chevronRight" size={34} /></button>
      </div>
    </section>
  );
}

/** A shelf backed by an archive.org search; fetches only once it scrolls into view. */
export function QueryRow({ title, query, sort, link }: { title: string; query: string; sort: SortKey; link?: string }) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const { data, error } = useAsync<SearchItem[] | undefined>(
    () => (inView ? search({ query, sort, rows: 24 }).then((r) => r.items) : Promise.resolve(undefined)),
    [inView, query, sort],
  );
  return (
    <div ref={ref}>
      <Shelf title={title} link={link}>
        {error && <div className="row-error">Couldn't load this row.</div>}
        {!data && !error && Array.from({ length: 8 }, (_, i) => <div key={i} className="poster skeleton" />)}
        {data?.map((it) => <PosterCard key={it.identifier} id={it.identifier} title={it.title} year={it.year} description={it.description} />)}
      </Shelf>
    </div>
  );
}
