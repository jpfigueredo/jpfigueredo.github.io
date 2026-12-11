import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { TrailList } from './components/TrailList';
import { loadTrail } from './data/loadTrail';
import { lineageOrder } from './domain/lineage';
import { NO_DOSSIERS, NO_PROGRESS, planTrail, type DossierCatalog, type ProgressReader } from './domain/study';
import type { TrailNode } from './types';

const L = 'lamport-1978';
const LAMPORT = 'Time, Clocks, and the Ordering of Events in a Distributed System';
const TURING = 'On Computable Numbers, with an Application to the Entscheidungsproblem';
const TRAIL_TITLE = 'Sistemas Distribuídos & Arquitetura de Software';
const SEED = loadTrail();
const byId = new Map(SEED.nodes.map((n) => [n.id, n]));

// Same order as the golden list in lineage.test.ts, as accessible names.
const FIRST_FIVE = ['turing-1936', 'von-neumann-1945', 'dijkstra-1968', 'codd-1970', 'parnas-1972'];

const lamportDossier =
  (minutes?: number): DossierCatalog =>
  (id) =>
    id === L ? { parts: 3, minutes } : null;

const progressOn =
  (workId: string, studied: boolean, partsRead: number): ProgressReader =>
  (id) =>
    id === workId ? { studied, partsRead } : { studied: false, partsRead: 0 };

const nameOf = (n: TrailNode) => `${n.label} (${n.year})`;

function list() {
  return screen.getByRole('list', { name: 'Obras em ordem de linhagem' });
}

/** The list item of the work with this exact title (its button is named "<title> (<year>)"). */
function itemOf(title: string) {
  const work = SEED.nodes.find((n) => n.label === title);
  expect(work).toBeDefined();
  return within(list()).getByRole('button', { name: nameOf(work!) }).closest('li')!;
}

/** The address the page is loaded at: `/fora` first, then the app at `/app<hash>`. */
function loadAt(hash: string) {
  window.history.replaceState(null, '', '/fora');
  window.history.pushState(null, '', `/app${hash}`);
}

/** Runs `action` (something that ends in history.back) and waits for it to land. */
async function andWaitForPopstate(action: () => void) {
  await act(async () => {
    const landed = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('no popstate')), 2000);
      window.addEventListener(
        'popstate',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
    action();
    await landed;
  });
}

const goBack = () => andWaitForPopstate(() => window.history.back());

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the trail as a list', () => {
  it('is an ordered list of the 26 works in lineage order, each with title, author and year', () => {
    render(<App />);
    const ol = list();
    expect(ol.tagName).toBe('OL');
    const items = within(ol).getAllByRole('listitem');
    expect(items).toHaveLength(26);
    const names = items.map((li) => within(li).getAllByRole('button')[0].getAttribute('aria-label'));
    const expected = lineageOrder(SEED).map(nameOf);
    expect(names).toEqual(expected);
    expect(names.slice(0, 5)).toEqual(FIRST_FIVE.map((id) => nameOf(byId.get(id)!)));
    const lamport = itemOf(LAMPORT);
    expect(within(lamport).getByText(LAMPORT)).toBeInTheDocument();
    expect(within(lamport).getByText('Leslie Lamport')).toBeInTheDocument();
    expect(within(lamport).getByText('1978')).toBeInTheDocument();
  });

  it('keeps the trail title as the level-1 heading', () => {
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: TRAIL_TITLE })).toBeInTheDocument();
  });

  it('nests no link or button inside another', () => {
    const { container } = render(<App dossiers={lamportDossier(45)} />);
    expect(container.querySelectorAll('button a, a button, button button, a a')).toHaveLength(0);
  });

  it('has no graph canvas left: no edges, no positioned nodes', () => {
    const { container } = render(<App />);
    expect(container.querySelector('svg path.edge')).toBeNull();
    expect(container.querySelector('.node, .canvas')).toBeNull();
  });
});

