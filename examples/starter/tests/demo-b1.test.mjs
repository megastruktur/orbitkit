// demo-b1 mutation-sensitive checks (run: `node --test tests/` from examples/starter).
//
// Every assertion here fails against the pre-demo-b1 starter (svg mascot,
// orbit menu, 5 undotted items, no passthrough/fitContent), so any regression
// of the B1 acceptance criteria is caught without a GUI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { demoWindowFit } from "../src/lib/windowFit.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(root, "src/orbitkit.config.json"), "utf8"));

// K7 MENU_ITEM_ID_REGEX — identical literal to config.ts / config.rs.
const MENU_ITEM_ID_REGEX = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;

function decodePng(path) {
  // Minimal decode for the generator's own output: filter-0 rows, RGBA.
  const buf = readFileSync(path);
  assert.equal(buf.subarray(0, 8).toString("hex"), "89504e470d0a1a0a", `${path}: PNG signature`);
  let o = 8;
  let w = 0;
  let h = 0;
  const idat = [];
  while (o < buf.length) {
    const len = buf.readUInt32BE(o);
    const type = buf.toString("ascii", o + 4, o + 8);
    if (type === "IHDR") {
      w = buf.readUInt32BE(o + 8);
      h = buf.readUInt32BE(o + 12);
      assert.equal(buf[o + 8 + 8], 8, `${path}: 8-bit depth`);
      assert.equal(buf[o + 8 + 9], 6, `${path}: RGBA colour type`);
    }
    if (type === "IDAT") idat.push(buf.subarray(o + 8, o + 8 + len));
    o += 12 + len;
  }
  return { w, h };
}

test("mascot is a kind=sheets planet with idle/alert/sleep pools and TTL", () => {
  const m = config.mascot;
  assert.equal(m.kind, "sheets");
  assert.equal(m.scale, 3, "integer upscale 3 (32px frames -> 96px)");
  assert.equal(m.anchor, "bottom-center");
  // demo-b2: faceByVelocity flipped to true (mascot faces its walking
  // direction while roaming — smoke B2.1).
  assert.equal(m.faceByVelocity, true);
  assert.equal(m.initialState, "idle");
  for (const name of ["glim-idle", "glim-alert", "glim-sleep"]) {
    const s = m.sheets[name];
    assert.ok(s, `sheet ${name} defined`);
    assert.equal(s.frameWidth, 32);
    assert.equal(s.frameHeight, 32);
    assert.equal(s.frames, 4);
    assert.ok(s.fps > 0);
    assert.notEqual(s.loop, false);
  }
  assert.deepEqual(Object.keys(m.states).sort(), ["alert", "idle", "sleep"]);
  assert.deepEqual(m.states.idle.pool, ["glim-idle"]);
  assert.deepEqual(m.states.alert.pool, ["glim-alert"]);
  assert.equal(m.states.alert.ttlMs, 8000, "alert reverts to idle after ~8s");
  assert.ok(!("ttlMs" in m.states.sleep), "sleep is sticky");
  assert.ok(!("ttlMs" in m.states.idle), "idle is sticky");
});

test("sheet PNGs exist as 128x32 strips (4 frames of 32x32, original art)", () => {
  for (const name of ["glim-idle", "glim-alert", "glim-sleep"]) {
    const { w, h } = decodePng(join(root, "public/sheets", `${name}.png`));
    assert.equal(w, 128, `${name}: 4 frames side by side`);
    assert.equal(h, 32);
  }
});

test("every sheet the config references has width = 32 * frames, height = 32", () => {
  // Owner-request planet swap guard: whatever the config lists under
  // mascot.sheets must exist as a generated strip with the exact per-sheet
  // frame layout (kind=sheets renders frameWidth x frameHeight cells).
  for (const [name, sheet] of Object.entries(config.mascot.sheets)) {
    const { w, h } = decodePng(join(root, "public/sheets", `${name}.png`));
    assert.equal(w, sheet.frameWidth * sheet.frames, `${name}: width = frameWidth * frames`);
    assert.equal(h, sheet.frameHeight, `${name}: height = frameHeight`);
  }
});

test("menu is arc-anchor with 9 dotted-id items, {svg} icons and K7 stagger", () => {
  const menu = config.menu;
  assert.equal(menu.layout, "arc-anchor");
  assert.equal(menu.arc?.position, "top");
  assert.equal(menu.arc?.span, 180);
  assert.equal(menu.arc?.headGap, 12);
  assert.deepEqual(menu.stagger, { openMs: 260, closeMs: 180, stepMs: 40 });
  assert.equal(menu.animation, "spawn");
  assert.equal(menu.items.length, 9);
  const ids = menu.items.map((i) => i.id);
  for (const id of ids) {
    assert.match(id, MENU_ITEM_ID_REGEX, `id ${id} matches K7 regex`);
    assert.ok(id.includes("."), `id ${id} is dotted`);
  }
  assert.deepEqual(ids, [
    "app.notes",
    "app.timer",
    "app.bubble",
    "app.alert",
    "app.badge",
    "app.settings",
    "app.about",
    "app.park",
    "app.quit",
  ]);
  for (const item of menu.items) {
    assert.equal(typeof item.icon?.svg, "string", `${item.id}: inline {svg} icon`);
    assert.ok(item.icon.svg.includes("<path") || item.icon.svg.includes("<circle"));
  }
  // The demo's alert item drives setMascotState("alert") from the backend.
  assert.ok(ids.includes("app.alert"), "menu has the alert item");
});

