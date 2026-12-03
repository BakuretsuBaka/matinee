// Title helpers shared by the artwork matchers.

/** Strip archive.org title noise: "(1955)", "[HD]", "- Full Movie", underscores… */
export function cleanTitle(raw: string): { title: string; year?: number } {
  let t = raw.replace(/_/g, ' ');
  const yearMatch = t.match(/[([\s-]((?:18|19|20)\d{2})[)\]]?\s*$/) ?? t.match(/\(((?:18|19|20)\d{2})\)/);
  const year = yearMatch ? Number(yearMatch[1]) : undefined;
  t = t
    // uploaders often append credits after the year: "Spellbound (1945) Director: … Starring … - Film Noir"
    .replace(/(\((?:18|19|20)\d{2}\)).+$/, '$1')
    .replace(/\s*[-–—|:,]?\s+(directed by|director:|dir\.|starring|cast:)\s.*$/i, ' ')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ') // anything in brackets
    .replace(/\s[-–—|:]\s*(full (length )?(movie|film)|public domain|hd|colou?rized|restored|remastered).*$/i, ' ')
    .replace(/\s[-–—]\s*(18|19|20)\d{2}\s*$/, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return { title: t || raw, year };
}

/** The title as shown in the UI: archive.org noise removed, year and credits shown separately. */
export function displayTitle(raw: string): string {
  return cleanTitle(raw).title;
}

/** Normalise for comparison: lowercase, no accents/punctuation/leading article, "&" → "and". */
export function normTitle(s: string) {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/^(the|a|an) /, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'nor', 'of', 'on', 'or', 'over', 'the', 'to', 'under', 'up', 'with']);

/**
 * Casing variants to try for exact-label lookups (Wikidata labels are case-sensitive):
 * as given, English title case ("Night of the Living Dead"), and sentence case.
 */
export function titleVariants(title: string): string[] {
  const words = title.split(' ');
  const titleCase = words
    .map((w, i) => {
      const lower = w.toLowerCase();
      if (i > 0 && i < words.length - 1 && SMALL_WORDS.has(lower)) return lower;
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(' ');
  const sentence = title.charAt(0).toUpperCase() + title.slice(1).toLowerCase();
  return [...new Set([title, titleCase, sentence])];
}
