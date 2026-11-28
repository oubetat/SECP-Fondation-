import { NIOSHInput, ErgonomicEvidence, ErgonomicMethodology, NIOSHResult, NIOSHStatus } from './types';
import { Vector3D } from '../../assembly/graph/types';

export class NIOSHEngine {
  public static readonly VERSION = '1.1.0-PROD';
  public static readonly LOAD_CONSTANT = 23; // kg

  public static assess(input: NIOSHInput, profileId: string = 'ANSUR2_MALE_P50'): ErgonomicEvidence {
    const result = this.calculateRWL(input);

    return {
      methodology: ErgonomicMethodology.NIOSH,
      version: this.VERSION,
      documentId: 'DOC_ERG_001',
      revision: 1,
      dhmProfileId: profileId,
      timestampIso: new Date().toISOString(),
      provenanceHash: this.hashResult(result),
      scores: {
        rwl: result.rwl,
        li: result.li,
        hm: result.multipliers.hm,
        vm: result.multipliers.vm,
        dm: result.multipliers.dm,
        am: result.multipliers.am,
        fm: result.multipliers.fm,
        cm: result.multipliers.cm,
        validityCode: result.status === NIOSHStatus.VALID_RESULT ? 1 : 0
      },
      actionLevel: result.li > 1.0 ? 2 : 1,
      interpretation: this.getInterpretation(result),
      limitations: [
        'NIOSH equation applies to two-handed manual lifting only.',
        'Assumes lifting conditions are within the methodology validity domain.',
        'Does not apply to one-handed lifting, seated lifting, or unstable loads.'
      ],
      references: {
        source: 'Waters, T.R., Putz-Anderson, V., Garg, A., & Fine, L.J. (1993). Revised NIOSH equation for the design and evaluation of manual lifting tasks. Ergonomics, 36(7), 749-776.',
        tables: ['Frequency Multiplier Table (p. 760)', 'Coupling Multiplier Table (p. 761)'],
        pages: ['749-776']
      }
    };
  }