test("mascot window opts into K10 passthrough and K9 fitContent", () => {
  const mw = config.windows.mascotWindow;
  assert.equal(mw.transparent, true);
  assert.equal(mw.decorations, false);
  assert.equal(mw.alwaysOnTop, true);
  assert.equal(mw.passthrough, true);
  assert.equal(mw.fitContent, true);
});

test("starter backend handles the dotted demo actions", () => {
  const lib = readFileSync(join(root, "src-tauri/src/lib.rs"), "utf8");
  assert.ok(lib.includes('"app.alert"'), "alert action handled (setMascotState alert)");
  assert.ok(lib.includes('"app.timer"'), "timer action handled (sleep 5s)");
  assert.ok(lib.includes('"app.notes"') && lib.includes('"app.settings"'), "popup actions handled");
  assert.ok(lib.includes('"app.quit"'), "quit action handled");
  assert.ok(!lib.includes('"busy"'), "no stale busy state left");
});

test("capabilities grant the window setters the demo JS relies on", () => {
  const cap = JSON.parse(
    readFileSync(join(root, "src-tauri/capabilities/default.json"), "utf8")
  );
  for (const p of [
    "core:window:allow-set-size",
    "core:window:allow-set-position",
    "core:window:allow-set-ignore-cursor-events",
  ]) {
    assert.ok(cap.permissions.includes(p), `${p} granted`);
  }
});

test("MascotView wires passthrough, fitContent and arc-anchor", () => {
  const view = readFileSync(join(root, "src/views/MascotView.svelte"), "utf8");
  assert.ok(view.includes("startPassthrough"), "K10 passthrough started");
  assert.ok(view.includes("registerHitRegion"), "hit regions registered");
  // Hit regions are RectEdges ({left,top,right,bottom}): the menu region must
  // hand the DOMRect to the poller, not a re-mapped {x,y,width,height} object
  // (whose left/top/right/bottom are undefined -> cursor never inside).
  const regionFn = view.match(/function menuHitRegion\(\)[\s\S]*?\n  \}/);
  assert.ok(regionFn, "menuHitRegion defined");
  assert.ok(
    regionFn[0].includes("getBoundingClientRect())") ||
      /=>\s*item\.getBoundingClientRect\(\)/.test(regionFn[0]),
    "menu hit region returns DOMRects directly"
  );
  assert.ok(!/x:\s*r\.x/.test(regionFn[0]), "no {x,y,width,height} re-mapping in hit region");
  // K9 fitContent runs through the pure, unit-tested helper:
  // MEGA-240 amended Design B: the window bounds follow the visible content
  // per state — collapsed icon-sized (no overlap of neighbouring apps even
  // when K10 passthrough toggling misbehaves on Windows), open menu-arc
  // union. The blink the original Design B guarded against is prevented by
  // the compensating content translate inside applyWindowFit, not by
  // freezing the window.
  assert.ok(view.includes("demoWindowFit"), "pure window-fit helper drives the fit");
  assert.ok(
    view.includes("applyWindowFit(") && !view.includes("applyFixedWindowFit"),
    "fit is state-driven (collapsed/open), not boot-frozen"
  );
  assert.ok(
    view.includes("scheduleCollapseFit") &&
      view.includes("getTotalAnimationDuration"),
    "collapse waits for the close wave before shrinking (discs never clip)"
  );
  assert.ok(
    view.includes("queueFit") && view.includes("fitState"),
    "fits are state-driven and serialized"
  );
  assert.ok(view.includes("mascotMonitor"), "K9 mascot monitor used for work area");
  assert.ok(view.includes("anchorRect"), "arc-anchor rect comes from the fit");
  assert.ok(view.includes("contentShift"), "clamp compensation applied to content");
  assert.ok(
    !view.includes("clampFixedWindow"),
    "fixed-window clamp helper removed: settle re-fit subsumes it"
  );
  // Pixel-crisp guarantee: no CSS scaling of the sprite container.
  assert.ok(!/\.mascot-clickable[^}]*scale\(/.test(view), "mascot is never CSS-scaled");
});

