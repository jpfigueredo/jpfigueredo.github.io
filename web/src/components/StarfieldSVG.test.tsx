import { cleanup, render } from '@testing-library/react';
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
let queued: FrameRequestCallback[] = [];

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: height });
}

// Runs n animation frames; an exception thrown by the draw loop surfaces here.
function runFrames(n: number) {
  for (let i = 0; i < n; i++) {
    const callbacks = queued;
    queued = [];
    for (const cb of callbacks) cb(i * 16);
  }
}

beforeEach(() => {
  ctx = fakeContext();
  queued = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () => ctx as unknown as CanvasRenderingContext2D,
  );
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    queued.push(cb);
    return queued.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {
    queued = [];
  });
  // Every star at the centre of the field: on screen whenever the viewport
  // has a size, so "drew something" is deterministic.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  setViewport(800, 600);
});

afterEach(() => {
  cleanup();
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
    expect(queued).toHaveLength(1);
  });
});
