/**
 * PATCH-SECP-071: CAD Package Engine
 * Compiles independent CAD parts, assemblies, constraints, and provenance chains into an exchangeable SECP package.
 */

import { CADPackage, CADPart, CADAssembly } from './ParametricCADTypes';
import { CADProvenanceEngine } from './CADProvenanceEngine';
import { pureSha256 } from '../../polyfills/crypto';

export class CADPackageEngine {
  public static compilePart(part: CADPart, signedBy: string): CADPackage {
    const provenance = CADProvenanceEngine.createProvenance(part, signedBy);
    
    return {
      packageId: `pkg-cad-${part.id}-${Date.now()}`,
      part,
      provenance,
      isValid: part.solids.length > 0 && part.fingerprint.length > 0
    };
  }

  public static compileAssembly(assembly: CADAssembly, signedBy: string): CADPackage {
    if (!assembly || !assembly.id || !Array.isArray(assembly.partIds)) {
      throw new Error('CAD_PACKAGE_INVALID: Assembly record is missing required id or partIds.');
    }

    const sortedPartIds = [...assembly.partIds].sort();
    const mates = Array.isArray((assembly as unknown as { mates?: unknown[] }).mates)
      ? (assembly as unknown as { mates: unknown[] }).mates
      : [];
    const structurePayload = JSON.stringify({
      assemblyId: assembly.id,
      name: assembly.name,
      partIds: sortedPartIds,
      mates
    });
    const featureTreeHash = pureSha256(JSON.stringify({ mates }));
    const geometryHash = pureSha256(structurePayload);
    const timestamp = new Date().toISOString();
    const recordId = `prov-assembly-${pureSha256(`${assembly.id}|${geometryHash}|${signedBy}|${timestamp}`).slice(0, 16).toUpperCase()}`;

    const provenance = {
      recordId,
      partId: assembly.id,
      featureTreeHash,
      geometryHash,
      signedBy,
      timestamp
    };

    return {
      packageId: `pkg-assembly-${assembly.id}-${Date.now()}`,
      assembly,
      provenance,
      isValid: sortedPartIds.length > 0
    };
  }
}
