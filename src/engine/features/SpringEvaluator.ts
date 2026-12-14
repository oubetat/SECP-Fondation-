/**
 * SECP CAD Kernel — Canonical Spring Feature Evaluator
 * PROMPT-048: Spring Engineering Integration
 */

import { FeatureNode } from '../cad-kernel/history/FeatureNode';
import { SpringParameters } from '../cad-kernel/history/FeatureDefinition';
import { SPRING_MATERIALS, SpringMaterialGrade } from '../assembly/spring/SpringTypes';
import { SpringStressEngine } from '../assembly/spring/SpringStressEngine';
import { BRepKernel } from '../cad-kernel/brep/BRepKernel';
import { BRepValidator } from '../cad-kernel/brep/BRepValidator';
import { BRepSolid } from '../cad-kernel/topology/BRepTopology';

export interface SpringBRepSolid extends BRepSolid {
  signature?: string;
  topology?: {
    facesCount: number;
    edgesCount: number;
    verticesCount: number;
    isWatertight: boolean;
    manifoldStatus?: string;
    volumeM3?: number;
  };
  engineeringProperties?: {
    springType: string;
    wireDiameter: number;
    meanDiameter: number;
    outerDiameter: number;
    innerDiameter: number;
    springIndex: number;
    activeCoils: number;
    totalCoils: number;
    freeLength: number;
    solidHeight: number;
    pitch: number;
    pitchAngleDeg: number;
    totalWireLengthMm: number;
    springRateNPerMm: number;
    wahlFactor: number;
    materialGrade: string;
    shearModulusG_Gpa: number;
  };
  points?: Array<{ x: number; y: number; z: number }>;
}

export class SpringEvaluator {
  /**
   * Generates real helical sweeping B-Rep geometry for the Spring feature.
   * Proves that SPRING PARAMETERS MUST DRIVE REAL HELICAL GEOMETRY.
   */
  public static evaluate(featureNode: FeatureNode): void {
    const params = featureNode.parameters as unknown as SpringParameters;

    if (!params || typeof params !== 'object') {
      throw new Error('INVALID_SPRING_PARAMETERS: Parameters must be a non-null object');
    }

    // Extract geometry-driving parameters
    const d = params.wireDiameterMm;
    const D = params.meanDiameterMm;
    const na = params.activeCoilsCount;
    const L0 = params.freeLengthMm;
    const type = params.springType || 'COMPRESSION';
    const helixHand = params.helixDirection || 'RIGHT_HAND';
    const materialGrade = (params.materialGrade as SpringMaterialGrade) || 'MUSIC_WIRE_ASTM_A228';

    // 1. Rigorous Parameter Validation
    if (typeof d !== 'number' || Number.isNaN(d) || !Number.isFinite(d) || d <= 0) {
      throw new Error(`INVALID_WIRE_DIAMETER: Wire diameter must be a positive finite number, received ${d}`);
    }

    if (typeof D !== 'number' || Number.isNaN(D) || !Number.isFinite(D) || D <= 0) {
      throw new Error(`INVALID_MEAN_DIAMETER: Mean diameter must be a positive finite number, received ${D}`);
    }

    if (D <= d) {
      throw new Error(`GEOMETRIC_SELF_INTERSECTION: Mean diameter (${D}mm) must strictly exceed wire diameter (${d}mm)`);
    }

    if (typeof na !== 'number' || Number.isNaN(na) || !Number.isFinite(na) || na < 0.5) {
      throw new Error(`INVALID_COIL_COUNT: Active coils must be at least 0.5, received ${na}`);
    }

    if (typeof L0 !== 'number' || Number.isNaN(L0) || !Number.isFinite(L0) || L0 <= 0) {
      throw new Error(`INVALID_FREE_LENGTH: Free length must be a positive finite number, received ${L0}`);
    }

    const nt = params.totalCoilsCount ?? (type === 'COMPRESSION' ? na + 2 : na);
    const solidHeight = nt * d;

    if (type === 'COMPRESSION' && L0 < solidHeight) {
      throw new Error(`SOLID_HEIGHT_VIOLATION: Free length (${L0}mm) cannot be less than solid height (${solidHeight}mm)`);
    }

    // 2. Analytical Calculations
    const C = D / d;
    const Kw = SpringStressEngine.calculateWahlFactor(C);
    const pitch = L0 / na;
    if (type === 'COMPRESSION' && pitch < d) {
      throw new Error(`SPRING_COIL_INTERFERENCE: Axial pitch (${pitch.toFixed(3)}mm) is less than wire diameter (${d}mm)`);
    }
    const outerDiameter = D + d;
    const innerDiameter = D - d;
    const pitchAngleDeg = (Math.atan(pitch / (Math.PI * D)) * 180) / Math.PI;
    const totalWireLengthMm = Math.PI * D * Math.sqrt(Math.pow(na, 2) + Math.pow(L0 / (Math.PI * D), 2));

    const material = SPRING_MATERIALS[materialGrade] || SPRING_MATERIALS.MUSIC_WIRE_ASTM_A228;
    const G_Mpa = material.shearModulusG_Gpa * 1000;
    const springRate_K = (G_Mpa * Math.pow(d, 4)) / (8 * Math.pow(D, 3) * na); // N/mm

    // 3. Math Generation (Generate mathematical points for the helical curve)
    const points = this.generateMathematicalHelix(D, L0, na, helixHand);
    const sweepPath = this.generateMathematicalHelix(D, L0, na, helixHand, 12);

    // 4. Deterministic B-Rep Signature & Canonical B-Rep Sweep
    // A CYLINDER representation is strictly forbidden per PROMPT-048.
    const geometrySignature = `BREP_HELICAL_SWEEP:Wire(${d.toFixed(3)})_Mean(${D.toFixed(3)})_Pitch(${pitch.toFixed(3)})_Coils(${na})_Hand(${helixHand})`;

    // Deterministic Solid ID (no Date.now or non-reproducible tokens)
    const solidId = `SOLID_SPRING_${featureNode.id || featureNode.featureId || 'FEAT'}_d${d.toFixed(2)}_D${D.toFixed(2)}_na${na.toFixed(1)}_L${L0.toFixed(1)}`;

    // Construct circular wire cross-section profile (radius = d / 2 in mm)
    const profileSegments = 8;
    const wireRadius = d / 2;
    const circleProfileMm: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < profileSegments; i++) {
      const theta = (i / profileSegments) * 2 * Math.PI;
      circleProfileMm.push({
        x: wireRadius * Math.cos(theta),
        y: wireRadius * Math.sin(theta)
      });
    }

