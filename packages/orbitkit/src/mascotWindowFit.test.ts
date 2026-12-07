// MEGA-245 C3 unit tests: the pure per-state fit model across the four K7
// arc-anchor pins, adaptive side selection at edges, the all-sides-refused
// rule, and the two primitives that must NOT be confused with a per-state
// fit. The applied controller-level regression (feedback surface, shadow
// offsets, torn reads, drag recovery, node --test entrypoint) lives in
// tests/regression/.
import { describe, expect, it } from "vitest";
import { fitWindow } from "./windowFit";
import { mascotWindowFit } from "./mascotWindowFit";

const BASE = {
  window: { x: 100, y: 100, width: 296, height: 296 },
  workArea: { x: 0, y: 0, width: 1280, height: 800 },
  mascot: 96,
  radius: 96,
  itemSize: 44,
  headGap: 12,
  menuPad: 8,
  scale: 1,
};

describe("mascotWindowFit: default top arc (bottom pin, MEGA-240 numbers)", () => {
  it("holds the mascot in place across closed -> open -> closed", () => {
    const input = { ...BASE, state: "collapsed" as const };
    const closed1 = mascotWindowFit(input);
    const open = mascotWindowFit({ ...input, state: "open" });
    const closed2 = mascotWindowFit({ ...input, window: open.ok ? open.window : input.window });

    expect(closed1.ok).toBe(true);
    expect(open.ok).toBe(true);
    expect(closed2.ok).toBe(true);
    if (!closed1.ok || !open.ok || !closed2.ok) return;

    expect(open.pin).toBe("bottom");
    expect(open.arcPosition).toBe("top");
    expect(open.mascotScreen).toEqual(closed1.mascotScreen);
    expect(closed2.mascotScreen).toEqual(closed1.mascotScreen);
    expect(closed1.window).toEqual({ x: 192, y: 292, width: 112, height: 104 });
    expect(open.window).toEqual({ x: 122, y: 162, width: 252, height: 234 });
    expect(closed2.window).toEqual(closed1.window);
    for (const fit of [closed1, open, closed2]) {
      for (const side of ["left", "top", "right", "bottom"] as const) {
        expect(fit.overflow[side]).toBeLessThanOrEqual(0);
      }
    }
  });

  it("first cycle at scale 1.5 is EXACT (device-px parity anchor)", () => {
    // The reviewer probe scenario: odd client window, fractional pin.
    const input = {
      ...BASE,
      scale: 1.5,
      menuPad: 4,
      radius: 61,
      window: { x: 301, y: 301, width: 339, height: 339 },
    };
    const closed1 = mascotWindowFit({ ...input, state: "collapsed" });
    const open = mascotWindowFit({ ...input, state: "open" });
    if (!closed1.ok || !open.ok) return expect.unreachable();

    // M_r = 144; the 339-wide window has a fractional (97.5 px) pin, so the
    // first write normalizes it (Math.round of the ideal position).
    expect(closed1.window).toEqual({ x: 393, y: 490, width: 156, height: 150 });
    expect(closed1.mascotScreen).toEqual({ x: 399, y: 496, width: 144, height: 144 });
    // Parity keeps every centred pin on an exact device pixel: the open fit
    // from the APPLIED closed geometry preserves the anchor exactly.
    expect(open.window).toEqual({ x: 340, y: 347, width: 262, height: 293 });
    expect(open.mascotScreen).toEqual(closed1.mascotScreen);
    const closed2 = mascotWindowFit({ ...input, state: "collapsed", window: open.window });
    if (!closed2.ok) return expect.unreachable();
    expect(closed2.window).toEqual(closed1.window);
    expect(closed2.mascotScreen).toEqual(closed1.mascotScreen);
    for (const fit of [closed1, open, closed2]) {
      for (const side of ["left", "top", "right", "bottom"] as const) {
        expect(fit.overflow[side]).toBeLessThanOrEqual(0);
      }
    }
  });

  it("escalates placement-impossible at a screen edge (no shift, no clip)", () => {
    // Captain decision 2026-12-07: original C2(a)+(b) hold WITHOUT
    // exceptions — the mascot never moves AND the visible arc is never
    // clipped. At this edge spot the top arc's visible right edge is 6px
    // off-screen (radius 96) and no other side fits → the model escalates
    // `placement-impossible` instead of shifting or clipping. The host
    // keeps the menu closed at such spots (its decision).
    const input = {
      ...BASE,
      workArea: { x: 0, y: 0, width: 800, height: 600 },
      window: { x: 540, y: 300, width: 296, height: 296 },
    };
    const closed = mascotWindowFit({ ...input, state: "collapsed" });
    const open = mascotWindowFit({ ...input, state: "open" });
    const closed2 = mascotWindowFit({ ...input, state: "collapsed", window: open.ok ? open.window : input.window });
    if (!closed.ok || !closed2.ok) return expect.unreachable();

    expect(closed.mascotScreen).toEqual({ x: 640, y: 500, width: 96, height: 96 });
    expect(closed2.mascotScreen).toEqual(closed.mascotScreen);
    expect(open).toEqual({
      ok: false,
      reason: "placement-impossible",
      arcPosition: "top",
      visibleOffScreen: { left: 0, top: 0, right: 6, bottom: 0 },
    });
    // Only the padded window rect would hang off-screen; the model reports
    // the VISIBLE overflow precisely.
  });

  it("flips to a fitting side at the top edge; corners escalate", () => {
    // Mascot 51 at 4px from the TOP edge with a left arc configured: the
    // left arc rises 57.5px above the screen, so the adaptive search FLIPS
    // to the bottom arc — which opens fully on-screen — while the mascot
    // stays EXACTLY at (400,4). In a true corner (0,0) no side fits and
    // the model escalates placement-impossible (mascot untouched, nothing
    // clipped silently, host decides).
    const base = {
      ...BASE,
      mascot: 51,
      radius: 61,
      itemSize: 44,
      headGap: 12,
      menuPad: 4,
      arcPosition: "left" as const,
      workArea: { x: 0, y: 0, width: 800, height: 600 },
    };
    const topEdge = mascotWindowFit({
      ...base,
      state: "open",
      window: { x: 396, y: 0, width: 55, height: 59 },
    });
    if (!topEdge.ok) return expect.unreachable();
    expect(topEdge.arcPosition).toBe("bottom");
    expect(topEdge.pin).toBe("top");
    expect(topEdge.mascotScreen).toEqual({ x: 400, y: 4, width: 51, height: 51 });
    // The visible union is fully on-screen (downward arc).
    expect(topEdge.contentUnion.y).toBeGreaterThanOrEqual(0);
    expect(topEdge.contentUnion.y + topEdge.contentUnion.height).toBeLessThanOrEqual(600);

    const corner = mascotWindowFit({
      ...base,
      state: "open",
      window: { x: 0, y: 0, width: 55, height: 59 },
    });
    expect(corner).toMatchObject({
      ok: false,
      reason: "placement-impossible",
      arcPosition: "left",
    });
    if (!corner.ok && corner.reason === "placement-impossible") {
      expect(corner.visibleOffScreen.top).toBeGreaterThan(0);
      expect(corner.visibleOffScreen.left).toBeGreaterThan(0);
    }
  });

  it("fails with union-extends-past-pin only when EVERY side is refused", () => {
    // A transient rect crossing ALL four pin edges (below the mascot's
    // bottom, above its top, past its left and right edges) cannot be shown
    // by any pinned layout — a config error, reported per the review
    // contract (window-local device px; mascot spans 100..196 / 200..296).
    const fit = mascotWindowFit({
      ...BASE,
      state: "collapsed",
      extraRects: [{ x: -300, y: -300, width: 500, height: 600 }],
    });
    expect(fit).toEqual({
      ok: false,
      reason: "union-extends-past-pin",
      overflowPastPin: expect.any(Number),
    });
    if (!fit.ok && fit.reason === "union-extends-past-pin") {
      expect(fit.overflowPastPin).toBeGreaterThan(0);
    }
  });

  it("grows the collapsed window for visible transient content", () => {
    // Badge beside the mascot (window-local device px; mascot spans
    // x 100..196, y 200..296 in the BASE window).
    const fit = mascotWindowFit({
      ...BASE,
      state: "collapsed",
      extraRects: [{ x: 300, y: 220, width: 24, height: 24 }],
    });
    if (!fit.ok) return expect.unreachable();
    for (const side of ["left", "top", "right", "bottom"] as const) {
      expect(fit.overflow[side]).toBeLessThanOrEqual(0);
    }
    expect(fit.window.width).toBeGreaterThan(112);
    expect(fit.window.height).toBe(104);
  });

  it("normalizes extras against currentPin after an adaptive flip", () => {
    // Review rework-10 finding: window-local extras must be normalized by
    // the CURRENT layout's pin, not the configured side's. Simulate the
    // flipped open window (arc bottom → pin top, mascot at pinLocal
    // (62,0), review probe numbers) and pass a rect fully inside the
    // mascot expressed in CURRENT window coordinates.
    const flipped = mascotWindowFit({
      mascot: 51,
      radius: 61,
      itemSize: 44,
      headGap: 12,
      menuPad: 4,
      scale: 1,
      arcPosition: "left",
      state: "open",
      window: { x: 396, y: 0, width: 55, height: 59 },
      workArea: { x: 0, y: 0, width: 800, height: 600 },
    });
    if (!flipped.ok) return expect.unreachable();
    expect(flipped.pin).toBe("top"); // adaptive flip: arc bottom, pin top

    const insideMascot = {
      x: flipped.pinLocal.x + 10,
      y: flipped.pinLocal.y + 10,
      width: 10,
      height: 10,
    };
    // Refit of the SAME open state must succeed: the rect adds no extent.
    const refit = mascotWindowFit({
      mascot: 51,
      radius: 61,
      itemSize: 44,
      headGap: 12,
      menuPad: 4,
      scale: 1,
      arcPosition: "left",
      state: "open",
      window: flipped.window,
      workArea: { x: 0, y: 0, width: 800, height: 600 },
      currentPin: flipped.pin,
      extraRects: [insideMascot],
    });
    expect(refit).toMatchObject({ ok: true, arcPosition: flipped.arcPosition });

    // Omitting currentPin assumes the configured side's pin (right), so the
    // same rect sits 58px right of the mascot and legitimately needs room.
    const stale = mascotWindowFit({
      mascot: 51,
      radius: 61,
      itemSize: 44,
      headGap: 12,
      menuPad: 4,
      scale: 1,
      arcPosition: "left",
      state: "collapsed",
      window: flipped.window,
      workArea: { x: 0, y: 0, width: 800, height: 600 },
      extraRects: [insideMascot],
    });
    if (!stale.ok) return expect.unreachable();
    expect(stale.window.width).toBeGreaterThan(55);
  });
});