  public static evaluateLiftingEquation(input: {
    loadWeightKg?: number;
    horizontalDistanceMm?: number;
    verticalOriginMm?: number;
    verticalTravelMm?: number;
    asymmetricAngleDeg?: number;
    frequencyPerMin?: number;
    durationHours?: number;
    couplingQuality?: 'GOOD' | 'FAIR' | 'POOR';
  }): {
    status: 'VALID' | 'INSUFFICIENT_DATA' | 'OUT_OF_DOMAIN';
    liftingIndex?: number;
    recommendedWeightLimitKg?: number;
    multipliers: {
      lc: number;
      hm: number;
      vm: number;
      dm: number;
      am: number;
      fm: number;
      cm: number;
    };
    inputBreakdown: {
      loadWeightKg: number;
      horizontalDistanceMm: number;
      verticalOriginMm: number;
      verticalTravelMm: number;
      asymmetricAngleDeg: number;
      frequencyPerMin: number;
      couplingQuality: string;
    };
    insufficientDataReasons: string[];
  } {
    const reasons: string[] = [];

    if (input.loadWeightKg === undefined || input.loadWeightKg <= 0) {
      reasons.push('Load weight is missing or invalid.');
    }
    if (input.horizontalDistanceMm === undefined || input.horizontalDistanceMm <= 0) {
      reasons.push('Horizontal distance (H) is missing or uncalibrated from scan.');
    }
    if (input.verticalOriginMm === undefined || input.verticalOriginMm < 0) {
      reasons.push('Vertical origin (V) elevation is missing.');
    }
    if (input.verticalTravelMm === undefined || input.verticalTravelMm < 0) {
      reasons.push('Vertical travel distance (D) is missing.');
    }

    if (reasons.length > 0) {
      return {
        status: 'INSUFFICIENT_DATA',
        multipliers: { lc: 23, hm: 0, vm: 0, dm: 0, am: 0, fm: 0, cm: 0 },
        inputBreakdown: {
          loadWeightKg: input.loadWeightKg || 0,
          horizontalDistanceMm: input.horizontalDistanceMm || 0,
          verticalOriginMm: input.verticalOriginMm || 0,
          verticalTravelMm: input.verticalTravelMm || 0,
          asymmetricAngleDeg: input.asymmetricAngleDeg || 0,
          frequencyPerMin: input.frequencyPerMin || 0,
          couplingQuality: input.couplingQuality || 'UNKNOWN'
        },
        insufficientDataReasons: reasons
      };
    }

    const L = input.loadWeightKg!;
    const H_cm = input.horizontalDistanceMm! / 10;
    const V_cm = input.verticalOriginMm! / 10;
    const D_cm = input.verticalTravelMm! / 10;
    const A_deg = Math.abs(input.asymmetricAngleDeg || 0);
    const F = input.frequencyPerMin || 1;
    const duration = input.durationHours || 0.5;
    const coupling = (input.couplingQuality || 'GOOD').toUpperCase();

    // 1. HM
    if (H_cm > 63) {
      return {
        status: 'OUT_OF_DOMAIN',
        multipliers: { lc: 23, hm: 0, vm: 0, dm: 0, am: 0, fm: 0, cm: 0 },
        inputBreakdown: {
          loadWeightKg: L,
          horizontalDistanceMm: input.horizontalDistanceMm!,
          verticalOriginMm: input.verticalOriginMm!,
          verticalTravelMm: input.verticalTravelMm!,
          asymmetricAngleDeg: A_deg,
          frequencyPerMin: F,
          couplingQuality: coupling
        },
        insufficientDataReasons: ['Horizontal distance H exceeds 63 cm NIOSH upper domain limit.']
      };
    }
    const HM = H_cm < 25 ? 1.0 : Math.min(1.0, 25 / H_cm);

    // 2. VM
    if (V_cm > 175) {
      return {
        status: 'OUT_OF_DOMAIN',
        multipliers: { lc: 23, hm: Number(HM.toFixed(3)), vm: 0, dm: 0, am: 0, fm: 0, cm: 0 },
        inputBreakdown: {
          loadWeightKg: L,
          horizontalDistanceMm: input.horizontalDistanceMm!,
          verticalOriginMm: input.verticalOriginMm!,
          verticalTravelMm: input.verticalTravelMm!,
          asymmetricAngleDeg: A_deg,
          frequencyPerMin: F,
          couplingQuality: coupling
        },
        insufficientDataReasons: ['Vertical height V exceeds 175 cm NIOSH upper domain limit.']
      };
    }
    const VM = Math.max(0, 1.0 - 0.003 * Math.abs(V_cm - 75));

    // 3. DM
    const DM = D_cm < 25 ? 1.0 : Math.min(1.0, 0.82 + 4.5 / D_cm);

    // 4. AM
    const AM = Math.max(0, 1.0 - 0.0032 * A_deg);

    // 5. FM
    const FM = this.getFrequencyMultiplier(F, V_cm, duration);

    // 6. CM (Coupling Multiplier)
    const CM = this.getCouplingMultiplier(coupling, V_cm);

    const LC = 23.0;
    const rwl = LC * HM * VM * DM * AM * FM * CM;
    
    if (rwl <= 0) {
      return {
        status: 'OUT_OF_DOMAIN',
        multipliers: { lc: 23, hm: Number(HM.toFixed(3)), vm: Number(VM.toFixed(3)), dm: Number(DM.toFixed(3)), am: Number(AM.toFixed(3)), fm: Number(FM.toFixed(3)), cm: Number(CM.toFixed(3)) },
        inputBreakdown: {
          loadWeightKg: L,
          horizontalDistanceMm: input.horizontalDistanceMm!,
          verticalOriginMm: input.verticalOriginMm!,
          verticalTravelMm: input.verticalTravelMm!,
          asymmetricAngleDeg: A_deg,
          frequencyPerMin: F,
          couplingQuality: coupling
        },
        insufficientDataReasons: ['Calculated RWL is zero or negative; task is prohibited.']
      };
    }

    const rwlFixed = Number(rwl.toFixed(2));
    const li = Number((L / rwl).toFixed(2));

    return {
      status: 'VALID',
      recommendedWeightLimitKg: rwlFixed,
      liftingIndex: li,
      multipliers: {
        lc: LC,
        hm: Number(HM.toFixed(3)),
        vm: Number(VM.toFixed(3)),
        dm: Number(DM.toFixed(3)),
        am: Number(AM.toFixed(3)),
        fm: Number(FM.toFixed(3)),
        cm: Number(CM.toFixed(3))
      },
      inputBreakdown: {
        loadWeightKg: L,
        horizontalDistanceMm: input.horizontalDistanceMm!,
        verticalOriginMm: input.verticalOriginMm!,
        verticalTravelMm: input.verticalTravelMm!,
        asymmetricAngleDeg: A_deg,
        frequencyPerMin: F,
        couplingQuality: coupling
      },
      insufficientDataReasons: []
    };
  }

