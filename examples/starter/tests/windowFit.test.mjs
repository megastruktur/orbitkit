// Unit tests for the MEGA-240 state-sized window-fit math (src/lib/windowFit.ts).
// Run: node --test --experimental-strip-types tests/*.test.mjs
//
// Model history:
// - 342df70 (pre-Design-B): per-state rects applied via setSize+setPosition
//   on every toggle; between the two native calls macOS composited one frame
//   of NEW size at the OLD origin, so the bottom-centre-pinned mascot blinked
//   at a wrong screen spot.
// - Design B (b1-fix-flash): ONE fixed open-menu-sized window, never resized —
//   removed the blink by construction but kept large bounds around the
//   collapsed icon; on Windows the K10 passthrough toggle is the only thing
//   making the empty margin click-through, and it is unreliable there
//   (WebView2 has no per-pixel alpha hit-test — tauri#2090, wails#6088 — and
//   toggling WS_EX_LAYERED glitches composition — tauri#15947).
// - MEGA-240 (this file): the window bounds follow the VISIBLE content per
//   state — collapsed = icon-sized (+ visible bubble/badge), open = menu-arc
//   union. The blink stays fixed by the compensating content translate
//   applied between setSize and setPosition in MascotView (every intermediate
//   frame keeps the content at its current screen position), so per-state
//   rects no longer cost a visual artifact.

import { test } from "node:test";
import assert from "node:assert/strict";
import * as windowFit from "../src/lib/windowFit.ts";

const demoWindowFit = windowFit.demoWindowFit;

const BASE = {
  // Reviewer repro from c1fff75: default 296x296 overlay at (960,480).
  window: { x: 960, y: 480, width: 296, height: 296 },
  workArea: { x: 0, y: 0, width: 1280, height: 800 },
  mascot: 96,
  headGap: 12,
  radius: 96,
  itemSize: 44,
  menuPad: 8,
};

/** Mascot top-left on screen implied by a fit result (bottom-centre pin). */
function mascotScreen(result) {
  return {
    x: result.window.x + result.mascotLocal.x,
    y: result.window.y + result.mascotLocal.y,
  };
}

test("MEGA-240: collapsed window is strictly smaller than open; mascot screen-fixed in both", () => {
  const collapsed = demoWindowFit({ ...BASE, state: "collapsed" });
  const open = demoWindowFit({ ...BASE, state: "open" });
  assert.ok(collapsed.window.width < open.window.width,
    "collapsed bounds strictly narrower than the open-menu union");
  assert.ok(collapsed.window.height < open.window.height,
    "collapsed bounds strictly shorter than the open-menu union");
  assert.deepEqual(mascotScreen(collapsed), mascotScreen(open),
    "mascot screen position identical across the state swap");
  assert.deepEqual(mascotScreen(collapsed), { x: 1060, y: 680 },
    "feet stay exactly at the pre-fit position in both states");
});

test("default state is the open-menu union (back-compat)", () => {
  assert.deepEqual(demoWindowFit(BASE), demoWindowFit({ ...BASE, state: "open" }));
});

test("collapsed fit is the mascot box plus side/top pad, bottom flush", () => {
  const r = demoWindowFit({ ...BASE, state: "collapsed" });
  // union 96x96 + 8px pad above and on the sides → 112x104.
  assert.deepEqual(r.window, { x: 1052, y: 672, width: 112, height: 104 });
  assert.equal(r.mascotLocal.x + BASE.mascot, r.window.width - r.mascotLocal.x,
    "mascot centred horizontally");
  assert.equal(r.mascotLocal.y + BASE.mascot, r.window.height,
    "mascot bottom exactly at the window bottom edge (bottom flush)");
  assert.deepEqual(r.anchor, { x: 8, y: 8, width: 96, height: 96 });
  assert.deepEqual(mascotScreen(r), { x: 1060, y: 680 });
});

