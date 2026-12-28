/**
 * SECP-PHASE4-CFD — MISSION M026-07
 * Fail-Closed 9-Stage Production Qualification Gate
 *
 * Strictly distinguishes:
 *   1. TypeScript/build validation
 *   2. Unit & regression test PASS
 *   3. Mesh validity PASS
 *   4. Numerical convergence PASS
 *   5. Benchmark validation PASS
 *   6. Grid convergence PASS
 *   7. Physical qualification PASS
 *   8. Thermal qualification PASS
 *   9. Production qualification PASS
 *
 * No aggregation rule may convert UNPROVEN, NOT_PROVEN, INPUT_MISSING, or INVALID into PASS.
 * Stale or mismatched revision hashes fail closed immediately.
 */

export type QualificationStageStatus =
  | 'PASS'
  | 'PARTIAL'
  | 'FAIL'
  | 'INVALID'
  | 'INPUT_MISSING'
  | 'UNPROVEN'
  | 'NOT_PROVEN';

export type MissionFinalVerdict =
  | 'PRODUCTION_QUALIFICATION_PASS'
  | 'PRODUCTION_CLOSURE_PARTIAL'
  | 'PRODUCTION_CLOSURE_FAIL'
  | 'INPUT_MISSING'
  | 'NUMERICAL_VALIDATION_FAIL';

export interface QualificationStageInput {
  status: QualificationStageStatus;
  revisionHash: string;
  evidenceRef?: string;
  notes?: string;
}

export interface ProductionQualificationGateInput {
  expectedRevisionHash: string;
  stages: {
    typeScriptBuildValidation: QualificationStageInput;
    unitAndRegressionTests: QualificationStageInput;
    meshValidity: QualificationStageInput;
    numericalConvergence: QualificationStageInput;
    benchmarkValidation: QualificationStageInput;
    gridConvergence: QualificationStageInput;
    physicalQualification: QualificationStageInput;
    thermalQualification: QualificationStageInput;
  };
}

export interface EvaluatedQualificationStage {
  name: string;
  rawStatus: QualificationStageStatus;
  effectiveStatus: QualificationStageStatus;
  revisionMatched: boolean;
  blockingReasons: string[];
  evidenceRef?: string;
  notes?: string;
}

export interface ProductionQualificationGateResult {
  expectedRevisionHash: string;
  productionCapable: boolean;
  physicalQualification: 'PROVEN' | 'NOT_PROVEN';
  thermalQualification: 'PROVEN' | 'UNPROVEN';
  productionQualificationStatus: QualificationStageStatus;
  finalVerdict: MissionFinalVerdict;
  stages: EvaluatedQualificationStage[];
  blockingReasons: string[];
}

const STAGE_ORDER: Array<keyof ProductionQualificationGateInput['stages']> = [
  'typeScriptBuildValidation',
  'unitAndRegressionTests',
  'meshValidity',
  'numericalConvergence',
  'benchmarkValidation',
  'gridConvergence',
  'physicalQualification',
  'thermalQualification'
];

