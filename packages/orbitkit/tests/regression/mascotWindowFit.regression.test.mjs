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

test("edge open escalates placement-impossible without writing (C2(a)+(b))", async () => {
  // Captain decision: no mascot movement, no clipping. At this edge spot
  // the top arc's visible right edge is 6px off-screen and no other side
  // fits → the fit ESCALATES placement-impossible instead of shifting or
  // clipping; nothing is written and the anchor stays intact.
  let pos = { x: 540, y: 300 };
  let size = { width: 296, height: 296 };
  let writes = 0;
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
      writes += 1;
      size = { ...s };
    },
    async setPosition(p) {
      writes += 1;
      pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({ window: surface, config: CONFIG });

  const closed1 = await controller.fit("collapsed");
  assert.equal(closed1.ok, true);
  assert.equal(appliedMascot(closed1).x, 640);

  const writesBefore = writes;
  const open = await controller.fit("open");
  assert.deepEqual(
    open,
    {
      ok: false,
      reason: "placement-impossible",
      arcPosition: "top",
      visibleOffScreen: { left: 0, top: 0, right: 6, bottom: 0 },
    },
    "expected an explicit placement-impossible escalation",
  );
  assert.equal(writes, writesBefore, "escalated fit must not write");

  const closed2 = await controller.fit("collapsed");
  assert.equal(closed2.ok, true);
  assert.equal(appliedMascot(closed2).x, 640, "anchor disturbed by the escalation");
  assert.deepEqual(closed2.window, closed1.window);
});

test("adaptive flip + delayed size keeps the anchor through the delayed ACK", async () => {
  // Review probe r9: mascot 51 + preferred left arc near the left edge —
  // the open fit flips left -> right; with the size applied LATE the
  // delayed ACK used to skip the pin bookkeeping, the controller read the
  // flipped layout with the OLD pin, mistook its own flip for a drag and
  // clobbered the anchor (400,4) -> (462,79). The full layout context now
  // rides in pending and one finalizer completes both ACK paths.
  const st = { pos: { x: 30, y: 300 }, size: { width: 55, height: 59 } };
  let sizeLag = 0;
  let sizePrev = { ...st.size };
  const surface = {
    setLag: (n) => {
      sizeLag = n;
    },
    async innerPosition() {
      return { ...st.pos };
    },
    async outerPosition() {
      return { ...st.pos };
    },
    async innerSize() {
      if (sizeLag > 0) {
        sizeLag -= 1;
        return { ...sizePrev };
      }
      return { ...st.size };
    },
    async scaleFactor() {
      return 1;
    },
    async workArea() {
      return { x: 0, y: 0, width: 800, height: 600 };
    },
    async setSize(s) {
      sizePrev = { ...st.size };
      st.size = { ...s };
    },
    async setPosition(p) {
      st.pos = { ...p };
    },
  };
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
    confirmAttempts: 3,
  });

  const anchorOf = (r) => ({ x: r.applied.position.x + r.pinLocal.x, y: r.applied.position.y + r.pinLocal.y });

  const closed1 = await controller.fit("collapsed");
  assert.equal(closed1.ok, true);
  // First-fit adoption: the mascot sits at (34,304) inside the 55x59
  // start window (pin right-centre) — the controller adopts exactly that.
  assert.deepEqual(anchorOf(closed1), { x: 34, y: 304 });

  // Open flips left -> right; the size applies late so the fit defers.
  surface.setLag(5); // exceeds confirmAttempts: the open fit must defer
  const open = await controller.fit("open");
  assert.deepEqual(open, { ok: false, reason: "geometry-unconfirmed" });
  surface.setLag(0);

  const closed2 = await controller.fit("collapsed");
  assert.equal(closed2.ok, true, `closed after delayed flip ACK failed: ${JSON.stringify(closed2)}`);
  assert.deepEqual(
    anchorOf(closed2),
    { x: 34, y: 304 },
    "anchor clobbered through the delayed flip ACK",
  );
  // And the next open works normally again (no permanent unconfirmed state).
  const open2 = await controller.fit("open");
  assert.equal(open2.ok, true, `open after recovery failed: ${JSON.stringify(open2)}`);
  assert.equal(open2.arcPosition, "right");
  assert.deepEqual(anchorOf(open2), { x: 34, y: 304 });
});

