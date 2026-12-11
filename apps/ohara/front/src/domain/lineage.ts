import type { Trail, TrailNode } from '../types';

/** Older first; within a year, the smaller id first (plain string comparison, not localeCompare). */
function before(a: TrailNode, b: TrailNode): boolean {
  return a.year !== b.year ? a.year < b.year : a.id < b.id;
}

/**
 * The works of a trail in lineage order: every work comes after the works it
 * builds on, and among the works that are free to go next, the oldest goes
 * first (the smaller id on a tie).
 *
 * - Edges keep the chronology rule: only `from.year <= to.year` counts, and an
 *   edge to or from a work that is not in the trail is ignored.
 * - With that rule a cycle can only join works of the same year. A cycle is
 *   taken as one block, placed where its oldest member would go and listed
 *   inside in (year, id) order, so a work that descends from the cycle still
 *   comes after it and never ahead of older works.
 * - Every work appears exactly once; the input is not changed, and the order
 *   of the input arrays does not change the result.
 */
export function lineageOrder(trail: Trail): TrailNode[] {
  const byId = new Map<string, TrailNode>();
  for (const n of trail.nodes) if (!byId.has(n.id)) byId.set(n.id, n);
  const nodes = [...byId.values()];

  const next = new Map<string, Set<string>>(nodes.map((n) => [n.id, new Set<string>()]));
  for (const e of trail.edges) {
    const a = byId.get(e.from);
    const b = byId.get(e.to);
    if (a && b && a.year <= b.year) next.get(a.id)!.add(b.id);
  }

  // 1. Strongly connected components (Tarjan, iterative): each cycle becomes one block.
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const blockOf = new Map<string, number>();
  const blocks: TrailNode[][] = [];
  let counter = 0;

  for (const root of nodes) {
    if (index.has(root.id)) continue;
    const work: { id: string; succ: Iterator<string> }[] = [];
    const enter = (id: string) => {
      index.set(id, counter);
      low.set(id, counter);
      counter++;
      stack.push(id);
      onStack.add(id);
      work.push({ id, succ: next.get(id)!.values() });
    };
    enter(root.id);
    while (work.length > 0) {
      const top = work[work.length - 1];
      const step = top.succ.next();
      if (!step.done) {
        const to = step.value;
        if (!index.has(to)) enter(to);
        else if (onStack.has(to)) low.set(top.id, Math.min(low.get(top.id)!, index.get(to)!));
        continue;
      }
      work.pop();
      if (work.length > 0) {
        const parent = work[work.length - 1].id;
        low.set(parent, Math.min(low.get(parent)!, low.get(top.id)!));
      }
      if (low.get(top.id) === index.get(top.id)) {
        const block: TrailNode[] = [];
        let id: string;
        do {
          id = stack.pop()!;
          onStack.delete(id);
          blockOf.set(id, blocks.length);
          block.push(byId.get(id)!);
        } while (id !== top.id);
        block.sort((a, b) => (before(a, b) ? -1 : 1));
        blocks.push(block);
      }
    }
  }

  // 2. Kahn over the blocks; among the free ones, the one whose first work goes first.
  const blockNext = blocks.map(() => new Set<number>());
  const indegree = blocks.map(() => 0);
  for (const [from, tos] of next) {
    for (const to of tos) {
      const a = blockOf.get(from)!;
      const b = blockOf.get(to)!;
      if (a !== b && !blockNext[a].has(b)) {
        blockNext[a].add(b);
        indegree[b]++;
      }
    }
  }

  const ready = blocks.map((_, i) => i).filter((i) => indegree[i] === 0);
  const order: TrailNode[] = [];
  while (ready.length > 0) {
    let best = 0;
    for (let i = 1; i < ready.length; i++) {
      if (before(blocks[ready[i]][0], blocks[ready[best]][0])) best = i;
    }
    const [b] = ready.splice(best, 1);
    order.push(...blocks[b]);
    for (const to of blockNext[b]) {
      indegree[to]--;
      if (indegree[to] === 0) ready.push(to);
    }
  }
  return order;
}
