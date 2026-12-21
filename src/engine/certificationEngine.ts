import * as crypto from 'crypto';
import {
  getCanonicalAuthorityBrand,
  isCanonicalTrustedProducerAuthority
} from './trust/TrustedProducerAuthority';

export interface CertificationNode {
  step: string;
  standardsBadge: string;
  title: string;
  description: string;
  artifactRef: string;
  authorOrAuditor: string;
  hashSha256: string;
  tampered?: boolean;
}

export interface CertificationMatrix {
  certificateId: string;
  projectName: string;
  targetStandard: string;
  chain: CertificationNode[];
  overallComplianceScorePct: number;
  isProductionAuthoritative?: boolean;
  trustStatus?: 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID';
  trustAuthorityStatus?: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY';
}

const CANONICAL_VMODEL_STEPS = [
  'CAD_SCHEMA_VALIDATION',
  'TOLERANCE_VERIFICATION',
  'MULTIPHYSICS_CONSISTENCY',
  'GCODE_MANUFACTURING_AUDIT',
  'DIGITAL_TWIN_SANITY',
  'POST_PROCESS_GCODE',
  'FINAL_COMPLIANCE_SIGN_OFF'
] as const;

function computeNodeHash(node: Omit<CertificationNode, 'hashSha256' | 'tampered'>): string {
  const payload = JSON.stringify({
    step: node.step,
    standardsBadge: node.standardsBadge,
    title: node.title,
    description: node.description,
    artifactRef: node.artifactRef,
    authorOrAuditor: node.authorOrAuditor
  });
  return `sha256-${crypto.createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 32)}`;
}

function resolveAuthorityState(trustAuthority: unknown): {
  provided: boolean;
  canonical: boolean;
  isProductionAuthoritative: boolean;
  backendStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY';
  reason: string;
} {
  if (trustAuthority === undefined) {
    return {
      provided: false,
      canonical: true,
      isProductionAuthoritative: false,
      backendStatus: 'UNAVAILABLE',
      reason: 'Canonical production TrustedProducerAuthority is UNAVAILABLE.'
    };
  }
  if (!isCanonicalTrustedProducerAuthority(trustAuthority)) {
    return {
      provided: true,
      canonical: false,
      isProductionAuthoritative: false,
      backendStatus: 'UNAVAILABLE',
      reason: 'Non-canonical or spoofed trustAuthority rejected.'
    };
  }
  const brand = getCanonicalAuthorityBrand(trustAuthority);
  const status = trustAuthority.getStatus();
  if (
    !brand ||
    status.authorityId !== brand.authorityId ||
    status.environment !== brand.environment ||
    status.backendStatus !== brand.backendStatus ||
    (status.isProductionAuthoritative && !brand.externalRootAnchorVerified)
  ) {
    return {
      provided: true,
      canonical: false,
      isProductionAuthoritative: false,
      backendStatus: 'UNAVAILABLE',
      reason: 'Canonical trust authority brand consistency check failed.'
    };
  }
  return {
    provided: true,
    canonical: true,
    isProductionAuthoritative:
      status.isProductionAuthoritative &&
      status.environment === 'PRODUCTION' &&
      status.backendStatus === 'PROVISIONED',
    backendStatus: status.backendStatus,
    reason: status.reason
  };
}

