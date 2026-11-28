import { loadConfigFromFile } from 'vite';
import { describe, expect, it } from 'vitest';
import { apps, iframeSrc } from '../src/index';

// Where each embedded app lives in the monorepo. scripts/compose-pages.sh
// publishes apps/<dir>/dist at /apps/<dir>/, so the build-mode src must point
// there.
const appDirs = {
  ohara: 'apps/ohara/front',
  kafkaViz: 'apps/kafka-viz',
} as const satisfies Record<keyof typeof apps, string>;

const appKeys = Object.keys(appDirs) as (keyof typeof apps)[];

const repoFile = (rel: string) => decodeURIComponent(new URL(`../../../${rel}`, import.meta.url).pathname);

async function devServerConfig(dir: string) {
  const loaded = await loadConfigFromFile(
    { command: 'serve', mode: 'development' },
    repoFile(`${dir}/vite.config.ts`),
    repoFile(dir),
    'silent',
  );
  if (!loaded) throw new Error(`no vite config in ${dir}`);
  return loaded.config;
}

describe('iframeSrc in a build', () => {
  it('is a same-origin path under the app basePath', () => {
    expect(iframeSrc(apps.ohara, 'build')).toBe('/apps/ohara/front/index.html');
    expect(iframeSrc(apps.kafkaViz, 'build')).toBe('/apps/kafka-viz/index.html');
  });

  it('resolves to the origin serving the site, for every app', () => {
    for (const origin of ['http://127.0.0.1:4173', 'https://jpfigueredo.github.io']) {
      for (const key of appKeys) {
        const src = iframeSrc(apps[key], 'build');
        expect(src.startsWith('/') && !src.startsWith('//'), `${key}: ${src}`).toBe(true);
        expect(new URL(src, `${origin}/projects/${key}`).origin).toBe(origin);
      }
    }
  });

  it('keeps the published URLs on GitHub Pages', () => {
    const page = 'https://jpfigueredo.github.io/projects/ohara';
    expect(new URL(iframeSrc(apps.ohara, 'build'), page).href).toBe(
      'https://jpfigueredo.github.io/apps/ohara/front/index.html',
    );
    expect(new URL(iframeSrc(apps.kafkaViz, 'build'), page).href).toBe(
      'https://jpfigueredo.github.io/apps/kafka-viz/index.html',
    );
  });

  it('matches where compose-pages publishes each app', () => {
    for (const key of appKeys) {
      expect(apps[key].basePath).toBe(`/${appDirs[key]}/`);
    }
  });
});

describe('iframeSrc in vite dev', () => {
  it("points at each app's own dev server", () => {
    expect(iframeSrc(apps.ohara, 'dev')).toBe('http://localhost:5174/index.html');
    expect(iframeSrc(apps.kafkaViz, 'dev')).toBe('http://localhost:5175/apps/kafka-viz/index.html');
  });

  it("uses the port each app's vite dev server is pinned to", async () => {
    for (const key of appKeys) {
      const { server, base } = await devServerConfig(appDirs[key]);
      const devUrl = new URL(apps[key].devUrl);
      expect(server?.strictPort, `${appDirs[key]}: server.strictPort`).toBe(true);
      expect(server?.port, `${appDirs[key]}: server.port`).toBe(Number(devUrl.port));
      // vite dev serves the app under its `base`; a relative base ('./') is served at '/'.
      const devBase = base && base.startsWith('/') ? base : '/';
      expect(devUrl.pathname, `${appDirs[key]}: dev path`).toBe(devBase);
    }
  });

  it("does not share a port with the site's dev server", async () => {
    const web = (await devServerConfig('web')).server;
    expect(web?.strictPort).toBe(true);
    const ports = [web?.port, ...appKeys.map((key) => Number(new URL(apps[key].devUrl).port))];
    expect(new Set(ports).size).toBe(ports.length);
  });
});