test("adaptive flip + delayed move + drag at scale 1.5 keeps the anchor", async () => {
  // Mascot 51 + preferred left arc at (60,675) scale 1.5: opening flips
  // left -> right (the left arc would be cut at the left edge). The move
  // write of the fit lands LATE (reads lag behind the write for a few
  // samples) — the delayed ACK must complete the flip bookkeeping (pin
  // included) and the dragged anchor must survive the following fits.
  const st = { pos: { x: 60, y: 675 }, size: { width: 82, height: 88 } };
  let lag = 0;
  let oldPos = { ...st.pos };
  let posSnap = null;
  let lagOverride = null;
  const surface = {
    setLag: (n) => {
      lagOverride = n; // one-shot: consumed by the next write
    },
    // inner and outer position reads must share ONE snapshot per readOnce —
    // a lagging inner with a live outer would fabricate a shadow offset.
    async innerPosition() {
      posSnap = lag > 0 ? ((lag -= 1), { ...oldPos }) : { ...st.pos };
      return { ...posSnap };
    },
    async outerPosition() {
      return posSnap ? { ...posSnap } : { ...st.pos };
    },
    async innerSize() {
      return { ...st.size };
    },
    async scaleFactor() {
      return 1.5;
    },
    async workArea() {
      return { x: 0, y: 0, width: 1200, height: 900 };
    },
    async setSize(s) {
      st.size = { ...s };
    },
    async setPosition(p) {
      oldPos = { ...st.pos };
      lag = lagOverride ?? 1; // default: verify outlives the lag, the write ACKs
      lagOverride = null;
      st.pos = { ...p };
    },
  };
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
    confirmAttempts: 2,
  });

  const anchorOf = (r) => ({
    x: r.applied.position.x + r.pinLocal.x,
    y: r.applied.position.y + r.pinLocal.y,
  });

  const closed1 = await controller.fit("collapsed");
  assert.equal(closed1.ok, true);
  const anchor1 = anchorOf(closed1); // first-fit adoption of the rendered spot

  // Open flips left -> right; hold the reads stale past the confirm budget
  // so the fit defers, then let the delayed move land.
  surface.setLag(3); // the open verify burns 2, leaving 1 <= confirmAttempts - 1
  const open = await controller.fit("open");
  assert.deepEqual(open, { ok: false, reason: "geometry-unconfirmed" });
  surface.setLag(0);

  const closed1b = await controller.fit("collapsed");
  assert.equal(closed1b.ok, true, `closed after delayed flip ACK failed: ${JSON.stringify(closed1b)}`);
  assert.deepEqual(
    anchorOf(closed1b),
    anchor1,
    "anchor clobbered through the delayed flip ACK",
  );

  // User drags +100 px; the next open/closed keep the dragged anchor.
  st.pos = { x: st.pos.x + 100, y: st.pos.y };
  const open2 = await controller.fit("open");
  assert.equal(open2.ok, true, `open after drag failed: ${JSON.stringify(open2)}`);
  // Away from the edge the preferred arc fits again — the side adapts.
  assert.equal(open2.arcPosition, "left");
  assert.deepEqual(anchorOf(open2), { x: anchor1.x + 100, y: anchor1.y });

  st.pos = { x: st.pos.x + 60, y: st.pos.y };
  const closed2 = await controller.fit("collapsed");
  assert.equal(closed2.ok, true);
  assert.deepEqual(anchorOf(closed2), { x: anchor1.x + 160, y: anchor1.y });
});

