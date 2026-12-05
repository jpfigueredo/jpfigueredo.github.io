import { describe, expect, it } from 'vitest';
import { parseRoute, toHash, type ValidRoute } from './routes';
import { isFramed } from './frame';

const L = 'lamport-1978';
const T = 'distributed-systems-architecture';
const NOT_FOUND = { kind: 'notFound' };

describe('parseRoute: valid addresses', () => {
  it.each(['', '#', '#/'])('%j is the start', (hash) => {
    expect(parseRoute(hash)).toEqual({ kind: 'home' });
  });

  it('reads a trail', () => {
    expect(parseRoute(`#/trilhas/${T}`)).toEqual({ kind: 'trail', trailId: T });
  });

  it('reads a work', () => {
    expect(parseRoute(`#/obras/${L}`)).toEqual({ kind: 'work', workId: L });
  });

  it('reads a part of a work by its ordinal', () => {
    expect(parseRoute(`#/obras/${L}/partes/2`)).toEqual({ kind: 'part', workId: L, part: 2 });
    expect(parseRoute(`#/obras/${L}/partes/10`)).toEqual({ kind: 'part', workId: L, part: 10 });
  });

  it('tolerates one trailing slash', () => {
    expect(parseRoute(`#/obras/${L}/`)).toEqual({ kind: 'work', workId: L });
    expect(parseRoute(`#/trilhas/${T}/`)).toEqual({ kind: 'trail', trailId: T });
    expect(parseRoute(`#/obras/${L}/partes/2/`)).toEqual({ kind: 'part', workId: L, part: 2 });
  });

  it('decodes a valid percent-encoded segment', () => {
    expect(parseRoute('#/obras/lamport%2D1978')).toEqual({ kind: 'work', workId: L });
  });
});

describe('parseRoute: anything else is not found', () => {
  it.each([
    // more than one trailing slash, or an empty segment
    [`#/obras/${L}//`, 'double trailing slash'],
    [`#//obras/${L}`, 'leading empty segment'],
    ['#//', 'only slashes'],
    // part 0, leading zeros, not a number, missing
    [`#/obras/${L}/partes/0`, 'part 0'],
    [`#/obras/${L}/partes/02`, 'leading zero'],
    [`#/obras/${L}/partes/007`, 'leading zeros'],
    [`#/obras/${L}/partes/dois`, 'word'],
    [`#/obras/${L}/partes/2a`, 'digits then letter'],
    [`#/obras/${L}/partes/-1`, 'negative'],
    [`#/obras/${L}/partes/1.0`, 'decimal'],
    [`#/obras/${L}/partes/1e2`, 'exponent'],
    [`#/obras/${L}/partes/+2`, 'plus sign'],
    [`#/obras/${L}/partes/ 2`, 'space'],
    [`#/obras/${L}/partes/%202`, 'encoded space'],
    [`#/obras/${L}/partes/`, 'empty part'],
    [`#/obras/${L}/partes`, 'no part number'],
    [`#/obras/${L}/partes/99999999999999999999`, 'beyond exact integers'],
    // malformed percent-encoding
    ['#/obras/%E0%A4%A', 'truncated UTF-8 sequence'],
    ['#/obras/%', 'lone percent'],
    [`#/obras/${L}%ZZ`, 'invalid escape'],
    // an encoded slash stays inside its segment
    [`#/obras%2F${L}`, 'encoded slash between kind and id'],
    [`#/obras/${L}%2Fpartes%2F2`, 'encoded slashes in the id'],
    // case
    [`#/Obras/${L}`, 'capitalized kind'],
    ['#/obras/Lamport-1978', 'capitalized id'],
    [`#/OBRAS/${L}`, 'upper-case kind'],
    // extra segments
    [`#/obras/${L}/extra`, 'extra segment after a work'],
    [`#/trilhas/${T}/obras/${L}`, 'work under a trail'],
    [`#/obras/${L}/partes/2/x`, 'extra segment after a part'],
    ['#/trilhas', 'trail without id'],
    ['#/obras', 'work without id'],
    // query or anchor inside the hash
    [`#/obras/${L}?x=1`, 'query'],
    [`#/obras/${L}#a`, 'second hash'],
    ['#/?utm=x', 'query on the start'],
    // malformed or outside the id alphabet
    [`#obras/${L}`, 'no leading slash'],
    [`#/obras/${L} `, 'trailing space'],
    ['#/obras/lamport_1978', 'underscore'],
    ['#/obras/lamportè-1978', 'non-ASCII letter'],
    ['#/obras/lamport%C3%A8-1978', 'encoded non-ASCII letter'],
    ['#/obras/__proto__', 'object prototype key'],
    ['#/trilhas/toString', 'object method name'],
    // injection attempts
    ['#/x"><script>alert(1)</script>', 'markup'],
    ['#javascript:alert(1)', 'javascript: scheme'],
    ['#/livros/x', 'unknown kind'],
  ])('%j (%s)', (hash) => {
    expect(parseRoute(hash)).toEqual(NOT_FOUND);
  });

  it('never throws, whatever the hash', () => {
    for (const hash of ['#/%', '#/%%', '#/%E0%A4%A/partes/1', '#/obras/%uD800', '#/\u0000']) {
      expect(() => parseRoute(hash)).not.toThrow();
    }
  });
});

describe('toHash', () => {
  const routes: ValidRoute[] = [
    { kind: 'home' },
    { kind: 'trail', trailId: T },
    { kind: 'work', workId: L },
    { kind: 'part', workId: L, part: 2 },
  ];

  it.each(routes)('round-trips %j through parseRoute', (route) => {
    expect(parseRoute(toHash(route))).toEqual(route);
  });

  it('writes the documented addresses', () => {
    expect(toHash({ kind: 'home' })).toBe('#/');
    expect(toHash({ kind: 'trail', trailId: T })).toBe(`#/trilhas/${T}`);
    expect(toHash({ kind: 'work', workId: L })).toBe(`#/obras/${L}`);
    expect(toHash({ kind: 'part', workId: L, part: 2 })).toBe(`#/obras/${L}/partes/2`);
  });
});

describe('isFramed', () => {
  it('is true when top is another window', () => {
    const self = {};
    expect(isFramed({ self, top: {} })).toBe(true);
  });

  it('is false when the window is its own top', () => {
    const self = {};
    expect(isFramed({ self, top: self })).toBe(false);
  });

  it('is false, without throwing, when reading top throws', () => {
    const win = {
      self: {},
      get top(): unknown {
        throw new DOMException('Blocked a frame', 'SecurityError');
      },
    };
    expect(() => isFramed(win)).not.toThrow();
    expect(isFramed(win)).toBe(false);
  });
});
