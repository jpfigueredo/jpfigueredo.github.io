import { useState } from 'react';
import { MotionConfig } from 'framer-motion';
import { OharaHome } from './OharaHome';
import { TrailScreen } from './TrailScreen';
import { TRAILS, type TrailCard } from './trails';

export default function App({ trails = TRAILS }: { trails?: TrailCard[] }) {
  const [trailId, setTrailId] = useState<string | null>(null);

  // Com uma única trilha não há o que escolher: abre direto nela, sem "voltar".
  const screen =
    trails.length === 1 ? (
      <TrailScreen trailId={trails[0].id} />
    ) : trailId ? (
      <TrailScreen trailId={trailId} onBack={() => setTrailId(null)} />
    ) : (
      <OharaHome trails={trails} onSelect={setTrailId} />
    );

  // Sem isto o framer-motion ignora prefers-reduced-motion (o padrão dele é
  // "never"); com "user", transformações vão direto ao valor final.
  return (
    <MotionConfig reducedMotion="user">
      <div className="ohara">{screen}</div>
    </MotionConfig>
  );
}