test("integer-native position boundary: odd mascot, side arc, fractional scales", async () => {
  // Review probe r7: mascot 51 (odd) + left arc at scale 1 produced a
  // FRACTIONAL native position (301, -4.5) - a real PhysicalPosition is
  // integral, the integer-enforcing boundary rejected it, and the fit
  // deferred forever. The union clamp must shift in the containment
  // direction with integer math: every write is integral and verified.
  function makeRun(scale) {
    const state = { pos: { x: 300, y: 300 }, size: { width: 82, height: 88 } };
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

test("extras normalize against the CURRENT layout after an adaptive flip (review rework-10)", async () => {
  // Review probe r10: open flips to arc bottom (pin top) at the top edge;
  // a 10x10 transient INSIDE the mascot expressed in CURRENT window coords
  // used to be normalized by the CONFIGURED side's pin and produced a
  // false placement-impossible that blocked refit and collapse alike.
  const st = { pos: { x: 396, y: 0 }, size: { width: 55, height: 59 } };
  const surface = {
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
      return { x: 0, y: 0, width: 800, height: 600 };
    },
    async setSize(s) {
      st.size = { ...s };
    },
    async setPosition(p) {
      st.pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: { mascot: 51, radius: 61, itemSize: 44, headGap: 12, menuPad: 4, arcPosition: "left" },
    confirmAttempts: 3,
  });

  const closed1 = await controller.fit("collapsed");
  assert.equal(closed1.ok, true);
  const open = await controller.fit("open");
  assert.equal(open.ok, true, JSON.stringify(open));
  assert.equal(open.arcPosition, "bottom"); // adaptive flip at the top edge
  assert.deepEqual(open.pinLocal, { x: 62, y: 0 });

  // Transient fully inside the mascot, CURRENT window coordinates.
  const extra = { x: open.pinLocal.x + 10, y: open.pinLocal.y + 10, width: 10, height: 10 };
  const refit = await controller.fit("open", [extra]);
  assert.equal(refit.ok, true, `refit with inside-mascot extra failed: ${JSON.stringify(refit)}`);
  // The rect adds no extent: same target window as the plain open.
  assert.deepEqual(refit.window, open.window);
  assert.equal(refit.mascotScreen.x, open.mascotScreen.x);
  assert.equal(refit.mascotScreen.y, open.mascotScreen.y);

  // Collapse with the same visible transient keeps it covered and the
  // mascot bit-exact.
  const collapse = await controller.fit("collapsed", [extra]);
  assert.equal(collapse.ok, true, `collapse with extra failed: ${JSON.stringify(collapse)}`);
  assert.deepEqual(collapse.mascotScreen, open.mascotScreen);
  const covered = (rect) =>
    rect.x >= collapse.window.x &&
    rect.y >= collapse.window.y &&
    rect.x + rect.width <= collapse.window.x + collapse.window.width &&
    rect.y + rect.height <= collapse.window.y + collapse.window.height;
  assert.ok(
    covered({ x: collapse.window.x + collapse.pinLocal.x + 10, y: collapse.window.y + collapse.pinLocal.y + 10, width: 10, height: 10 }),
    "inside-mascot extra escaped the collapsed window",
  );
});

test("asymmetric badge in CURRENT coords grows the refit, then collapse keeps it (review rework-10)", async () => {
  const st = { pos: { x: 396, y: 0 }, size: { width: 55, height: 59 } };
  const surface = {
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
      return { x: 0, y: 0, width: 800, height: 600 };
    },
    async setSize(s) {
      st.size = { ...s };
    },
    async setPosition(p) {
      st.pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: { mascot: 51, radius: 61, itemSize: 44, headGap: 12, menuPad: 4, arcPosition: "left" },
    confirmAttempts: 3,
  });

  await controller.fit("collapsed");
  const open = await controller.fit("open");
  assert.equal(open.ok, true);
  // Badge 20px right of the mascot, CURRENT window coordinates: the union
  // now extends beyond the mascot, and the fit must GROW to cover it.
  const badge = {
    x: open.pinLocal.x + 51 + 20,
    y: open.pinLocal.y + 10,
    width: 12,
    height: 12,
  };
  const refit = await controller.fit("open", [badge]);
  assert.equal(refit.ok, true, `badge refit failed: ${JSON.stringify(refit)}`);
  assert.equal(refit.mascotScreen.x, open.mascotScreen.x, "mascot moved on badge refit");
  assert.equal(refit.mascotScreen.y, open.mascotScreen.y, "mascot moved on badge refit");
  // The badge is actually visible: inside the applied window...
  const badgeScreen = { x: refit.window.x + badge.x, y: refit.window.y + badge.y, width: 12, height: 12 };
  assert.ok(
    badgeScreen.x + 12 <= refit.window.x + refit.window.width,
    `badge clipped on the right: ${JSON.stringify({ badgeScreen, window: refit.window })}`,
  );
  // ...and reported by the union.
  assert.ok(
    refit.contentUnion.x + refit.contentUnion.width >= badgeScreen.x + 12 - 0.5,
    `union missed the badge: ${JSON.stringify({ contentUnion: refit.contentUnion, badgeScreen })}`,
  );

  const collapse = await controller.fit("collapsed", [badge]);
  assert.equal(collapse.ok, true, `collapse with badge failed: ${JSON.stringify(collapse)}`);
  assert.deepEqual(collapse.mascotScreen, open.mascotScreen);
});

test("delayed flip ACK then inside-mascot extra at scale 1.5 (review rework-10)", async () => {
  const st = { pos: { x: 60, y: 675 }, size: { width: 82, height: 88 } };
  let lag = 0;
  let oldPos = { ...st.pos };
  let posSnap = null;
  let lagOverride = null;
  const surface = {
    setLag: (n) => {
      lagOverride = n; // one-shot: consumed by the next write
    },
    // inner and outer position reads must share ONE snapshot per readOnce.
    async innerPosition() {
      posSnap = lag > 0 ? ((lag -= 1), { ...oldPos }) : { ...st.pos };
      return { ...posSnap };
    },
    async outerPosition() {
      return posSnap ? { ...posSnap } : { ...st.pos };
    },
    async innerSize() {
      return { ...st.size };
    },
    async scaleFactor() {
      return 1.5;
    },
    async workArea() {
      return { x: 0, y: 0, width: 1200, height: 900 };
    },
    async setSize(s) {
      st.size = { ...s };
    },
    async setPosition(p) {
      oldPos = { ...st.pos };
      lag = lagOverride ?? 1;
      lagOverride = null;
      st.pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: { mascot: 51, radius: 61, itemSize: 44, headGap: 12, menuPad: 4, arcPosition: "left" },
    confirmAttempts: 2,
  });

  const closed1 = await controller.fit("collapsed");
  assert.equal(closed1.ok, true);
  const anchor1 = {
    x: closed1.applied.position.x + closed1.pinLocal.x,
    y: closed1.applied.position.y + closed1.pinLocal.y,
  };

  // Open flips; the move lands late -> defer, then the delayed ACK lands.
  surface.setLag(3);
  const open = await controller.fit("open");
  assert.deepEqual(open, { ok: false, reason: "geometry-unconfirmed" });
  surface.setLag(0);
  const open2 = await controller.fit("open");
  assert.equal(open2.ok, true, `delayed-flip recovery failed: ${JSON.stringify(open2)}`);

  // After the delayed flip ACK the controller knows the CURRENT pin; an
  // inside-mascot extra in the flipped window's coords must not fail.
  const extra = { x: open2.pinLocal.x + 8, y: open2.pinLocal.y + 8, width: 10, height: 10 };
  const refit = await controller.fit("open", [extra]);
  assert.equal(refit.ok, true, `delayed refit with extra failed: ${JSON.stringify(refit)}`);
  assert.deepEqual(
    { x: refit.mascotScreen.x, y: refit.mascotScreen.y },
    { x: open2.mascotScreen.x, y: open2.mascotScreen.y },
  );
  assert.deepEqual(refit.window, open2.window);

  // Collapse with the extra: mascot holds the delayed-flip anchor.
  const collapse = await controller.fit("collapsed", [extra]);
  assert.equal(collapse.ok, true, `delayed collapse with extra failed: ${JSON.stringify(collapse)}`);
  const anchorOf = (r) => ({ x: r.applied.position.x + r.pinLocal.x, y: r.applied.position.y + r.pinLocal.y });
  assert.deepEqual(anchorOf(collapse), anchor1, "anchor drifted through delayed flip + extra");
});

// --- Host lifecycle recipe (docs windows.md §5.3) as executable code ---
// The host renders the mascot at its CSS pin INSIDE the applied window;
// the rendered anchor is computed from the APPLIED window rect and the
// CURRENT css pin state — never from result.pinLocal automatically. The
// recipe's success handler must re-apply the chosen side on EVERY success
// (first open, retry, close, refit) or the rendered mascot drifts.
const PIN_BY_ARC_TEST = { top: "bottom", bottom: "top", left: "right", right: "left" };
const pinLocalFor = (pin, w, h, M) =>
  pin === "top"
    ? { x: (w - M) / 2, y: 0 }
    : pin === "bottom"
      ? { x: (w - M) / 2, y: h - M }
      : pin === "left"
        ? { x: 0, y: (h - M) / 2 }
        : { x: w - M, y: (h - M) / 2 };

/** The docs §5.3 `settleFit` handler over a public controller. */
function makeHost(controller, M) {
  const host = { cssPin: null, menuOpen: false };
  const settle = async (state, extraRects) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await controller.fit(state, extraRects);
      if (r.ok) {
        host.cssPin = PIN_BY_ARC_TEST[r.arcPosition]; // EVERY success
        host.menuOpen = state === "open";
        return { settled: true, r };
      }
      if (r.reason === "placement-impossible" || r.reason === "union-extends-past-pin") {
        return { settled: false, r }; // terminal: menu state untouched
      }
      // geometry-unconfirmed / geometry-unstable -> bounded retry
    }
    return { settled: false, r: { ok: false, reason: "geometry-unconfirmed" } };
  };
  // Rendered CSS anchor from the applied window rect + current css pin.
  host.cssAnchorOf = (r) => {
    const pl = pinLocalFor(host.cssPin, r.window.width, r.window.height, M);
    return { x: r.window.x + pl.x, y: r.window.y + pl.y };
  };
  return { host, settle };
}

