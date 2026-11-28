export const version = '1.0.0-beta.1';

// An app the site embeds in an iframe.
export interface EmbeddedApp {
  // Path the app is published under, on the same origin as the site
  // (scripts/compose-pages.sh copies apps/<dir>/dist to /apps/<dir>/).
  readonly basePath: string;
  // Where `yarn start:dev` serves the app: its own vite dev server, on the
  // port pinned (with strictPort) in the app's vite.config.ts.
  readonly devUrl: string;
}

// Kept until the site switches to iframeSrc().
interface EmbeddedAppWithProdSrc extends EmbeddedApp {
  readonly iframeSrcProd: string;
}

export const apps = {
  ohara: {
    basePath: '/apps/ohara/front/',
    devUrl: 'http://localhost:5174/',
    iframeSrcProd: 'https://jpfigueredo.github.io/apps/ohara/front/index.html',
  },
  kafkaViz: {
    basePath: '/apps/kafka-viz/',
    devUrl: 'http://localhost:5175/apps/kafka-viz/',
    iframeSrcProd: 'https://jpfigueredo.github.io/apps/kafka-viz/index.html',
  },
} as const satisfies Record<string, EmbeddedAppWithProdSrc>;

export type IframeMode = 'build' | 'dev';

// iframe src for an embedded app. A build gets a same-origin path, so the
// site served from any origin (GitHub Pages, `vite preview` of a local build)
// embeds the apps of that same build. `vite dev` has no /apps/ routes, so
// there the iframe points at the app's own dev server.
export function iframeSrc(app: EmbeddedApp, mode: IframeMode): string {
  return `${mode === 'dev' ? app.devUrl : app.basePath}index.html`;
}

export const api = {
  // Updated after deploy — use VITE_BFF_URL env var in dev to override
  bffBaseUrl: 'https://jpfig-bff-api.onrender.com',
  rustApiBaseUrl: 'https://jpfig-rust-api.onrender.com',
  edgeProxyUrl: 'https://edge-proxy.workers.dev',
} as const;

export const features = {
  kafkaViz: true,
} as const;
