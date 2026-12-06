// MEGA-245 C3 regression suite — the executable `node --test` entrypoint the
// review contract names. Runs against the BUILT package (`pnpm build` first)
// through the PUBLIC controller, with a feedback window surface whose setters
// mutate the state subsequent reads return — so applied geometry, window
// manager shadow offsets, torn/unconfirmed reads and fractional scales are
// exercised end to end, not mocked away.
//
//   cd packages/orbitkit && pnpm build && node --test tests/regression/
//
// Invariants under test (MEGA-245 C2):
//   (a) the mascot's applied physical screen position is stable across
//       closed -> open -> closed (drift 0 at scale 1; <= 1 device px at
//       fractional scales from browser pixel snapping, converging to a
//       fixed anchor from the second cycle on);
//   (b) the content union is fully contained in the applied window;
//   (c) the client->outer shadow offset is compensated on every write;
//   (d) side arcs (left) fit positively — the window grows away from the
//       mascot instead of refusing (the Transcripter scenario);
//   (e) unconfirmed/torn geometry defers the fit (no setters called).
import test from "node:test";
import assert from "node:assert/strict";
// The fit module is self-contained JS in dist (the barrel index.js pulls the
// Svelte components, which plain node cannot load).
import { createMascotWindowFit } from "../../dist/mascotWindowFit.js";

/** Simulated window manager: setters mutate the state reads return. */
function makeSurface({
  scale = 1,
  shadow = { x: 0, y: 0 },
  start = { x: 100, y: 100 },
  startSize = { width: 296, height: 296 },
  workArea = { x: 0, y: 0, width: 1280, height: 800 },
  tornReads = 0, // geometry keeps changing for the next N reads
  unstableAfterWrite = 0, // reads alternate around the new state for N reads
} = {}) {
  const state = {
    inner: { ...start },
    outer: { x: start.x - shadow.x, y: start.y - shadow.y },
    size: { ...startSize },
  };
  let torn = tornReads;
  let unstable = 0;
  const surface = {
    state,
    calls: [],
    async innerPosition() {
      if (torn > 0) {
        torn -= 1;
        return torn % 2 === 0
          ? { ...state.inner }
          : { x: state.inner.x + 7, y: state.inner.y };
      }
      if (unstable > 0) {
        unstable -= 1;
        return { x: state.inner.x + (unstable % 2) + 1, y: state.inner.y };
      }
      return { ...state.inner };
    },
    async outerPosition() {
      return { ...state.outer };
    },
    async innerSize() {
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
      state.size = { ...size };
      unstable = unstableAfterWrite;
    },
    async setPosition(position) {
      surface.calls.push(["setPosition", { ...position }]);
      state.outer = { ...position };
      state.inner = {
        x: position.x + shadow.x,
        y: position.y + shadow.y,
      };
    },
  };
  return surface;
}

const CONFIG = { mascot: 96, radius: 96, itemSize: 44, headGap: 12, menuPad: 8 };

/** Mascot's applied physical screen top-left for a successful fit result. */
function appliedMascot(result, scale) {
  return {
    x: result.applied.position.x + result.pinLocal.x * scale,
    y: result.applied.position.y + result.pinLocal.y * scale,
  };
}

async function runCycle(controller, surface, scale) {
  const steps = [];
  for (const state of ["collapsed", "open", "collapsed"]) {
    const result = await controller.fit(state);
    assert.equal(result.ok, true, `fit(${state}) failed: ${JSON.stringify(result)}`);
    steps.push(result);
  }
  return steps;
}