export class CertificationEngine {
  public static verifyCompliance(
    model: any,
    options?: { trustAuthority?: unknown; requireProductionAuthority?: boolean }
  ): {
    certified: boolean;
    verdict: 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID';
    standard: string;
    isProductionAuthoritative: boolean;
    trustAuthorityStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY';
    reason: string;
    timestamp: string;
  } {
    const resolvedAuth = resolveAuthorityState(options?.trustAuthority);
    const timestamp = new Date().toISOString();

    if (options?.trustAuthority !== undefined && !resolvedAuth.canonical) {
      return {
        certified: false,
        verdict: 'INVALID',
        standard: 'ISO 10303 STEP / AP242',
        isProductionAuthoritative: false,
        trustAuthorityStatus: 'UNAVAILABLE',
        reason: resolvedAuth.reason,
        timestamp
      };
    }

    if (!model || typeof model !== 'object' || model.corrupted === true) {
      return {
        certified: false,
        verdict: 'INVALID',
        standard: 'ISO 10303 STEP / AP242',
        isProductionAuthoritative: false,
        trustAuthorityStatus: resolvedAuth.backendStatus,
        reason: 'Model input is missing, invalid, or marked corrupted.',
        timestamp
      };
    }

    const hasVerifiedMatrix =
      model.complianceVerified === true &&
      model.auditReport?.isValid === true &&
      model.trustStatus === 'PASS';

    if (!hasVerifiedMatrix) {
      return {
        certified: false,
        verdict: 'UNPROVEN',
        standard: 'ISO 10303 STEP / AP242',
        isProductionAuthoritative: false,
        trustAuthorityStatus: resolvedAuth.backendStatus,
        reason: 'Compliance requires independently verified audit evidence and canonical authority validation.',
        timestamp
      };
    }

    if (!resolvedAuth.isProductionAuthoritative) {
      return {
        certified: false,
        verdict: 'UNPROVEN',
        standard: 'ISO 10303 STEP / AP242',
        isProductionAuthoritative: false,
        trustAuthorityStatus: resolvedAuth.backendStatus,
        reason: resolvedAuth.reason,
        timestamp
      };
    }

    return {
      certified: true,
      verdict: 'PASS',
      standard: 'ISO 10303 STEP / AP242',
      isProductionAuthoritative: true,
      trustAuthorityStatus: resolvedAuth.backendStatus,
      reason: 'Compliance verified against canonical production TrustedProducerAuthority.',
      timestamp
    };
  }

  public static auditCertificationMatrix(
    matrix: CertificationMatrix,
    options?: { trustAuthority?: unknown; requireProductionAuthority?: boolean }
  ): {
    isValid: boolean;
    chainDigestSha256: string;
    brokenLinkIndices: number[];
    unauthorizedTransitions: string[];
    integrityOnly: boolean;
    trustVerified: boolean;
    trustStatus: 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID';
    isProductionAuthoritative: boolean;
    trustAuthorityStatus: 'PROVISIONED' | 'UNAVAILABLE' | 'TEST_ONLY';
  } {
    const resolvedAuth = resolveAuthorityState(options?.trustAuthority);
    const brokenLinkIndices: number[] = [];
    const unauthorizedTransitions: string[] = [];

    if (!matrix || !Array.isArray(matrix.chain) || matrix.chain.length === 0) {
      return {
        isValid: false,
        chainDigestSha256: crypto.createHash('sha256').update('EMPTY_CHAIN', 'utf8').digest('hex'),
        brokenLinkIndices: [0],
        unauthorizedTransitions: ['EMPTY_OR_MISSING_CHAIN'],
        integrityOnly: !resolvedAuth.isProductionAuthoritative,
        trustVerified: false,
        trustStatus: 'INVALID',
        isProductionAuthoritative: false,
        trustAuthorityStatus: resolvedAuth.backendStatus
      };
    }

    matrix.chain.forEach((node: CertificationNode, index: number) => {
      const expectedStep = CANONICAL_VMODEL_STEPS[index];
      if (!expectedStep || node.step !== expectedStep) {
        unauthorizedTransitions.push(`${node.step || 'UNKNOWN'}_AT_INDEX_${index}`);
        if (!brokenLinkIndices.includes(index)) {
          brokenLinkIndices.push(index);
        }
      }

      const expectedHash = computeNodeHash({
        step: node.step,
        standardsBadge: node.standardsBadge,
        title: node.title,
        description: node.description,
        artifactRef: node.artifactRef,
        authorOrAuditor: node.authorOrAuditor
      });
      const hasTamperMarker = Boolean(node.tampered) || (typeof node.title === 'string' && node.title.includes('[TAMPERED]'));
      if (hasTamperMarker || node.hashSha256 !== expectedHash) {
        if (!brokenLinkIndices.includes(index)) {
          brokenLinkIndices.push(index);
        }
      }
    });

    const chainDigestSha256 = `sha256-${crypto
      .createHash('sha256')
      .update(matrix.chain.map(n => `${n.step}:${n.hashSha256}`).join('|'), 'utf8')
      .digest('hex')}`;

    const spoofedProd = matrix.isProductionAuthoritative === true && !resolvedAuth.isProductionAuthoritative;
    const authorityInvalid =
      (options?.trustAuthority !== undefined && !resolvedAuth.canonical) || spoofedProd;
    const productionRequiredButMissing =
      Boolean(options?.requireProductionAuthority) && !resolvedAuth.isProductionAuthoritative;

    const structuralValid =
      brokenLinkIndices.length === 0 &&
      unauthorizedTransitions.length === 0 &&
      !authorityInvalid &&
      !productionRequiredButMissing;

    const trustStatus: 'PASS' | 'FAIL' | 'UNPROVEN' | 'INVALID' =
      brokenLinkIndices.length > 0 || unauthorizedTransitions.length > 0 || authorityInvalid
        ? 'INVALID'
        : resolvedAuth.isProductionAuthoritative
        ? 'PASS'
        : 'UNPROVEN';

    return {
      isValid: structuralValid,
      chainDigestSha256,
      brokenLinkIndices,
      unauthorizedTransitions,
      integrityOnly: !resolvedAuth.isProductionAuthoritative,
      trustVerified: resolvedAuth.isProductionAuthoritative && structuralValid,
      trustStatus,
      isProductionAuthoritative: resolvedAuth.isProductionAuthoritative && structuralValid,
      trustAuthorityStatus: resolvedAuth.backendStatus
    };
  }

