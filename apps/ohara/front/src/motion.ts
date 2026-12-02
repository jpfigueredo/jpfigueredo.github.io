import { useReducedMotionConfig, type Transition } from 'framer-motion';

/**
 * True when animations should be skipped: the MotionConfig reducedMotion
 * setting resolved against prefers-reduced-motion. Not framer-motion's
 * useReducedMotion, which reads only the media query and ignores MotionConfig.
 *
 * MotionConfig reducedMotion="user" on its own only makes transforms jump to
 * their target; opacity and SVG pathLength still animate. Components use this
 * to start at their final values (`initial={false}`) and to make exits instant.
 */
export function usePrefersInstantMotion(): boolean {
  return useReducedMotionConfig() === true;
}

export const INSTANT: Transition = { duration: 0 };
