import { describe, expect, it } from 'vitest';
import { loadTrail } from './data/loadTrail';
import { lineageOrder } from './domain/lineage';
import {
  NO_DOSSIERS,
  NO_PROGRESS,
  dossierOf,
  partCountFrom,
  partToOpen,
  planTrail,
  type Dossier,
  type DossierCatalog,
  type ProgressReader,
  type TrailPlan,
  type WorkProgress,
} from './domain/study';
import type { TrailNode } from './types';

const L = 'lamport-1978';
const PAXOS = 'paxos-2001';
const ORDER = lineageOrder(loadTrail());
const ALL_IDS = ORDER.map((n) => n.id);

const catalog =
  (entries: Record<string, Dossier>): DossierCatalog =>
  (id) =>
    Object.prototype.hasOwnProperty.call(entries, id) ? entries[id] : null;

const progressOf =
  (entries: Record<string, Partial<WorkProgress>>): ProgressReader =>
  (id) => ({ studied: false, partsRead: 0, ...(Object.prototype.hasOwnProperty.call(entries, id) ? entries[id] : {}) });

const studiedAll = (except: string[] = []) =>
  progressOf(Object.fromEntries(ALL_IDS.filter((id) => !except.includes(id)).map((id) => [id, { studied: true }])));

const nextIds = (plan: TrailPlan) => plan.items.filter((i) => i.isNext).map((i) => i.work.id);

const LAMPORT3 = catalog({ [L]: { parts: 3, minutes: 45 } });

describe('the next work', () => {
  it('with no dossier and no progress (today), is the first work, and the only one', () => {
    const plan = planTrail(ORDER, NO_DOSSIERS, NO_PROGRESS);
    expect(nextIds(plan)).toEqual(['turing-1936']);
    expect(plan.fresh).toBe(true);
    expect(plan.next?.dossier).toBeNull();
    expect(plan.done).toBe(false);
  });

  it('with only Lamport 1978 having a dossier and no progress, is Lamport; the works before it are not next', () => {
    const plan = planTrail(ORDER, LAMPORT3, NO_PROGRESS);
    expect(nextIds(plan)).toEqual([L]);
    expect(plan.fresh).toBe(true);
    const before = plan.items.slice(0, ALL_IDS.indexOf(L));
    expect(before.length).toBeGreaterThan(0);
    for (const item of before) {
      expect(item.dossier).toBeNull();
      expect(item.studied).toBe(false);
      expect(item.isNext).toBe(false);
    }
  });

  it('once the only work with a dossier is studied, falls back to the first work not studied', () => {
    const plan = planTrail(ORDER, LAMPORT3, progressOf({ [L]: { studied: true } }));
    expect(nextIds(plan)).toEqual(['turing-1936']);
    expect(plan.fresh).toBe(false);
    expect(plan.items.find((i) => i.work.id === L)?.studied).toBe(true);
  });

  it('with Lamport studied and a later work with a dossier, is that later work', () => {
    const plan = planTrail(ORDER, catalog({ [L]: { parts: 3 }, [PAXOS]: { parts: 2 } }), progressOf({ [L]: { studied: true } }));
    expect(nextIds(plan)).toEqual([PAXOS]);
    expect(plan.fresh).toBe(false);
  });

  it('with every work studied, there is none and the trail is done', () => {
    const plan = planTrail(ORDER, LAMPORT3, studiedAll());
    expect(nextIds(plan)).toEqual([]);
    expect(plan.next).toBeNull();
    expect(plan.done).toBe(true);
  });

  it('with every work studied but the last in lineage, is the last', () => {
    const last = ALL_IDS[ALL_IDS.length - 1];
    const plan = planTrail(ORDER, NO_DOSSIERS, studiedAll([last]));
    expect(nextIds(plan)).toEqual([last]);
    expect(plan.done).toBe(false);
  });

  it('in a trail of one work with a dossier: first the place to start, then done', () => {
    const solo: TrailNode[] = [ORDER[0]];
    const dossiers = catalog({ [solo[0].id]: { parts: 1 } });
    const fresh = planTrail(solo, dossiers, NO_PROGRESS);
    expect(nextIds(fresh)).toEqual([solo[0].id]);
    expect(fresh.fresh).toBe(true);
    const done = planTrail(solo, dossiers, progressOf({ [solo[0].id]: { studied: true } }));
    expect(done.next).toBeNull();
    expect(done.done).toBe(true);
  });

  it('in a trail of one work with no dossier, that work is the place to start', () => {
    const plan = planTrail([ORDER[0]], NO_DOSSIERS, NO_PROGRESS);
    expect(nextIds(plan)).toEqual([ORDER[0].id]);
    expect(plan.next?.dossier).toBeNull();
    expect(plan.fresh).toBe(true);
  });

  it('a work with no dossier marked studied is studied, and never the next', () => {
    const plan = planTrail(ORDER, NO_DOSSIERS, progressOf({ 'turing-1936': { studied: true } }));
    expect(plan.items[0].studied).toBe(true);
    expect(nextIds(plan)).toEqual(['von-neumann-1945']);
  });

  it('an empty trail is neither done nor has a next work', () => {
    const plan = planTrail([], NO_DOSSIERS, NO_PROGRESS);
    expect(plan.next).toBeNull();
    expect(plan.done).toBe(false);
  });
});