    const kernel = BRepKernel.getCanonical();
    const sweptSolid = kernel.sweep(circleProfileMm, sweepPath, {
      idPrefix: solidId,
      inputUnits: 'mm'
    });

    // 5. WP-B: Mandatory Topological Manifoldness & Divergence Volumetric Enforcement
    const validator = new BRepValidator();
    const validation = validator.validate(sweptSolid);
    if (validation.status !== 'VALID' || validation.manifoldStatus !== 'MANIFOLD') {
      const diags = validation.diagnostics.map(diag => `${diag.code}: ${diag.message}`).join('; ');
      throw new Error(
        `SPRING_BREP_MANIFOLD_VIOLATION: Swept helical spring solid failed manifold B-Rep validation (status=${validation.status}, manifold=${validation.manifoldStatus}): ${diags}`
      );
    }

    const counts = validator.getValidatedCounts();
    const volumeM3 = kernel.computeVolume(sweptSolid, { rawDivergence: true });
    if (typeof volumeM3 !== 'number' || !Number.isFinite(volumeM3) || volumeM3 <= 0) {
      throw new Error(
        `SPRING_BREP_VOLUME_VIOLATION: Swept helical spring solid produced non-positive divergence volume (${String(volumeM3)})`
      );
    }

    let discretizedArcLengthMm = 0;
    for (let i = 1; i < sweepPath.length; i++) {
      discretizedArcLengthMm += Math.hypot(
        sweepPath[i].x - sweepPath[i - 1].x,
        sweepPath[i].y - sweepPath[i - 1].y,
        sweepPath[i].z - sweepPath[i - 1].z
      );
    }
    const octAreaMm2 = 0.5 * profileSegments * wireRadius * wireRadius * Math.sin((2 * Math.PI) / profileSegments);
    const theoreticalPolygonalVolM3 = octAreaMm2 * discretizedArcLengthMm * 1e-9;
    const relVolumeError = Math.abs(volumeM3 - theoreticalPolygonalVolM3) / Math.max(theoreticalPolygonalVolM3, 1e-18);
    if (relVolumeError > 0.15) {
      throw new Error(
        `SPRING_BREP_VOLUME_DIVERGENCE: Divergence volume (${volumeM3.toExponential(4)} m^3) deviates ${(relVolumeError * 100).toFixed(2)}% from analytical helical sweep (${theoreticalPolygonalVolM3.toExponential(4)} m^3)`
      );
    }

    const springSolid: SpringBRepSolid = Object.assign(sweptSolid, {
      id: solidId,
      signature: geometrySignature,
      topology: {
        facesCount: counts.facesCount,
        edgesCount: counts.edgesCount,
        verticesCount: counts.verticesCount,
        isWatertight: validation.status === 'VALID' && validation.manifoldStatus === 'MANIFOLD',
        manifoldStatus: validation.manifoldStatus,
        volumeM3
      },
      engineeringProperties: {
        springType: type,
        wireDiameter: d,
        meanDiameter: D,
        outerDiameter,
        innerDiameter,
        springIndex: C,
        activeCoils: na,
        totalCoils: nt,
        freeLength: L0,
        solidHeight,
        pitch,
        pitchAngleDeg,
        totalWireLengthMm,
        springRateNPerMm: springRate_K,
        wahlFactor: Kw,
        materialGrade: material.grade,
        shearModulusG_Gpa: material.shearModulusG_Gpa
      },
      points
    });

    // Assign canonical output geometry
    featureNode.markValid(springSolid, solidId);
  }

  public static generateMathematicalHelix(
    D: number,
    L0: number,
    coils: number,
    direction: string,
    stepsPerCoil: number = 36
  ): { x: number; y: number; z: number }[] {
    const points: { x: number; y: number; z: number }[] = [];
    const R = D / 2;
    const segments = Math.max(Math.round(coils * stepsPerCoil), 18);

    for (let i = 0; i <= segments; i++) {
      const t = (i / segments) * (coils * 2 * Math.PI); // parametric t
      const z = (i / segments) * L0;
      const angle = direction === 'RIGHT_HAND' ? t : -t;

      points.push({
        x: R * Math.cos(angle),
        y: R * Math.sin(angle),
        z
      });
    }

    return points;
  }
}
