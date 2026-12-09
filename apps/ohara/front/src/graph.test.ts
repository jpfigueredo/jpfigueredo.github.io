import { describe, it, expect } from 'vitest';
import { loadTrail } from './data/loadTrail';
import { connections } from './domain/graph';
import type { Trail } from './types';

const trail = loadTrail();

describe('graph / connections', () => {
  it('mapeia conexões (pré-requisito × descendente)', () => {
    const c = connections('kleppmann-2017', trail);
    expect(c.references.length).toBeGreaterThan(0);
  });

  it('separa de onde a obra vem (references) e para onde leva (referencedBy)', () => {
    const t: Trail = {
      trail: { id: 't', title: 'T', tags: [] },
      nodes: [],
      edges: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
        { from: 'd', to: 'b' },
      ],
    };
    expect(connections('b', t)).toEqual({ references: ['a', 'd'], referencedBy: ['c'] });
    expect(connections('a', t)).toEqual({ references: [], referencedBy: ['b'] });
  });
});

describe('contrato do dado', () => {
  it('toda fonte livre tem URL http (nunca inventada)', () => {
    const free = trail.nodes.flatMap((n) => n.sources).filter((s) => s.sourceType === 'free');
    expect(free.length).toBeGreaterThan(0);
    for (const s of free) {
      expect(typeof s.url === 'string' && s.url.startsWith('http')).toBe(true);
    }
  });

  it('mantém pelo menos uma raiz e uma fronteira', () => {
    expect(trail.nodes.some((n) => n.year <= 1945)).toBe(true);
    expect(trail.nodes.some((n) => n.year >= 2020)).toBe(true);
  });

  it('explicadores: existem, e todo explicador livre tem URL', () => {
    const withRamps = trail.nodes.filter((n) => (n.explainers?.length ?? 0) > 0);
    expect(withRamps.length).toBeGreaterThan(0);
    const freeEx = trail.nodes.flatMap((n) => n.explainers ?? []).filter((e) => e.sourceType === 'free');
    for (const e of freeEx) {
      expect(typeof e.url === 'string' && e.url.startsWith('http')).toBe(true);
    }
  });
});
