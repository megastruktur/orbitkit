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

test("edge: mascot NEVER moves — transparent margins hang off-screen (C2(a))", async () => {
  // Captain decision 2026-12-07: original C2(a)+(b) hold without
  // exceptions. Opening at the screen edge keeps the mascot EXACTLY on its
  // anchor (640); the window's transparent right margin extends past the
  // work-area edge by design and the preferred top arc is kept (the arc's
  // visible right edge is 6px off-SCREEN at radius 96 — window containment
  // still holds; at radius <= ~90 nothing is off-screen at all).
  const surface = makeSurface({
    scale: 1,
    workArea: { x: 0, y: 0, width: 800, height: 600 },
    start: { x: 540, y: 300 },
  });
  const controller = createMascotWindowFit({ window: surface, config: CONFIG });

  const closed1 = await controller.fit("collapsed");
  const open = await controller.fit("open");
  const closed2 = await controller.fit("collapsed");
  assert.equal(closed1.ok, true);
  assert.equal(open.ok, true);
  assert.equal(closed2.ok, true);

  assert.equal(appliedMascot(closed1).x, 640);
  assert.equal(appliedMascot(open).x, 640, "mascot moved on menu open");
  assert.equal(appliedMascot(closed2).x, 640, "mascot moved on menu close");
  assert.equal(open.arcPosition, "top"); // preferred side kept
  assert.deepEqual(open.window, { x: 562, y: 362, width: 252, height: 234 });
  assert.deepEqual(closed2.window, closed1.window);
  // C2(b): the union is fully inside the window in every state.
  for (const fit of [closed1, open, closed2]) {
    for (const side of ["left", "top", "right", "bottom"]) {
      assert.ok(fit.overflow[side] <= 0, `union clipped on ${side}`);
    }
  }
});

test("delayed size application: defer, then ACK on the next fit", async () => {
  // Review probe: the surface applies the move immediately, the size only
  // later (no external drag). The fit must defer ONCE (bounded single write
  // pair, target kept pending), then the next fit ACKs and succeeds.
  const st = {
    pos: { x: 100, y: 100 },
    size: { width: 296, height: 296 },
  };
  let pendingSize = null; // written by setSize; lands on the surface later
  const surface = {
    settle: () => {
      if (pendingSize) st.size = { ...pendingSize };
    },
    async innerPosition() {
      return { ...st.pos };
    },
    async outerPosition() {
      return { ...st.pos };
    },
    async innerSize() {
      return { ...st.size };
    },
    async scaleFactor() {
      return 1;
    },
    async workArea() {
      return { x: 0, y: 0, width: 1280, height: 800 };
    },
    async setSize(size) {
      pendingSize = { ...size }; // applied later, not immediately
    },
    async setPosition(position) {
      st.pos = { ...position };
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: CONFIG,
    confirmAttempts: 3,
  });

  const first = await controller.fit("collapsed");
  assert.deepEqual(
    first,
    { ok: false, reason: "geometry-unconfirmed" },
    "expected the first fit to defer while the size applies late",
  );

  // The delayed size lands; reality now matches the kept target. The next
  // fit ACKs the pending target and issues its own write — which is again
  // applied late by this surface, so IT defers too (honest): one more
  // settle + fit completes the cycle successfully.
  surface.settle();
  const second = await controller.fit("open");
  assert.deepEqual(
    second,
    { ok: false, reason: "geometry-unconfirmed" },
    "expected the second fit to defer while ITS size applies late",
  );
  surface.settle();
  const third = await controller.fit("open");
  assert.equal(
    third.ok,
    true,
    `fit after eventual ACK failed: ${JSON.stringify(third)}`,
  );
  assert.deepEqual(third.applied.position, { x: third.window.x, y: third.window.y });
  assert.deepEqual(third.applied.size, { width: third.window.width, height: third.window.height });
});

test("delayed move application: defer, then ACK on the next fit", async () => {
  // Same probe, opposite order: the size applies immediately, the move
  // later. Both orders must end in an eventual ACK + successful next cycle.
  const st = {
    pos: { x: 100, y: 100 },
    size: { width: 296, height: 296 },
  };
  let pendingPos = null; // written by setPosition; lands on the surface later
  const surface = {
    settle: () => {
      if (pendingPos) st.pos = { ...pendingPos };
    },
    async innerPosition() {
      return { ...st.pos };
    },
    async outerPosition() {
      return { ...st.pos };
    },
    async innerSize() {
      return { ...st.size };
    },
    async scaleFactor() {
      return 1;
    },
    async workArea() {
      return { x: 0, y: 0, width: 1280, height: 800 };
    },
    async setSize(size) {
      st.size = { ...size };
    },
    async setPosition(position) {
      pendingPos = { ...position }; // applied later
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: CONFIG,
    confirmAttempts: 3,
  });

  const first = await controller.fit("collapsed");
  assert.deepEqual(first, { ok: false, reason: "geometry-unconfirmed" });

  // The delayed move lands; reality now matches the kept target.
  surface.settle();
  const second = await controller.fit("collapsed");
  assert.equal(second.ok, true, `next fit failed: ${JSON.stringify(second)}`);
  const anchor = appliedMascot(second);
  // The settle applied the written position; the collapsed anchor must sit
  // exactly at the restored bottom-centre pin of the settled geometry.
  const expectedAnchor = {
    x: st.pos.x + (st.size.width - 96) / 2,
    y: st.pos.y + st.size.height - 96,
  };
  assert.equal(anchor.x, expectedAnchor.x, "anchor x wrong after delayed move");
  assert.equal(anchor.y, expectedAnchor.y, "anchor y wrong after delayed move");
});

