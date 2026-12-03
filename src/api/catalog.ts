// The "channels" shown on the home screen and in the sidebar. Each is just a saved search.
import type { SortKey } from './archive';

export interface Channel {
  slug: string;
  title: string;
  query: string;
  sort: SortKey;
}

export const CHANNELS: Channel[] = [
  { slug: 'trending', title: 'Trending this week', query: 'collection:feature_films', sort: 'week desc' },
  { slug: 'popular', title: 'All-time favourites', query: 'collection:feature_films', sort: 'downloads desc' },
  { slug: 'scifi-horror', title: 'Sci-Fi & Horror', query: 'collection:SciFi_Horror', sort: 'downloads desc' },
  { slug: 'noir', title: 'Film Noir', query: 'collection:Film_Noir', sort: 'downloads desc' },
  { slug: 'comedy', title: 'Comedy', query: 'collection:Comedy_Films', sort: 'downloads desc' },
  { slug: 'silent', title: 'Silent Films', query: 'collection:silent_films', sort: 'downloads desc' },
  { slug: 'westerns', title: 'Westerns', query: 'collection:feature_films AND subject:western', sort: 'downloads desc' },
  { slug: 'cartoons', title: 'Cartoons & Animation', query: 'collection:animationandcartoons', sort: 'downloads desc' },
  { slug: 'tv', title: 'Classic TV', query: 'collection:classic_tv', sort: 'downloads desc' },
  { slug: 'shorts', title: 'Short Films', query: 'collection:short_films', sort: 'downloads desc' },
  { slug: 'ephemeral', title: 'Ephemeral Films (Prelinger)', query: 'collection:prelinger', sort: 'downloads desc' },
  { slug: 'new', title: 'Recently added', query: 'collection:feature_films', sort: 'addeddate desc' },
];

export const channelBySlug = (slug: string) => CHANNELS.find((c) => c.slug === slug);