test("collapsed fit unions visible transient content (bubble) and keeps it inside", () => {
  // Bubble rendered in the current window: bottom 8px above the mascot top,
  // centred on the pin (x = 148 − 95).
  const bubble = { x: 53, y: 156, width: 190, height: 36 };
  const r = demoWindowFit({ ...BASE, state: "collapsed", extraRects: [bubble] });
  assert.deepEqual(r.window, { x: 1005, y: 628, width: 206, height: 148 });
  assert.deepEqual(mascotScreen(r), { x: 1060, y: 680 },
    "mascot screen position still preserved with transient content");
  // The bubble's NEW window position = old + (newMascotLocal − oldMascotLocal),
  // window-local; the fitted window must fully contain it there.
  const oldLocal = { x: 100, y: 200 }; // (296−96)/2, 296−96
  const moved = {
    x: bubble.x + (r.mascotLocal.x - oldLocal.x),
    y: bubble.y + (r.mascotLocal.y - oldLocal.y),
  };
  assert.ok(moved.x >= 0 && moved.y >= 0 &&
    moved.x + bubble.width <= r.window.width &&
    moved.y + bubble.height <= r.window.height,
    "bubble fully inside the fitted collapsed window (never clipped)");
});

test("asymmetric badge: anchor equals the real CSS pin and the badge stays inside", () => {
  // Reviewer probe case (REJECT item 3): badge sticking out to the right of
  // the mascot in the 296x296 window. The old union-anchored math returned
  // anchor.x=8 while the CSS pin renders the mascot at x=15, clipping the
  // badge's right edge.
  const badge = { x: 176, y: 180, width: 34, height: 20 };
  const r = demoWindowFit({ ...BASE, state: "collapsed", extraRects: [badge] });
  // W = max(96 - 2*(-8), 2*(110+8) - 96) = max(112, 140) = 140; H = 96+28 = 124.
  assert.equal(r.window.width, 140);
  assert.equal(r.window.height, 124);
  // The layout is pin-anchored: the fit's mascot-local position must equal
  // the real CSS bottom-centre pin (translate included) — by construction.
  const css = {
    x: (r.window.width - BASE.mascot) / 2,
    y: r.window.height - BASE.mascot,
  };
  assert.equal(r.anchor.x, css.x, "anchor.x matches the real CSS pin");
  assert.equal(r.anchor.y, css.y, "anchor.y matches the real CSS pin");
  assert.deepEqual(r.mascotLocal, { x: 22, y: 28 });
  assert.deepEqual(mascotScreen(r), { x: 1060, y: 680 },
    "mascot screen position preserved with an asymmetric extra rect");
  // Badge in the new window (pin-relative offsets are size-independent):
  // old rel-pin (28,-116); new pin at (70,124) → window-local (98,8).
  const bLocal = { x: 98, y: 8 };
  assert.ok(bLocal.x >= 0 && bLocal.y >= 0 &&
    bLocal.x + badge.width <= r.window.width &&
    bLocal.y + badge.height <= r.window.height,
    "asymmetric badge fully inside the fitted window (never clipped)");
});

test("asymmetric badge fit is idempotent at its own rect", () => {
  const badge = { x: 176, y: 180, width: 34, height: 20 };
  const fit = demoWindowFit({ ...BASE, state: "collapsed", extraRects: [badge] });
  // Re-fit from the fitted window: the badge's pin-relative offset (28,-116)
  // is size-independent, so in the fitted window it sits at (98,8).
  const badge2 = {
    x: badge.x + (fit.mascotLocal.x - 100),
    y: badge.y + (fit.mascotLocal.y - 200),
    width: badge.width,
    height: badge.height,
  };
  const again = demoWindowFit({
    ...BASE,
    window: fit.window,
    state: "collapsed",
    extraRects: [badge2],
  });
  assert.deepEqual(again.window, fit.window, "rect stable across re-fit");
  assert.deepEqual(again.anchor, fit.anchor, "anchor stable across re-fit");
});

