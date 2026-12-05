import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import i18n from '../i18n/config';
import { oharaHash } from '../oharaHash';
import { IframeViewport } from './IframeViewport';
import { LegacyOharaRedirect, OHARA_FRAME_TITLE, OharaEmbed } from './OharaEmbed';

const SRC = '/apps/ohara/front/index.html';

function renderAt(url: string) {
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/projects/ohara" element={<OharaEmbed src={SRC} />} />
        <Route path="/projects/sw-timeline" element={<LegacyOharaRedirect />} />
      </Routes>
    </MemoryRouter>,
  );
  const frame = screen.getByTitle(OHARA_FRAME_TITLE) as HTMLIFrameElement;
  const link = screen.getByRole('link', { name: /outside the portfolio|fora do portfólio/ });
  return { frame, link };
}

afterEach(async () => {
  cleanup();
  await act(() => i18n.changeLanguage('en'));
});

describe('oharaHash', () => {
  it.each(['#/', '#/obras/lamport-1978', '#/obras/lamport-1978/partes/2', '#/trilhas/distributed-systems-architecture'])(
    'passes %s',
    (hash) => {
      expect(oharaHash(hash)).toBe(hash);
    },
  );

  it.each([
    '',
    '#',
    '#/x"><script>alert(1)</script>',
    '#javascript:alert(1)',
    '#/OBRAS/lamport-1978',
    '#/obras/lamport-1978?x=1',
    '#/obras/lamport%2D1978',
    '#/obras/lamport_1978',
    'x#/obras/lamport-1978',
    '#/obras/lamport-1978\n',
    '#/obras/lamport-1978#/x',
  ])('drops %j', (hash) => {
    expect(oharaHash(hash)).toBe('');
  });
});

describe('Ohara project page', () => {
  it('without a hash, embeds and links the app exactly at its index.html', () => {
    const { frame, link } = renderAt('/projects/ohara');
    expect(frame.getAttribute('src')).toBe(SRC);
    expect(link.getAttribute('href')).toBe(SRC);
  });

  it('hands a work part address on to the iframe and to the link', () => {
    const { frame, link } = renderAt('/projects/ohara#/obras/lamport-1978/partes/2');
    expect(frame.getAttribute('src')).toBe(`${SRC}#/obras/lamport-1978/partes/2`);
    expect(link.getAttribute('href')).toBe(`${SRC}#/obras/lamport-1978/partes/2`);
  });

  it('hands "#/" on as is', () => {
    const { frame } = renderAt('/projects/ohara#/');
    expect(frame.getAttribute('src')).toBe(`${SRC}#/`);
  });

  it('drops markup in the hash: plain src, and no script element in the page', () => {
    const { frame, link } = renderAt('/projects/ohara#/x"><script>alert(1)</script>');
    expect(frame.getAttribute('src')).toBe(SRC);
    expect(link.getAttribute('href')).toBe(SRC);
    expect(document.querySelector('script')).toBeNull();
  });

  it('drops a javascript: hash; the link stays inside the app path', () => {
    const { frame, link } = renderAt('/projects/ohara#javascript:alert(1)');
    expect(frame.getAttribute('src')).toBe(SRC);
    expect(link.getAttribute('href')!.startsWith('/apps/ohara/front/')).toBe(true);
  });

  it.each(['#/OBRAS/lamport-1978', '#/obras/lamport-1978?x', '#/obras/lamport%2D1978'])(
    'drops %s (upper case, query, percent-encoding)',
    (hash) => {
      const { frame } = renderAt(`/projects/ohara${hash}`);
      expect(frame.getAttribute('src')).toBe(SRC);
    },
  );

  it('the old address redirects and the iframe still gets the hash', () => {
    const { frame } = renderAt('/projects/sw-timeline#/obras/lamport-1978');
    expect(frame.getAttribute('src')).toBe(`${SRC}#/obras/lamport-1978`);
  });

  it('the link opens in a new tab without opener or referrer, in English and in Portuguese', async () => {
    const { link } = renderAt('/projects/ohara#/obras/lamport-1978');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link).toHaveProperty('textContent', 'open outside the portfolio ↗');

    await act(() => i18n.changeLanguage('pt'));
    expect(screen.getByRole('link', { name: 'abrir fora do portfólio ↗' })).toBe(link);
  });

  it('switching to full screen keeps the hash in the iframe', () => {
    renderAt('/projects/ohara#/obras/lamport-1978');
    fireEvent.click(screen.getByRole('button', { name: 'Fullscreen' }));
    const frame = screen.getByTitle(OHARA_FRAME_TITLE);
    expect(frame.getAttribute('src')).toBe(`${SRC}#/obras/lamport-1978`);
  });
});

describe('IframeViewport', () => {
  it('uses the src it is given as is (the hash goes only to the Ohara page)', () => {
    render(
      <MemoryRouter initialEntries={['/projects/kafka-viz#/x']}>
        <IframeViewport src="/apps/kafka-viz/index.html" title="Kafka Viz" />
      </MemoryRouter>,
    );
    expect(screen.getByTitle('Kafka Viz').getAttribute('src')).toBe('/apps/kafka-viz/index.html');
  });
});
