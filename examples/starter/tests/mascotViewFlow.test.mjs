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
// - Proving round 3: the clamp-compensating content translate clipped the
//   menu arc at screen edges and drifted re-fits on async WMs (torn
//   position/size reads). There is NO content translate any more: the fit
//   clamps the whole window and the mascot rides with it (all discs stay
//   inside), and the fit samples the native geometry until two consecutive
//   reads agree so re-fits never compute from torn state.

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
  "sameRect",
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
const SETTLE_DELAY = 500;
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
  let api;
  const reads = { position: 0, size: 0, poison: false };
  const snapshot = (phase) => {
    const local = {
      x: (rect.width - 96) / 2,
      y: rect.height - 96,
    };
    frames.push({
      phase,
      window: { ...rect },
      local,
      fullyInside:
        local.x >= 0 &&
        local.y >= 0 &&
        local.x + 96 <= rect.width &&
        local.y + 96 <= rect.height,
    });
  };
  const win = {
    outerPosition: async () => {
      reads.position += 1;
      if (reads.poison) throw new Error("poisoned read: fits must not read the OS");
      return { x: rect.x, y: rect.y };
    },
    innerSize: async () => {
      reads.size += 1;
      if (reads.poison) throw new Error("poisoned read: fits must not read the OS");
      return { width: rect.width, height: rect.height };
    },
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
let anchorRect = null, physSize = { width: 0, height: 0 }, fitRectPhys = null;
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
  state: () => ({ menuOpen, fitState, anchorRect }),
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
    setTimeout,
    clearTimeout,
  );
  return { api, rect, frames, reads };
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
  await sleep(420); // stubbed wave delay is 350ms
  assert.equal(h.api.state().fitState, "collapsed", "flip lands after the wave");
});

test("right-edge open: whole window clamps, all discs fit, re-fits stationary", async () => {
  // Proving round 3, defect 2: the removed clamp translate pushed the arc
  // centre past the window edge and clipped 3 of 9 discs. The ride model
  // clamps the WHOLE window: the mascot yields with it, the arc stays
  // centred inside, and the duplicate/effect re-fit is a true no-op.
  const h = makeHarness(
    { x: 1808, y: 976, width: 112, height: 104 },
    [],
    { workArea: { x: 0, y: 0, width: 1920, height: 1080 }, menuRadius: 150 },
  );
  h.api.setMenuOpen(false);
  h.api.setFitState("collapsed");
  const mascotScreen = () => ({
    x: h.rect.x + (h.rect.width - 96) / 2,
    y: h.rect.y + h.rect.height - 96,
  });
  const before = mascotScreen();
  assert.deepEqual(before, { x: 1816, y: 984 });

  await h.api.applyWindowFit("open");
  const ridden = mascotScreen();
  assert.ok(ridden.x < before.x, "mascot rides left with the clamped window");
  assert.ok(ridden.x >= 0 && ridden.x + 96 <= 1920, "ridden mascot on screen");
  // The arc reach stays inside the open window — no discs clipped.
  const cx = ridden.x + 48;
  const reach = 150 + 44 / 2;
  assert.ok(cx - reach >= h.rect.x && cx + reach <= h.rect.x + h.rect.width,
    "menu arc fully inside the clamped open window");
  const framesAfterFirst = h.frames.length;
  assert.ok(framesAfterFirst > 0, "first open made native calls");

  await h.api.applyWindowFit("open"); // the $effect's duplicate
  assert.equal(
    h.frames.length,
    framesAfterFirst,
    "duplicate open fit is a no-op (no native calls)",
  );
  assert.deepEqual(mascotScreen(), ridden, "duplicate fit does not drift");

  h.api.setFitState("collapsed");
  await h.api.applyWindowFit("collapsed");
  assert.deepEqual(
    mascotScreen(),
    ridden,
    "collapse keeps the mascot at the yielded spot (no drift)",
  );
  assert.ok(h.rect.x >= 0 && h.rect.x + h.rect.width <= 1920,
    "collapsed window back inside the work area");
  for (const f of h.frames) {
    assert.ok(f.fullyInside, `mascot clipped at ${f.phase}: ${JSON.stringify(f)}`);
  }
});

test("fits never re-read the OS after boot: WM tears cannot reach the fit math", async () => {
  // Proving round 4: the round-3 sampler still teleported when the stale
  // window outlasted two samples. The fit now computes from the view's own
  // fitRectPhys state and never re-reads the OS after the boot sample —
  // tears are structurally impossible on the toggle path. Assert by
  // poisoning the reads after boot: any OS read in a later fit throws.
  const h = makeHarness(
    { x: 1144, y: 696, width: 112, height: 104 },
    [],
    { workArea: { x: 0, y: 0, width: 1280, height: 800 }, menuRadius: 150 },
  );
  h.api.setMenuOpen(false);
  h.api.setFitState("collapsed");

  await h.api.applyWindowFit("open");
  const expected = demoWindowFit({
    window: { x: 1144, y: 696, width: 112, height: 104 },
    workArea: { x: 0, y: 0, width: 1280, height: 800 },
    mascot: 96,
    headGap: 12,
    radius: 150,
    itemSize: 44,
    menuPad: 8,
    state: "open",
  });
  assert.deepEqual({ ...h.rect }, expected.window, "open fits the clamped union");
  assert.equal(h.rect.x, 920);
  const readsAfterBoot = { position: h.reads.position, size: h.reads.size };
  assert.ok(readsAfterBoot.size >= 1, "boot sampled the OS once");

  // Any later read would throw — the fits must not touch the OS at all.
  h.reads.poison = true;
  await h.api.applyWindowFit("open"); // the $effect's duplicate
  assert.deepEqual({ ...h.rect }, expected.window, "duplicate open: no teleport");
  assert.deepEqual(
    { position: h.reads.position, size: h.reads.size },
    readsAfterBoot,
    "no OS reads after boot (tears structurally impossible)",
  );

  h.api.setFitState("collapsed");
  await h.api.applyWindowFit("collapsed");
  const mScreen = {
    x: h.rect.x + (h.rect.width - 96) / 2,
    y: h.rect.y + h.rect.height - 96,
  };
  const openScreen = {
    x: expected.window.x + expected.mascotLocal.x,
    y: expected.window.y + expected.mascotLocal.y,
  };
  assert.deepEqual(mScreen, openScreen, "collapse keeps the mascot where opened");
  assert.deepEqual(
    { position: h.reads.position, size: h.reads.size },
    readsAfterBoot,
    "still no OS reads",
  );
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
  await sleep(SETTLE_DELAY + 200); // settle fires on the real clock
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
