// MEGA-245 C3 regression suite — the executable `node --test` entrypoint the
// review contract names. Runs against the BUILT package (`pnpm build` first)
// through the PUBLIC controller, with a feedback window surface whose setters
// mutate the state subsequent reads return — so applied geometry, window
// manager shadow offsets, torn/unconfirmed reads and fractional scales are
// exercised end to end, not mocked away.
//
//   cd packages/orbitkit && pnpm build && node --test tests/regression/*.test.mjs
//
// Invariants under test (MEGA-245 C2, review rework-5):
//   (a) the mascot's applied device-px anchor is EXACT across the FIRST
//       closed -> open -> closed cycle — at scale 1 and at 1.5 with an
//       odd-sized host window (device-px parity, no tolerance);
//   (b) the content union is fully contained in the applied window;
//   (c) the client->outer shadow offset is compensated on every write;
//   (d) side arcs (left) fit positively — the window grows away from the
//       mascot (the Transcripter scenario);
//   (e) an external drag after a successful fit is accepted as the new base
//       and the controller keeps working (probe: geometry-unconfirmed loop);
//   (f) a surface whose reads stay frozen on stale geometry gets bounded
//       writes and a DEFER — never a success describing an unverified rect;
//   (g) torn/unconfirmed reads defer (no setters called).
import test from "node:test";
import assert from "node:assert/strict";
// The fit module is self-contained JS in dist (the barrel index.js pulls the
// Svelte components, which plain node cannot load).
import { createMascotWindowFit } from "../../dist/mascotWindowFit.js";

/**
 * Simulated window manager: setters mutate the state reads return.
 * - `shadow`: inner = outer + shadow (client->outer offset).
 * - `staleFrozen`: once any write happened, reads stay frozen on the
 *   initial pair forever (the review probe: stale reads are NOT an ACK).
 */
function makeSurface({
  scale = 1,
  shadow = { x: 0, y: 0 },
  start = { x: 100, y: 100 },
  startSize = { width: 296, height: 296 },
  workArea = { x: 0, y: 0, width: 1280, height: 800 },
  tornReads = 0, // geometry keeps alternating for the next N reads
  unstableAfterWrite = 0, // reads oscillate around the new state N reads
  staleFrozen = false,
} = {}) {
  const initial = {
    pos: { ...start },
    size: { ...startSize },
  };
  const state = {
    pos: { ...start },
    size: { ...startSize },
  };
  let torn = tornReads;
  let unstable = 0;
  let writes = 0;
  const surface = {
    state,
    writes: () => writes,
    calls: [],
    async innerPosition() {
      if (staleFrozen && writes > 0) return { ...initial.pos };
      if (torn > 0) {
        torn -= 1;
        return torn % 2 === 0
          ? { ...state.pos }
          : { x: state.pos.x + 7, y: state.pos.y };
      }
      if (unstable > 0) {
        unstable -= 1;
        return { x: state.pos.x + ((unstable % 2) + 1), y: state.pos.y };
      }
      return { ...state.pos };
    },
    async outerPosition() {
      if (staleFrozen && writes > 0) return { ...initial.pos };
      return { x: state.pos.x - shadow.x, y: state.pos.y - shadow.y };
    },
    async innerSize() {
      if (staleFrozen && writes > 0) return { ...initial.size };
      if (torn > 0) {
        return torn % 2 === 0
          ? { ...state.size }
          : { width: state.size.width + 5, height: state.size.height };
      }
      if (unstable > 0) {
        return {
          width: state.size.width + ((unstable % 2) + 1),
          height: state.size.height,
        };
      }
      return { ...state.size };
    },
    async scaleFactor() {
      return scale;
    },
    async workArea() {
      return { ...workArea };
    },
    async setSize(size) {
      surface.calls.push(["setSize", { ...size }]);
      writes += 1;
      state.size = { ...size };
      unstable = unstableAfterWrite;
    },
    async setPosition(position) {
      surface.calls.push(["setPosition", { ...position }]);
      writes += 1;
      // The runtime writes the OUTER frame; the client area follows the
      // shadow offset.
      state.pos = { x: position.x + shadow.x, y: position.y + shadow.y };
    },
  };
  return surface;
}