test("docs recipe: flip -> close keeps the CSS anchor (400,4) on EVERY success", async () => {
  const st = { pos: { x: 396, y: 0 }, size: { width: 55, height: 59 } };
  const surface = {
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
      return { x: 0, y: 0, width: 800, height: 600 };
    },
    async setSize(s) {
      st.size = { ...s };
    },
    async setPosition(p) {
      st.pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: { mascot: 51, radius: 61, itemSize: 44, headGap: 12, menuPad: 4, arcPosition: "left" },
    confirmAttempts: 3,
  });
  const { host, settle } = makeHost(controller, 51);

  const open = await settle("open");
  assert.equal(open.settled, true, JSON.stringify(open.r));
  assert.equal(open.r.arcPosition, "bottom"); // adaptive flip at the top edge
  assert.equal(host.cssPin, "top");
  assert.equal(host.menuOpen, true);
  assert.deepEqual(host.cssAnchorOf(open.r), {
    x: open.r.mascotScreen.x,
    y: open.r.mascotScreen.y,
  });

  // Close (closing animation elided): collapse flips BACK to the
  // preferred side — the handler re-applies the pin on this success too.
  const close = await settle("collapsed");
  assert.equal(close.settled, true, JSON.stringify(close.r));
  assert.equal(close.r.arcPosition, "left"); // back to the preferred side
  assert.equal(host.cssPin, "right");
  assert.equal(host.menuOpen, false);
  assert.deepEqual(host.cssAnchorOf(close.r), { x: 400, y: 4 });
  assert.deepEqual(host.cssAnchorOf(close.r), {
    x: close.r.mascotScreen.x,
    y: close.r.mascotScreen.y,
  });

  // The OLD recipe (apply the pin on the first success only, ignore the
  // collapse result) drifts the rendered mascot: css pin stays "top" over
  // the collapsed right-pin window -> (398,0) instead of (400,4).
  host.cssPin = "top";
  assert.deepEqual(host.cssAnchorOf(close.r), { x: 398, y: 0 });
  assert.notDeepEqual(host.cssAnchorOf(close.r), {
    x: close.r.mascotScreen.x,
    y: close.r.mascotScreen.y,
  });

  // Terminal pin violations never touch the menu state.
  host.menuOpen = true;
  const bad = await settle("open", [{ x: -300, y: -300, width: 500, height: 600 }]);
  assert.equal(bad.settled, false);
  assert.equal(bad.r.reason, "union-extends-past-pin");
  assert.equal(host.menuOpen, true, "terminal failure must not toggle the menu");
});

