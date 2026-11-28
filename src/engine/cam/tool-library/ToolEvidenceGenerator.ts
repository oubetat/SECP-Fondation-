import { CAMTool, ToolAssembly, ToolEvidence, ToolSnapshot } from './ToolTypes';
import { generateDeterministicHash } from '../../../lib/hash';

export class ToolEvidenceGenerator {
  public static async generateEvidence(
    tool: CAMTool,
    assembly?: ToolAssembly,
    snapshot?: ToolSnapshot
  ): Promise<ToolEvidence> {
    const timestamp = Date.now();
    const dims = tool.geometry.dimensions;
    const primaryParams = tool.cuttingParameters[0];

    const payload = {
      toolId: tool.toolId,
      toolUUID: tool.toolUUID,
      toolVersion: tool.version.versionString,
      geometryHash: tool.geometry.geometryHash,
      assemblyHash: assembly?.assemblyHash,
      snapshotHash: snapshot?.snapshotHash,
      material: tool.material,
      coating: tool.coating,
      timestamp
    };

    const provenanceChainSha256 = await generateDeterministicHash(payload);

    return {
      evidenceId: `TEV_${tool.toolId}_${provenanceChainSha256.substring(0, 12)}`,
      toolUUID: tool.toolUUID,
      toolVersion: tool.version.versionString,
      toolName: tool.name,
      toolType: tool.type,
      geometryHash: tool.geometry.geometryHash,
      snapshotHash: snapshot?.snapshotHash,
      assemblyHash: assembly?.assemblyHash,
      dimensionsSummary: {
        cuttingDiameterMm: dims.cuttingDiameterMm,
        shankDiameterMm: dims.shankDiameterMm,
        overallLengthMm: dims.overallLengthMm,
        cuttingLengthMm: dims.cuttingLengthMm,
        fluteCount: dims.fluteCount,
        cornerRadiusMm: dims.cornerRadiusMm
      },
      material: tool.material,
      coating: tool.coating,
      parametersSummary: {
        materialClass: primaryParams?.materialClass ?? 'ISO_P_STEEL',
        cuttingSpeedVc: primaryParams?.cuttingSpeedVcMMin.recommended ?? 0,
        spindleSpeedRpm: primaryParams?.spindleSpeedRpm.recommended ?? 0,
        feedPerToothFz: primaryParams?.feedPerToothFzMm.recommended ?? 0,
        feedRateVf: primaryParams?.feedRateVfMmMin.recommended ?? 0,
        provenance: primaryParams?.provenance ?? 'CALCULATED'
      },
      validationStatus: tool.validationStatus,
      validationPassed: tool.validationStatus === 'TOOL_VALID',
      timestamp,
      engineVersion: 'SECP_CAM_TOOL_v3.0.0',
      provenanceChainSha256
    };
  }
}