describe("mascotWindowFit: side arcs pin horizontally (MEGA-245 C1)", () => {
  it("left arc: mascot pins right, window grows left, mascot stays put", () => {
    const input = {
      ...BASE,
      radius: 61,
      itemSize: 44,
      state: "open" as const,
      arcPosition: "left" as const,
    };
    const closed = mascotWindowFit({ ...input, state: "collapsed" });
    const open = mascotWindowFit(input);
    if (!closed.ok || !open.ok) return expect.unreachable();

    expect(open.pin).toBe("right");
    expect(open.arcPosition).toBe("left");
    expect(open.pinLocal).toEqual({ x: open.window.width - 96, y: (open.window.height - 96) / 2 });
    expect(open.mascotScreen).toEqual(closed.mascotScreen);
    expect(open.window.x).toBeLessThan(closed.window.x);
    expect(open.window.width).toBeGreaterThan(closed.window.width);
    for (const fit of [closed, open]) {
      for (const side of ["left", "top", "right", "bottom"] as const) {
        expect(fit.overflow[side]).toBeLessThanOrEqual(0);
      }
    }
  });

  it("right arc mirrors left; bottom arc mirrors top", () => {
    const right = mascotWindowFit({
      ...BASE,
      radius: 61,
      itemSize: 44,
      state: "open" as const,
      arcPosition: "right" as const,
    });
    if (!right.ok) return expect.unreachable();
    expect(right.pin).toBe("left");
    expect(right.pinLocal.x).toBe(0);
    // Window grows to the right of the mascot's right edge.
    expect(right.window.x + right.window.width).toBeGreaterThan(
      right.mascotScreen.x + 96,
    );

    const bottom = mascotWindowFit({
      ...BASE,
      radius: 61,
      itemSize: 44,
      state: "open" as const,
      arcPosition: "bottom" as const,
    });
    if (!bottom.ok) return expect.unreachable();
    expect(bottom.pin).toBe("top");
    expect(bottom.pinLocal).toEqual({ x: (bottom.window.width - 96) / 2, y: 0 });
    expect(bottom.window.y + bottom.window.height).toBeGreaterThan(
      bottom.mascotScreen.y + 96,
    );
    for (const fit of [right, bottom]) {
      for (const side of ["left", "top", "right", "bottom"] as const) {
        expect(fit.overflow[side]).toBeLessThanOrEqual(0);
      }
    }
  });
});

