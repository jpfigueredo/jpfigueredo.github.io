import { cleanup, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StarfieldSVG } from './StarfieldSVG';

// jsdom has no 2D canvas, so getContext returns a stand-in that checks its
// arguments the way browsers do: gradient coordinates are WebIDL `double`
// (TypeError when not finite) and a negative radius is an IndexSizeError.
function fakeContext() {
  const assertFinite = (name: string, args: number[]) => {
    if (!args.every(Number.isFinite)) {
      throw new TypeError(`Failed to execute '${name}': non-finite argument (${args.join(', ')})`);
    }
  };
  const gradient = () => ({ addColorStop: vi.fn() });
  return {
    createRadialGradient: vi.fn((...args: number[]) => {
      assertFinite('createRadialGradient', args);
      if (args[2] < 0 || args[5] < 0) {
        throw new DOMException(`negative radius (${args.join(', ')})`, 'IndexSizeError');
      }
      return gradient();
    }),
    createLinearGradient: vi.fn((...args: number[]) => {
      assertFinite('createLinearGradient', args);
      return gradient();
    }),
    arc: vi.fn((_x: number, _y: number, radius: number) => {
      if (radius < 0) throw new DOMException('negative radius', 'IndexSizeError');
    }),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    clearRect: vi.fn(),
    setTransform: vi.fn(),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
  };
}

let ctx: ReturnType<typeof fakeContext>;
// Pending animation frames by id: cancelAnimationFrame removes only its own
// id, so a loop that survives an unmount stays visible here.
let pending = new Map<number, FrameRequestCallback>();
let nextFrameId = 1;
// Errors reported on window, e.g. thrown by an event listener: jsdom does not
// rethrow them from dispatchEvent.
let windowErrors: unknown[] = [];
const onWindowError = (event: ErrorEvent) => {
  windowErrors.push(event.error);
  event.preventDefault();
};

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
}

// Runs n animation frames; an exception thrown by the draw loop surfaces here.
function runFrames(n: number) {
  for (let i = 0; i < n; i++) {
    const callbacks = [...pending.values()];
    pending = new Map();
    for (const cb of callbacks) cb(i * 16);
  }
}

beforeEach(() => {
  ctx = fakeContext();
  pending = new Map();
  nextFrameId = 1;
  windowErrors = [];
  window.addEventListener('error', onWindowError);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => ctx as unknown as CanvasRenderingContext2D,
  );
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    const id = nextFrameId++;
    pending.set(id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    pending.delete(id);
  });
  // Every star at the centre of the field: on screen whenever the viewport
  // has a size, so "drew something" is deterministic.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  setViewport(800, 600);
});

afterEach(() => {
  cleanup();
  window.removeEventListener('error', onWindowError);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('StarfieldSVG', () => {
  it('draws stars with a normal viewport', () => {
    render(<StarfieldSVG />);
    runFrames(3);
    expect(ctx.createRadialGradient).toHaveBeenCalled();
  });

  it('does not throw and draws nothing with a 0x0 viewport', () => {
    setViewport(0, 0);
    render(<StarfieldSVG />);
    expect(() => runFrames(5)).not.toThrow();
    expect(ctx.createRadialGradient).not.toHaveBeenCalled();
  });

  it.each([
    ['0x0', 0, 0],
    ['zero width', 0, 600],
    ['zero height', 800, 0],
    ['negative', -800, -600],
    ['NaN', Number.NaN, Number.NaN],
    ['NaN width', Number.NaN, 600],
    ['infinite', Number.POSITIVE_INFINITY, 600],
  ])('does not throw and stops drawing after a resize to %s', (_name, width, height) => {
    render(<StarfieldSVG />);
    runFrames(2);
    setViewport(width, height);
    window.dispatchEvent(new Event('resize'));
    ctx.createRadialGradient.mockClear();
    expect(() => runFrames(5)).not.toThrow();
    expect(ctx.createRadialGradient).not.toHaveBeenCalled();
  });

  it('shows the stars once a 0x0 viewport gets a size (resize event)', () => {
    setViewport(0, 0);
    render(<StarfieldSVG />);
    runFrames(3);
    setViewport(800, 600);
    window.dispatchEvent(new Event('resize'));
    runFrames(3);
    expect(ctx.createRadialGradient).toHaveBeenCalled();
  });

  it('shows the stars once a 0x0 viewport gets a size (no resize event)', () => {
    setViewport(0, 0);
    render(<StarfieldSVG />);
    runFrames(3);
    setViewport(800, 600);
    runFrames(3);
    expect(ctx.createRadialGradient).toHaveBeenCalled();
  });

  it('keeps the animation loop running while the viewport has no size', () => {
    setViewport(0, 0);
    render(<StarfieldSVG />);
    runFrames(3);
    expect(pending.size).toBe(1);
  });

  it('reports no error from the resize listener with an infinite size', () => {
    render(<StarfieldSVG />);
    runFrames(1);
    setViewport(Number.POSITIVE_INFINITY, 600);
    window.dispatchEvent(new Event('resize'));
    runFrames(2);
    expect(windowErrors).toEqual([]);
  });

  it('does not throw when the viewport shrinks without a resize event', () => {
    setViewport(4000, 3000);
    // No constellations: thousands of stars make their O(n^2) pass slow here.
    render(<StarfieldSVG showConstellations={false} />);
    runFrames(1);
    setViewport(320, 200);
    expect(() => runFrames(5)).not.toThrow();
    expect(ctx.createRadialGradient).toHaveBeenCalled();
  });

  it('does not throw going N -> 0 -> M (M < N) without resize events', () => {
    setViewport(1600, 1200);
    render(<StarfieldSVG />);
    runFrames(2);
    setViewport(0, 0);
    runFrames(2);
    setViewport(300, 200);
    ctx.createRadialGradient.mockClear();
    expect(() => runFrames(3)).not.toThrow();
    expect(ctx.createRadialGradient).toHaveBeenCalled();
    expect(windowErrors).toEqual([]);
  });

  it('resizes the canvas when the viewport size changes without a resize event', () => {
    const { container } = render(<StarfieldSVG />);
    runFrames(1);
    setViewport(1024, 768);
    runFrames(1);
    const canvas = container.querySelector('canvas');
    expect([canvas?.width, canvas?.height]).toEqual([1024, 768]);
  });

  it.each([
    ['with a size', 800, 600],
    ['while 0x0', 0, 0],
  ])('stops the animation loop on unmount %s', (_name, width, height) => {
    setViewport(width, height);
    const { unmount } = render(<StarfieldSVG />);
    runFrames(3);
    unmount();
    expect(pending.size).toBe(0);
  });

  it('removes the resize listener on unmount', () => {
    const { unmount } = render(<StarfieldSVG />);
    unmount();
    ctx.setTransform.mockClear();
    window.dispatchEvent(new Event('resize'));
    expect(ctx.setTransform).not.toHaveBeenCalled();
  });

  it('keeps exactly one animation loop in StrictMode', () => {
    render(
      <StrictMode>
        <StarfieldSVG />
      </StrictMode>,
    );
    runFrames(3);
    expect(pending.size).toBe(1);
  });
});
