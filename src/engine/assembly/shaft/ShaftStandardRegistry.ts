export class ShaftStandardRegistry {
  public static getFitTolerance(diameter: number, fitClass: string): { lower: number; upper: number } {
    if (!Number.isFinite(diameter) || diameter <= 0) {
      throw new Error(`Invalid shaft diameter ${diameter} for ISO 286 fit lookup`);
    }
    // ISO 286 tolerance grades (microns) scaled across standard nominal diameter brackets
    // Brackets: <=18, <=30, <=50, >50
    const bracket = diameter <= 18 ? 0 : diameter <= 30 ? 1 : diameter <= 50 ? 2 : 3;
    const fits: Record<string, Array<{ lower: number; upper: number }>> = {
      'h6': [{ lower: -11, upper: 0 }, { lower: -13, upper: 0 }, { lower: -16, upper: 0 }, { lower: -19, upper: 0 }],
      'h7': [{ lower: -18, upper: 0 }, { lower: -21, upper: 0 }, { lower: -25, upper: 0 }, { lower: -30, upper: 0 }],
      'k5': [{ lower: 1, upper: 9 }, { lower: 2, upper: 11 }, { lower: 2, upper: 13 }, { lower: 2, upper: 15 }],
      'm5': [{ lower: 7, upper: 15 }, { lower: 8, upper: 17 }, { lower: 9, upper: 20 }, { lower: 11, upper: 24 }],
      'g6': [{ lower: -17, upper: -6 }, { lower: -20, upper: -7 }, { lower: -25, upper: -9 }, { lower: -29, upper: -10 }]
    };
    const row = fits[fitClass];
    if (!row) {
      throw new Error(`Unsupported ISO 286 fit class: ${fitClass}`);
    }
    return row[bracket];
  }

  public static getKeywayDimensions(shaftDiameter: number): { width: number; depth: number } {
    return this.getKeywayForDiameter(shaftDiameter);
  }

  public static getKeywayForDiameter(diameter: number): { width: number; depth: number } {
    if (!Number.isFinite(diameter) || diameter <= 0) {
      throw new Error(`Invalid shaft diameter ${diameter} for DIN 6885-1 keyway lookup`);
    }
    // DIN 6885-1 Form A shaft keyway dimensions (mm)
    if (diameter <= 8) return { width: 2, depth: 1.2 };
    if (diameter <= 10) return { width: 3, depth: 1.8 };
    if (diameter <= 12) return { width: 4, depth: 2.5 };
    if (diameter <= 17) return { width: 5, depth: 3.0 };
    if (diameter <= 22) return { width: 6, depth: 3.5 };
    if (diameter <= 30) return { width: 8, depth: 4.0 };
    if (diameter <= 38) return { width: 10, depth: 5.0 };
    if (diameter <= 44) return { width: 12, depth: 5.0 };
    if (diameter <= 50) return { width: 14, depth: 5.5 };
    if (diameter <= 58) return { width: 16, depth: 6.0 };
    if (diameter <= 65) return { width: 18, depth: 7.0 };
    return { width: 20, depth: 7.5 };
  }

  public static getSnapRingForDiameter(diameter: number): { grooveDiameter: number; grooveWidth: number } {
    if (!Number.isFinite(diameter) || diameter <= 0) {
      throw new Error(`Invalid shaft diameter ${diameter} for DIN 471 retaining ring lookup`);
    }
    // DIN 471 external circlip groove diameter d2 & width m (mm)
    const table: Array<{ maxD: number; grooveOffset: number; width: number }> = [
      { maxD: 12, grooveOffset: 0.5, width: 1.1 },
      { maxD: 18, grooveOffset: 0.8, width: 1.1 },
      { maxD: 24, grooveOffset: 1.0, width: 1.3 },
      { maxD: 30, grooveOffset: 1.1, width: 1.3 },
      { maxD: 40, grooveOffset: 1.5, width: 1.6 },
      { maxD: 50, grooveOffset: 2.0, width: 1.85 },
      { maxD: 65, grooveOffset: 2.5, width: 2.15 },
      { maxD: Infinity, grooveOffset: 3.0, width: 2.65 }
    ];
    const entry = table.find(t => diameter <= t.maxD)!;
    return {
      grooveDiameter: Number((diameter - entry.grooveOffset).toFixed(2)),
      grooveWidth: entry.width
    };
  }

  public static getMetricThreadSpec(diameter: number): {
    threadPitch: number;
    minorDiameter: number;
    nominalDiameter: number;
  } {
    if (!Number.isFinite(diameter) || diameter <= 0) {
      throw new Error(`Invalid nominal diameter ${diameter} for ISO 261 metric thread lookup`);
    }
    // Standard ISO 261 metric pitch table (fine/shaft locknut series for M16-M20, coarse below/above)
    const pitchTable: Array<{ maxD: number; pitch: number }> = [
      { maxD: 8, pitch: 1.25 },
      { maxD: 10, pitch: 1.5 },
      { maxD: 12, pitch: 1.75 },
      { maxD: 16, pitch: 1.5 },
      { maxD: 22, pitch: 1.5 },
      { maxD: 27, pitch: 2.0 },
      { maxD: 33, pitch: 2.0 },
      { maxD: 45, pitch: 3.0 },
      { maxD: Infinity, pitch: 4.0 }
    ];
    const entry = pitchTable.find(p => diameter <= p.maxD)!;
    // ISO 724 external thread minor diameter d3 = d - 1.082532 * P (gives 18.376 mm for M20x1.5)
    const minorDiameter = Number((diameter - 1.08253175 * entry.pitch).toFixed(3));
    return {
      threadPitch: entry.pitch,
      minorDiameter,
      nominalDiameter: diameter
    };
  }
}
