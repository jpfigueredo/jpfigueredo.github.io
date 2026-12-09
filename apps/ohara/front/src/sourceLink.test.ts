import { describe, expect, it } from 'vitest';
import { readAtSource, safeHttpUrl, sourceLink } from './sourceLink';
import type { Source } from './types';

const AMAZON = 'https://www.amazon.com.br/s?k=';

describe('readAtSource: which link a work in preparation gets', () => {
  it('prefers a free source with a url, even after a retail one', () => {
    const link = readAtSource([
      { sourceType: 'retail', url: 'https://shop.example/book' },
      { sourceType: 'free', url: 'https://free.example/paper.pdf' },
    ]);
    expect(link).toEqual({ label: 'Ler fonte oficial', href: 'https://free.example/paper.pdf', kind: 'free' });
  });

  it('takes a retail url when there is no free one', () => {
    expect(readAtSource([{ sourceType: 'retail', url: 'https://shop.example/book' }])?.href).toBe(
      'https://shop.example/book',
    );
  });

  it('with only a search query, links to the search for it', () => {
    const link = readAtSource([{ sourceType: 'retail', query: 'Domain-Driven Design Evans' }]);
    expect(link?.href).toBe(`${AMAZON}Domain-Driven%20Design%20Evans`);
    expect(link?.label).toBe('Adquirir na Amazon');
  });

  it('prefers any url over a query', () => {
    const link = readAtSource([
      { sourceType: 'retail', query: 'x' },
      { sourceType: 'retail', url: 'https://shop.example/book' },
    ]);
    expect(link?.href).toBe('https://shop.example/book');
  });

  it('with neither url nor query, has no link', () => {
    expect(readAtSource([{ sourceType: 'retail' }])).toBeNull();
    expect(readAtSource([])).toBeNull();
  });
});

describe('only http: and https: addresses become links', () => {
  const rejected = [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    '  javascript:alert(1)',
    'java\tscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    '//evil.example',
    '/relativo',
    'nota sem esquema',
    'http://[',
  ];

  it('has addresses to try', () => {
    expect(rejected.length).toBeGreaterThan(0);
  });

  it.each(rejected)('%j is rejected, without throwing', (url) => {
    expect(safeHttpUrl(url)).toBeNull();
    expect(sourceLink({ sourceType: 'free', url })).toBeNull();
  });

  it.each(rejected)('%j falls through to the next valid source', (url) => {
    const sources: Source[] = [
      { sourceType: 'free', url },
      { sourceType: 'retail', url: 'https://shop.example/book' },
    ];
    expect(readAtSource(sources)?.href).toBe('https://shop.example/book');
  });

  it('a bad url with a query falls back to the search', () => {
    expect(sourceLink({ sourceType: 'retail', url: 'javascript:alert(1)', query: 'q' })?.href).toBe(`${AMAZON}q`);
  });

  it('accepts http: and https:', () => {
    expect(safeHttpUrl('http://example.org/a')).toBe('http://example.org/a');
    expect(safeHttpUrl('https://example.org/a')).toBe('https://example.org/a');
    expect(safeHttpUrl(undefined)).toBeNull();
  });
});