test("edge clamps: mascot rides with the window, duplicate fit is a no-op, collapse stays put", () => {
  // Proving round 3, defect 2: the removed clamp translate pushed the arc
  // centre so far right that 3 of 9 discs left the window. The ride model
  // clamps the whole window instead — the mascot yields with it, the discs
  // stay centred and fully visible, and re-fits are stationary.
  const workArea = { x: 0, y: 0, width: 1920, height: 1080 };
  const start = { x: 1808, y: 976, width: 112, height: 104 };
  const open1 = demoWindowFit({
    window: start,
    workArea,
    mascot: 96,
    headGap: 12,
    radius: 150,
    itemSize: 44,
    menuPad: 8,
    state: "open",
  });
  assert.equal(open1.window.width, 360);
  assert.equal(open1.window.height, 288);
  assert.ok(open1.window.x < start.x, "open window clamped away from the right edge");
  // Mascot rides with the window and stays fully inside it (and on screen).
  const mScreen1 = {
    x: open1.window.x + open1.mascotLocal.x,
    y: open1.window.y + open1.mascotLocal.y,
  };
  assert.ok(mScreen1.x >= workArea.x && mScreen1.x + 96 <= workArea.width,
    "ridden mascot inside the work area");
  assert.ok(open1.mascotLocal.x >= 0 && open1.mascotLocal.x + 96 <= open1.window.width,
    "mascot inside the open window");
  // The arc (disc reach ±(radius + itemSize/2) around the mascot centre)
  // stays inside the open window — no discs clipped.
  const cx = open1.window.x + open1.mascotLocal.x + 48;
  const reach = 150 + 44 / 2;
  assert.ok(cx - reach >= open1.window.x && cx + reach <= open1.window.x + open1.window.width,
    "menu arc fully inside the clamped open window (no discs clipped)");

  // Duplicate fit from the clamped window is a true no-op.
  const open2 = demoWindowFit({
    window: open1.window,
    workArea,
    mascot: 96,
    headGap: 12,
    radius: 150,
    itemSize: 44,
    menuPad: 8,
    state: "open",
  });
  assert.deepEqual(open2.window, open1.window, "duplicate open: same window");
    mascotScreen(open2.window, open2.mascotLocal),

  // Collapse keeps the mascot at its yielded spot (no drift, no overlap
  // regression), fully inside and on screen.
  const collapse = demoWindowFit({
    window: open1.window,
    workArea,
    mascot: 96,
    headGap: 12,
    radius: 150,
    itemSize: 44,
    menuPad: 8,
    state: "collapsed",
  });
    mascotScreen(collapse.window, collapse.mascotLocal),
  const mScreen2 = {
    x: collapse.window.x + collapse.mascotLocal.x,
    y: collapse.window.y + collapse.mascotLocal.y,
  };
  assert.deepEqual(mScreen2, mScreen1, "collapse does not move the ridden mascot");
  assert.ok(collapse.window.x >= workArea.x &&
    collapse.window.x + collapse.window.width <= workArea.width &&
    collapse.window.y + collapse.window.height <= workArea.height,
    "collapsed window inside the work area");
});

test("collapsed fit is idempotent at its own rect (no drift)", () => {
  const fit = demoWindowFit({ ...BASE, state: "collapsed" });
  const again = demoWindowFit({ ...BASE, window: fit.window, state: "collapsed" });
  assert.deepEqual(again.window, fit.window);
  assert.deepEqual(again.shift, fit.shift);
  assert.deepEqual(again.anchor, fit.anchor);
});