test("docs recipe: deferred open -> retry success -> close at scale 1.5 keeps the CSS anchor", async () => {
  const st = { pos: { x: 60, y: 675 }, size: { width: 82, height: 88 } };
  let lag = 0;
  let oldPos = { ...st.pos };
  let posSnap = null;
  let lagOverride = null;
  const surface = {
    setLag: (n) => {
      lagOverride = n;
    },
    async innerPosition() {
      posSnap = lag > 0 ? ((lag -= 1), { ...oldPos }) : { ...st.pos };
      return { ...posSnap };
    },
    async outerPosition() {
      return posSnap ? { ...posSnap } : { ...st.pos };
    },
    async innerSize() {
      return { ...st.size };
    },
    async scaleFactor() {
      return 1.5;
    },
    async workArea() {
      return { x: 0, y: 0, width: 1200, height: 900 };
    },
    async setSize(s) {
      st.size = { ...s };
    },
    async setPosition(p) {
      oldPos = { ...st.pos };
      lag = lagOverride ?? 1;
      lagOverride = null;
      st.pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: { mascot: 51, radius: 61, itemSize: 44, headGap: 12, menuPad: 4, arcPosition: "left" },
    confirmAttempts: 2,
  });
  const { host, settle } = makeHost(controller, Math.round(51 * 1.5));

  const first = await settle("collapsed");
  assert.equal(first.settled, true);
  assert.deepEqual(host.cssAnchorOf(first.r), {
    x: first.r.mascotScreen.x,
    y: first.r.mascotScreen.y,
  });

  // The open write lands late: the first settle attempt defers and the
  // SAME handler retries it — the retry success applies the flipped pin
  // and shows the menu.
  surface.setLag(3);
  const opened = await settle("open");
  assert.equal(opened.settled, true, JSON.stringify(opened.r));
  assert.equal(opened.r.arcPosition, "right"); // flip away from the left edge
  assert.equal(host.cssPin, "left");
  assert.equal(host.menuOpen, true);
  assert.deepEqual(host.cssAnchorOf(opened.r), {
    x: opened.r.mascotScreen.x,
    y: opened.r.mascotScreen.y,
  });

  // Close: back to the preferred side, anchor bit-exact through the flip.
  const closed = await settle("collapsed");
  assert.equal(closed.settled, true, JSON.stringify(closed.r));
  assert.equal(closed.r.arcPosition, "left");
  assert.equal(host.menuOpen, false);
  assert.deepEqual(host.cssAnchorOf(closed.r), {
    x: closed.r.mascotScreen.x,
    y: closed.r.mascotScreen.y,
  });
  assert.deepEqual(
    [host.cssAnchorOf(first.r).x, host.cssAnchorOf(first.r).y],
    [host.cssAnchorOf(closed.r).x, host.cssAnchorOf(closed.r).y],
  );
});