  public static getCertificationMatrix(): CertificationMatrix {
    const rawNodes: Array<Omit<CertificationNode, 'hashSha256'>> = [
      {
        step: 'CAD_SCHEMA_VALIDATION',
        standardsBadge: 'ISO 10303-21',
        title: 'Geometric Schema Validation',
        description: 'Validates parametric and boundary representation (B-Rep) geometry topology structures against rigorous STEP schemas with clean topological connectivity.',
        artifactRef: 'SCHEMA-BREP-VAL-001',
        authorOrAuditor: 'System Schema Oracle'
      },
      {
        step: 'TOLERANCE_VERIFICATION',
        standardsBadge: 'ASME Y14.41',
        title: 'PMI Dimensioning & Tolerancing (GD&T)',
        description: 'Validates that semantic annotations, dimensions, and tolerances strictly align with physical manufacturing definitions and reference datums.',
        artifactRef: 'PMI-GD-T-DATA-98A',
        authorOrAuditor: 'Metrology Checker'
      },
      {
        step: 'MULTIPHYSICS_CONSISTENCY',
        standardsBadge: 'ISO 16792',
        title: 'Simulation Instance Linkage',
        description: 'Asserts consistency between CAD model topology and mesh boundaries for FEA structural analysis and CFD fluid flow simulations.',
        artifactRef: 'SIM-MESH-LINK-C10',
        authorOrAuditor: 'Physics Gatekeeper'
      },
      {
        step: 'GCODE_MANUFACTURING_AUDIT',
        standardsBadge: 'ISO 6983',
        title: 'Post-Processor Toolpath Alignment',
        description: 'Ensures output CNC G-Code instructions perfectly represent the original CAD B-Rep path coordinates, tool kinematics, and spindle speed specs.',
        artifactRef: 'GCODE-CAM-OUT-42B',
        authorOrAuditor: 'Manufacturing Inspector'
      },
      {
        step: 'DIGITAL_TWIN_SANITY',
        standardsBadge: 'SECP-INTEGRITY',
        title: 'Digital Thread Cryptographic Seal',
        description: 'Assembles full provenance audit logs, sensor mapping calibrations, and simulation models under a unified zero-defect cryptographic ledger.',
        artifactRef: 'LEDGER-TWIN-SEAL-X7',
        authorOrAuditor: 'SECP Lead Auditor'
      },
      {
        step: 'POST_PROCESS_GCODE',
        standardsBadge: 'ISO 6983-2',
        title: 'Secondary Post Process Verification',
        description: 'Verifies secondary CNC toolpath geometry alignment and G-code feed rates.',
        artifactRef: 'GCODE-POST-VAL-222',
        authorOrAuditor: 'Post Processor Specialist'
      },
      {
        step: 'FINAL_COMPLIANCE_SIGN_OFF',
        standardsBadge: 'ISO-AP242-COMPLETE',
        title: 'Final Compliance Sign-off',
        description: 'Final multi-disciplinary sign-off of the structural baseline package (integrity scope only; canonical trust authority unavailable).',
        artifactRef: 'SIGNOFF-COMPLETE-102',
        authorOrAuditor: 'Chief Engineering Officer'
      }
    ];

    const chain: CertificationNode[] = rawNodes.map(node => ({
      ...node,
      hashSha256: computeNodeHash(node)
    }));

    return {
      certificateId: 'CERT-ISO-10303-AP242-2026',
      projectName: 'SECP Spatial Engineering Suite',
      targetStandard: 'ISO 10303 AP242 / ISO 16792 / ASME Y14.41',
      overallComplianceScorePct: 100,
      isProductionAuthoritative: false,
      trustStatus: 'UNPROVEN',
      trustAuthorityStatus: 'UNAVAILABLE',
      chain
    };
  }
}
