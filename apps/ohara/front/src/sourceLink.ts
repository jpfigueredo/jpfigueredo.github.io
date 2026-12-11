import type { Source } from './types';

export interface SourceLink {
  label: string;
  href: string;
  kind: 'free' | 'retail';
}

/**
 * The url when it is an absolute http: or https: address, else null. Data
 * goes through the schema (https only) today; this is the check for data that
 * does not (javascript:, data:, relative or malformed addresses).
 */
export function safeHttpUrl(url: string | undefined): string | null {
  if (typeof url !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? url : null;
}

const amazonSearch = (query: string) => `https://www.amazon.com.br/s?k=${encodeURIComponent(query)}`;

/** The link of one source: its own url (official when free), else a search for it. */
export function sourceLink(s: Source): SourceLink | null {
  const url = safeHttpUrl(s.url);
  if (url && s.sourceType === 'free') return { label: 'Ler fonte oficial', href: url, kind: 'free' };
  if (url) return { label: 'Ver na fonte', href: url, kind: 'retail' };
  if (s.query) {
    // Plain search link with no affiliate tag: if one is added, it belongs in
    // config, so the link and its tracking can change without a code change.
    return { label: 'Adquirir na Amazon', href: amazonSearch(s.query), kind: 'retail' };
  }
  return null;
}

/**
 * The one link to read a work at its source, by the same rule as each source
 * in the work's dialog: a free source with a url first, then any url, then a
 * search for the work.
 */
export function readAtSource(sources: Source[]): SourceLink | null {
  const withUrl = sources.filter((s) => safeHttpUrl(s.url) !== null);
  const pick = withUrl.find((s) => s.sourceType === 'free') ?? withUrl[0] ?? sources.find((s) => s.query);
  return pick ? sourceLink(pick) : null;
}