test("window-fit helper keeps the mascot screen-fixed (MEGA-240 state-sized window)", () => {
  // Mirrors the dedicated windowFit.test.mjs invariants with a compact case:
  // reviewer repro from c1fff75 (296x296 overlay at 960x480): a fit must not
  // move the planet and must produce zero shift when unclamped.
  const src = readFileSync(join(root, "src/lib/windowFit.ts"), "utf8");
  assert.ok(src.includes("export function demoWindowFit"), "helper exported");
  assert.ok(
    !src.includes("clampFixedWindow"),
    "fixed-window clamp helper removed (state-driven fits subsume it)"
  );
  const fit = demoWindowFit(base);
  assert.deepEqual(fit.shift, { x: 0, y: 0 }, "no compensation without a clamp");
  assert.equal(fit.window.x + fit.mascotLocal.x, 1060, "mascot screen x invariant");
  assert.equal(fit.window.y + fit.mascotLocal.y, 680, "mascot screen y invariant (feet stay put)");
  // Same rect again from the fitted window (no drift across boot).
  const again = demoWindowFit({ ...base, window: fit.window });
  assert.deepEqual(again.window, fit.window);
  // A clamped boot fit shifts content by ideal - clamped, never by the
  // old-position delta; the mascot screen position stays invariant.
  const tight = { ...base, workArea: { x: 0, y: 0, width: 1100, height: 800 } };
  const clamped = demoWindowFit(tight);
  assert.equal(clamped.window.x + clamped.mascotLocal.x, 1060);
});

const base = {
  window: { x: 960, y: 480, width: 296, height: 296 },
  workArea: { x: 0, y: 0, width: 1280, height: 800 },
  mascot: 96,
  headGap: 12,
  radius: 96,
  itemSize: 44,
  menuPad: 8,
};

/** Body of a `function NAME` declaration (brace-matched) or null. */
function functionBody(src, name) {
  const start = src.indexOf(`function ${name}`);
  if (start === -1) return null;
  const open = src.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  return src.slice(start);
}

test("MEGA-240: window setters flow through the single state-driven fit", () => {
  const view = readFileSync(join(root, "src/views/MascotView.svelte"), "utf8");
  // Single choke point: every setSize/setPosition in the demo-b1 region is
  // inside applyWindowFit — menu open/close reach the setters ONLY through
  // the queued, compensated fit (queueFit -> applyWindowFit).
  const viewB1 = view.replace(/\/\/ --- demo-b2:[\s\S]*?\/\/ --- demo-b2 boot end ---/g, "");
  const fitBody = functionBody(view, "applyWindowFit");
  assert.ok(fitBody, "state-driven applyWindowFit exists");
  const nativesIn = (body) => body.match(/\b(setSize|setPosition)\s*\(/g)?.length ?? 0;
  assert.equal(
    nativesIn(viewB1),
    nativesIn(fitBody),
    "setSize/setPosition appear only in applyWindowFit"
  );
  // Review round 2 strategy: the new clamp shift is applied BETWEEN the two
  // native calls, ordered by direction (grow: setSize → shift → setPosition;
  // shrink: setPosition → shift → setSize), so the mascot stays inside the
  // native window at every boundary and keeps its screen position across
  // clamped toggles.
  const setSizeAt = fitBody.search(/\bsetSize\s*\(/);
  const setPosAt = fitBody.search(/\bsetPosition\s*\(/);
  assert.ok(
    setSizeAt !== -1 && setPosAt !== -1,
    "both setters present in applyWindowFit"
  );
  const shiftLandings = [
    ...fitBody.matchAll(/contentShift\s*=\s*fit\.shift/g),
  ].map((m) => m.index);
  assert.equal(
    shiftLandings.length,
    2,
    "one new-shift landing per direction branch (grow and shrink)"
  );
  const firstNative = Math.min(setSizeAt, setPosAt);
  const lastNative = Math.max(
    setSizeAt,
    setPosAt,
    ...fitBody.matchAll(/\bsetSize\s*\(/g).map((m) => m.index),
    ...fitBody.matchAll(/\bsetPosition\s*\(/g).map((m) => m.index),
  );
  for (const at of shiftLandings) {
    assert.ok(
      at > firstNative && at < lastNative,
      "new shift lands between the native calls (direction-dependent order)"
    );
  }
  assert.ok(
    /shift:\s*contentShift/.test(fitBody),
    "fit reads the rendered position (pin + applied shift) — no drift"
  );
  assert.ok(
    !/contentShift\s*=\s*\{\s*x: contentShift\.x \+/.test(fitBody),
    "no intermediate compensation translate (cannot survive native bounds)"
  );
  // The collapse shrink is wave-delayed: closeMenu defers through
  // scheduleCollapseFit (fitState flips after the closing wave), so the
  // converging discs never clip at the shrinking edge.
  const closeBody = functionBody(view, "closeMenu");
  assert.ok(
    closeBody.includes("scheduleCollapseFit"),
    "close defers the shrink to the wave end"
  );
  // Review round 2, blocking finding 1: the flip must NOT be gated on the
  // drag flag — only the native resize defers (applyWindowFit keeps its
  // own drag skip; the post-drop settle applies the recorded state).
  const collapseBody = functionBody(view, "scheduleCollapseFit");
  assert.ok(
    !collapseBody.includes("isDragged"),
    "scheduleCollapseFit records the collapsed target even mid-drag"
  );
  assert.ok(
    /\bisDragged\)/.test(fitBody),
    "applyWindowFit still defers the native resize while dragging"
  );
});
