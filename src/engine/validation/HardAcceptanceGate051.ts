import { DesignVariableRegistry272 } from '../materials/DesignVariableRegistry272';
import { EngineeringConstraintRegistry272 } from '../materials/EngineeringConstraintRegistry272';
import { ParametricFeatureEngine } from '../features/ParametricFeatureEngine';
import { IndustrialSketchDefinition } from '../sketch/IndustrialConstraintTypes';

export class HardAcceptanceGate051 {
  public static async runGateVerification(): Promise<{
    passed: boolean;
    gateId: string;
    passedCount: number;
    totalTests: number;
    verifications: Record<string, 'PASS' | 'FAIL'>;
    checks: Array<{ id: string; passed: boolean; details: string }>;
  }> {
    const checks: Array<{ id: string; passed: boolean; details: string }> = [];
    const verifications: Record<string, 'PASS' | 'FAIL'> = {};

    try {
      // 1. Design variable registry bounds & dependency enforcement
      DesignVariableRegistry272.initializeDefaultVariables();
      const validRes = DesignVariableRegistry272.validateVariableValues({
        'VAR-WALL-THICKNESS': 10.0,
        'VAR-HOLE-DIAMETER': 12.0,
        'VAR-PART-WIDTH': 100.0
      });
      const invalidRes = DesignVariableRegistry272.validateVariableValues({
        'VAR-HOLE-DIAMETER': 45.0, // >= 0.4 * 100 -> must fail!
        'VAR-PART-WIDTH': 120.0 // locked -> must fail!
      });
      const check1Passed = validRes.valid && !invalidRes.valid && invalidRes.violations.length >= 2;
      checks.push({
        id: 'DESIGN_VAR_BOUNDS_AND_LOCKS',
        passed: check1Passed,
        details: `Valid=${validRes.valid}, invalidViolations=${invalidRes.violations.length}`
      });
      verifications.DESIGN_VAR_BOUNDS_AND_LOCKS = check1Passed ? 'PASS' : 'FAIL';

      // 2. Engineering constraint registry evaluation
      EngineeringConstraintRegistry272.initializeDefaultConstraints(1.5);
      const feasible = EngineeringConstraintRegistry272.evaluateConstraints({
        maxVonMisesStressPa: 120e6,
        safetyFactorFoS: 2.1,
        maxDisplacementMm: 0.4,
        failureIndex: 0.5,
        fatigueDamageRatio: 0.1,
        maxTempC: 60,
        pressureDropPa: 500,
        massKg: 1.2,
        volumeM3: 0.00015,
        manufacturingCostUSD: 25,
        femSolverStatus: 'PROVEN',
        cfdSolverStatus: 'NOT_APPLICABLE'
      });
      const infeasible = EngineeringConstraintRegistry272.evaluateConstraints({
        maxVonMisesStressPa: 350e6,
        safetyFactorFoS: 0.8,
        maxDisplacementMm: 2.5,
        failureIndex: 1.4,
        fatigueDamageRatio: 1.2,
        maxTempC: 120,
        pressureDropPa: 500,
        massKg: 1.2,
        volumeM3: 0.00015,
        manufacturingCostUSD: 25,
        femSolverStatus: 'FAILED',
        cfdSolverStatus: 'NOT_APPLICABLE'
      });
      const check2Passed = feasible.isFeasible && !infeasible.isFeasible && infeasible.maxViolation > 0;
      checks.push({
        id: 'ENGINEERING_CONSTRAINT_EVALUATION',
        passed: check2Passed,
        details: `Feasible=${feasible.isFeasible}, Infeasible=${infeasible.isFeasible}`
      });
      verifications.ENGINEERING_CONSTRAINT_EVALUATION = check2Passed ? 'PASS' : 'FAIL';

      // 3. Parametric feature tree creation, edit recompute & topological ordering
      const pEngine = new ParametricFeatureEngine('PART-GATE051');
      const sketch: IndustrialSketchDefinition = {
        id: 'sk-051',
        name: 'BaseRect',
        plane: 'XY',
        revision: 1,
        constraints: {},
        entities: {
          p1: { id: 'p1', type: 'POINT', x: 0, y: 0 },
          p2: { id: 'p2', type: 'POINT', x: 40, y: 0 },
          p3: { id: 'p3', type: 'POINT', x: 40, y: 40 },
          p4: { id: 'p4', type: 'POINT', x: 0, y: 40 },
          l1: { id: 'l1', type: 'LINE', startPointId: 'p1', endPointId: 'p2' },
          l2: { id: 'l2', type: 'LINE', startPointId: 'p2', endPointId: 'p3' },
          l3: { id: 'l3', type: 'LINE', startPointId: 'p3', endPointId: 'p4' },
          l4: { id: 'l4', type: 'LINE', startPointId: 'p4', endPointId: 'p1' }
        }
      };
      const extFeat = pEngine.createExtrude(sketch, { depth: 10 }, 'BasePad', undefined, 'feat-pad-051');
      const volBefore = extFeat.resultBody?.volumeM3 ?? 0;
      const recompute = pEngine.editFeatureParameters('feat-pad-051', { depth: 25 }, 'Scale depth to 25mm');
      const volAfter = recompute.finalSolid?.volumeM3 ?? 0;

      const check3Passed = recompute.success && volBefore > 0 && volAfter > volBefore * 2.0;
      checks.push({
        id: 'PARAMETRIC_FEATURE_RECOMPUTE',
        passed: check3Passed,
        details: `volBefore=${volBefore.toExponential(3)}, volAfter=${volAfter.toExponential(3)}`
      });
      verifications.PARAMETRIC_FEATURE_RECOMPUTE = check3Passed ? 'PASS' : 'FAIL';
    } catch (err: unknown) {
      checks.push({
        id: 'GATE051_EXECUTION_ERROR',
        passed: false,
        details: err instanceof Error ? err.message : String(err)
      });
      verifications.GATE051_EXECUTION_ERROR = 'FAIL';
    }

    const passedCount = checks.filter(c => c.passed).length;
    const passed = checks.length > 0 && passedCount === checks.length;
    return {
      passed,
      gateId: 'HardAcceptanceGate051',
      passedCount,
      totalTests: checks.length,
      verifications,
      checks
    };
  }

  public static async executeGate(): Promise<{ passed: boolean; gateId: string }> {
    const res = await this.runGateVerification();
    return { passed: res.passed, gateId: res.gateId };
  }
}