const CONFIG = { mascot: 96, radius: 96, itemSize: 44, headGap: 12, menuPad: 8 };

/** Mascot's applied device screen top-left for a successful fit result. */
function appliedMascot(result) {
  return {
    x: result.applied.position.x + result.pinLocal.x,
    y: result.applied.position.y + result.pinLocal.y,
  };
}

async function runCycle(controller) {
  const steps = [];
  for (const state of ["collapsed", "open", "collapsed"]) {
    const result = await controller.fit(state);
    assert.equal(result.ok, true, `fit(${state}) failed: ${JSON.stringify(result)}`);
    steps.push(result);
  }
  return steps;
}

test("cycle at scale 1: applied mascot anchor EXACT from the first cycle", async () => {
  const surface = makeSurface({ scale: 1 });
  const controller = createMascotWindowFit({ window: surface, config: CONFIG });
  const steps = await runCycle(controller);

  const anchor = appliedMascot(steps[0]);
  for (const step of steps) {
    const pos = appliedMascot(step);
    assert.equal(pos.x, anchor.x, "mascot x drifted across the cycle");
    assert.equal(pos.y, anchor.y, "mascot y drifted across the cycle");
    for (const side of ["left", "top", "right", "bottom"]) {
      assert.ok(
        step.overflow[side] <= 0,
        `union clipped on ${side}: ${step.overflow[side]}`,
      );
    }
  }
  // State sizes follow the MEGA-240 model exactly.
  assert.deepEqual(steps[0].window, { x: 192, y: 292, width: 112, height: 104 });
  assert.deepEqual(steps[1].window, { x: 122, y: 162, width: 252, height: 234 });
});

test("first cycle at scale 1.5 with an odd window: anchor EXACT (probe regression)", async () => {
  // Review probe: client (301,301,339x339), pad 4, radius 61 — previously
  // drifted 398.5 -> 398 -> 398. Device-px parity must make the very first
  // cycle exact, no tolerance, no skipped cycles.
  const surface = makeSurface({
    scale: 1.5,
    start: { x: 301, y: 301 },
    startSize: { width: 339, height: 339 },
  });
  const controller = createMascotWindowFit({
    window: surface,
    config: { mascot: 96, radius: 61, itemSize: 44, headGap: 12, menuPad: 4 },
  });
  const steps = await runCycle(controller);

  const anchor = appliedMascot(steps[0]);
  assert.equal(anchor.x, 399, "unexpected normalized anchor x");
  assert.equal(anchor.y, 496, "unexpected normalized anchor y");
  for (const step of steps) {
    const pos = appliedMascot(step);
    assert.equal(pos.x, anchor.x, "mascot x drifted on the FIRST cycle");
    assert.equal(pos.y, anchor.y, "mascot y drifted on the FIRST cycle");
    for (const side of ["left", "top", "right", "bottom"]) {
      assert.ok(step.overflow[side] <= 0, `union clipped on ${side}`);
    }
  }
});

test("shadow offset (inner != outer) is compensated on every write", async () => {
  const shadow = { x: 8, y: 8 };
  const surface = makeSurface({ scale: 1, shadow });
  const controller = createMascotWindowFit({ window: surface, config: CONFIG });

  const steps = await runCycle(controller);
  const anchor = appliedMascot(steps[0]);
  for (const step of steps) {
    const pos = appliedMascot(step);
    assert.equal(pos.x, anchor.x, "shadow offset leaked into mascot x");
    assert.equal(pos.y, anchor.y, "shadow offset leaked into mascot y");
    // The CLIENT rect the model asked for is what the client-area reads
    // return afterwards — the outer-frame write was compensated by the
    // shadow offset (regression: uncompensated code lands inner at
    // target + shadow and drifts +8/+16/... per cycle).
    assert.equal(step.applied.position.x, step.window.x, "client x != target");
    assert.equal(step.applied.position.y, step.window.y, "client y != target");
  }
});

