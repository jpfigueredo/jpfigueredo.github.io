import type { MouseEvent } from 'react';
import { partToOpen, type TrailItem, type TrailPlan } from '../domain/study';
import { readAtSource } from '../sourceLink';
import { toHash } from '../routes';

const partsText = (n: number) => (n === 1 ? '1 parte' : `${n} partes`);

function NextStep({ item, onStart }: { item: TrailItem; onStart: (workId: string, part: number) => void }) {
  const { dossier } = item;
  if (!dossier) return null;
  const part = partToOpen(item);
  const href = toHash({ kind: 'part', workId: item.work.id, part });
  const start = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    onStart(item.work.id, part);
  };
  return (
    <div className="work__next">
      <span className="work__size">
        {partsText(dossier.parts)}
        {dossier.minutes !== undefined ? ` · ≈ ${dossier.minutes} min` : null}
      </span>
      <a className="btn btn--free" href={href} onClick={start}>
        {item.partsRead > 0 ? `Continuar · parte ${part}` : 'Começar'}
      </a>
    </div>
  );
}

function SourceLink({ item }: { item: TrailItem }) {
  const link = readAtSource(item.work.sources);
  if (!link) return null;
  return (
    <a
      className="work__source"
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${link.label}: ${item.work.label}`}
    >
      {link.label} ↗
    </a>
  );
}

/**
 * The trail as an ordered list. Each work opens with its own button, whose
 * accessible name is "<title> (<year>)"; the links (start a part, read at the
 * source) sit next to it, never inside it.
 */
export function TrailList({
  plan,
  onOpen,
  onStart,
}: {
  plan: TrailPlan;
  onOpen: (workId: string) => void;
  onStart: (workId: string, part: number) => void;
}) {
  return (
    <section className="trail-list">
      {plan.done ? <p className="trail-list__done">Trilha concluída: você estudou todas as obras.</p> : null}
      <ol className="trail-list__items" aria-label="Obras em ordem de linhagem">
        {plan.items.map((item) => {
          const { work } = item;
          const preparing = !item.studied && item.dossier === null;
          const state = item.studied ? 'studied' : item.isNext ? 'next' : preparing ? 'preparing' : 'waiting';
          return (
            <li key={work.id} className={`work work--${state}`}>
              <button
                type="button"
                className="work__open"
                aria-label={`${work.label} (${work.year})`}
                onClick={() => onOpen(work.id)}
              >
                <span className="work__year">{work.year}</span>
                <span className="work__title">{work.label}</span>
                {work.author ? <span className="work__author">{work.author}</span> : null}
              </button>
              {item.studied || item.isNext || preparing ? (
                <p className="work__status">
                  {item.studied ? <span className="badge badge--studied">estudada</span> : null}
                  {item.isNext ? (
                    <span className="badge badge--next">{plan.fresh ? 'comece aqui' : 'próxima'}</span>
                  ) : null}
                  {preparing ? <span className="badge badge--preparing">em preparo</span> : null}
                  {preparing ? <SourceLink item={item} /> : null}
                </p>
              ) : null}
              {item.isNext ? <NextStep item={item} onStart={onStart} /> : null}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