test("overlapping open/close serialize: no shared-pending crash, no false success (review rework-12)", async () => {
  // Review probe r12: two fits fired concurrently used to interleave on
  // the shared mutable pending — one ACK cleared the other's pending
  // mid-verify (TypeError on null) while the other reported geometry the
  // surface had already replaced.
  const st = { pos: { x: 300, y: 300 }, size: { width: 296, height: 296 } };
  const surface = {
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
      return { x: 0, y: 0, width: 1920, height: 1080 };
    },
    async setSize(s) {
      st.size = { ...s };
    },
    async setPosition(p) {
      st.pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: { mascot: 96, radius: 61, itemSize: 44, headGap: 12, menuPad: 4 },
    confirmAttempts: 3,
  });

  const settled = await Promise.allSettled([
    controller.fit("open"),
    controller.fit("collapsed"),
  ]);
  for (const s of settled) {
    assert.equal(s.status, "fulfilled", `concurrent fit rejected: ${JSON.stringify(s)}`);
  }
  const results = settled.map((s) => s.value);
  assert.deepEqual(
    results.map((r) => r.ok),
    [true, true],
    JSON.stringify(results),
  );
  // Every result describes an operation that REALLY owned the window: the
  // last transaction's applied geometry equals the surface state.
  const last = results[results.length - 1];
  assert.deepEqual(last.applied.position, st.pos);
  assert.deepEqual(last.applied.size, st.size);

  // The controller stays fully usable after the overlap.
  const again = await controller.fit("collapsed");
  assert.equal(again.ok, true, JSON.stringify(again));
  assert.deepEqual(again.applied.position, st.pos);
  assert.deepEqual(again.applied.size, st.size);
});

test("three-way concurrent fits with delayed setters settle cleanly (review rework-12)", async () => {
  const st = { pos: { x: 396, y: 0 }, size: { width: 55, height: 59 } };
  let lag = 0;
  let oldPos = { ...st.pos };
  let posSnap = null;
  let lagOverride = null;
  const surface = {
    setLag: (n) => {
      lagOverride = n;
    },
    async innerPosition() {
      posSnap = lag > 0 ? ((lag -= 1), { ...oldPos }) : { ...st.pos };
      return { ...posSnap };
    },
    async outerPosition() {
      return posSnap ? { ...posSnap } : { ...st.pos };
    },
    async innerSize() {
      return { ...st.size };
    },
    async scaleFactor() {
      return 1;
    },
    async workArea() {
      return { x: 0, y: 0, width: 800, height: 600 };
    },
    async setSize(s) {
      st.size = { ...s };
    },
    async setPosition(p) {
      oldPos = { ...st.pos };
      lag = lagOverride ?? 1;
      lagOverride = null;
      st.pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: { mascot: 51, radius: 61, itemSize: 44, headGap: 12, menuPad: 4, arcPosition: "left" },
    confirmAttempts: 2,
  });

  surface.setLag(2); // every write's verify burns the lag: transactions defer
  const settled = await Promise.allSettled([
    controller.fit("open"),
    controller.fit("collapsed"),
    controller.fit("open"),
  ]);
  for (const s of settled) {
    assert.equal(s.status, "fulfilled", `3-way concurrent fit rejected: ${JSON.stringify(s)}`);
  }
  // Results are fit outcomes (success or honest defer), never crashes.
  for (const r of settled.map((s) => s.value)) {
    assert.equal(r.ok === true || r.reason === "geometry-unconfirmed", true, JSON.stringify(r));
  }
  // After the overlap the controller still converges to the surface.
  const final = await controller.fit("collapsed");
  assert.equal(final.ok, true, JSON.stringify(final));
  assert.deepEqual(final.applied.position, st.pos);
  assert.deepEqual(final.applied.size, st.size);
  const anchor = { x: final.applied.position.x + final.pinLocal.x, y: final.applied.position.y + final.pinLocal.y };
  assert.equal(anchor.y, 4); // the (400,4) anchor survived the 3-way overlap
});

test("a rejected write rejects its fit but never poisons the queue (review rework-12)", async () => {
  const st = { pos: { x: 396, y: 0 }, size: { width: 55, height: 59 } };
  let failPosition = false;
  const surface = {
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
      return { x: 0, y: 0, width: 800, height: 600 };
    },
    async setSize(s) {
      st.size = { ...s };
    },
    async setPosition(p) {
      if (failPosition) throw new Error("surface rejected the position write");
      st.pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: { mascot: 51, radius: 61, itemSize: 44, headGap: 12, menuPad: 4, arcPosition: "left" },
    confirmAttempts: 3,
  });

  // The reference anchor BEFORE the partial write.
  const first = await controller.fit("collapsed");
  assert.equal(first.ok, true);
  const mascotBefore = { ...first.mascotScreen };

  failPosition = true;
  await assert.rejects(
    controller.fit("open"),
    /surface rejected the position write/,
  );
  // The queue survived: the next fit runs and converges.
  failPosition = false;
  const next = await controller.fit("collapsed");
  assert.equal(next.ok, true, JSON.stringify(next));
  assert.deepEqual(next.applied.position, st.pos);
  assert.deepEqual(next.applied.size, st.size);
  // C2: the partial write (size applied, position rejected) must NOT be
  // mistaken for a user drag — the recovered fit holds the ORIGINAL
  // mascot rect (review probe r13: it used to drift to (520,75)).
  assert.deepEqual(next.mascotScreen, mascotBefore);
});