test("left arc fits positively: window grows away, mascot stays put", async () => {
  const surface = makeSurface({ scale: 1 });
  const controller = createMascotWindowFit({
    window: surface,
    config: {
      mascot: 96,
      radius: 61,
      itemSize: 44,
      headGap: 12,
      menuPad: 8,
      arcPosition: "left",
    },
  });

  const closed = await controller.fit("collapsed");
  const open = await controller.fit("open");
  assert.equal(closed.ok, true);
  assert.equal(open.ok, true, `left arc refused: ${JSON.stringify(open)}`);
  assert.equal(open.pin, "right"); // mascot pinned to the right edge
  const closedAnchor = appliedMascot(closed);
  const openAnchor = appliedMascot(open);
  assert.equal(openAnchor.x, closedAnchor.x, "mascot x drifted on menu open");
  assert.equal(openAnchor.y, closedAnchor.y, "mascot y drifted on menu open");
  for (const side of ["left", "top", "right", "bottom"]) {
    assert.ok(open.overflow[side] <= 0, `union clipped on ${side}`);
  }
  // The window grew to the LEFT of the mascot.
  assert.ok(open.window.x < closed.window.x);
  assert.ok(open.window.width > closed.window.width);
});

test("external drag after a successful fit is accepted, controller keeps working", async () => {
  // Review probe: success, then +100 px external move, then two fits both
  // returned geometry-unconfirmed with zero writes. The ACKed pending must
  // be cleared so a moved window is simply the new reality.
  const surface = makeSurface({ scale: 1 });
  const controller = createMascotWindowFit({ window: surface, config: CONFIG });

  const before = await controller.fit("collapsed");
  assert.equal(before.ok, true);
  const anchorBefore = appliedMascot(before);

  surface.state.pos.x += 100; // user drags the window
  const moved = await controller.fit("open");
  assert.equal(
    moved.ok,
    true,
    `fit after external drag failed: ${JSON.stringify(moved)}`,
  );
  const anchorAfter = appliedMascot(moved);
  assert.equal(anchorAfter.x, anchorBefore.x + 100, "dragged anchor not preserved");
  assert.equal(anchorAfter.y, anchorBefore.y, "mascot y drifted after drag");
  for (const side of ["left", "top", "right", "bottom"]) {
    assert.ok(moved.overflow[side] <= 0, `union clipped on ${side}`);
  }
  // And a second fit still works (no permanent unconfirmed state).
  const again = await controller.fit("collapsed");
  assert.equal(again.ok, true, "controller broken after drag recovery");
});

test("frozen stale reads defer with bounded writes — never a fake success", async () => {
  // Review probe: getters held on the old pair after the setter. Repeating
  // stale reads are NOT an ACK: the fit must defer, write at most twice
  // (write + one external-change rebase), and never return ok:true with an
  // applied rect the reads never confirmed.
  const surface = makeSurface({ scale: 1, staleFrozen: true });
  const controller = createMascotWindowFit({
    window: surface,
    config: CONFIG,
    confirmAttempts: 4,
  });

  const result = await controller.fit("collapsed");
  assert.equal(
    result.ok,
    false,
    `stale reads must not yield success: ${JSON.stringify(result)}`,
  );
  assert.equal(result.reason, "geometry-unconfirmed");
  assert.ok(
    surface.writes() <= 4,
    `unbounded writes: ${surface.writes()}`,
  );
  // The reads were never ACKed, so the state still shows the write attempt;
  // a retry defers again without writing more than the bounded budget.
  const writesAfterFirst = surface.writes();
  const retry = await controller.fit("open");
  assert.equal(retry.ok, false);
  assert.equal(retry.reason, "geometry-unconfirmed");
  assert.ok(surface.writes() <= writesAfterFirst + 2, "retry wrote too much");
});

test("torn reads defer: no setters called", async () => {
  const surface = makeSurface({ scale: 1, tornReads: 100 });
  const controller = createMascotWindowFit({
    window: surface,
    config: CONFIG,
    readAttempts: 2,
  });

  const result = await controller.fit("collapsed");
  assert.equal(result.ok, false, "expected a deferral while reads keep changing");
  assert.equal(surface.calls.length, 0, "deferred fit must not write");
});
