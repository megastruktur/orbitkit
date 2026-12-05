/**
 * Minimal Web Animations API stub for the jsdom test environment.
 *
 * Svelte 5.60+ runs `transition:` directives through `element.animate()`
 * (WAAPI). jsdom does not implement WAAPI, so without this stub every
 * PopupSheet open/close transition throws `element.animate is not a
 * function`, the sheet never unmounts after close, and the close-path tests
 * fail. The stub completes each animation on the next microtask (svelte
 * assigns `onfinish` synchronously right after `animate()` returns, then
 * `finish()` tears the transition down), which keeps transition ordering
 * while making tests fast and deterministic.
 */
type StubAnimation = {
  currentTime: number;
  playState: string;
  effect: unknown;
  finished: Promise<void>;
  cancel: () => void;
  onfinish: ((ev?: unknown) => void) | null;
};

if (typeof Element !== "undefined" && !Element.prototype.animate) {
  Element.prototype.animate = function animate(
    _keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
    options?: number | KeyframeAnimationOptions,
  ): Animation {
    const raw = typeof options === "number" ? options : options?.duration;
    const duration = typeof raw === "number" ? raw : 0;
    const animation: StubAnimation = {
      // `finished` state: svelte's tick loop reads playState and its
      // progress math reads currentTime (t = 1 → final frame).
      currentTime: duration,
      playState: "finished",
      effect: null,
      finished: Promise.resolve(),
      cancel: () => {},
      onfinish: null,
    };
    queueMicrotask(() => animation.onfinish?.());
    return animation as unknown as Animation;
  };
}
