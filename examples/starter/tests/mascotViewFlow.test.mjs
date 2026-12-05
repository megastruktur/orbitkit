// Executable MascotView flow regression (MEGA-240, review round 2).
// Run: node --test --experimental-strip-types tests/*.test.mjs
//
// Methodology mirrors the reviewer's probe: the fit/schedule functions are
// extracted from MascotView.svelte with the TypeScript compiler and executed
// against a scripted Tauri window adapter, so the DRAG-CLOSE flow and every
// NATIVE CALL BOUNDARY are observable without a GUI:
//
// - Blocking finding 1: a drag closes the menu via closeMenuInstant while
//   `gesture.isDragged` is already true. The desired `fitState="collapsed"`
//   must be recorded DURING the drag (only the native resize may defer to
//   the post-drop settle) — previously the flip was gated on `isDragged`,
//   so after drag + settle the window stayed at the open-menu size.
// - Blocking finding 2: the resize/move pair must keep the mascot fully
//   inside the native window at EVERY intermediate boundary. The strategy
//   under test: apply the final clamp shift, then setSize, then setPosition.
//   (Screen-stability across the resize is impossible — the final window
//   barely exceeds the mascot — so the mascot repositions in the resize
//   frame; a CSS translate cannot draw outside the window bounds.)

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { demoWindowFit } from "../src/lib/windowFit.ts";
import { createDragGesture } from "../../../packages/orbitkit/src/dragGesture.ts";

// menuAnimation's internal `.js` specifiers don't resolve under node
// --experimental-strip-types; the real delay math is unit-tested in the
// library (menuAnimation.test.ts), so the flow test pins the deferred-flip
// behaviour with a fixed stub delay instead.
const getTotalAnimationDuration = () => 350;
const DEFAULT_STAGGER = { openMs: 260, closeMs: 180, stepMs: 40 };

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(
  join(root, "..", "..", "packages", "orbitkit", "package.json"),
);
const ts = require("typescript");

const view = fs.readFileSync(join(root, "src/views/MascotView.svelte"), "utf8");
const script = view.split('<script lang="ts">')[1].split("</script>")[0];
const ast = ts.createSourceFile("view.ts", script, ts.ScriptTarget.Latest, true);
const names = [
  "applyWindowFit",
  "contentRects",
  "queueFit",
  "scheduleReClamp",
  "closeMenu",
  "scheduleCollapseFit",
  "cancelSettle",
  "cancelCloseFit",
];
const functions = ast.statements
  .filter((s) => ts.isFunctionDeclaration(s) && names.includes(s.name?.text))
  .map((s) => s.getText(ast))
  .join("\n");
