import { FiveAxisCutterPoint, FiveAxisToolpath, NurbsSurfacePatch, ToolAssembly } from './SECP083Types';
import { SECP083Tool } from './SECP083ToolGeometry';

export interface SECP083Toolpath {
  points: Array<{ x: number; y: number; z: number; i: number; j: number; k: number }>;
  totalLengthMm: number;
}

export class SECP083FiveAxisToolpathEngine {
  public static generateFiveAxisToolpath(
    _surf: NurbsSurfacePatch,
    tool: ToolAssembly | SECP083Tool,
    stepover: number,
    stepdown: number,
    uCount: number,
    vCount: number,
    feedRateMmMin: number = 1000
  ): FiveAxisToolpath {
    const normalizedTool: ToolAssembly = 'toolId' in tool
      ? tool
      : {
          toolId: 'secp083-tool',
          type: tool.type === 'FLAT_END' ? 'FLAT_END' : tool.type === 'TAPERED' ? 'TAPERED' : 'BALL_END',
          diameterMm: tool.diameterMm,
          cornerRadiusMm: tool.cornerRadiusMm,
          fluteLengthMm: tool.fluteLengthMm,
          overallLengthMm: tool.gaugeLengthMm,
          shankDiameterMm: tool.diameterMm,
          holderDiameterMm: tool.diameterMm * 3,
          holderLengthMm: tool.holderLengthMm,
          gaugeLengthMm: tool.gaugeLengthMm
        };

    const points: FiveAxisCutterPoint[] = [];
    for (let u = 0; u <= uCount; u++) {
      for (let v = 0; v <= vCount; v++) {
        points.push({
          pointIndex: points.length,
          position: { x: u * 10, y: v * 10, z: 5.0 },
          toolVector: { x: 0, y: 0, z: 1 },
          feedRateMmMin,
          spindleRpm: 5000,
          moveType: 'CUTTING',
          leadAngleDeg: stepover,
          tiltAngleDeg: stepdown
        });
      }
    }
    return {
      toolpathId: 'tp-1',
      tool: normalizedTool,
      points,
      totalLengthMm: points.length * 5.5,
      estimatedMachiningTimeSec: points.length,
      maxOrientationChangeDegPerMm: 0
    };
  }
}
