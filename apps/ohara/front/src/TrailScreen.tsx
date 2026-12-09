import { useMemo } from 'react';
import { loadTrail } from './data/loadTrail';
import { buildLayout } from './domain/graph';
import { TrailCanvas } from './components/TrailCanvas';
import { NodeModal } from './components/NodeModal';

// The open work comes from the address (selectedId); opening, moving to a
// related work and closing are navigations the caller performs.
export function TrailScreen({
  trailId,
  selectedId,
  onOpen,
  onClose,
  onBack,
}: {
  trailId: string;
  selectedId: string | null;
  onOpen: (workId: string) => void;
  onClose: () => void;
  onBack?: () => void;
}) {
  const trail = useMemo(() => loadTrail(trailId), [trailId]);
  const layout = useMemo(() => buildLayout(trail), [trail]);
  const byId = useMemo(() => new Map(trail.nodes.map((n) => [n.id, n])), [trail]);
  const selected = selectedId === null ? null : (byId.get(selectedId) ?? null);

  return (
    <>
      <header className="app-head">
        {onBack ? (
          <button type="button" className="app-head__back" onClick={onBack}>
            ← trilhas
          </button>
        ) : null}
        <p className="app-head__eyebrow">Trilha de leitura · obras de referência</p>
        <h1 className="app-head__title">{trail.trail.title}</h1>
        <p className="app-head__meta">
          {trail.nodes.length} obras · {trail.edges.length} conexões · raízes → fronteira
        </p>
      </header>

      <TrailCanvas layout={layout} onSelect={(node) => onOpen(node.id)} />

      <NodeModal node={selected} trail={trail} onClose={onClose} onNavigate={onOpen} />
    </>
  );
}
