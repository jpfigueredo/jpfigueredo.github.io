import type { Trail } from '../types';

/** Conexões de um nó no DAG (from = pré-requisito, to = descendente). */
export function connections(nodeId: string, trail: Trail) {
  const references = trail.edges.filter((e) => e.to === nodeId).map((e) => e.from);
  const referencedBy = trail.edges.filter((e) => e.from === nodeId).map((e) => e.to);
  return { references, referencedBy };
}
