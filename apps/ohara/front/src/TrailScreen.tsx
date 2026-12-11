import { useMemo } from 'react';
import { loadTrail } from './data/loadTrail';
import { lineageOrder } from './domain/lineage';
import { planTrail, type DossierCatalog, type ProgressReader } from './domain/study';
import { TrailList } from './components/TrailList';
import { NodeModal } from './components/NodeModal';

// The open work comes from the address (selectedId); opening, moving to a
// related work, starting a part and closing are navigations the caller performs.
export function TrailScreen({
  trailId,
  selectedId,
  dossiers,
  progress,
  onOpen,
  onStart,
  onClose,
  onBack,
}: {
  trailId: string;
  selectedId: string | null;
  dossiers: DossierCatalog;
  progress: ProgressReader;
  onOpen: (workId: string) => void;
  onStart: (workId: string, part: number) => void;
  onClose: () => void;
  onBack?: () => void;
}) {
  const trail = useMemo(() => loadTrail(trailId), [trailId]);
  const ordered = useMemo(() => lineageOrder(trail), [trail]);
  const plan = planTrail(ordered, dossiers, progress);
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
        <p className="app-head__meta">{ordered.length} obras · em ordem de linhagem, das raízes à fronteira</p>
      </header>

      <TrailList plan={plan} onOpen={onOpen} onStart={onStart} />

      <NodeModal node={selected} trail={trail} onClose={onClose} onNavigate={onOpen} />
    </>
  );
}
