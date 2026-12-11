import { useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { OharaHome } from './OharaHome';
import { TrailScreen } from './TrailScreen';
import { DossierPart, NotFound, OpenOutside } from './StatusScreens';
import { TRAILS, type TrailCard } from './trails';
import { loadTrail } from './data/loadTrail';
import { parseRoute, toHash, type Route } from './routes';
import { closeLayer, ensureBaseUnderLayer, go, openLayer, useRouter } from './router';
import { isFramed } from './frame';
import type { TrailNode } from './types';
import {
  NO_DOSSIERS,
  NO_PROGRESS,
  partCountFrom,
  type DossierCatalog,
  type PartCount,
  type ProgressReader,
} from './domain/study';

type Screen =
  | { kind: 'home' }
  | { kind: 'trail'; trailId: string; selectedId: string | null }
  | { kind: 'part'; trailId: string; work: TrailNode; part: number; total: number }
  | { kind: 'notFound' };

const NOT_FOUND: Screen = { kind: 'notFound' };

// Ids from the address are only compared with the catalog and the loaded data
// (some/find), never used as an object key.
function findWork(trails: TrailCard[], workId: string): { trailId: string; work: TrailNode } | null {
  for (const t of trails) {
    const work = loadTrail(t.id).nodes.find((n) => n.id === workId);
    if (work) return { trailId: t.id, work };
  }
  return null;
}

function resolve(route: Route, trails: TrailCard[], partCount: PartCount): Screen {
  switch (route.kind) {
    case 'home':
      // Com uma única trilha não há o que escolher: o início é a própria trilha.
      return trails.length === 1 ? { kind: 'trail', trailId: trails[0].id, selectedId: null } : { kind: 'home' };
    case 'trail':
      // Against the catalog: loadTrail answers any id with the seed.
      return trails.some((t) => t.id === route.trailId)
        ? { kind: 'trail', trailId: route.trailId, selectedId: null }
        : NOT_FOUND;
    case 'work': {
      const found = findWork(trails, route.workId);
      return found ? { kind: 'trail', trailId: found.trailId, selectedId: found.work.id } : NOT_FOUND;
    }
    case 'part': {
      const found = findWork(trails, route.workId);
      if (!found) return NOT_FOUND;
      const total = partCount(found.work.id);
      return route.part <= total ? { kind: 'part', ...found, part: route.part, total } : NOT_FOUND;
    }
    case 'notFound':
      return NOT_FOUND;
  }
}

const trailHash = (trailId: string) => toHash({ kind: 'trail', trailId });

// The data has no dossier and nothing stores progress yet: both default to empty.
export default function App({
  trails = TRAILS,
  dossiers = NO_DOSSIERS,
  progress = NO_PROGRESS,
}: {
  trails?: TrailCard[];
  dossiers?: DossierCatalog;
  progress?: ProgressReader;
}) {
  const { hash, closing } = useRouter();
  // The part route counts parts from the same catalog the trail list shows.
  const partCount = useMemo(() => partCountFrom(dossiers), [dossiers]);
  const [framed] = useState(() => isFramed());

  // A direct entry into a work or a part gets the trail under it, once.
  const entryChecked = useRef(false);
  useEffect(() => {
    if (entryChecked.current) return;
    entryChecked.current = true;
    const first = resolve(parseRoute(window.location.hash), trails, partCount);
    if (first.kind === 'part' || (first.kind === 'trail' && first.selectedId !== null)) {
      ensureBaseUnderLayer(trailHash(first.trailId));
    }
  }, [trails, partCount]);

  let s = resolve(parseRoute(hash), trails, partCount);
  // While the back() that closes a layer is on its way, show the trail.
  if (closing && s.kind === 'trail') s = { ...s, selectedId: null };
  if (closing && s.kind === 'part') s = { kind: 'trail', trailId: s.trailId, selectedId: null };

  let screen;
  if (s.kind === 'trail') {
    const base = trailHash(s.trailId);
    const workOpen = s.selectedId !== null;
    screen = (
      <TrailScreen
        key={s.trailId}
        trailId={s.trailId}
        selectedId={s.selectedId}
        dossiers={dossiers}
        progress={progress}
        onOpen={(workId) => openLayer(toHash({ kind: 'work', workId }), workOpen)}
        onStart={(workId, part) => openLayer(toHash({ kind: 'part', workId, part }), workOpen)}
        onClose={() => closeLayer(base)}
        onBack={trails.length > 1 ? () => go(toHash({ kind: 'home' })) : undefined}
      />
    );
  } else if (s.kind === 'part') {
    const base = trailHash(s.trailId);
    screen = (
      <DossierPart work={s.work} part={s.part} total={s.total} trailHref={base} onBack={() => closeLayer(base)} />
    );
  } else if (s.kind === 'home') {
    screen = <OharaHome trails={trails} onSelect={(trailId) => go(trailHash(trailId))} />;
  } else {
    screen = (
      <NotFound
        backHref={toHash({ kind: 'home' })}
        backLabel={trails.length > 1 ? '← ir para as trilhas' : '← ir para a trilha'}
      />
    );
  }

  // Sem isto o framer-motion ignora prefers-reduced-motion (o padrão dele é
  // "never"); com "user", transformações vão direto ao valor final.
  return (
    <MotionConfig reducedMotion="user">
      <div className="ohara">
        {framed ? <OpenOutside href={window.location.href} /> : null}
        {screen}
      </div>
    </MotionConfig>
  );
}
