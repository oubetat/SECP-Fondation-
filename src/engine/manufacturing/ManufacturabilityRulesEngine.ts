import {
  ManufacturabilityRule,
  ManufacturabilityViolation,
  ManufacturingFeature,
  ManufacturingFeatureType,
  ProcessType,
  RuleSeverity
} from './ManufacturingTypes';

export class ManufacturabilityRulesEngine {
  private rules: Map<string, ManufacturabilityRule> = new Map();

  constructor() {
    this.registerDefaultRules();
  }

  private registerDefaultRules(): void {
    // R1: Sharp internal pocket corners require non-zero corner radius >= 0.5mm for end mills
    this.registerRule({
      ruleId: 'R1_SHARP_INTERNAL_CORNER',
      name: 'Sharp Internal Corner',
      processType: ProcessType.MILLING_3AXIS,
      description: 'Internal pocket corners must have cornerRadius >= 0.5mm to allow rotating cutter clearance.',
      severity: RuleSeverity.CRITICAL,
      evaluator: (feat) => {
        if (feat.type !== ManufacturingFeatureType.POCKET && !feat.geometricParams.isPocket) {
          return null;
        }
        const radius = feat.geometricParams.cornerRadius;
        if (radius !== undefined && radius < 0.5) {
          return {
            ruleId: 'R1_SHARP_INTERNAL_CORNER',
            ruleName: 'Sharp Internal Corner',
            mfgFeatureId: feat.mfgFeatureId,
            processType: ProcessType.MILLING_3AXIS,
            severity: RuleSeverity.CRITICAL,
            description: `Pocket ${feat.name} has sharp internal corner radius ${radius}mm (< 0.5mm required).`,
            measuredValue: radius,
            requiredValue: 0.5,
            remediationSuggestion: 'Add internal fillet cornerRadius >= 0.5mm (e.g. 2.0mm) or switch to EDM.'
          };
        }
        return null;
      }
    });

    // R2: Deep hole aspect ratio limit (L/D <= 10)
    this.registerRule({
      ruleId: 'R2_MAX_HOLE_ASPECT_RATIO',
      name: 'Maximum Hole Aspect Ratio',
      processType: ProcessType.DRILLING,
      description: 'Drilled hole depth-to-diameter ratio (L/D) must not exceed 10.0 without gun-drilling.',
      severity: RuleSeverity.CRITICAL,
      evaluator: (feat) => {
        if (feat.type !== ManufacturingFeatureType.HOLE) return null;
        const d = feat.geometricParams.diameter ?? 0;
        const depth = feat.geometricParams.depth ?? 0;
        if (d > 0 && depth > 0) {
          const ratio = depth / d;
          if (ratio > 10.0) {
            return {
              ruleId: 'R2_MAX_HOLE_ASPECT_RATIO',
              ruleName: 'Maximum Hole Aspect Ratio',
              mfgFeatureId: feat.mfgFeatureId,
              processType: ProcessType.DRILLING,
              severity: RuleSeverity.CRITICAL,
              description: `Hole ${feat.name} L/D ratio is ${ratio.toFixed(2)} (> 10.0 max standard drill limit).`,
              measuredValue: ratio,
              requiredValue: 10.0,
              remediationSuggestion: 'Increase hole diameter, reduce depth, or specify deep-hole gun drilling.'
            };
          }
        }
        return null;
      }
    });

    // R3: Minimum wall thickness (>= 1.5mm for CNC milling)
    this.registerRule({
      ruleId: 'R3_MIN_WALL_THICKNESS',
      name: 'Minimum Wall Thickness',
      processType: ProcessType.MILLING_3AXIS,
      description: 'Structural wall thickness must be >= 1.5mm to avoid cutting chatter and deflection.',
      severity: RuleSeverity.CRITICAL,
      evaluator: (feat, processType) => {
        const thickness = feat.geometricParams.thickness ?? feat.geometricParams.wallThickness;
        if (thickness !== undefined && thickness < 1.5) {
          return {
            ruleId: 'R3_MIN_WALL_THICKNESS',
            ruleName: 'Minimum Wall Thickness',
            mfgFeatureId: feat.mfgFeatureId,
            processType,
            severity: RuleSeverity.CRITICAL,
            description: `Feature ${feat.name} wall thickness ${thickness}mm < 1.5mm minimum.`,
            measuredValue: thickness,
            requiredValue: 1.5,
            remediationSuggestion: 'Increase wall thickness to at least 1.5mm.'
          };
        }
        return null;
      }
    });

    // R4: Undercuts require 5-Axis machining (or negative z access fails 3-axis)
    this.registerRule({
      ruleId: 'R4_UNDERCUT_ACCESSIBILITY',
      name: 'Undercut Accessibility',
      processType: ProcessType.MILLING_3AXIS,
      description: 'Undercut geometry or negative Z approach is inaccessible in standard 3-axis milling.',
      severity: RuleSeverity.CRITICAL,
      evaluator: (feat, processType) => {
        if (processType === ProcessType.MILLING_5AXIS) return null;
        const isUndercut = feat.type === ManufacturingFeatureType.UNDERCUT || feat.geometricParams.isUndercut;
        const negZ = feat.accessVector && feat.accessVector.z < 0;
        if (isUndercut || negZ) {
          return {
            ruleId: 'R4_UNDERCUT_ACCESSIBILITY',
            ruleName: 'Undercut Accessibility',
            mfgFeatureId: feat.mfgFeatureId,
            processType,
            severity: RuleSeverity.CRITICAL,
            description: `Undercut on ${feat.name} is inaccessible in ${processType}.`,
            measuredValue: feat.accessVector?.z ?? -1,
            requiredValue: 0,
            remediationSuggestion: 'Upgrade process to 5-Axis Milling (MILLING_5AXIS) or redesign to eliminate undercut.'
          };
        }
        return null;
      }
    });

    // R5: Tool approach obstruction check
    this.registerRule({
      ruleId: 'R5_TOOL_OBSTRUCTED_APPROACH',
      name: 'Tool Obstructed Approach',
      processType: ProcessType.MILLING_3AXIS,
      description: 'Tool spindle/holder clearance path must be unobstructed.',
      severity: RuleSeverity.CRITICAL,
      evaluator: (feat, processType) => {
        if (feat.geometricParams.isObstructed) {
          return {
            ruleId: 'R5_TOOL_OBSTRUCTED_APPROACH',
            ruleName: 'Tool Obstructed Approach',
            mfgFeatureId: feat.mfgFeatureId,
            processType,
            severity: RuleSeverity.CRITICAL,
            description: `Feature ${feat.name} approach path is geometrically obstructed.`,
            measuredValue: 0,
            requiredValue: 1,
            remediationSuggestion: 'Reorient setup or remove overhang geometry.'
          };
        }
        return null;
      }
    });
  }

  public registerRule(rule: ManufacturabilityRule): void {
    this.rules.set(rule.ruleId, rule);
  }

  public getRule(ruleId: string): ManufacturabilityRule | undefined {
    return this.rules.get(ruleId);
  }

  public listRules(): ManufacturabilityRule[] {
    return Array.from(this.rules.values());
  }

  public evaluateFeatures(
    features: ManufacturingFeature[],
    processType: ProcessType = ProcessType.MILLING_3AXIS
  ): ManufacturabilityViolation[] {
    const violations: ManufacturabilityViolation[] = [];
    for (const feat of features) {
      if (feat.isSuppressed) continue;
      for (const rule of this.rules.values()) {
        const res = rule.evaluator(feat, processType);
        if (res) {
          violations.push(res);
        }
      }
    }
    return violations;
  }
}
