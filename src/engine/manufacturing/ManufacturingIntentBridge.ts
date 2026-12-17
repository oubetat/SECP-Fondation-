import { DesignIntent, IntentType } from '../intent/DesignIntentTypes';
import { ManufacturingIntentConstraint, ProcessType } from './ManufacturingTypes';

export class ManufacturingIntentBridge {
  public static convertDesignIntents(
    intents: DesignIntent[],
    targetProcess: ProcessType = ProcessType.MILLING_3AXIS
  ): ManufacturingIntentConstraint[] {
    return intents.map(intent => {
      const constraints: string[] = [];
      let requiredToleranceMm = 0.05;

      switch (intent.type) {
        case IntentType.MINIMUM_WALL_THICKNESS:
          constraints.push('FINISHING_PASS_REQUIRED', 'LOW_RADIAL_DEPTH_OF_CUT');
          requiredToleranceMm = 0.025;
          break;
        case IntentType.CONCENTRICITY:
        case IntentType.COAXIALITY:
          constraints.push('SINGLE_SETUP_BORING', 'PRECISION_REAMING', 'FINISHING_PASS_REQUIRED');
          requiredToleranceMm = Number(intent.parameters?.maxOffset ?? 0.01);
          break;
        case IntentType.SYMMETRY:
          constraints.push('BALANCED_STEPDOWN', 'DATUM_PROBING_REQUIRED');
          requiredToleranceMm = Number(intent.parameters?.maxAsymmetry ?? 0.01);
          break;
        case IntentType.MAXIMUM_DIMENSION:
          constraints.push('WORKPIECE_ENVELOPE_CHECK');
          requiredToleranceMm = 0.05;
          break;
        default:
          constraints.push('STANDARD_INSPECTION');
          break;
      }

      return {
        sourceIntentId: intent.id,
        intentType: String(intent.type),
        priority: String(intent.priority),
        targetProcess,
        processConstraints: constraints,
        requiredToleranceMm
      };
    });
  }
}
