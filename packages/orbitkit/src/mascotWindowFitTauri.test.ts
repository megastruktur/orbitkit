// MEGA-245 C4: the Tauri adapter must wrap writes in explicit Physical
// wrappers (plain objects serialize to garbage through the runtime) and pass
// client-area reads through untouched.
import { describe, expect, it } from "vitest";
import { PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import { createTauriMascotFitWindow } from "./mascotWindowFitTauri";

function fakeTauriWindow() {
  const writes: unknown[] = [];
  return {
    writes,
    innerPosition: async () => new PhysicalPosition(108, 108),
    outerPosition: async () => new PhysicalPosition(100, 100),
    innerSize: async () => new PhysicalSize(296, 296),
    scaleFactor: async () => 1,
    setSize: async (size: PhysicalSize) => {
      writes.push(["setSize", size]);
    },
    setPosition: async (position: PhysicalPosition) => {
      writes.push(["setPosition", position]);
    },
  };
}

describe("createTauriMascotFitWindow", () => {
  it("wraps setSize/setPosition in PhysicalSize/PhysicalPosition", async () => {
    const fake = fakeTauriWindow();
    const surface = createTauriMascotFitWindow(fake, async () => ({
      x: 0,
      y: 0,
      width: 1280,
      height: 800,
    }));

    await surface.setSize({ width: 112, height: 104 });
    await surface.setPosition({ x: 192, y: 292 });

    const [sizeWrite, posWrite] = fake.writes as [
      [string, PhysicalSize],
      [string, PhysicalPosition],
    ];
    expect(sizeWrite[0]).toBe("setSize");
    expect(sizeWrite[1]).toBeInstanceOf(PhysicalSize);
    expect(sizeWrite[1].width).toBe(112);
    expect(sizeWrite[1].height).toBe(104);
    expect(posWrite[0]).toBe("setPosition");
    expect(posWrite[1]).toBeInstanceOf(PhysicalPosition);
    expect(posWrite[1].x).toBe(192);
    expect(posWrite[1].y).toBe(292);
    const area = await surface.workArea();
    expect(area).toEqual({ x: 0, y: 0, width: 1280, height: 800 });
  });

  it("passes client-area geometry through as physical px", async () => {
    const fake = fakeTauriWindow();
    const surface = createTauriMascotFitWindow(fake, async () => ({
      x: 0,
      y: 0,
      width: 1280,
      height: 800,
    }));

    const pos = await surface.innerPosition();
    expect(pos.x).toBe(108);
    expect(pos.y).toBe(108);
    const outer = await surface.outerPosition();
    expect(outer.x).toBe(100);
    // The surface unwraps Tauri's PhysicalSize to plain {width,height} —
    // the physical (device-px) contract, without the wrapper object.
    expect(await surface.innerSize()).toEqual({ width: 296, height: 296 });
    expect(await surface.scaleFactor()).toBe(1);
  });
});