describe('where to start, with no progress', () => {
  it('today (no dossier), exactly one work is "comece aqui": the first, in preparation, with a source link', () => {
    render(<App />);
    expect(within(list()).getAllByText('comece aqui')).toHaveLength(1);
    expect(within(list()).queryByText('próxima')).not.toBeInTheDocument();
    const turing = itemOf(TURING);
    expect(within(turing).getByText('comece aqui')).toBeInTheDocument();
    expect(within(turing).getByText('em preparo')).toBeInTheDocument();
    expect(within(turing).getByRole('link', { name: /Ler fonte oficial/ }).getAttribute('href')).toMatch(/^https:/);
    // No dossier: no part count and no way into a part.
    expect(within(turing).queryByText(/partes?$/)).not.toBeInTheDocument();
    expect(within(turing).queryByRole('link', { name: /Começar|Continuar/ })).not.toBeInTheDocument();
  });

  it('with a dossier for Lamport 1978, it is Lamport, with its part count and time', () => {
    render(<App dossiers={lamportDossier(45)} />);
    expect(within(list()).getAllByText('comece aqui')).toHaveLength(1);
    const lamport = itemOf(LAMPORT);
    expect(within(lamport).getByText('comece aqui')).toBeInTheDocument();
    expect(within(lamport).getByText('3 partes · ≈ 45 min')).toBeInTheDocument();
    expect(within(lamport).queryByText('em preparo')).not.toBeInTheDocument();
    expect(within(itemOf(TURING)).getByText('em preparo')).toBeInTheDocument();
    expect(within(itemOf(TURING)).queryByText('comece aqui')).not.toBeInTheDocument();
  });

  it('says "1 parte" in the singular', () => {
    render(<App dossiers={(id) => (id === L ? { parts: 1 } : null)} />);
    expect(within(itemOf(LAMPORT)).getByText('1 parte')).toBeInTheDocument();
  });

  const noTime: [string, number | undefined][] = [
    ['missing', undefined],
    ['zero', 0],
    ['NaN', Number.NaN],
  ];

  it('has minute values to try', () => {
    expect(noTime.length).toBeGreaterThan(0);
  });

  it.each(noTime)('leaves the time out when the minutes are %s', (_name, minutes) => {
    render(<App dossiers={lamportDossier(minutes)} />);
    const lamport = itemOf(LAMPORT);
    expect(within(lamport).getByText('3 partes')).toBeInTheDocument();
    expect(lamport.textContent).not.toMatch(/≈|NaN|min/);
  });
});

describe('after studying a work', () => {
  it('the work shows "estudada" and the next one with a dossier becomes "próxima"', () => {
    render(
      <App
        dossiers={(id) => (id === L || id === 'paxos-2001' ? { parts: 2 } : null)}
        progress={progressOn(L, true, 2)}
      />,
    );
    expect(within(itemOf(LAMPORT)).getByText('estudada')).toBeInTheDocument();
    expect(within(itemOf(LAMPORT)).queryByText(/próxima|comece aqui/)).not.toBeInTheDocument();
    expect(within(itemOf('Paxos Made Simple')).getByText('próxima')).toBeInTheDocument();
    expect(within(list()).getAllByText(/^(próxima|comece aqui)$/)).toHaveLength(1);
  });

  it('with no dossier left, the first work not studied is "próxima", in preparation', () => {
    render(<App dossiers={lamportDossier(45)} progress={progressOn(L, true, 3)} />);
    const turing = itemOf(TURING);
    expect(within(turing).getByText('próxima')).toBeInTheDocument();
    expect(within(turing).getByText('em preparo')).toBeInTheDocument();
  });

  it('with every work studied, there is no next work and the trail says it is done', () => {
    render(<App progress={() => ({ studied: true, partsRead: 0 })} />);
    expect(screen.getByText(/Trilha concluída/)).toBeInTheDocument();
    expect(within(list()).queryByText(/^(próxima|comece aqui)$/)).not.toBeInTheDocument();
    expect(within(list()).getAllByText('estudada')).toHaveLength(26);
    expect(within(list()).queryByText('em preparo')).not.toBeInTheDocument();
  });
});