describe('exactly one next work while one is not studied', () => {
  const scenarios: [string, DossierCatalog, ProgressReader, number][] = [
    ['no dossier, no progress', NO_DOSSIERS, NO_PROGRESS, 1],
    ['Lamport, no progress', LAMPORT3, NO_PROGRESS, 1],
    ['Lamport studied', LAMPORT3, progressOf({ [L]: { studied: true } }), 1],
    ['Lamport half read', LAMPORT3, progressOf({ [L]: { partsRead: 1 } }), 1],
    ['all studied', LAMPORT3, studiedAll(), 0],
    ['all studied but Lamport', LAMPORT3, studiedAll([L]), 1],
  ];

  it('has scenarios', () => {
    expect(scenarios.length).toBeGreaterThan(0);
  });

  it.each(scenarios)('%s', (_name, dossiers, progress, expected) => {
    expect(nextIds(planTrail(ORDER, dossiers, progress))).toHaveLength(expected);
  });
});

describe('the part the next work leads to', () => {
  const lamport = (progress: Partial<WorkProgress>) => {
    const plan = planTrail(ORDER, LAMPORT3, progressOf({ [L]: progress }));
    expect(plan.next?.work.id).toBe(L);
    return plan;
  };

  it('with one part read, is part 2 and the trail is no longer fresh', () => {
    const plan = lamport({ partsRead: 1 });
    expect(plan.fresh).toBe(false);
    expect(plan.next!.partsRead).toBe(1);
    expect(partToOpen(plan.next!)).toBe(2);
  });

  it('with nothing read, is part 1', () => {
    expect(partToOpen(lamport({ partsRead: 0 }).next!)).toBe(1);
  });

  it('with every part read but not studied, stays on the last part', () => {
    expect(partToOpen(lamport({ partsRead: 3 }).next!)).toBe(3);
  });

  it('with more parts read than the dossier has, stays on the last part (never one past it)', () => {
    const plan = lamport({ partsRead: 99 });
    expect(plan.next!.partsRead).toBe(3);
    expect(partToOpen(plan.next!)).toBe(3);
  });

  const invalid: [string, number][] = [
    ['negative', -1],
    ['fractional', 1.5],
    ['NaN', Number.NaN],
    ['infinite', Number.POSITIVE_INFINITY],
  ];

  it('has invalid counts to try', () => {
    expect(invalid.length).toBeGreaterThan(0);
  });

  it.each(invalid)('a %s count of parts read counts as nothing read', (_name, partsRead) => {
    const plan = lamport({ partsRead });
    expect(plan.next!.partsRead).toBe(0);
    expect(plan.fresh).toBe(true);
    expect(partToOpen(plan.next!)).toBe(1);
  });
});

describe('what counts as a dossier', () => {
  const entries: [string, Dossier | null][] = [
    ['null', null],
    ['zero parts', { parts: 0 }],
    ['negative parts', { parts: -2 }],
    ['NaN parts', { parts: Number.NaN }],
    ['fractional parts', { parts: 1.5 }],
  ];

  it('has entries to try', () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  it.each(entries)('%s is no dossier (in preparation, 0 parts for the route)', (_name, entry) => {
    const dossiers: DossierCatalog = (id) => (id === L ? entry : null);
    expect(dossierOf(dossiers, L)).toBeNull();
    expect(partCountFrom(dossiers)(L)).toBe(0);
    expect(planTrail(ORDER, dossiers, NO_PROGRESS).items.find((i) => i.work.id === L)?.dossier).toBeNull();
  });

  it('keeps the minutes only when they are a positive number', () => {
    expect(dossierOf(() => ({ parts: 3, minutes: 45 }), L)).toEqual({ parts: 3, minutes: 45 });
    expect(dossierOf(() => ({ parts: 3, minutes: 0 }), L)).toEqual({ parts: 3 });
    expect(dossierOf(() => ({ parts: 3, minutes: Number.NaN }), L)).toEqual({ parts: 3 });
    expect(dossierOf(() => ({ parts: 3 }), L)).toEqual({ parts: 3 });
  });

  it('the part count for the route comes from the same catalog', () => {
    expect(partCountFrom(LAMPORT3)(L)).toBe(3);
    expect(partCountFrom(LAMPORT3)(PAXOS)).toBe(0);
    expect(partCountFrom(NO_DOSSIERS)(L)).toBe(0);
  });
});
