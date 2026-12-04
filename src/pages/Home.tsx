import { useMemo } from 'react';
import { CHANNELS } from '../api/catalog';
import Hero from '../components/Hero';
import PosterCard from '../components/PosterCard';
import { QueryRow, Shelf } from '../components/Row';
import ShortsRow from '../components/ShortsRow';
import { library, useLibrary } from '../store/library';
import { tagQuery, topTags, useInterests } from '../store/interests';

/** Where "Recommended for you" looks: the same collections as the home channels, not the shorts mirrors. */
const MOVIE_COLLECTIONS =
  'collection:(feature_films OR SciFi_Horror OR Film_Noir OR Comedy_Films OR silent_films OR animationandcartoons OR classic_tv OR short_films OR prelinger)';

export default function Home() {
  const progressMap = useLibrary((s) => s.progress);
  const myListMap = useLibrary((s) => s.myList);
  const progress = useMemo(() => Object.values(progressMap).sort((a, b) => b.updatedAt - a.updatedAt), [progressMap]);
  const myList = useMemo(() => Object.values(myListMap).sort((a, b) => b.addedAt - a.addedAt), [myListMap]);
  const interestState = useInterests();
  const recTags = useMemo(() => topTags(interestState, 5), [interestState]);
  const recQuery = tagQuery(recTags);

  return (
    <main className="home">
      <Hero />
      <div className="rows">
        <ShortsRow />
        {progress.length > 0 && (
          <Shelf title="Continue watching">
            {progress.map((p) => (
              <PosterCard
                key={p.identifier}
                id={p.identifier}
                title={p.title}
                progress={p.duration ? p.position / p.duration : undefined}
                to={`/watch/${encodeURIComponent(p.identifier)}?f=${encodeURIComponent(p.file)}`}
                onRemove={() => library.removeProgress(p.identifier)}
              />
            ))}
          </Shelf>
        )}
        {myList.length > 0 && (
          <Shelf title="My List" link="/my-list">
            {myList.map((m) => <PosterCard key={m.identifier} id={m.identifier} title={m.title} year={m.year} />)}
          </Shelf>
        )}
        {recQuery && (
          <QueryRow
            title={`Recommended for you · ${recTags.slice(0, 3).map((t) => t.label).join(', ')}`}
            query={`${MOVIE_COLLECTIONS} AND ${recQuery}`}
            sort="downloads desc"
          />
        )}
        {CHANNELS.map((c) => (
          <QueryRow key={c.slug} title={c.title} query={c.query} sort={c.sort} link={`/browse/${c.slug}`} />
        ))}
      </div>
    </main>
  );
}
