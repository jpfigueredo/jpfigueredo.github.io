import { describe, expect, it } from 'vitest';
import { loadTrail } from './data/loadTrail';
import { lineageOrder } from './domain/lineage';
import type { Trail, TrailEdge, TrailNode } from './types';

const work = (id: string, year: number): TrailNode => ({
  id,
  type: 'paper',
  label: id,
  year,
  sources: [{ sourceType: 'retail', query: id }],
});

const trailOf = (nodes: TrailNode[], edges: [string, string][] = []): Trail => ({
  trail: { id: 't', title: 'T', tags: [] },
  nodes,
  edges: edges.map(([from, to]): TrailEdge => ({ from, to })),
});

const ids = (trail: Trail) => lineageOrder(trail).map((n) => n.id);

// Written out by hand, not computed: a new work or a changed year in the seed
// breaks this list on purpose.
const SEED_ORDER = [
  'turing-1936',
  'von-neumann-1945',
  'dijkstra-1968',
  'codd-1970',
  'parnas-1972',
  'brooks-1975',
  'lamport-1978',
  'flp-1985',
  'gof-1994',
  'fowler-refactoring-1999',
  'fielding-2000',
  'paxos-2001',
  'fowler-2002',
  'evans-2003',
  'hohpe-eip-2003',
  'mapreduce-2004',
  'dynamo-2007',
  'c4-model',
  'cap-2012',
  'spanner-2012',
  'raft-2014',
  'kleppmann-2017',
  'martin-clean-arch-2017',
  'richardson-2018',
  'ford-hardparts-2021',
  'newman-2021',
];

describe('lineageOrder on the seed', () => {
  it('lists the 26 works once each, oldest first, ties by id', () => {
    const order = ids(loadTrail());
    expect(order).toEqual(SEED_ORDER);
    expect(new Set(order).size).toBe(26);
  });

  it('puts evans-2003 before hohpe-eip-2003 (same year, no edge: smaller id first)', () => {
    const order = ids(loadTrail());
    expect(order.indexOf('evans-2003')).toBeLessThan(order.indexOf('hohpe-eip-2003'));
  });
});

describe('lineageOrder on fixtures', () => {
  it('an edge beats the id tie-break within a year: b(2000) -> a(2000) gives [b, a]', () => {
    expect(ids(trailOf([work('a', 2000), work('b', 2000)], [['b', 'a']]))).toEqual(['b', 'a']);
  });

  it('once its prerequisite is out, a work freed by it goes before a larger id: b -> a, c (all 2000)', () => {
    expect(ids(trailOf([work('a', 2000), work('b', 2000), work('c', 2000)], [['b', 'a']]))).toEqual([
      'b',
      'a',
      'c',
    ]);
  });

  it('ignores an edge that goes back in time: x(2010) -> y(2000) gives [y, x]', () => {
    expect(ids(trailOf([work('x', 2010), work('y', 2000)], [['x', 'y']]))).toEqual(['y', 'x']);
  });

  it('ignores edges from or to a work that is not in the trail, without throwing', () => {
    const t = trailOf(
      [work('a', 2000), work('b', 2001)],
      [
        ['ghost', 'a'],
        ['b', 'ghost'],
        ['a', 'b'],
      ],
    );
    expect(ids(t)).toEqual(['a', 'b']);
  });

  it('a same-year cycle a <-> b is one block, placed where its oldest work would go, listed by (year, id)', () => {
    const t = trailOf([work('z', 2001), work('b', 2000), work('a', 2000), work('o', 1990)], [
      ['a', 'b'],
      ['b', 'a'],
    ]);
    expect(ids(t)).toEqual(['o', 'a', 'b', 'z']);
  });

  it('a three-work cycle and a self-loop end, with every work once', { timeout: 1000 }, () => {
    const t = trailOf([work('c', 2000), work('a', 2000), work('b', 2000), work('s', 2001)], [
      ['a', 'b'],
      ['b', 'c'],
      ['c', 'a'],
      ['s', 's'],
    ]);
    expect(ids(t)).toEqual(['a', 'b', 'c', 's']);
  });

  it('a later work does not jump ahead of a cycle: a <-> b (2000), b -> c (2001), d (2010)', () => {
    const t = trailOf([work('d', 2010), work('c', 2001), work('b', 2000), work('a', 2000)], [
      ['a', 'b'],
      ['b', 'a'],
      ['b', 'c'],
    ]);
    expect(ids(t)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('a work fed by a cycle comes after the whole cycle, even with a smaller id', () => {
    const t = trailOf([work('y', 2000), work('z', 2000), work('m', 2000), work('a', 2000)], [
      ['y', 'z'],
      ['z', 'y'],
      ['z', 'm'],
      ['m', 'a'],
    ]);
    expect(ids(t)).toEqual(['y', 'z', 'm', 'a']);
  });

  it('a repeated edge counts once', () => {
    expect(
      ids(
        trailOf([work('b', 2000), work('a', 2000)], [
          ['a', 'b'],
          ['a', 'b'],
        ]),
      ),
    ).toEqual(['a', 'b']);
  });

  it('a trail of one work with no edges is that work', () => {
    expect(ids(trailOf([work('solo', 1999)]))).toEqual(['solo']);
  });

  it('does not depend on the order of the input arrays', () => {
    const nodes = [work('a', 2000), work('b', 2000), work('c', 2001), work('d', 1999)];
    const edges: [string, string][] = [
      ['b', 'a'],
      ['d', 'c'],
    ];
    const expected = ids(trailOf(nodes, edges));
    expect(expected).toEqual(['d', 'b', 'a', 'c']);
    expect(ids(trailOf([...nodes].reverse(), [...edges].reverse()))).toEqual(expected);
  });

  it('does not change the trail it is given', () => {
    const t = trailOf([work('b', 2000), work('a', 2000), work('c', 2001)], [
      ['b', 'a'],
      ['a', 'c'],
    ]);
    const before = structuredClone(t);
    lineageOrder(t);
    expect(t).toEqual(before);
  });

  it('ties by plain string comparison (code units), not localeCompare', () => {
    // 'B' (66) < 'a' (97) < 'Á' (193); a locale order would give a, Á, B.
    expect(ids(trailOf([work('Á', 2000), work('a', 2000), work('B', 2000)]))).toEqual(['B', 'a', 'Á']);
  });
});