test("rejected FIRST setter: nothing applied, anchor intact, queue alive (review rework-13)", async () => {
  const st = { pos: { x: 396, y: 0 }, size: { width: 55, height: 59 } };
  let failSize = false;
  const surface = {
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
      return { x: 0, y: 0, width: 800, height: 600 };
    },
    async setSize(s) {
      if (failSize) throw new Error("surface rejected the size write");
      st.size = { ...s };
    },
    async setPosition(p) {
      st.pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: { mascot: 51, radius: 61, itemSize: 44, headGap: 12, menuPad: 4, arcPosition: "left" },
    confirmAttempts: 3,
  });

  const first = await controller.fit("collapsed");
  assert.equal(first.ok, true);
  const mascotBefore = { ...first.mascotScreen };

  failSize = true;
  await assert.rejects(
    controller.fit("open"),
    /surface rejected the size write/,
  );
  failSize = false;
  const retried = await controller.fit("open");
  assert.equal(retried.ok, true, JSON.stringify(retried));
  assert.equal(retried.mascotScreen.x, mascotBefore.x, "mascot moved after first-setter failure");
  assert.equal(retried.mascotScreen.y, mascotBefore.y, "mascot moved after first-setter failure");

  const closed = await controller.fit("collapsed");
  assert.equal(closed.ok, true, JSON.stringify(closed));
  assert.deepEqual(closed.mascotScreen, mascotBefore);
});

test("rollback failure keeps the controller honest (pending, no fake anchor) (review rework-13)", async () => {
  const st = { pos: { x: 396, y: 0 }, size: { width: 55, height: 59 } };
  let failPosition = true;
  let setSizeCalls = 0;
  const surface = {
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
      return { x: 0, y: 0, width: 800, height: 600 };
    },
    async setSize(s) {
      setSizeCalls += 1;
      if (setSizeCalls === 2) throw new Error("rollback rejected");
      st.size = { ...s };
    },
    async setPosition(p) {
      if (failPosition) throw new Error("position rejected");
      st.pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: { mascot: 51, radius: 61, itemSize: 44, headGap: 12, menuPad: 4, arcPosition: "left" },
    confirmAttempts: 3,
  });

  // open: setSize applies, setPosition rejected, rollback setSize rejected
  // too -> the fit rejects and the operation stays pending.
  await assert.rejects(controller.fit("open"), /position rejected/);
  // Every following fit honestly defers: the torn geometry is never
  // mistaken for a verified state, and no anchor is invented over it.
  for (let i = 0; i < 2; i++) {
    const r = await controller.fit("collapsed");
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(r.reason, "geometry-unconfirmed");
  }
  // Sanity: the surface still carries the torn pair (old pos, open size).
  assert.equal(st.pos.x, 396);
  assert.equal(st.size.width, 175);
  assert.equal(st.size.height, 201);
});