export function evaluateProductionQualificationGate(
  input: ProductionQualificationGateInput
): ProductionQualificationGateResult {
  const blockingReasons: string[] = [];
  const evaluated: EvaluatedQualificationStage[] = [];

  for (const name of STAGE_ORDER) {
    const raw = input.stages[name];
    const stageReasons: string[] = [];

    if (!raw || typeof raw.status !== 'string') {
      stageReasons.push(`STAGE_MISSING:${name}`);
      blockingReasons.push(`STAGE_MISSING:${name}`);
      evaluated.push({
        name,
        rawStatus: 'INVALID',
        effectiveStatus: 'INVALID',
        revisionMatched: false,
        blockingReasons: stageReasons
      });
      continue;
    }

    const revisionMatched =
      Boolean(input.expectedRevisionHash) &&
      Boolean(raw.revisionHash) &&
      raw.revisionHash === input.expectedRevisionHash;

    let effectiveStatus: QualificationStageStatus = raw.status;
    if (!revisionMatched) {
      stageReasons.push(`REVISION_MISMATCH_OR_STALE:${name}`);
      effectiveStatus = 'INVALID';
    }
    if (effectiveStatus !== 'PASS') {
      stageReasons.push(`STAGE_NOT_PASS:${name}:${effectiveStatus}`);
    }

    blockingReasons.push(...stageReasons);
    evaluated.push({
      name,
      rawStatus: raw.status,
      effectiveStatus,
      revisionMatched,
      blockingReasons: stageReasons,
      evidenceRef: raw.evidenceRef,
      notes: raw.notes
    });
  }

  const byName = new Map(evaluated.map(s => [s.name, s]));
  const allPass = evaluated.every(s => s.effectiveStatus === 'PASS');

  const physStatus = byName.get('physicalQualification')?.effectiveStatus ?? 'NOT_PROVEN';
  const thermStatus = byName.get('thermalQualification')?.effectiveStatus ?? 'UNPROVEN';
  const buildStatus = byName.get('typeScriptBuildValidation')?.effectiveStatus ?? 'INVALID';
  const meshStatus = byName.get('meshValidity')?.effectiveStatus ?? 'INVALID';
  const numStatus = byName.get('numericalConvergence')?.effectiveStatus ?? 'INVALID';
  const unitStatus = byName.get('unitAndRegressionTests')?.effectiveStatus ?? 'INVALID';
  const benchStatus = byName.get('benchmarkValidation')?.effectiveStatus ?? 'INVALID';
  const gciStatus = byName.get('gridConvergence')?.effectiveStatus ?? 'INVALID';

  let productionQualificationStatus: QualificationStageStatus;
  let finalVerdict: MissionFinalVerdict;

  if (allPass) {
    productionQualificationStatus = 'PASS';
    finalVerdict = 'PRODUCTION_QUALIFICATION_PASS';
  } else if (
    buildStatus === 'FAIL' ||
    buildStatus === 'INVALID' ||
    meshStatus === 'FAIL' ||
    meshStatus === 'INVALID'
  ) {
    productionQualificationStatus = 'FAIL';
    finalVerdict = 'PRODUCTION_CLOSURE_FAIL';
  } else if (numStatus === 'FAIL' || numStatus === 'INVALID') {
    productionQualificationStatus = 'FAIL';
    finalVerdict = 'NUMERICAL_VALIDATION_FAIL';
  } else if (
    unitStatus === 'PARTIAL' ||
    unitStatus === 'PASS' ||
    benchStatus === 'PARTIAL' ||
    benchStatus === 'PASS' ||
    numStatus === 'PARTIAL' ||
    numStatus === 'PASS' ||
    gciStatus === 'PARTIAL' ||
    gciStatus === 'PASS'
  ) {
    productionQualificationStatus = 'PARTIAL';
    finalVerdict = 'PRODUCTION_CLOSURE_PARTIAL';
  } else if (
    benchStatus === 'INPUT_MISSING' ||
    gciStatus === 'INPUT_MISSING' ||
    physStatus === 'INPUT_MISSING'
  ) {
    productionQualificationStatus = 'INPUT_MISSING';
    finalVerdict = 'INPUT_MISSING';
  } else {
    productionQualificationStatus = 'FAIL';
    finalVerdict = 'PRODUCTION_CLOSURE_FAIL';
  }

  return {
    expectedRevisionHash: input.expectedRevisionHash,
    productionCapable: allPass,
    physicalQualification: physStatus === 'PASS' ? 'PROVEN' : 'NOT_PROVEN',
    thermalQualification: thermStatus === 'PASS' ? 'PROVEN' : 'UNPROVEN',
    productionQualificationStatus,
    finalVerdict,
    stages: evaluated,
    blockingReasons
  };
}
