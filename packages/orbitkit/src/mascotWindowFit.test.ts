// MEGA-245 C3 regression tests: the per-state window fit must hold
//   (a) the mascot's SCREEN rect immovable across state changes (drift 0,
//       unless a work-area clamp displaces the window), and
//   (b) the state union of visible content fully contained in the window.
// RED evidence for the previous approach (centered layout + DOM-union refit,
// as shipped in Transcripter MEGA-248) is pinned permanently in the
// "anti-pattern regression" suite below: that loop drifts the mascot
// 88 -> 60 -> 31 px and leaves the menu arc clipped by 25 px.
import { describe, expect, it } from "vitest";
import { fitWindow, type LogicalRect, type PhysicalRect } from "./windowFit";
import {
  createMascotWindowFit,
  mascotWindowFit,
  type MascotFitWindowSurface,
} from "./mascotWindowFit";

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

/** Outward logical->physical rounding (K9), mirrored from the model. */
function physical(rect: LogicalRect, scale: number) {
  const x = Math.floor(rect.x * scale);
  const y = Math.floor(rect.y * scale);
  return {
    x,
    y,
    width: Math.ceil((rect.x + rect.width) * scale) - x,
    height: Math.ceil((rect.y + rect.height) * scale) - y,
  };
}

describe("mascotWindowFit: per-state invariants (C2)", () => {
  it("holds the mascot in place across closed -> open -> closed at scale 1", () => {
    const input = { ...BASE, state: "collapsed" as const };
    const closed1 = mascotWindowFit(input);
    const open = mascotWindowFit({ ...input, state: "open" });
    const closed2 = mascotWindowFit(input);

    expect(closed1.ok).toBe(true);
    expect(open.ok).toBe(true);
    expect(closed2.ok).toBe(true);
    if (!closed1.ok || !open.ok || !closed2.ok) return;

    // (a) drift 0 across the full cycle.
    expect(open.mascotScreen).toEqual(closed1.mascotScreen);
    expect(closed2.mascotScreen).toEqual(closed1.mascotScreen);

    // State sizes follow the starter model exactly (MEGA-240 numbers).
    expect(closed1.window).toEqual({ x: 192, y: 292, width: 112, height: 104 });
    expect(open.window).toEqual({ x: 122, y: 162, width: 252, height: 234 });
    expect(closed2.window).toEqual(closed1.window);

    // (b) containment, every state, every side.
    for (const fit of [closed1, open, closed2]) {
      for (const side of ["left", "top", "right", "bottom"] as const) {
        expect(fit.overflow[side]).toBeLessThanOrEqual(0);
      }
    }
  });

  it("keeps logical results and physical containment at scale 1.5", () => {
    const input = {
      ...BASE,
      scale: 1.5,
      window: { x: 100.5, y: 100.25, width: 296, height: 296 },
    };
    const closed = mascotWindowFit({ ...input, state: "collapsed" });
    const open = mascotWindowFit({ ...input, state: "open" });
    if (!closed.ok || !open.ok) return expect.unreachable();

    // Fractional geometry, exact physical numbers (outward rounding).
    expect(closed.window).toEqual({ x: 192.5, y: 292.25, width: 112, height: 104 });
    expect(closed.windowPhysical).toEqual({ x: 288, y: 438, width: 169, height: 157 });

    // Physical containment: the outward-rounded union fits the window.
    for (const fit of [closed, open]) {
      const content = physical(fit.contentUnion, 1.5);
      const win = fit.windowPhysical;
      expect(content.x).toBeGreaterThanOrEqual(win.x);
      expect(content.y).toBeGreaterThanOrEqual(win.y);
      expect(content.x + content.width).toBeLessThanOrEqual(win.x + win.width);
      expect(content.y + content.height).toBeLessThanOrEqual(win.y + win.height);
    }
    // ... and the mascot stays put on screen (logical).
    expect(open.mascotScreen).toEqual(closed.mascotScreen);
  });

  it("yields to the work-area edge by the clamp delta only", () => {
    const input = {
      ...BASE,
      workArea: { x: 0, y: 0, width: 800, height: 600 },
      window: { x: 540, y: 300, width: 296, height: 296 },
    };
    const closed = mascotWindowFit({ ...input, state: "collapsed" });
    const open = mascotWindowFit({ ...input, state: "open" });
    if (!closed.ok || !open.ok) return expect.unreachable();

    // Collapsed fits without touching the edges.
    expect(closed.clamped).toBe(false);
    // Ideal open rect (562, 362) overflows 800 wide by 14; the clamp shifts
    // the window by exactly that, the mascot riding along.
    expect(open.clamped).toBe(true);
    expect(open.window).toEqual({ x: 548, y: 362, width: 252, height: 234 });
    expect(open.mascotScreen).toEqual({ x: 626, y: 500, width: 96, height: 96 });
    for (const side of ["left", "top", "right", "bottom"] as const) {
      expect(open.overflow[side]).toBeLessThanOrEqual(0);
    }
  });

  it("refuses an arc that dips below the mascot's bottom pin line", () => {
    // Left-anchored half arc: discs reach m/2 + radius + itemSize/2 below
    // the mascot's top — past the pin line the layout cannot show.
    const left = mascotWindowFit({
      ...BASE,
      radius: 61,
      itemSize: 44,
      state: "open",
      arcPosition: "left",
    });
    expect(left).toEqual({
      ok: false,
      reason: "union-dips-below-pin",
      overflowBelowPin: 35,
    });

    // Same for declared transient content below the pin line (mascot top is
    // at window-local y 200, bottom at 296).
    const extra = mascotWindowFit({
      ...BASE,
      state: "collapsed",
      extraRects: [{ x: 20, y: 320, width: 40, height: 30 }],
    });
    expect(extra).toMatchObject({
      ok: false,
      reason: "union-dips-below-pin",
      overflowBelowPin: 54,
    });
  });

  it("grows the collapsed window for visible transient content", () => {
    // Badge beside the mascot (window-local coords; mascot spans
    // x 100..196, y 200..296 in the BASE window).
    const fit = mascotWindowFit({
      ...BASE,
      state: "collapsed",
      extraRects: [{ x: 300, y: 220, width: 24, height: 24 }],
    });
    if (!fit.ok) return expect.unreachable();
    // Window must cover mascot + pad + badge; pin keeps the bottom flush.
    for (const side of ["left", "top", "right", "bottom"] as const) {
      expect(fit.overflow[side]).toBeLessThanOrEqual(0);
    }
    expect(fit.window.width).toBeGreaterThan(112);
    expect(fit.window.height).toBe(104);
  });
});