  private static calculateRWL(input: NIOSHInput): NIOSHResult {
    // Legacy support for ErgonomicEvidence assess()
    const H = Math.sqrt(Math.pow(input.originMm.x, 2) + Math.pow(input.originMm.y, 2)) / 10;
    const HM = H < 25 ? 1.0 : (H > 63 ? 0 : 25 / H);
    const V = input.originMm.z / 10;
    const VM = Math.max(0, 1 - 0.003 * Math.abs(V - 75));
    const D = Math.abs(input.destinationMm.z - input.originMm.z) / 10;
    const DM = D < 25 ? 1.0 : (D > 175 ? 0 : 0.82 + 4.5 / D);
    const AM = Math.max(0, 1 - 0.0032 * Math.abs(input.asymmetryAngleDeg));
    const FM = this.getFrequencyMultiplier(input.frequency, V, input.durationHours);
    const CM = this.getCouplingMultiplier(input.coupling.toUpperCase(), V);

    const rwl = this.LOAD_CONSTANT * HM * VM * DM * AM * FM * CM;
    const li = rwl > 0 ? input.loadKg / rwl : 999;

    return {
      status: rwl > 0 ? NIOSHStatus.VALID_RESULT : NIOSHStatus.OUT_OF_DOMAIN,
      rwl: Number(rwl.toFixed(2)),
      li: Number(li.toFixed(2)),
      multipliers: {
        hm: Number(HM.toFixed(3)),
        vm: Number(VM.toFixed(3)),
        dm: Number(DM.toFixed(3)),
        am: Number(AM.toFixed(3)),
        fm: Number(FM.toFixed(3)),
        cm: Number(CM.toFixed(3))
      }
    };
  }


  private static getFrequencyMultiplier(f: number, v: number, duration: number): number {
    // Standard NIOSH FM Table (approximate intervals)
    const v_cat = v < 75 ? 0 : 1; // 0: V < 30in (75cm), 1: V >= 30in (75cm)
    
    if (f > 15) return 0;
    
    // Simplification of the 1991/1993 FM Table
    // Frequency bins: 0.2, 1, 4, 6, 9, 12, 15
    const frequencies = [0.2, 1, 4, 6, 9, 12, 15];
    const dur_cat = duration <= 1 ? 0 : (duration <= 2 ? 1 : 2); // 1hr, 2hr, 8hr
    
    const fm_table = [
      // Dur <= 1hr
      [[1.00, 1.00], [0.94, 0.94], [0.84, 0.84], [0.75, 0.75], [0.52, 0.52], [0.37, 0.37], [0.00, 0.28]],
      // Dur <= 2hr
      [[0.95, 0.95], [0.88, 0.88], [0.72, 0.72], [0.50, 0.50], [0.30, 0.30], [0.21, 0.21], [0.00, 0.00]],
      // Dur <= 8hr
      [[0.85, 0.85], [0.75, 0.75], [0.45, 0.45], [0.27, 0.27], [0.15, 0.15], [0.00, 0.00], [0.00, 0.00]]
    ];

    let f_idx = frequencies.findIndex(freq => f <= freq);
    if (f_idx === -1) f_idx = frequencies.length - 1;

    return fm_table[dur_cat][f_idx][v_cat];
  }

  private static getCouplingMultiplier(c: string, v: number): number {
    const isVLow = v < 75;
    const coupling = c.toUpperCase();
    if (coupling === 'GOOD') return 1.0;
    if (coupling === 'FAIR') return isVLow ? 0.95 : 1.0;
    // Poor
    return 0.90;
  }

  private static getInterpretation(res: NIOSHResult): string {
    if (res.status !== NIOSHStatus.VALID_RESULT) return `Lifting assessment not applicable: ${res.status}`;
    if (res.li <= 1.0) return 'Lift is within safe limits (LI <= 1.0).';
    if (res.li <= 3.0) return 'Increased risk of injury. Task should be redesigned.';
    return 'High risk of injury. Immediate task redesign required.';
  }

  private static createErrorResult(status: NIOSHStatus, reason: string): NIOSHResult {
    return {
      status,
      rwl: 0,
      li: 0,
      multipliers: { hm: 0, vm: 0, dm: 0, am: 0, fm: 0, cm: 0 }
    };
  }

  private static hashResult(res: NIOSHResult): string {
    return `${res.status}|${res.rwl}|${res.li}`;
  }
}

