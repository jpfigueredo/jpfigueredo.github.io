import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import App from './App';

// framer-motion reads (prefers-reduced-motion) once, when the first motion
// element mounts, so the preference is set before any render in this file
// (vitest runs each test file in its own module graph).
beforeAll(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion)',
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
});

const nextFrames = () => new Promise((resolve) => setTimeout(resolve, 50));
const DDD = /^Domain-Driven Design \(/;

// framer-motion writes the animated values inline; at their final values an
// element is fully opaque and untransformed.
function expectAtRest(el: HTMLElement) {
  expect(['', '1']).toContain(el.style.opacity);
  expect(['', 'none']).toContain(el.style.transform);
}

describe('App with prefers-reduced-motion', () => {
  it('opens the node modal with no entrance animation', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: DDD }));
    const dialog = screen.getByRole('dialog');
    expectAtRest(dialog);
    expectAtRest(dialog.parentElement!);
  });

  it('removes the node modal without an exit animation', async () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: DDD }));
    // Let the modal be on screen first: an exit from opacity 0 ends at once.
    await nextFrames();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    await nextFrames();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
