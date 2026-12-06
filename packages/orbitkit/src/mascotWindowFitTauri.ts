/**
 * MEGA-245 C4: ready-made `MascotFitWindowSurface` over a Tauri `Window`.
 *
 * Why an adapter instead of "pass the Window": Tauri's JS setters take
 * `Size`/`Position` wrappers — passing plain `{ width, height }` objects
 * serializes to garbage (`{"undefined":{...}}`), and the runtime
 * `setPosition` moves the OUTER frame while the fit computes CLIENT
 * coordinates. The adapter wraps every write in explicit `PhysicalSize` /
 * `PhysicalPosition` and feeds the controller the outer frame so the
 * shadow-offset compensation is exact (Windows ≠ 0, X11 ≈ 0).
 *
 * Work area is host-provided (desktop-only concept): wire the orbitkit
 * plugin's `mascot_monitor` command, which returns the selected monitor's
 * `{ workArea, scaleFactor }` in physical px (camelCase).
 */

import {
  PhysicalPosition,
  PhysicalSize,
  type Window as TauriWindow,
} from "@tauri-apps/api/window";
import type { MascotFitWindowSurface } from "./mascotWindowFit.js";
import type { PhysicalRect } from "./windowFit.js";

/** Structural subset of Tauri's `Window` the adapter wraps. */
export type TauriMascotWindow = Pick<
  TauriWindow,
  | "innerPosition"
  | "outerPosition"
  | "innerSize"
  | "scaleFactor"
  | "setSize"
  | "setPosition"
>;

/** Physical rect as returned by the orbitkit plugin (`PhysRect`, camelCase). */
export type PluginPhysRect = PhysicalRect;

/**
 * Wraps a real Tauri `Window` (e.g. `getCurrentWindow()` for the mascot
 * window) into the fit controller's surface.
 *
 * ```ts
 * import { getCurrentWindow } from "@tauri-apps/api/window";
 * import { invoke } from "@tauri-apps/api/core";
 * import { createMascotWindowFit, createTauriMascotFitWindow } from "@orbitkit/ui";
 *
 * const surface = createTauriMascotFitWindow(
 *   getCurrentWindow(), // the `orbitkit-mascot` window
 *   async () => {
 *     const m = await invoke<{ workArea: PluginPhysRect }>(
 *       "plugin:orbitkit|mascot_monitor",
 *     );
 *     return m.workArea;
 *   },
 * );
 * const fit = createMascotWindowFit({
 *   window: surface,
 *   config: { mascot: 96, radius: 96, itemSize: 44, headGap: 12, menuPad: 8 },
 * });
 * ```
 */
export function createTauriMascotFitWindow(
  window: TauriMascotWindow,
  readWorkArea: () => Promise<PhysicalRect>,
): MascotFitWindowSurface {
  return {
    innerPosition: () => window.innerPosition(),
    outerPosition: () => window.outerPosition(),
    innerSize: async () => {
      const size = await window.innerSize();
      return { width: size.width, height: size.height };
    },
    scaleFactor: () => window.scaleFactor(),
    workArea: () => readWorkArea(),
    setSize: (size) => window.setSize(new PhysicalSize(size.width, size.height)),
    setPosition: (position) =>
      window.setPosition(new PhysicalPosition(position.x, position.y)),
  };
}