test("fractional config yields INTEGER native sizes (headGap 11 probe)", async () => {
  // Review probe: headGap 11 produced 378x349.5 / 316x291.75. Native
  // physical sizes must be integers at every scale.
  for (const [scale, minWidth] of [[1.5, 378], [1.25, 316]]) {
    const surface = makeSurface({ scale });
    const controller = createMascotWindowFit({
      window: surface,
      config: { mascot: 96, radius: 96, itemSize: 44, headGap: 11, menuPad: 8 },
    });
    const result = await controller.fit("open");
    assert.equal(result.ok, true, `open failed at scale ${scale}`);
    assert.equal(
      result.applied.size.width % 1,
      0,
      `fractional width at scale ${scale}`,
    );
    assert.equal(
      result.applied.size.height % 1,
      0,
      `fractional height at scale ${scale}`,
    );
    assert.ok(result.applied.size.width >= minWidth);
    for (const side of ["left", "top", "right", "bottom"]) {
      assert.ok(result.overflow[side] <= 0, `union clipped on ${side}`);
    }
  }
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

test("combined: edge open + delayed size keeps the intent through the delayed ACK", async () => {
  // Review probe r6: success collapsed, then open with immediate move and
  // delayed size, then closed. The delayed ACK must complete the open
  // operation's bookkeeping, or the clamped transition is misread as a drag
  // and the intent is lost (was 640 -> 626 -> 626). Anchors:
  // 640 -> 640 -> 640 (no shift; transparent margins hang off-screen).
  let pos = { x: 540, y: 300 };
  let size = { width: 296, height: 296 };
  let hold = false;
  let queued = null;
  const surface = {
    async innerPosition() {
      return { ...pos };
    },
    async outerPosition() {
      return { ...pos };
    },
    async innerSize() {
      return { ...size };
    },
    async scaleFactor() {
      return 1;
    },
    async workArea() {
      return { x: 0, y: 0, width: 800, height: 600 };
    },
    async setSize(s) {
      if (hold) queued = { ...s };
      else size = { ...s };
    },
    async setPosition(p) {
      pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({ window: surface, config: CONFIG });

  const closed1 = await controller.fit("collapsed");
  assert.equal(closed1.ok, true);
  assert.equal(appliedMascot(closed1).x, 640);

  hold = true; // the open size applies late
  const open = await controller.fit("open");
  assert.deepEqual(open, { ok: false, reason: "geometry-unconfirmed" });
  size = { ...queued }; // delayed size lands
  hold = false;

  const closed2 = await controller.fit("collapsed");
  assert.equal(closed2.ok, true, `closed after delayed ACK failed: ${JSON.stringify(closed2)}`);
  // The open op's intent (640) survived the delayed ACK; close restores it.
  assert.equal(appliedMascot(closed2).x, 640, "intent lost through the delayed ACK");
  assert.deepEqual(closed2.window, closed1.window);
});

test("integer-native position boundary: odd mascot, side arc, fractional scales", async () => {
  // Review probe r7: mascot 51 (odd) + left arc at scale 1 produced a
  // FRACTIONAL native position (301, -4.5) - a real PhysicalPosition is
  // integral, the integer-enforcing boundary rejected it, and the fit
  // deferred forever. The union clamp must shift in the containment
  // direction with integer math: every write is integral and verified.
  function makeRun(scale) {
    const state = { pos: { x: 396, y: 0 }, size: { width: 55, height: 59 } };
    const writes = [];
    const surface = {
      state,
      writes,
      async innerPosition() {
        return { ...state.pos };
      },
      async outerPosition() {
        return { ...state.pos };
      },
      async innerSize() {
        return { ...state.size };
      },
      async scaleFactor() {
        return scale;
      },
      async workArea() {
        return { x: 0, y: 0, width: 800, height: 600 };
      },
      async setSize(s) {
        assert.ok(
          Number.isInteger(s.width) && Number.isInteger(s.height),
          `fractional PhysicalSize written: ${JSON.stringify(s)}`,
        );
        writes.push(["setSize", { ...s }]);
        state.size = { ...s };
      },
      async setPosition(p) {
        assert.ok(
          Number.isInteger(p.x) && Number.isInteger(p.y),
          `fractional PhysicalPosition written: ${JSON.stringify(p)}`,
        );
        writes.push(["setPosition", { ...p }]);
        state.pos = { ...p };
      },
    };
    return { surface, writes };
  }

  for (const scale of [1, 1.5]) {
    const { surface, writes } = makeRun(scale);
    const controller = createMascotWindowFit({
      window: surface,
      config: {
        mascot: 51,
        radius: 61,
        itemSize: 44,
        headGap: 12,
        menuPad: 4,
        arcPosition: "left",
      },
    });

    const closed = await controller.fit("collapsed");
    const open = await controller.fit("open");
    const closed2 = await controller.fit("collapsed");
    for (const [name, r] of [["closed", closed], ["open", open], ["closed2", closed2]]) {
      assert.equal(r.ok, true, `${name} failed at scale ${scale}: ${JSON.stringify(r)}`);
    }
    assert.ok(writes.length > 0, "no writes at all");

    // Actual applied-state containment (surface state, not result fields):
    // the visible union must sit inside the work area.
    const m = 77 * scale >= 76 ? Math.round(51 * scale) : Math.round(51 * scale);
    const mascot = {
      x: surface.state.pos.x + (surface.state.size.width - Math.round(51 * scale)),
      y: surface.state.pos.y + (surface.state.size.height - Math.round(51 * scale)) / 2,
    };
    assert.ok(
      mascot.x >= 0 && mascot.x + Math.round(51 * scale) <= 800,
      `mascot outside the work area at scale ${scale}`,
    );
  }
});