describe("fitWindow is a primitive, not a per-state fit (MEGA-245 contract)", () => {
  it("pads all sides and ignores the pin: 112x112 for a 96px mascot", () => {
    // The K9 helper union-fits whatever it is given; without the pin model it
    // cannot reproduce the starter's collapsed 112x104. Hosts must use
    // mascotWindowFit, not fitWindow, for state-driven overlay sizing.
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

  function layout(w: number, h: number, menuOpen: boolean): LogicalRect[] {
    const rects: LogicalRect[] = [
      { x: (w - M) / 2, y: (h - M) / 2, width: M, height: M },
    ];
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

  function unionContains(rects: LogicalRect[], w: number, h: number) {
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

describe("createMascotWindowFit controller", () => {
  it("applies the physical fit through the injected window surface", async () => {
    const calls: string[] = [];
    let reads = 0;
    const surface: MascotFitWindowSurface = {
      async innerPosition() {
        calls.push("innerPosition");
        return { x: 100, y: 100 }; // physical (scale 1 for simplicity)
      },
      async innerSize() {
        calls.push("innerSize");
        reads += 1;
        // First read is torn (a resize is still propagating), then it settles.
        return reads === 1
          ? { width: 300, height: 300 }
          : { width: 296, height: 296 };
      },
      async scaleFactor() {
        return 1;
      },
      async workArea(): Promise<PhysicalRect> {
        return { x: 0, y: 0, width: 1280, height: 800 };
      },
      async setSize(size) {
        calls.push(`setSize ${size.width}x${size.height}`);
      },
      async setPosition(position) {
        calls.push(`setPosition ${position.x},${position.y}`);
      },
    };
    const controller = createMascotWindowFit({
      window: surface,
      config: { mascot: 96, radius: 96, itemSize: 44, headGap: 12, menuPad: 8 },
    });

    const result = await controller.fit("collapsed");
    if (!result.ok) return expect.unreachable();
    expect(result.window).toEqual({ x: 192, y: 292, width: 112, height: 104 });
    expect(calls).toContain("setSize 112x104");
    expect(calls).toContain("setPosition 192,292");
    // SetSize precedes SetPosition (the starter's application order).
    expect(calls.indexOf("setSize 112x104")).toBeLessThan(
      calls.indexOf("setPosition 192,292"),
    );
  });

  it("applies nothing on a pin violation", async () => {
    const calls: string[] = [];
    const surface: MascotFitWindowSurface = {
      async innerPosition() {
        return { x: 0, y: 0 };
      },
      async innerSize() {
        return { width: 226, height: 226 };
      },
      async scaleFactor() {
        return 1;
      },
      async workArea(): Promise<PhysicalRect> {
        return { x: 0, y: 0, width: 1280, height: 800 };
      },
      async setSize() {
        calls.push("setSize");
      },
      async setPosition() {
        calls.push("setPosition");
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
    });

    const result = await controller.fit("open");
    expect(result).toMatchObject({ ok: false, reason: "union-dips-below-pin" });
    expect(calls).toEqual([]);
  });
});
