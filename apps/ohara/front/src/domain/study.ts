import type { TrailNode } from '../types';

/** The dossier of a work: how many parts it has and, when known, about how long it takes. */
export interface Dossier {
  parts: number;
  minutes?: number;
}

/**
 * The single source of dossiers: the trail list and the part route both read
 * it, so they cannot disagree. `null`, or a part count that is not a positive
 * integer, means the work has no dossier.
 */
export type DossierCatalog = (workId: string) => Dossier | null;

/** What the reader has done with a work (read only; storing it is not done here). */
export interface WorkProgress {
  studied: boolean;
  partsRead: number;
}

export type ProgressReader = (workId: string) => WorkProgress;

/** How many parts the dossier of a work has (0: no dossier). */
export type PartCount = (workId: string) => number;

export const NO_DOSSIERS: DossierCatalog = () => null;
export const NO_PROGRESS: ProgressReader = () => ({ studied: false, partsRead: 0 });

/** The dossier of a work, or null when it has none or the entry is not valid. */
export function dossierOf(catalog: DossierCatalog, workId: string): Dossier | null {
  const d = catalog(workId);
  if (!d || !Number.isInteger(d.parts) || d.parts <= 0) return null;
  const { minutes } = d;
  return typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0
    ? { parts: d.parts, minutes }
    : { parts: d.parts };
}

export function partCountFrom(catalog: DossierCatalog): PartCount {
  return (workId) => dossierOf(catalog, workId)?.parts ?? 0;
}

export interface TrailItem {
  work: TrailNode;
  dossier: Dossier | null;
  studied: boolean;
  /** Parts read, an integer from 0 to the dossier's part count (0 with no dossier). */
  partsRead: number;
  isNext: boolean;
}

export interface TrailPlan {
  items: TrailItem[];
  /** The work to study next, or null when every work is studied. */
  next: TrailItem | null;
  /** Nothing studied and nothing read yet: the next work is where to start. */
  fresh: boolean;
  /** Every work is studied (and there is at least one). */
  done: boolean;
}

/**
 * Marks each work (already in lineage order) and picks the next one: the
 * first work with a dossier that is not studied; when no such work is left,
 * the first work not studied, dossier or not. So there is exactly one next
 * work while any work is not studied, and none once all are.
 */
export function planTrail(ordered: TrailNode[], catalog: DossierCatalog, progress: ProgressReader): TrailPlan {
  const items: TrailItem[] = ordered.map((work) => {
    const dossier = dossierOf(catalog, work.id);
    const p = progress(work.id);
    const read = p?.partsRead;
    const partsRead =
      dossier && typeof read === 'number' && Number.isInteger(read) && read > 0 ? Math.min(read, dossier.parts) : 0;
    return { work, dossier, studied: p?.studied === true, partsRead, isNext: false };
  });

  const next = items.find((i) => !i.studied && i.dossier !== null) ?? items.find((i) => !i.studied) ?? null;
  if (next) next.isNext = true;

  return {
    items,
    next,
    fresh: items.every((i) => !i.studied && i.partsRead === 0),
    done: items.length > 0 && next === null,
  };
}

/** The part the next work's button leads to: 1 to start, or the one after the last read. */
export function partToOpen(item: TrailItem): number {
  if (!item.dossier) return 1;
  return item.partsRead > 0 ? Math.min(item.partsRead + 1, item.dossier.parts) : 1;
}