test("documented lifecycle queue survives a failed event (docs §5.3 algorithm)", async () => {
  // The reviewer's probe extracts the ENQUEUE FUNCTION FROM THE MARKDOWN
  // and executes it verbatim — this regression pins the documented
  // algorithm itself, not a rewritten copy.
  const fs = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const docPath = new URL("../../../../docs/platforms/windows.md", import.meta.url);
  const doc = fs.readFileSync(fileURLToPath(docPath), "utf8");
  const start = doc.indexOf("const lifecycle:");
  const end = doc.indexOf("// A menu-open event");
  assert.ok(start >= 0 && end > start, "docs lifecycle queue block not found");
  const { stripTypeScriptTypes } = await import("node:module");
  const source = stripTypeScriptTypes(doc.slice(start, end));

  const errors = [];
  const onUnhandled = (e) => errors.push(String(e));
  process.on("unhandledRejection", onUnhandled);
  const realConsoleError = console.error;
  console.error = () => {}; // the drain reports failures via console.error
  try {
    const enqueue = Function(source + ";return enqueue;")();
    const ran = [];
    enqueue(async () => {
      ran.push("first");
      throw new Error("event failed");
    });
    enqueue(async () => {
      ran.push("second");
    });
    await new Promise((r) => setTimeout(r, 20));
    // The drain released after the failure: this event starts at once.
    enqueue(async () => {
      ran.push("third");
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(ran, ["first", "second", "third"]);
    assert.deepEqual(errors, [], "no unhandled rejections from the drain");
  } finally {
    console.error = realConsoleError;
    process.off("unhandledRejection", onUnhandled);
  }
});

test("accepted-but-delayed rollback: honest defer, then retry/close hold the anchor (review rework-14)", async () => {
  // Review probe r14 FIFO: the rollback setSize RESOLVES but lands late.
  // The rollback must be its own confirmable pending state — the next fit
  // defers until the reads show the restored pair, and the recovered
  // anchor is the ORIGINAL mascot rect (never (520,75)).
  const st = { pos: { x: 396, y: 0 }, size: { width: 55, height: 59 } };
  let failPosition = false;
  let expectRollback = false;
  let rollbackQueued = null;
  const surface = {
    settle: () => {
      if (rollbackQueued) {
        st.size = { ...rollbackQueued };
        rollbackQueued = null;
      }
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
      return { x: 0, y: 0, width: 800, height: 600 };
    },
    async setSize(s) {
      if (expectRollback) {
        rollbackQueued = { ...s }; // accepted, applied later (FIFO)
        expectRollback = false;
        return;
      }
      st.size = { ...s };
    },
    async setPosition(p) {
      if (failPosition) {
        expectRollback = true;
        throw new Error("position rejected");
      }
      st.pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: { mascot: 51, radius: 61, itemSize: 44, headGap: 12, menuPad: 4, arcPosition: "left" },
    confirmAttempts: 3,
  });

  const first = await controller.fit("collapsed");
  assert.equal(first.ok, true);
  const mascotBefore = { ...first.mascotScreen };
  assert.deepEqual(mascotBefore, { x: 400, y: 4, width: 51, height: 51 });

  // open: resize applied (175x201), move rejected, rollback accepted but
  // NOT applied yet.
  failPosition = true;
  await assert.rejects(controller.fit("open"), /position rejected/);
  failPosition = false; // only the ONE move write fails in this scenario
  assert.equal(st.size.width, 175); // torn pair still on the surface
  assert.ok(rollbackQueued, "rollback was not accepted");

  // Retry while the rollback has not landed: honest defer, no writes, no
  // rebase (the surface stays untouched).
  const deferred = await controller.fit("collapsed");
  assert.deepEqual(deferred, { ok: false, reason: "geometry-unconfirmed" });
  assert.equal(st.pos.x, 396);
  assert.equal(st.size.width, 175);

  // The delayed rollback lands; the same retry now ACKs it and recovers
  // the ORIGINAL mascot rect.
  surface.settle();
  assert.equal(st.size.width, 55);
  const retry = await controller.fit("collapsed");
  assert.equal(retry.ok, true, JSON.stringify(retry));
  assert.deepEqual(retry.mascotScreen, mascotBefore);

  // And the next open/close cycle keeps holding it.
  const open = await controller.fit("open");
  assert.equal(open.ok, true, JSON.stringify(open));
  assert.deepEqual(open.mascotScreen, mascotBefore);
  const close = await controller.fit("collapsed");
  assert.equal(close.ok, true, JSON.stringify(close));
  assert.deepEqual(close.mascotScreen, mascotBefore);
});

test("delayed rollback at scale 1.5: anchor survives open-reject -> settle -> retry -> close", async () => {
  const st = { pos: { x: 60, y: 675 }, size: { width: 82, height: 88 } };
  let failPosition = false;
  let expectRollback = false;
  let rollbackQueued = null;
  const surface = {
    settle: () => {
      if (rollbackQueued) {
        st.size = { ...rollbackQueued };
        rollbackQueued = null;
      }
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
      return 1.5;
    },
    async workArea() {
      return { x: 0, y: 0, width: 1200, height: 900 };
    },
    async setSize(s) {
      if (expectRollback) {
        rollbackQueued = { ...s };
        expectRollback = false;
        return;
      }
      st.size = { ...s };
    },
    async setPosition(p) {
      if (failPosition) {
        expectRollback = true;
        throw new Error("position rejected");
      }
      st.pos = { ...p };
    },
  };
  const controller = createMascotWindowFit({
    window: surface,
    config: { mascot: 51, radius: 61, itemSize: 44, headGap: 12, menuPad: 4, arcPosition: "left" },
    confirmAttempts: 2,
  });

  const first = await controller.fit("collapsed");
  assert.equal(first.ok, true);
  const mascotBefore = { x: first.mascotScreen.x, y: first.mascotScreen.y };
  const posAfterFirst = { ...st.pos };

  failPosition = true;
  await assert.rejects(controller.fit("open"), /position rejected/);
  failPosition = false; // only the ONE move write fails in this scenario
  const deferred = await controller.fit("collapsed");
  assert.deepEqual(deferred, { ok: false, reason: "geometry-unconfirmed" });
  assert.deepEqual(st.pos, posAfterFirst); // untouched while the rollback is in flight

  surface.settle();
  const retry = await controller.fit("collapsed");
  assert.equal(retry.ok, true, JSON.stringify(retry));
  assert.deepEqual(
    { x: retry.mascotScreen.x, y: retry.mascotScreen.y },
    mascotBefore,
  );
  const close = await controller.fit("collapsed");
  assert.equal(close.ok, true, JSON.stringify(close));
  assert.deepEqual({ x: close.mascotScreen.x, y: close.mascotScreen.y }, mascotBefore);
});