describe('the button of the next work', () => {
  it('says "Começar" and links to part 1 when nothing was read', () => {
    render(<App dossiers={lamportDossier(45)} />);
    const start = within(itemOf(LAMPORT)).getByRole('link', { name: 'Começar' });
    expect(start.getAttribute('href')).toBe(`#/obras/${L}/partes/1`);
  });

  it('says "Continuar · parte 2" after one part read', () => {
    render(<App dossiers={lamportDossier(45)} progress={progressOn(L, false, 1)} />);
    const lamport = itemOf(LAMPORT);
    expect(within(lamport).getByText('próxima')).toBeInTheDocument();
    const go = within(lamport).getByRole('link', { name: 'Continuar · parte 2' });
    expect(go.getAttribute('href')).toBe(`#/obras/${L}/partes/2`);
  });

  it('never links past the last part', () => {
    render(<App dossiers={lamportDossier(45)} progress={progressOn(L, false, 99)} />);
    const go = within(itemOf(LAMPORT)).getByRole('link', { name: 'Continuar · parte 3' });
    expect(go.getAttribute('href')).toBe(`#/obras/${L}/partes/3`);
  });

  it('opens the part the route knows (same catalog): "Parte 1 de 3", not "not found"', () => {
    loadAt('');
    render(<App dossiers={lamportDossier(45)} />);
    fireEvent.click(within(itemOf(LAMPORT)).getByRole('link', { name: 'Começar' }));
    expect(window.location.hash).toBe(`#/obras/${L}/partes/1`);
    expect(screen.getByText('Parte 1 de 3')).toBeInTheDocument();
    expect(screen.queryByText(/não encontrado/)).not.toBeInTheDocument();
  });

  it('"back" from the part lands on the list, and the next "back" leaves the app', async () => {
    loadAt('');
    render(<App dossiers={lamportDossier(45)} />);
    fireEvent.click(within(itemOf(LAMPORT)).getByRole('link', { name: 'Começar' }));
    expect(window.history.state).toEqual({ ohara: 'layer' });

    await goBack();
    expect(window.location.hash).toBe('');
    expect(list()).toBeInTheDocument();

    await goBack();
    expect(window.location.pathname).toBe('/fora');
  });

  it('"← trilha" on the part goes back to the list without a new history entry', async () => {
    loadAt('');
    render(<App dossiers={lamportDossier(45)} />);
    fireEvent.click(within(itemOf(LAMPORT)).getByRole('link', { name: 'Começar' }));
    const length = window.history.length;
    await andWaitForPopstate(() => fireEvent.click(screen.getByRole('link', { name: /trilha/ })));
    expect(list()).toBeInTheDocument();
    expect(window.location.hash).toBe('');
    expect(window.history.length).toBe(length);
  });
});

describe('opening a work from the list', () => {
  it('writes the work address and opens its dialog with focus inside', () => {
    loadAt('');
    render(<App />);
    const open = within(itemOf(LAMPORT)).getByRole('button');
    open.focus();
    fireEvent.click(open);
    expect(window.location.hash).toBe(`#/obras/${L}`);
    const dialog = screen.getByRole('dialog', { name: LAMPORT });
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  it('"back" closes the dialog and gives focus back to the work in the list', async () => {
    loadAt('');
    render(<App />);
    const open = within(itemOf(LAMPORT)).getByRole('button');
    open.focus();
    fireEvent.click(open);
    await goBack();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(open).toHaveFocus();
    expect(list()).toBeInTheDocument();
  });

  it('the source link of a work in preparation opens a new tab and does not open the dialog', () => {
    loadAt('');
    render(<App />);
    const link = within(itemOf(TURING)).getByRole('link', { name: /Ler fonte oficial/ });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')!.split(/\s+/)).toEqual(expect.arrayContaining(['noopener', 'noreferrer']));
    fireEvent.click(link);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(window.location.hash).toBe('');
  });

  it('a work in the seed with only a search query links to the search', () => {
    render(<App />);
    const link = within(itemOf('Domain-Driven Design')).getByRole('link', { name: /Adquirir na Amazon/ });
    expect(link.getAttribute('href')).toMatch(/^https:\/\/www\.amazon\.com\.br\/s\?k=/);
  });
});

describe('the list on data that did not go through the schema', () => {
  const hostile: TrailNode[] = [
    {
      id: 'x',
      type: 'paper',
      label: '<img src=x onerror=alert(1)>',
      author: '<b>autor</b>',
      year: 2000,
      sources: [
        { sourceType: 'free', url: 'javascript:alert(1)' },
        { sourceType: 'retail', url: 'https://shop.example/x' },
      ],
    },
    {
      id: 'y',
      type: 'paper',
      label: 'Sem fonte',
      year: 2001,
      sources: [{ sourceType: 'retail' }],
    },
  ];

  it('shows titles as text and never puts a non-http address in a link', () => {
    const plan = planTrail(hostile, NO_DOSSIERS, NO_PROGRESS);
    const { container } = render(<TrailList plan={plan} onOpen={() => {}} onStart={() => {}} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument();
    const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['https://shop.example/x']);
    // A work with no usable source keeps the label, with no link.
    const li = screen.getByRole('button', { name: 'Sem fonte (2001)' }).closest('li')!;
    expect(within(li).getByText('em preparo')).toBeInTheDocument();
    expect(within(li).queryByRole('link')).toBeNull();
  });
});