assert.ok(functions.includes("function scheduleCollapseFit"), "functions extracted");
const compiled = ts.transpileModule(functions, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;

const BASE = {
  window: { x: 960, y: 480, width: 296, height: 296 },
  workArea: { x: 0, y: 0, width: 1920, height: 1080 },
  mascot: 96,
  headGap: 12,
  radius: 96,
  itemSize: 44,
  menuPad: 8,
};
const OPEN = demoWindowFit({ ...BASE, state: "open" }).window;
const COLLAPSED = demoWindowFit({ ...BASE, state: "collapsed" }).window;

/**
 * Builds a harness around the extracted view functions. `rect` is the
 * scripted native window (mutated by the win adapter exactly like the OS
 * would); `frames` records every intermediate native boundary with the
 * mascot's pin-derived local rect and a `fullyInside` verdict.
 */
function makeHarness(rect, frames, overrides = {}) {
  const workArea = overrides.workArea ?? BASE.workArea;
  const menuRadius = overrides.menuRadius ?? BASE.radius;
  const timers = [];
  let api;
  const shiftNow = () => api.state().contentShift;
  const snapshot = (phase) => {
    const s = shiftNow();
    const local = {
      x: (rect.width - 96) / 2 + s.x,
      y: rect.height - 96 + s.y,
    };
    frames.push({
      phase,
      window: { ...rect },
      shift: { ...s },
      local,
      fullyInside:
        local.x >= 0 &&
        local.y >= 0 &&
        local.x + 96 <= rect.width &&
        local.y + 96 <= rect.height,
    });
  };
  const win = {
    outerPosition: async () => ({ x: rect.x, y: rect.y }),
    innerSize: async () => ({ width: rect.width, height: rect.height }),
    scaleFactor: async () => 1,
    outerSize: async () => ({ width: rect.width, height: rect.height }),
    setSize: async (s) => {
      snapshot("setSize: before");
      rect.width = s.width;
      rect.height = s.height;
      snapshot("setSize: after (before move)");
    },
    setPosition: async (p) => {
      rect.x = p.x;
      rect.y = p.y;
      snapshot("setPosition: after");
    },
  };
  class Size {
    constructor(width, height) {
      this.width = width;
      this.height = height;
    }
  }
  class Position {
    constructor(x, y) {
      this.x = x;
      this.y = y;
    }
  }
  const factory = new Function(
    "demoWindowFit",
    "createDragGesture",
    "getCurrentWindow",
    "mascotMonitor",
    "LogicalSize",
    "LogicalPosition",
    "DEFAULT_STAGGER",
    "getTotalAnimationDuration",
    "setTimeout",
    "clearTimeout",
    `
let fitContentEnabled = true, mascotSize = 96, headGap = 12, menuRadius = ${menuRadius},
    menuItemSize = 44, MENU_PAD = 8, SETTLE_DELAY_MS = 500;
let contentShift = { x: 0, y: 0 }, anchorRect = null, physSize = { width: 0, height: 0 };
let bubbleAnchorEl, badgeAnchorEl;
let fitChain = Promise.resolve(), settleTimer = null, closeFitTimer = null;
let fitState = "open", menuOpen = true;
let config = { menu: {
  items: [{ id: "a" }, { id: "b" }, { id: "c" }],
  animation: "spawn",
  layout: "arc-anchor",
  stagger: ${JSON.stringify(DEFAULT_STAGGER)},
} };
let activeMenuConfig = config.menu;
let gesture = createDragGesture({
  isMenuOpen: () => menuOpen,
  closeMenuInstant: () => closeMenu(true),
  onDragStart: async () => {},
});
${compiled}
return {
  applyWindowFit, scheduleReClamp, closeMenu, scheduleCollapseFit, gesture,
  state: () => ({ menuOpen, fitState, contentShift, anchorRect }),
  done: () => fitChain,
  setMenuOpen: (v) => { menuOpen = v; },
  setFitState: (v) => { fitState = v; },
};`,
  );
  api = factory(
    demoWindowFit,
    createDragGesture,
    () => win,
    async () => ({ workArea, scaleFactor: 1 }),
    Size,
    Position,
    DEFAULT_STAGGER,
    getTotalAnimationDuration,
    (fn) => {
      timers.push(fn);
      return timers.length;
    },
    () => {},
  );
  return {
    api,
    rect,
    frames,
    flushTimers: () => {
      for (const fn of timers.splice(0)) fn();
    },
  };
}

test("animated close defers the collapse flip to the end of the wave", async () => {
  const h = makeHarness({ ...OPEN }, []);
  // config.menu.animation is "none" in the harness; exercise the animated
  // path through scheduleCollapseFit(false) directly.
  await h.api.applyWindowFit("open");
  h.api.setMenuOpen(false); // closeMenu sets this before scheduling the flip
  h.api.scheduleCollapseFit(false);
  assert.equal(
    h.api.state().fitState,
    "open",
    "shrink waits for the closing wave (discs must not clip)",
  );
  assert.equal(h.rect.width, OPEN.width, "window unchanged while the wave plays");
  h.flushTimers();
  assert.equal(h.api.state().fitState, "collapsed", "flip lands after the wave");
});

test("right-edge clamped open: duplicate fit is a no-op and the mascot never moves", async () => {
  // Review round 2 probe scenario: collapsed window flush with the bottom
  // right corner of a 1920x1080 work area, shipped radius=150. The clamped
  // open must not drift on the $effect's duplicate fit and the collapse must
  // return the icon to the same corner spot — with the mascot fully inside
  // the native window at every boundary.
  const h = makeHarness(
    { x: 1808, y: 976, width: 112, height: 104 },
    [],
    { workArea: { x: 0, y: 0, width: 1920, height: 1080 }, menuRadius: 150 },
  );
  h.api.setMenuOpen(false);
  h.api.setFitState("collapsed");
  const screenOf = () => {
    const s = h.api.state().contentShift;
    return {
      x: h.rect.x + (h.rect.width - 96) / 2 + s.x,
      y: h.rect.y + h.rect.height - 96 + s.y,
    };
  };
  const before = screenOf();
  assert.deepEqual(before, { x: 1816, y: 984 });

  await h.api.applyWindowFit("open");
  assert.deepEqual(screenOf(), before, "clamped open keeps the mascot static");
  const framesAfterFirst = h.frames.length;
  assert.ok(framesAfterFirst > 0, "first open made native calls");

  await h.api.applyWindowFit("open"); // the $effect's duplicate
  assert.equal(
    h.frames.length,
    framesAfterFirst,
    "duplicate open fit is a no-op (no native calls, blocking finding 2)",
  );
  assert.deepEqual(screenOf(), before, "duplicate fit does not drift");

  h.api.setFitState("collapsed");
  await h.api.applyWindowFit("collapsed");
  assert.deepEqual(screenOf(), before, "collapse returns to the same corner spot");
  for (const f of h.frames) {
    assert.ok(f.fullyInside, `mascot clipped at ${f.phase}: ${JSON.stringify(f)}`);
  }
});

test("drag close records the collapsed target during the drag; settle applies it", async () => {
  const h = makeHarness({ ...OPEN }, []);
  await h.api.applyWindowFit("open");
  assert.deepEqual({ ...h.rect }, { ...OPEN }, "boot is open-sized");

  // Drag crosses the threshold: isDragged flips BEFORE closeMenuInstant.
  h.api.gesture.onpointerdown({ button: 0, clientX: 0, clientY: 0 });
  h.api.gesture.onpointermove({ clientX: 10, clientY: 0 });

  const mid = h.api.state();
  assert.equal(mid.menuOpen, false, "drag closes the menu instantly");
  assert.equal(
    mid.fitState,
    "collapsed",
    "desired collapsed state recorded DURING the drag (blocking finding 1)",
  );
  assert.equal(
    h.rect.width,
    OPEN.width,
    "native resize deferred while dragging",
  );

  // Native drag termination clears the gesture's dragged flag (real flow).
  h.api.gesture.onclick({ preventDefault() {} });
  h.api.scheduleReClamp();
  h.flushTimers();
  await h.api.done();

  assert.equal(h.api.state().fitState, "collapsed");
  const expected = demoWindowFit({ ...BASE, window: { ...h.rect }, state: "collapsed" });
  assert.deepEqual({ ...h.rect }, expected.window, "window collapsed after settle");
  assert.equal(h.rect.width, COLLAPSED.width, "collapsed width, not the open union");
  assert.equal(h.rect.height, COLLAPSED.height, "collapsed height, not the open union");
});

test("collapse: mascot fully inside at every native boundary", async () => {
  const h = makeHarness({ ...OPEN }, []);
  await h.api.applyWindowFit("collapsed");
  assert.equal(
    h.frames.length,
    3,
    "one setSize (before/after) + one setPosition (after) snapshots",
  );
  for (const f of h.frames) {
    assert.ok(f.fullyInside, `mascot clipped at ${f.phase}: ${JSON.stringify(f)}`);
  }
  const expected = demoWindowFit({ ...BASE, window: { ...OPEN }, state: "collapsed" });
  assert.deepEqual({ ...h.rect }, expected.window);
  assert.deepEqual(h.api.state().contentShift, expected.shift);
});

test("grow: mascot fully inside at every native boundary", async () => {
  const h = makeHarness({ ...COLLAPSED }, []);
  h.api.setMenuOpen(false);
  h.api.setFitState("collapsed");
  await h.api.applyWindowFit("open");
  assert.ok(h.frames.length > 0, "native calls happened");
  for (const f of h.frames) {
    assert.ok(f.fullyInside, `mascot clipped at ${f.phase}: ${JSON.stringify(f)}`);
  }
  const expected = demoWindowFit({ ...BASE, window: { ...COLLAPSED }, state: "open" });
  assert.deepEqual({ ...h.rect }, expected.window);
});

test("clamped collapse: mascot stays inside and yields to the work area", async () => {
  // Work area too short: the window must clamp up; the y-cap keeps the
  // bottom-pinned mascot unclipped (it rides up with the window).
  const h = makeHarness(
    { x: 596, y: 340, width: 404, height: 404 },
    [],
    { workArea: { x: 0, y: 0, width: 1024, height: 720 } },
  );
  await h.api.applyWindowFit("collapsed");
  const expected = demoWindowFit({
    window: { x: 596, y: 340, width: 404, height: 404 },
    workArea: { x: 0, y: 0, width: 1024, height: 720 },
    mascot: 96,
    headGap: 12,
    radius: 96,
    itemSize: 44,
    menuPad: 8,
    state: "collapsed",
  });
  assert.deepEqual({ ...h.rect }, expected.window);
  for (const f of h.frames) {
    assert.ok(f.fullyInside, `mascot clipped at ${f.phase}: ${JSON.stringify(f)}`);
  }
});