test("cycle at scale 1: applied mascot position is drift-free, union contained", async () => {
  const surface = makeSurface({ scale: 1 });
  const controller = createMascotWindowFit({ window: surface, config: CONFIG });
  const steps = await runCycle(controller, surface, 1);

  const anchor = appliedMascot(steps[0], 1);
  for (const step of steps) {
    const pos = appliedMascot(step, 1);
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

test("cycle at scale 1.5 converges to a stable physical anchor", async () => {
  const surface = makeSurface({ scale: 1.5, start: { x: 301, y: 301 }, startSize: { width: 339, height: 339 } });
  const controller = createMascotWindowFit({ window: surface, config: CONFIG });

  await runCycle(controller, surface, 1.5); // first cycle may snap sub-pixels
  const before = { ...surface.state.inner };
  const steps = await runCycle(controller, surface, 1.5); // second cycle: fixed point
  const anchor = appliedMascot(steps[0], 1.5);
  for (const step of steps) {
    const pos = appliedMascot(step, 1.5);
    assert.ok(Math.abs(pos.x - anchor.x) <= 1, "mascot x drifted > 1 px");
    assert.ok(Math.abs(pos.y - anchor.y) <= 1, "mascot y drifted > 1 px");
    for (const side of ["left", "top", "right", "bottom"]) {
      assert.ok(step.overflow[side] <= 0, `union clipped on ${side}`);
    }
  }
  assert.deepEqual(surface.state.inner, before, "cycle did not converge");
});

test("shadow offset (inner != outer) is compensated on every write", async () => {
  const shadow = { x: 8, y: 8 };
  const surface = makeSurface({ scale: 1, shadow });
  const controller = createMascotWindowFit({ window: surface, config: CONFIG });

  const steps = await runCycle(controller, surface, 1);
  const anchor = appliedMascot(steps[0], 1);
  for (const step of steps) {
    const pos = appliedMascot(step, 1);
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
  const closedAnchor = appliedMascot(closed, 1);
  const openAnchor = appliedMascot(open, 1);
  assert.equal(openAnchor.x, closedAnchor.x, "mascot x drifted on menu open");
  assert.equal(openAnchor.y, closedAnchor.y, "mascot y drifted on menu open");
  for (const side of ["left", "top", "right", "bottom"]) {
    assert.ok(open.overflow[side] <= 0, `union clipped on ${side}`);
  }
  // The window grew to the LEFT of the mascot.
  assert.ok(open.window.x < closed.window.x);
  assert.ok(open.window.width > closed.window.width);
});

test("edge clamp yields by the clamp delta and is reported", async () => {
  const surface = makeSurface({
    scale: 1,
    workArea: { x: 0, y: 0, width: 800, height: 600 },
    start: { x: 540, y: 300 },
  });
  const controller = createMascotWindowFit({ window: surface, config: CONFIG });

  const closed = await controller.fit("collapsed");
  const open = await controller.fit("open");
  assert.equal(closed.ok, true);
  assert.equal(open.ok, true);
  assert.equal(closed.clamped, false);
  assert.equal(open.clamped, true);
  assert.deepEqual(open.window, { x: 548, y: 362, width: 252, height: 234 });
});

test("unconfirmed pending fit defers: no setters called", async () => {
  // Reads keep oscillating around the new state after the write: the fit
  // reports a deferral (window written but never verified), and the next
  // fit must neither anchor on the unconfirmed pair nor write again until
  // the window manager settles.
  const surface = makeSurface({ scale: 1, unstableAfterWrite: 50 });
  const controller = createMascotWindowFit({
    window: surface,
    config: CONFIG,
    confirmAttempts: 3,
  });

  const first = await controller.fit("collapsed");
  assert.deepEqual(
    first,
    { ok: false, reason: "geometry-unconfirmed" },
    "expected the first fit to defer while reads oscillate",
  );
  const writes = surface.calls.length;
  assert.ok(writes > 0, "the deferred fit still wrote its request");

  const second = await controller.fit("open");
  assert.equal(second.ok, false, "second fit must defer while unACKed");
  assert.ok(
    second.reason === "geometry-unconfirmed" ||
      second.reason === "geometry-unstable",
    `unexpected reason: ${second.reason}`,
  );
  assert.equal(surface.calls.length, writes, "deferred fit must not write");
});

test("torn reads defer: no setters called", async () => {
  const surface = makeSurface({ scale: 1, tornReads: 100 });
  const controller = createMascotWindowFit({
    window: surface,
    config: CONFIG,
    readAttempts: 2,
  });

  const result = await controller.fit("collapsed");
  assert.deepEqual(
    result,
    { ok: false, reason: "geometry-unstable" },
    "expected a deferral while reads keep changing",
  );
  assert.equal(surface.calls.length, 0, "deferred fit must not write");
});
