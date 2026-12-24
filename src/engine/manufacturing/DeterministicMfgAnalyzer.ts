import crypto from 'crypto';
import { DesignHistory } from '../features/FeatureTypes';
import { FeatureRegenerationEngine } from '../features/FeatureRegenerationEngine';
import { DesignIntent } from '../intent/DesignIntentTypes';
import { DesignIntentValidator } from '../intent/DesignIntentValidator';
import { ManufacturabilityRulesEngine } from './ManufacturabilityRulesEngine';
import { ManufacturingFeatureRecognizer } from './ManufacturingFeatureRecognizer';
import { ManufacturingIntentBridge } from './ManufacturingIntentBridge';
import {
  DeterministicMfgReport,
  ProcessType,
  RuleSeverity
} from './ManufacturingTypes';
import { ProcessSemanticsEngine } from './ProcessSemanticsEngine';

export class DeterministicMfgAnalyzer {
  public static async analyzeModel(
    history: DesignHistory,
    intents: DesignIntent[] = [],
    preferredProcess: ProcessType = ProcessType.MILLING_3AXIS
  ): Promise<DeterministicMfgReport> {
    // Tier 1: Geometric Validity via Real B-Rep Regeneration
    const regenEngine = new FeatureRegenerationEngine();
    const regenRes = await regenEngine.regenerate(history);
    let geometricValidity = regenRes.success && Boolean(regenRes.finalShape);
    if (geometricValidity && regenRes.finalShape?.getProperties) {
      const props = await regenRes.finalShape.getProperties();
      if (!props || (props.volume ?? 0) <= 0) {
        geometricValidity = false;
      }
    }

    // Tier 2: Design Intent Satisfaction
    const intentRes = await DesignIntentValidator.validate(
      intents,
      history,
      regenRes.finalShape,
      geometricValidity
    );
    const designIntentSatisfied = intentRes.intentSuccess;

    // Tier 3: Manufacturing Feature Recognition, Process Semantics & DFM Rules
    const recognizedFeatures = await ManufacturingFeatureRecognizer.recognizeFeatures(history);
    const manufacturingIntents = ManufacturingIntentBridge.convertDesignIntents(intents, preferredProcess);
    const processPlan = ProcessSemanticsEngine.generateProcessPlan(recognizedFeatures, preferredProcess);
    const rulesEngine = new ManufacturabilityRulesEngine();
    const violations = rulesEngine.evaluateFeatures(recognizedFeatures, preferredProcess);

    const hasBlockingViolation = violations.some(
      v => v.severity === RuleSeverity.CRITICAL || v.severity === RuleSeverity.ERROR
    );
    const manufacturabilityValid = geometricValidity && !hasBlockingViolation;

    let overallStatus: DeterministicMfgReport['overallStatus'] = 'PASS';
    if (!geometricValidity) {
      overallStatus = 'GEOMETRY_FAIL';
    } else if (!designIntentSatisfied && !manufacturabilityValid) {
      overallStatus = 'MULTI_FAIL';
    } else if (!designIntentSatisfied) {
      overallStatus = 'DESIGN_INTENT_FAIL';
    } else if (!manufacturabilityValid) {
      overallStatus = 'MANUFACTURABILITY_FAIL';
    }

    const payload = {
      modelId: history.modelId,
      revision: history.revision,
      preferredProcess,
      geometricValidity,
      designIntentSatisfied,
      manufacturabilityValid,
      featureIds: recognizedFeatures.map(f => ({ id: f.mfgFeatureId, type: f.type, params: f.geometricParams })),
      violationIds: violations.map(v => `${v.ruleId}:${v.mfgFeatureId}`),
      intentIds: intents.map(i => `${i.id}:${i.revision}`)
    };
    const digest = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');

    return {
      overallStatus,
      geometricValidity,
      designIntentSatisfied,
      manufacturabilityValid,
      recognizedFeatures,
      processPlan,
      violations,
      manufacturingIntents,
      provenanceHash: `sha256-049-mfg-${digest}`
    };
  }
}
