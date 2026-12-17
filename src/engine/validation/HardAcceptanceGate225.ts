import { SpringGenerator } from '../assembly/spring/SpringGenerator';
import { SpringStressEngine } from '../assembly/spring/SpringStressEngine';
import { SpringHelicalEngine } from '../assembly/spring/SpringHelicalEngine';
import { SPRING_MATERIALS } from '../assembly/spring/SpringTypes';
import { EvidenceHasher } from '../evidence/ledger/EvidenceHasher';

export type Gate225Verdict = 'PASS' | 'FAIL' | 'WARNING';

export interface Gate225Check {
  id: string;
  passed: boolean;
  details: string;
}

export class HardAcceptanceGate225 {
  public async validate(): Promise<{ verdict: Gate225Verdict; evidenceFiles: string[]; checks: Gate225Check[]; evidenceHash: string }> {
    const checks: Gate225Check[] = [];

    try {
      // 1. Compression spring physics & analytical stiffness k = G * d^4 / (8 * D^3 * na)
      const compSpring = SpringGenerator.createParametricSpring({
        springId: 'GATE225-COMP-01',
        type: 'COMPRESSION',
        wireDiameterMm: 2.5,
        meanDiameterMm: 20,
        activeCoilsCount: 8,
        freeLengthMm: 60,
        appliedDeflectionMm: 12,
        material: 'MUSIC_WIRE_ASTM_A228'
      });

      const mat = SPRING_MATERIALS.MUSIC_WIRE_ASTM_A228;
      const expectedK = (mat.shearModulusG_Gpa * 1000 * Math.pow(2.5, 4)) / (8 * Math.pow(20, 3) * 8);
      const kRelErr = Math.abs(compSpring.mechanicalAnalysis.springRate_K_N_mm - expectedK) / expectedK;

      const C = 20 / 2.5;
      const expectedKw = (4 * C - 1) / (4 * C - 4) + 0.615 / C;
      const kwErr = Math.abs(compSpring.mechanicalAnalysis.wahlStressCorrectionFactorKw - expectedKw);

      checks.push({
        id: 'SPRING_RATE_AND_WAHL',
        passed: kRelErr < 1e-3 && kwErr < 1e-2 && compSpring.mechanicalAnalysis.safetyFactorYield > 1.0,
        details: `k=${compSpring.mechanicalAnalysis.springRate_K_N_mm} N/mm (analytical=${expectedK.toFixed(3)}), Kw=${compSpring.mechanicalAnalysis.wahlStressCorrectionFactorKw}`
      });

      // 2. B-Rep Topology Euler-Poincare V - E + F = 2 check & STEP/IGES generation
      const topo = SpringHelicalEngine.validateTopology(compSpring.helicalPath.length);
      const stepOk = compSpring.stepData.includes('ISO-10303-21;') && compSpring.stepData.includes('MANIFOLD_SOLID_BREP');
      const igesOk = compSpring.igesData.includes('186');
      checks.push({
        id: 'HELICAL_BREP_AND_STEP_IGES',
        passed: topo.eulerCharacteristic === 2 && topo.isWatertight && stepOk && igesOk && compSpring.massProperties.massKg > 0,
        details: `V-E+F=${topo.eulerCharacteristic}, mass=${(compSpring.massProperties.massKg * 1000).toFixed(2)}g, step=${stepOk}, iges=${igesOk}`
      });

      // 3. Torsion & Extension spring physics
      const torsionSpring = SpringGenerator.createParametricSpring({
        springId: 'GATE225-TORS-01',
        type: 'TORSION',
        wireDiameterMm: 2.0,
        meanDiameterMm: 16,
        activeCoilsCount: 6,
        freeLengthMm: 24,
        appliedTorqueNm: 0.8
      });
      const extSpring = SpringGenerator.createParametricSpring({
        springId: 'GATE225-EXT-01',
        type: 'EXTENSION',
        wireDiameterMm: 2.0,
        meanDiameterMm: 16,
        activeCoilsCount: 10,
        freeLengthMm: 45,
        appliedDeflectionMm: 10
      });
      const expectedKi = SpringStressEngine.calculateTorsionCurvatureFactor(16 / 2);
      const multiTypeOk =
        (torsionSpring.mechanicalAnalysis.torsionStressCorrectionFactorKi ?? 0) > 1 &&
        Math.abs((torsionSpring.mechanicalAnalysis.torsionStressCorrectionFactorKi ?? 0) - expectedKi) < 1e-2 &&
        (extSpring.mechanicalAnalysis.initialTensionF0N ?? 0) > 0 &&
        compSpring.evidenceHash.length === 64;

      checks.push({
        id: 'EXTENSION_AND_TORSION_VARIANTS',
        passed: multiTypeOk,
        details: `Torsion Ki=${torsionSpring.mechanicalAnalysis.torsionStressCorrectionFactorKi}, Ext F0=${extSpring.mechanicalAnalysis.initialTensionF0N}N`
      });
    } catch (err: unknown) {
      checks.push({
        id: 'SPRING_EXECUTION_ERROR',
        passed: false,
        details: err instanceof Error ? err.message : String(err)
      });
    }

    const allPassed = checks.length === 3 && checks.every(c => c.passed);
    const anyPassed = checks.some(c => c.passed);
    const verdict: Gate225Verdict = allPassed ? 'PASS' : anyPassed ? 'WARNING' : 'FAIL';
    const evidenceHash = EvidenceHasher.sha256(JSON.stringify(checks));

    return {
      verdict,
      evidenceFiles: [
        `ev-spring-k-${evidenceHash.slice(0, 8)}.json`,
        `ev-spring-stress-${evidenceHash.slice(8, 16)}.json`
      ],
      checks,
      evidenceHash
    };
  }
}