test("collapsed fit near the work-area bottom yields without clipping", () => {
  // Feet 8px past the work area: the y-clamp pushes the window up and the
  // y-cap lets the mascot ride with it (never past the window bottom).
  const r = demoWindowFit({
    ...BASE,
    window: { x: 960, y: 480, width: 296, height: 320 },
    workArea: { x: 0, y: 0, width: 1280, height: 700 },
    state: "collapsed",
  });
  assert.equal(r.window.y + r.window.height, 700, "window bottom clamped to the work area");
  assert.equal(r.mascotLocal.y + BASE.mascot, r.window.height,
    "bottom-pinned mascot never clipped");
  assert.deepEqual(r.anchor.y, r.mascotLocal.y);
});

test("open fit keeps mascot screen-fixed (no clamp)", () => {
  const r = demoWindowFit(BASE);
  // Open-union rect: reach = 96 + 44/2 = 118; width = 2*(48+118) + 2*8 = 252;
  // height = (12+118) + 8 (top) + 96 (mascot) = 234.
  assert.deepEqual(r.window, { x: 982, y: 542, width: 252, height: 234 });
  // Feet stay exactly at the pre-fit position (old window (960,480,296,296):
  // mascot bottom-centre at (1060,680)).
  assert.deepEqual(mascotScreen(r), { x: 1060, y: 680 });
  assert.deepEqual(r.anchor, { x: 78, y: 138, width: 96, height: 96 });
});

test("open window satisfies the bottom-centre pin", () => {
  const r = demoWindowFit(BASE);
  assert.equal((r.window.width - BASE.mascot) / 2, r.mascotLocal.x);
  assert.equal(r.window.height - BASE.mascot, r.mascotLocal.y);
});

test("arc (with menuPad margin) fits inside the open window", () => {
  const r = demoWindowFit(BASE);
  const cx = r.mascotLocal.x + BASE.mascot / 2;
  const cy = r.mascotLocal.y - BASE.headGap; // arc centre, headGap above mascot top
  const reach = BASE.radius + BASE.itemSize / 2;
  assert.ok(cx - reach - BASE.menuPad >= 0, "left discs inside window");
  assert.ok(cy - reach - BASE.menuPad >= 0, "top discs inside window");
  assert.ok(cx + reach <= r.window.width, "right discs inside window");
});

test("work-area clamp moves the window; the mascot rides and stays unclipped", () => {
  // Area too narrow for the open window's ideal x: 982 + 252 = 1234 > 1100.
  const tight = { x: 0, y: 0, width: 1100, height: 800 };
  const r = demoWindowFit({ ...BASE, workArea: tight });
  assert.equal(r.window.x + r.window.width, 1100, "right edge clamped");
  // No content translate: the mascot rides with the clamped window.
  const mScreen = {
    x: r.window.x + r.mascotLocal.x,
    y: r.window.y + r.mascotLocal.y,
  };
  assert.ok(mScreen.x >= tight.x && mScreen.x + BASE.mascot <= tight.width,
    "ridden mascot inside the work area (never clipped)");
  assert.equal(r.mascotLocal.x + BASE.mascot, r.window.width - r.mascotLocal.x,
    "mascot still centred by the pin");
});

test("re-fit at the fitted rect is idempotent (no drift)", () => {
  const fit = demoWindowFit(BASE);
  const again = demoWindowFit({ ...BASE, window: fit.window });
  assert.deepEqual(again.window, fit.window);
  assert.deepEqual(again.shift, fit.shift);
  assert.deepEqual(again.anchor, fit.anchor);
});

// --- okc-starter-defaults: the bottom-pinned mascot is never clipped -------
// Root cause (CI run 36558460621, 1024x768 runner, 48px taskbar): the boot
// fit's work-area clamp pushed the window 24px up and the 1:1 content
// compensation (shift.y = 24) pushed the bottom-pinned mascot 24px PAST the
// window's bottom edge — the recorded video showed ~11px of the sprite cut.
// Fix rule: cap shift.y so mascotLocal.y + mascot <= height always; when the
// cap binds, the mascot moves up WITH the window (yields to the work-area
// edge like any OS window) instead of being clipped.

