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
  it('shows trail nodes at their final size instead of springing in', async () => {
    render(<App />);
    const node = screen.getByRole('button', { name: DDD });
    await nextFrames();
    // A spring from scale 0.8 is still moving after 50 ms; with reduced
    // motion framer-motion jumps transforms straight to the target.
    expect(node.style.transform).toBe('none');
  });

  it('shows trail nodes fully opaque on the first frame, with no fade-in', () => {
    render(<App />);
    for (const node of screen.getAllByRole('button', { name: /\(\d{4}\)$/ })) {
      expectAtRest(node);
    }
  });

  it('draws every edge in full on the first frame, with no path animation', () => {
    const { container } = render(<App />);
    const edges = container.querySelectorAll('path.edge');
    expect(edges.length).toBeGreaterThan(0);
    for (const edge of edges) {
      // pathLength is not a transform, so MotionConfig reducedMotion="user"
      // alone still draws it from 0 to 1 over 0.7 s.
      expect(edge.getAttribute('opacity') ?? '1').toBe('1');
      expect(edge.getAttribute('stroke-dasharray') ?? '1px 1px').toBe('1px 1px');
    }
  });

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
