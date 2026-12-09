import type { MouseEvent } from 'react';
import type { TrailNode } from './types';

// The way back is an in-app hash link: never "/", which inside the
// portfolio's iframe would load the portfolio itself in the frame.
export function NotFound({ backHref, backLabel }: { backHref: string; backLabel: string }) {
  return (
    <header className="app-head">
      <p className="app-head__eyebrow">Ohara</p>
      <h1 className="app-head__title">Endereço não encontrado</h1>
      <p className="app-head__meta">Este endereço não leva a nenhuma trilha, obra ou parte.</p>
      <p className="status__actions">
        <a className="app-head__back" href={backHref}>
          {backLabel}
        </a>
      </p>
    </header>
  );
}

/**
 * Placeholder screen of one part of a work's dossier: which work, which part
 * and the way back to the trail. The dossier content is not in the data yet.
 */
export function DossierPart({
  work,
  part,
  total,
  trailHref,
  onBack,
}: {
  work: TrailNode;
  part: number;
  total: number;
  trailHref: string;
  onBack: () => void;
}) {
  const back = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    onBack();
  };
  return (
    <header className="app-head">
      <a className="app-head__back" href={trailHref} onClick={back}>
        ← trilha
      </a>
      <p className="app-head__eyebrow">Dossiê</p>
      <h1 className="app-head__title">{work.label}</h1>
      <p className="app-head__meta">
        Parte {part} de {total}
      </p>
    </header>
  );
}

/** Link to the app on its own, at the current address; shown only in a frame. */
export function OpenOutside({ href }: { href: string }) {
  return (
    <p className="open-outside">
      <a href={href} target="_blank" rel="noopener noreferrer">
        abrir fora do portfólio ↗
      </a>
    </p>
  );
}