test("CI boot case: upward clamp never clips the bottom-pinned mascot", () => {
  // Rust boot placement used FULL-monitor bounds: initial 404x404 overlay at
  // (596,340) while the work area is only 1024x720 (taskbar 48).
  const ci = {
    window: { x: 596, y: 340, width: 404, height: 404 },
    workArea: { x: 0, y: 0, width: 1024, height: 720 },
    mascot: 96,
    headGap: 12,
    radius: 150,
    itemSize: 44,
    menuPad: 8,
  };
  const r = demoWindowFit(ci);
  // reach = 150 + 44/2 = 172 → union 360x288; ideal (618,456) → clamped to
  // (618,432): the window moved UP by 24 (the clamp delta).
  assert.deepEqual(r.window, { x: 618, y: 432, width: 360, height: 288 });
  // No content translate: the mascot rides up with the clamped window.
  assert.equal(r.mascotLocal.y + ci.mascot, r.window.height,
    "mascot bottom exactly at the window bottom edge — NOT clipped");
  assert.equal(mascotScreen(r).y, 624,
    "mascot yields 24px to the taskbar (screen y 648 → 624), like any OS window");
  // Arc anchor stays glued to the (capped) mascot position.
  assert.equal(r.anchor.y, r.mascotLocal.y);
  // Re-fit at the fitted rect stays idempotent under the cap (no drift).
  assert.deepEqual(demoWindowFit({ ...ci, window: r.window }), r);
});

test("no-clamp case: zero shift, mascot bottom stays at the window bottom", () => {
  const r = demoWindowFit(BASE); // work area 1280x800 fits the ideal rect
  assert.equal(r.mascotLocal.y + BASE.mascot, r.window.height,
    "bottom-pinned mascot still ends exactly at the window bottom (unchanged)");
});

test("property: whenever the y-clamp binds, the mascot never passes the window bottom", () => {
  const base = {
    window: { x: 400, y: 300, width: 404, height: 404 },
    workArea: { x: 0, y: 0, width: 1920, height: 2000 },
    mascot: 96,
    headGap: 12,
    radius: 150,
    itemSize: 44,
    menuPad: 8,
  };
  // A work area so large it never clamps reveals the ideal rect per input.
  const free = { x: -4000, y: -4000, width: 20000, height: 20000 };
  let yClamps = 0;
  for (let h = 480; h <= 1080; h += 79) {
    for (let dy = -120; dy <= 120; dy += 40) {
      for (const mascot of [64, 96, 128]) {
        const input = {
          ...base,
          mascot,
          window: { x: 400, y: Math.max(0, 300 + dy), width: 404, height: 404 },
          workArea: { x: 0, y: 0, width: 1920, height: h },
        };
        const r = demoWindowFit(input);
        const idealY = demoWindowFit({ ...input, workArea: free }).window.y;
        const deltaY = idealY - r.window.y; // > 0 → window pushed up
        if (deltaY > 0) {
          yClamps++;
        }
        assert.ok(r.mascotLocal.y + mascot <= r.window.height,
          `h=${h} y=${input.window.y} m=${mascot}: mascot bottom ` +
            `${r.mascotLocal.y + mascot} <= window height ${r.window.height}`);
        const mScreen = { x: r.window.x + r.mascotLocal.x, y: r.window.y + r.mascotLocal.y };
        assert.ok(mScreen.x >= 0 && mScreen.y >= 0 &&
          mScreen.x + mascot <= 1920 && mScreen.y + mascot <= h,
          `h=${h} y=${input.window.y} m=${mascot}: ridden mascot on screen`);
        assert.equal(r.anchor.y, r.mascotLocal.y,
          "arc anchor is the mascot's pin position");
      }
    }
  }
  assert.ok(yClamps > 50, `sweep exercised the y-clamp (${yClamps} clamped cases)`);
});
