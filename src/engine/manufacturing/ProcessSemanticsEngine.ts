import {
  ManufacturingFeature,
  ManufacturingFeatureType,
  ProcessOperation,
  ProcessPlan,
  ProcessType
} from './ManufacturingTypes';

export class ProcessSemanticsEngine {
  public static generateProcessPlan(
    features: ManufacturingFeature[],
    processType: ProcessType = ProcessType.MILLING_3AXIS
  ): ProcessPlan {
    const operations: ProcessOperation[] = [];
    const distinctVectors = new Set<string>();

    for (let i = 0; i < features.length; i++) {
      const feat = features[i];
      const vecKey = `${feat.accessVector.x.toFixed(3)},${feat.accessVector.y.toFixed(3)},${feat.accessVector.z.toFixed(3)}`;
      distinctVectors.add(vecKey);

      const op = this.mapFeatureToOperation(feat, processType, i + 1);
      operations.push(op);
    }

    const totalEstimatedTimeSec = operations.reduce((acc, o) => acc + o.estimatedTimeSec, 0);
    const setupCount = processType === ProcessType.MILLING_5AXIS ? 1 : Math.max(1, distinctVectors.size);

    return {
      processType,
      operations,
      totalEstimatedTimeSec,
      setupCount
    };
  }

  private static mapFeatureToOperation(
    feat: ManufacturingFeature,
    processType: ProcessType,
    index: number
  ): ProcessOperation {
    const g = feat.geometricParams;
    let toolType = 'FlatEndMill';
    let operationName = 'ProfileMilling';
    let toolDiameterMm = Math.min(12, g.width ?? g.diameter ?? 10);
    let resolvedProcess = processType;

    switch (feat.type) {
      case ManufacturingFeatureType.HOLE:
        toolType = 'DrillBit';
        operationName = 'PeckDrilling';
        toolDiameterMm = g.diameter ?? 5;
        resolvedProcess = ProcessType.DRILLING;
        break;
      case ManufacturingFeatureType.POCKET:
        toolType = 'FlatEndMill';
        operationName = 'PocketRoughing';
        toolDiameterMm = Math.max(2, Math.min(10, (g.cornerRadius ?? 2) * 2));
        break;
      case ManufacturingFeatureType.SLOT:
        toolType = 'SlotDrill';
        operationName = 'SlotMilling';
        toolDiameterMm = g.width ?? 6;
        break;
      case ManufacturingFeatureType.FILLET:
        toolType = 'BallEndMill';
        operationName = 'ContourFinishing';
        toolDiameterMm = Math.max(2, (g.radius ?? 1) * 2);
        break;
      case ManufacturingFeatureType.CHAMFER:
        toolType = 'ChamferMill';
        operationName = 'EdgeChamfering';
        toolDiameterMm = 6;
        break;
      case ManufacturingFeatureType.UNDERCUT:
        toolType = processType === ProcessType.MILLING_5AXIS ? 'BallEndMill' : 'LollipopCutter';
        operationName = 'MultiAxisUndercutMilling';
        toolDiameterMm = 4;
        break;
      case ManufacturingFeatureType.THIN_WALL:
        toolType = 'FlatEndMill';
        operationName = 'LowForceFinishing';
        toolDiameterMm = 6;
        break;
      default:
        if (processType === ProcessType.TURNING) {
          toolType = 'TurningInsert';
          operationName = 'ODTurning';
        } else {
          toolType = 'FaceMill';
          operationName = 'FaceAndContourMilling';
        }
        break;
    }

    const depth = Math.max(1, g.depth ?? g.height ?? 10);
    const width = Math.max(1, g.width ?? g.diameter ?? 10);
    const estimatedTimeSec = Number((5 + (depth * width) / Math.max(1, toolDiameterMm)).toFixed(2));

    return {
      operationId: `op-${index}-${feat.mfgFeatureId}`,
      mfgFeatureId: feat.mfgFeatureId,
      processType: resolvedProcess,
      operationName,
      toolType,
      toolDiameterMm,
      estimatedTimeSec,
      accessVector: feat.accessVector
    };
  }
}
