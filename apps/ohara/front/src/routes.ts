// Addresses of the app, kept in the URL hash so a link (or a new tab) lands on
// the same screen:
//   #/ or empty                    start (the trail itself while there is only one)
//   #/trilhas/<trailId>            a trail
//   #/obras/<workId>               the trail that holds the work, with the work open
//   #/obras/<workId>/partes/<n>    part n (1, 2, 3...) of the work's dossier
// Anything else is "not found". Ids read from the address are only compared
// with the loaded data: never put into HTML or into a path.

export type Route =
  | { kind: 'home' }
  | { kind: 'trail'; trailId: string }
  | { kind: 'work'; workId: string }
  | { kind: 'part'; workId: string; part: number }
  | { kind: 'notFound' };

export type ValidRoute = Exclude<Route, { kind: 'notFound' }>;

// Same pattern as the ids in the data schema.
const SEGMENT = /^[a-z0-9-]+$/;
// Ordinal without leading zero; at most 9 digits, so Number() is exact.
const PART = /^[1-9][0-9]{0,8}$/;

const NOT_FOUND: Route = { kind: 'notFound' };

function decodeSegments(path: string): string[] | null {
  // Split first, then decode each segment: an encoded "/" (%2F) stays inside
  // its segment and fails the pattern instead of becoming a separator.
  const out: string[] = [];
  for (const raw of path.split('/')) {
    let seg: string;
    try {
      seg = decodeURIComponent(raw);
    } catch {
      return null;
    }
    if (!SEGMENT.test(seg)) return null;
    out.push(seg);
  }
  return out;
}

export function parseRoute(hash: string): Route {
  if (hash === '' || hash === '#' || hash === '#/') return { kind: 'home' };
  if (!hash.startsWith('#/')) return NOT_FOUND;
  let path = hash.slice(2);
  // One trailing slash is tolerated, not more.
  if (path.endsWith('/')) path = path.slice(0, -1);
  if (path === '') return NOT_FOUND;
  const segs = decodeSegments(path);
  if (!segs) return NOT_FOUND;

  if (segs.length === 2 && segs[0] === 'trilhas') return { kind: 'trail', trailId: segs[1] };
  if (segs.length === 2 && segs[0] === 'obras') return { kind: 'work', workId: segs[1] };
  if (segs.length === 4 && segs[0] === 'obras' && segs[2] === 'partes' && PART.test(segs[3])) {
    return { kind: 'part', workId: segs[1], part: Number(segs[3]) };
  }
  return NOT_FOUND;
}

export function toHash(route: ValidRoute): string {
  switch (route.kind) {
    case 'home':
      return '#/';
    case 'trail':
      return `#/trilhas/${encodeURIComponent(route.trailId)}`;
    case 'work':
      return `#/obras/${encodeURIComponent(route.workId)}`;
    case 'part':
      return `#/obras/${encodeURIComponent(route.workId)}/partes/${route.part}`;
  }
}