describe("fitWindow is a primitive, not a per-state fit (MEGA-245 contract)", () => {
  it("pads all sides and ignores the pin: 112x112 for a 96px mascot", () => {
    expect(fitWindow([{ x: 0, y: 0, width: 96, height: 96 }], 1, 8)).toEqual({
      w: 112,
      h: 112,
      offset: { x: -8, y: -8 },
    });
  });
});

describe("anti-pattern regression: centered layout + DOM-union refit (MEGA-248)", () => {
  // Numeric port of the Transcripter MascotOverlayView loop (MEGA-245
  // evidence, fit-sim.mjs): content centred in the window via CSS 50%/50%,
  // the fit measured from the CURRENT layout, then applied — the resize
  // re-centres the content, so the measured union is stale. No fixed point.
  const M = 51;
  const RADIUS = 61;
  const ITEM = 44;
  const PAD = 4;
  const ANGLES = [90, 180, 270]; // K3: bottom / left / top
  const OVERLAY_SQUARE = Math.max(M, 2 * (RADIUS + ITEM)) + 16;

  function layout(w: number, h: number, menuOpen: boolean) {
    const rects = [{ x: (w - M) / 2, y: (h - M) / 2, width: M, height: M }];
    if (menuOpen) {
      for (const a of ANGLES) {
        const rad = (a * Math.PI) / 180;
        const cx = w / 2 + RADIUS * Math.cos(rad);
        const cy = h / 2 + RADIUS * Math.sin(rad);
        rects.push({ x: cx - ITEM / 2, y: cy - ITEM / 2, width: ITEM, height: ITEM });
      }
    }
    return rects;
  }

  function unionContains(rects: { x: number; y: number; width: number; height: number }[], w: number, h: number) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of rects) {
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.width);
      maxY = Math.max(maxY, r.y + r.height);
    }
    return {
      contained:
        minX >= -0.001 && minY >= -0.001 && maxX <= w + 0.001 && maxY <= h + 0.001,
      overflowLeft: Math.round(-minX),
    };
  }

  it("drifts the mascot and clips the arc — the failure the pin model removes", () => {
    let W = OVERLAY_SQUARE;
    let H = OVERLAY_SQUARE;
    let winX = 0;
    let winY = 0;
    const mascotScreen: number[] = [];
    let containedAfterRefine = true;
    let overflowLeftAfterRefine = 0;

    const applyFit = (menuOpen: boolean, target?: number) => {
      const fit = fitWindow(layout(W, H, menuOpen), 1, PAD);
      let w = fit.w;
      let h = fit.h;
      if (target !== undefined) {
        w = Math.max(w, target);
        h = Math.max(h, target);
      }
      winX += fit.offset.x - Math.floor((w - fit.w) / 2);
      winY += fit.offset.y - Math.floor((h - fit.h) / 2);
      W = w;
      H = h;
      const after = layout(W, H, menuOpen);
      const mascotRect = after[0];
      mascotScreen.push(Math.round(winX + mascotRect.x));
      const check = unionContains(after, W, H);
      if (menuOpen && target === undefined) {
        containedAfterRefine = check.contained;
        overflowLeftAfterRefine = check.overflowLeft;
      }
    };

    applyFit(false); // collapse to mascot
    const initial = mascotScreen[0];
    applyFit(true, OVERLAY_SQUARE); // pre-grow square
    applyFit(true); // refine to the (stale) measured union
    applyFit(false); // collapse again

    expect(initial).toBe(88);
    expect(mascotScreen[1]).toBe(60);
    expect(containedAfterRefine).toBe(false);
    expect(overflowLeftAfterRefine).toBe(25);
    expect(mascotScreen[2]).toBe(31);
    // ... and the collapsed mascot never returns to where it started.
    expect(mascotScreen[2]).not.toBe(initial);
  });
});
