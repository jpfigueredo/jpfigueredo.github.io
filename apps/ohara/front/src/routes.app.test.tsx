import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Profiler, StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { TRAILS, type TrailCard } from './trails';

const L = 'lamport-1978';
const T = 'distributed-systems-architecture';
const LAMPORT = 'Time, Clocks, and the Ordering of Events in a Distributed System';
const DDD = 'Domain-Driven Design';
const TRAIL_TITLE = 'Sistemas Distribuídos & Arquitetura de Software';
const TWO_TRAILS: TrailCard[] = [...TRAILS, { id: 'outra-trilha', title: 'Outra Trilha' }];

// Dossier of 3 parts for Lamport 1978, none for the other works.
const dossiers3 = (workId: string) => (workId === L ? { parts: 3 } : null);

/** The address the page is loaded at: `/fora` first, then the app at `/app<hash>`. */
function loadAt(hash: string) {
  window.history.replaceState(null, '', '/fora');
  window.history.pushState(null, '', `/app${hash}`);
}

// Fails instead of hanging: a popstate that never comes would otherwise hit the
// test timeout and leave later tests of this file rendering into a stale page.
const POPSTATE_DEADLINE_MS = 2000;

function popstate() {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no popstate')), POPSTATE_DEADLINE_MS);
    window.addEventListener(
      'popstate',
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/** Runs `action` (something that ends in history.back/forward) and waits for it to land. */
async function andWaitForPopstate(action: () => void) {
  await act(async () => {
    const landed = popstate();
    action();
    await landed;
  });
}

const goBack = () => andWaitForPopstate(() => window.history.back());

/** A few macrotasks: long enough for a (wrong) second back() to land. */
async function settle() {
  await act(async () => {
    for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function noDialog() {
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
}

function openWork(name: RegExp | string) {
  const node = screen.getByRole('button', { name: typeof name === 'string' ? new RegExp(`^${name} \\(`) : name });
  node.focus();
  fireEvent.click(node);
  return node;
}

function followFirstRelated() {
  const link = screen.getByRole('dialog').querySelector<HTMLButtonElement>('.modal__conn button.link');
  expect(link).not.toBeNull();
  const target = link!.textContent!;
  fireEvent.click(link!);
  expect(screen.getByRole('dialog', { name: target })).toBeInTheDocument();
  return target;
}

function trailHeading() {
  return screen.getByRole('heading', { level: 1, name: TRAIL_TITLE });
}

function expectNotFound() {
  expect(screen.getByRole('heading', { level: 1, name: /não encontrado/ })).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  const link = screen.getByRole('link', { name: /ir para a trilha/ });
  // A hash inside the app: "/" would load the portfolio inside its own iframe.
  expect(link.getAttribute('href')).toBe('#/');
  return link;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('direct entry into a dossier part', () => {
  it('lands on part 2 of the work', () => {
    loadAt(`#/obras/${L}/partes/2`);
    render(<App dossiers={dossiers3} />);
    expect(screen.getByRole('heading', { level: 1, name: LAMPORT })).toBeInTheDocument();
    expect(screen.getByText('Parte 2 de 3')).toBeInTheDocument();
    expect(screen.queryByText(/não encontrado/)).not.toBeInTheDocument();
  });

  it('accepts the first and the last part, and not one past the last', () => {
    loadAt(`#/obras/${L}/partes/1`);
    const first = render(<App dossiers={dossiers3} />);
    expect(screen.getByText('Parte 1 de 3')).toBeInTheDocument();
    first.unmount();

    loadAt(`#/obras/${L}/partes/3`);
    const last = render(<App dossiers={dossiers3} />);
    expect(screen.getByText('Parte 3 de 3')).toBeInTheDocument();
    last.unmount();

    loadAt(`#/obras/${L}/partes/4`);
    render(<App dossiers={dossiers3} />);
    expectNotFound();
  });

  it('today, with no dossier in the data, every part is not found, with the way to the trail', () => {
    loadAt(`#/obras/${L}/partes/2`);
    render(<App />);
    expectNotFound();
  });

  it('"back" from the part lands on the trail', async () => {
    loadAt(`#/obras/${L}/partes/2`);
    render(<App dossiers={dossiers3} />);
    await goBack();
    expect(window.location.hash).toBe(`#/trilhas/${T}`);
    expect(trailHeading()).toBeInTheDocument();
  });

  it('the link to the trail on the part goes back to the trail, not forward', async () => {
    loadAt(`#/obras/${L}/partes/2`);
    render(<App dossiers={dossiers3} />);
    const length = window.history.length;
    const link = screen.getByRole('link', { name: /trilha/ });
    expect(link.getAttribute('href')).toBe(`#/trilhas/${T}`);
    await andWaitForPopstate(() => fireEvent.click(link));
    expect(window.location.hash).toBe(`#/trilhas/${T}`);
    expect(window.history.length).toBe(length);
    expect(trailHeading()).toBeInTheDocument();
  });
});

describe('addresses that do not exist', () => {
  it('an unknown work is not found', () => {
    loadAt('#/obras/nao-existe');
    render(<App />);
    expectNotFound();
  });

  it('an unknown trail is not found (checked against the catalog, not the data loader)', () => {
    loadAt('#/trilhas/nao-existe');
    render(<App />);
    expectNotFound();
    expect(screen.queryByText(TRAIL_TITLE)).not.toBeInTheDocument();
  });

  it.each(['#/obras/constructor', '#/obras/__proto__', '#/obras/tostring', '#/trilhas/constructor'])(
    '%s is not found',
    (hash) => {
      loadAt(hash);
      render(<App />);
      expectNotFound();
    },
  );

  it('a malformed percent-encoding is not found, with nothing on the console', () => {
    const error = vi.spyOn(console, 'error');
    loadAt('#/obras/%E0%A4%A');
    render(<App />);
    expectNotFound();
    expect(error).not.toHaveBeenCalled();
  });

  it('does not add history entries for an address that does not exist', () => {
    loadAt('#/obras/nao-existe');
    const length = window.history.length;
    render(<App />);
    expect(window.history.length).toBe(length);
  });

  it('the link on "not found" leads to the trail', async () => {
    loadAt('#/obras/nao-existe');
    render(<App />);
    const link = expectNotFound();
    link.focus();
    expect(link).toHaveFocus();
    fireEvent.click(link);
    await waitFor(() => expect(trailHeading()).toBeInTheDocument());
    expect(window.location.hash).toBe('#/');
    expect(screen.getAllByRole('button', { name: /\(\d{4}\)$/ })).toHaveLength(26);
  });
});

describe('the start and the trail', () => {
  it('"#/" with one trail is the trail itself, without "← trilhas"', () => {
    loadAt('#/');
    render(<App />);
    expect(trailHeading()).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /trilhas/ })).not.toBeInTheDocument();
  });

  it('"#/" with two trails is the choice of trails', () => {
    loadAt('#/');
    render(<App trails={TWO_TRAILS} />);
    expect(screen.getByText('Escolha sua trilha')).toBeInTheDocument();
  });

  it('choosing a trail writes its address; "← trilhas" goes to "#/"', () => {
    loadAt('');
    render(<App trails={TWO_TRAILS} />);
    fireEvent.click(screen.getByText('Arquitetura de Software'));
    expect(window.location.hash).toBe(`#/trilhas/${T}`);
    fireEvent.click(screen.getByRole('button', { name: /trilhas/ }));
    expect(window.location.hash).toBe('#/');
    expect(screen.getByText('Escolha sua trilha')).toBeInTheDocument();
  });

  it('a trail address opens that trail', () => {
    loadAt(`#/trilhas/${T}`);
    render(<App trails={TWO_TRAILS} />);
    expect(trailHeading()).toBeInTheDocument();
  });
});

describe('a work opened from the trail', () => {
  it('writes the work address and "back" closes it, back on the trail', async () => {
    loadAt('');
    render(<App />);
    openWork(DDD);
    expect(window.location.hash).toBe('#/obras/evans-2003');
    expect(window.history.state).toEqual({ ohara: 'layer' });
    const length = window.history.length;

    await goBack();
    await noDialog();
    expect(window.location.pathname).toBe('/app');
    expect(window.location.hash).toBe('');
    expect(window.history.length).toBe(length);
    expect(trailHeading()).toBeInTheDocument();
  });

  it('moving between related works keeps one entry: one "back" lands on the trail', async () => {
    loadAt('');
    render(<App />);
    const before = window.history.length;
    openWork(DDD);
    followFirstRelated();
    followFirstRelated();
    expect(window.history.length).toBe(before + 1);
    expect(window.history.state).toEqual({ ohara: 'layer' });

    await goBack();
    await noDialog();
    expect(window.location.pathname).toBe('/app');
    expect(window.location.hash).toBe('');
  });

  it('"Fechar" goes back (no new entry); "forward" reopens the work; closing again lands on the trail', async () => {
    loadAt('');
    render(<App />);
    openWork(DDD);
    const length = window.history.length;

    await andWaitForPopstate(() => fireEvent.click(screen.getByRole('button', { name: 'Fechar' })));
    await noDialog();
    expect(window.history.length).toBe(length);
    expect(window.location.hash).toBe('');

    await andWaitForPopstate(() => window.history.forward());
    expect(screen.getByRole('dialog', { name: DDD })).toBeInTheDocument();
    expect(window.history.state).toEqual({ ohara: 'layer' });

    await andWaitForPopstate(() => fireEvent.click(screen.getByRole('button', { name: 'Fechar' })));
    await noDialog();
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/app');
  });

  it('Escape closes through history too', async () => {
    loadAt('');
    render(<App />);
    const node = openWork(DDD);
    const length = window.history.length;
    await andWaitForPopstate(() => fireEvent.keyDown(document.activeElement!, { key: 'Escape' }));
    await noDialog();
    expect(node).toHaveFocus();
    expect(window.location.hash).toBe('');
    expect(window.history.length).toBe(length);
  });

  it.each([
    ['✕ twice', ['close', 'close']],
    ['Escape then ✕', ['escape', 'close']],
  ])('closing twice before the history lands (%s) goes back only once', async (_name, steps) => {
    loadAt('');
    render(<App />);
    openWork(DDD);
    const close = screen.getByRole('button', { name: 'Fechar' });
    // Calls through: jsdom happens to merge two quick back() calls into one
    // step, so the count is what shows a second one was issued.
    const back = vi.spyOn(window.history, 'back');
    await act(async () => {
      for (const step of steps) {
        if (step === 'close') fireEvent.click(close);
        else fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      }
    });
    await settle();
    await noDialog();
    expect(back).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe('/app');
    expect(window.location.hash).toBe('');
    expect(trailHeading()).toBeInTheDocument();
  });

  it('a work clicked while the close is on its way opens once it lands, over the trail', async () => {
    loadAt('');
    render(<App />);
    openWork(DDD);
    const length = window.history.length;
    await andWaitForPopstate(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
      openWork(LAMPORT);
    });
    await waitFor(() => expect(screen.getByRole('dialog', { name: LAMPORT })).toBeInTheDocument());
    expect(window.location.hash).toBe(`#/obras/${L}`);
    expect(window.history.state).toEqual({ ohara: 'layer' });
    expect(window.history.length).toBe(length);

    await goBack();
    await noDialog();
    expect(window.location.hash).toBe('');
  });

  it('"← trilhas" clicked while the close is on its way goes to the start once it lands', async () => {
    loadAt('');
    render(<App trails={TWO_TRAILS} />);
    fireEvent.click(screen.getByText('Arquitetura de Software'));
    openWork(DDD);
    await andWaitForPopstate(() => {
      fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
      fireEvent.click(screen.getByRole('button', { name: /trilhas/ }));
    });
    await waitFor(() => expect(screen.getByText('Escolha sua trilha')).toBeInTheDocument());
    expect(window.location.hash).toBe('#/');
  });

  it('if the back() never lands, a work clicked meanwhile still opens after the fallback', async () => {
    loadAt('');
    render(<App />);
    openWork(DDD);
    vi.spyOn(window.history, 'back').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    openWork(LAMPORT);
    await waitFor(() => expect(screen.getByRole('dialog', { name: LAMPORT })).toBeInTheDocument(), {
      timeout: 2000,
    });
    expect(window.location.hash).toBe(`#/obras/${L}`);
    expect(window.history.state).toEqual({ ohara: 'layer' });
  });

  it('if the back() never lands, the trail replaces the work after a while', async () => {
    loadAt('');
    render(<App />);
    openWork(DDD);
    const length = window.history.length;
    vi.spyOn(window.history, 'back').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    await noDialog();
    await waitFor(() => expect(window.location.hash).toBe(`#/trilhas/${T}`), { timeout: 2000 });
    expect(window.history.state).toEqual({ ohara: 'base' });
    expect(window.history.length).toBe(length);
  });
});

describe('direct entry into a work', () => {
  it('opens the work over the trail and puts the trail under it: one more entry', async () => {
    loadAt(`#/obras/${L}`);
    const length = window.history.length;
    render(<App />);
    expect(screen.getByRole('dialog', { name: LAMPORT })).toBeInTheDocument();
    expect(trailHeading()).toBeInTheDocument();
    expect(window.history.length).toBe(length + 1);
    expect(window.history.state).toEqual({ ohara: 'layer' });

    await goBack();
    await noDialog();
    expect(window.location.pathname).toBe('/app');
    expect(window.location.hash).toBe(`#/trilhas/${T}`);
    expect(window.history.state).toEqual({ ohara: 'base' });
  });

  it('moving to a related work replaces the entry and keeps it a layer; "back" lands on the trail', async () => {
    loadAt(`#/obras/${L}`);
    render(<App />);
    const length = window.history.length;
    followFirstRelated();
    expect(window.history.length).toBe(length);
    expect(window.history.state).toEqual({ ohara: 'layer' });

    await goBack();
    await noDialog();
    expect(window.location.hash).toBe(`#/trilhas/${T}`);
  });

  it('after moving and closing, the next "back" leaves the app instead of reopening a work', async () => {
    loadAt(`#/obras/${L}`);
    render(<App />);
    followFirstRelated();
    await andWaitForPopstate(() => fireEvent.click(screen.getByRole('button', { name: 'Fechar' })));
    await noDialog();
    expect(window.location.hash).toBe(`#/trilhas/${T}`);

    await goBack();
    expect(window.location.pathname).toBe('/fora');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('in StrictMode the trail is put under the work once', () => {
    loadAt(`#/obras/${L}`);
    const length = window.history.length;
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    expect(window.history.length).toBe(length + 1);
    expect(screen.getByRole('dialog', { name: LAMPORT })).toBeInTheDocument();
  });

  it('on a reload of an entry the app wrote, nothing is added', () => {
    window.history.replaceState({ ohara: 'layer' }, '', `/app#/obras/${L}`);
    const length = window.history.length;
    render(<App />);
    expect(window.history.length).toBe(length);
    expect(screen.getByRole('dialog', { name: LAMPORT })).toBeInTheDocument();
  });
});

describe('addresses typed or changed from outside', () => {
  it('a work typed on the trail opens; closing replaces it with the trail (no back())', async () => {
    loadAt('');
    render(<App />);
    await act(async () => {
      window.location.hash = `#/obras/${L}`;
    });
    await waitFor(() => expect(screen.getByRole('dialog', { name: LAMPORT })).toBeInTheDocument());
    const length = window.history.length;
    const back = vi.spyOn(window.history, 'back');

    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    await noDialog();
    expect(back).not.toHaveBeenCalled();
    expect(window.location.hash).toBe(`#/trilhas/${T}`);
    expect(window.history.length).toBe(length);
    expect(window.location.pathname).toBe('/app');
  });

  it('a related work followed from a typed work replaces it: closing does not reopen the typed one', async () => {
    loadAt('');
    render(<App />);
    await act(async () => {
      window.location.hash = '#/obras/evans-2003';
    });
    await waitFor(() => expect(screen.getByRole('dialog', { name: DDD })).toBeInTheDocument());
    const length = window.history.length;
    followFirstRelated();
    expect(window.history.length).toBe(length);
    expect(window.history.state).toEqual({ ohara: 'layer' });

    await andWaitForPopstate(() => fireEvent.click(screen.getByRole('button', { name: 'Fechar' })));
    await noDialog();
    await settle();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(window.location.hash).toBe('');
    expect(trailHeading()).toBeInTheDocument();
  });

  it('a hash change swaps the open work without remounting the trail, and focuses the dialog', async () => {
    loadAt('');
    render(<App />);
    const heading = trailHeading();
    await act(async () => {
      window.location.hash = `#/obras/${L}`;
    });
    await waitFor(() => expect(screen.getByRole('dialog', { name: LAMPORT })).toBeInTheDocument());
    await act(async () => {
      window.location.hash = '#/obras/evans-2003';
    });
    await waitFor(() => expect(screen.getByRole('dialog', { name: DDD })).toBeInTheDocument());
    expect(screen.getByRole('dialog', { name: DDD })).toHaveFocus();
    expect(trailHeading()).toBe(heading);
  });

  it('popstate and hashchange for the same change render once', async () => {
    loadAt('');
    let commits = 0;
    render(
      <Profiler id="app" onRender={() => commits++}>
        <App />
      </Profiler>,
    );
    window.history.pushState(null, '', `#/obras/${L}`);
    const before = commits;
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    const afterPopstate = commits;
    act(() => {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    expect(afterPopstate).toBeGreaterThan(before);
    expect(commits).toBe(afterPopstate);
    expect(screen.getByRole('dialog', { name: LAMPORT })).toBeInTheDocument();
  });
});

describe('"abrir fora do portfólio"', () => {
  const outside = () => screen.queryByRole('link', { name: /abrir fora do portfólio/ });

  it('in a frame, links to the current address in a new tab, and follows navigation', () => {
    vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window);
    loadAt(`#/obras/${L}`);
    render(<App />);
    const link = outside()!;
    expect(link).not.toBeNull();
    expect(link.getAttribute('href')).toBe(window.location.href);
    expect(link.getAttribute('href')).toMatch(/#\/obras\/lamport-1978$/);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')!.split(/\s+/)).toEqual(expect.arrayContaining(['noopener', 'noreferrer']));

    const target = followFirstRelated();
    expect(target).not.toBe(LAMPORT);
    expect(outside()!.getAttribute('href')).toBe(window.location.href);
    expect(outside()!.getAttribute('href')).not.toMatch(/lamport-1978$/);
  });

  it('outside a frame, is not shown', () => {
    loadAt(`#/obras/${L}`);
    render(<App />);
    expect(outside()).toBeNull();
  });

  it('is not shown, and nothing breaks, when reading window.top throws', () => {
    const error = vi.spyOn(console, 'error');
    vi.spyOn(window, 'top', 'get').mockImplementation(() => {
      throw new DOMException('Blocked a frame', 'SecurityError');
    });
    loadAt('');
    render(<App />);
    expect(outside()).toBeNull();
    expect(trailHeading()).toBeInTheDocument();
    expect(error).not.toHaveBeenCalled();
  });
});

describe('the way back from "not found"', () => {
  it('with two or more trails, says it leads to the trails, and goes to the start', () => {
    loadAt('#/obras/nao-existe');
    render(<App trails={TWO_TRAILS} />);
    const link = screen.getByRole('link', { name: '← ir para as trilhas' });
    expect(link.getAttribute('href')).toBe('#/');
    expect(screen.queryByRole('link', { name: '← ir para a trilha' })).not.toBeInTheDocument();
  });

  it('with one trail, says it leads to the trail', () => {
    loadAt('#/obras/nao-existe');
    render(<App />);
    expect(screen.getByRole('link', { name: '← ir para a trilha' }).getAttribute('href')).toBe('#/');
  });
});

describe('not found is reachable', () => {
  it('has a level-1 heading and a link the keyboard reaches', () => {
    loadAt('#/qualquer-coisa');
    render(<App />);
    const heading = screen.getByRole('heading', { level: 1 });
    expect(heading).toHaveTextContent('não encontrado');
    const link = within(heading.parentElement!).getByRole('link');
    expect(link.tabIndex).toBe(0);
  });
});
