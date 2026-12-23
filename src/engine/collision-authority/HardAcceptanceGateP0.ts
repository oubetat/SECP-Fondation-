import { CollisionAuthority } from './CollisionAuthority';
import {
  CanonicalCollisionInput,
  CollisionExactness,
  CollisionProvider,
  CollisionSeverity,
  CollisionStatus
} from './types';
import { LegacyCollisionAdapter } from './LegacyAdapter';
import { CollisionPersistenceEngine } from './persistence/CollisionPersistenceEngine';
import { CollisionTruthThread } from './persistence/CollisionTruthThread';

export interface P0GateCheckResult {
  readonly gateId: string;
  readonly name: string;
  readonly passed: boolean;
  readonly reason: string;
}

export interface P0GateSuiteReport {
  readonly allPassed: boolean;
  readonly passedGates: number;
  readonly totalGates: number;
  readonly checks: P0GateCheckResult[];
}

function makeBaseCamInput(executionId: string): CanonicalCollisionInput {
  return {
    executionId,
    domain: 'CAM_MULTI_AXIS',
    coordinateFrame: 'WCS',
    units: 'MILLIMETERS',
    toleranceProfile: {
      linearToleranceMm: 0.005,
      angularToleranceDeg: 0.5,
      clearanceWarningMarginMm: 2.0,
      safeClearanceMarginMm: 0.5
    },
    cadRevisionId: 'REV_P0_GATE_001',
    toolAssembly: {
      cutterDiameterMm: 10,
      fluteLengthMm: 25,
      stickoutMm: 45,
      shankDiameterMm: 10
    },
    canonicalGeometry: {
      documentId: 'DOC_P0_GATE',
      revisionId: 'REV_P0_GATE_001',
      geometryId: 'GEOM_P0_01',
      geometryRevision: 1,
      snapshotId: 'SNAP_P0_01',
      topologyIdentity: 'TOPO_P0_01',
      geometrySource: 'CAD',
      provenance: 'P0_HARD_ACCEPTANCE_GATE',
      coordinateFrame: 'WCS',
      units: 'MILLIMETERS',
      bounds: { min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 } },
      geometryHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      tessellatedTriangles: [
        { a: { x: 0, y: 0, z: 0 }, b: { x: 10, y: 0, z: 0 }, c: { x: 10, y: 10, z: 0 } }
      ]
    },
    motionSegment: {
      startTcp: { x: 0, y: 0, z: 100 },
      startOrientation: { x: 0, y: 0, z: 1 },
      endTcp: { x: 0, y: 0, z: 100 },
      endOrientation: { x: 0, y: 0, z: 1 },
      motionType: 'RAPID'
    }
  };
}

function makeProvider(
  providerId: string,
  exactnessLevel: CollisionExactness,
  evaluate: CollisionProvider['evaluate']
): CollisionProvider {
  return {
    capabilities: {
      providerId,
      providerName: `Gate Probe ${providerId}`,
      algorithmVersion: '1.0.0',
      exactnessLevel,
      limitations: [],
      supportsStaticCollision: true,
      supportsContinuousCollision: false,
      supportsMeshMesh: true,
      supportsToolStock: true,
      supportsToolFixture: true,
      supportsHolderCollision: true,
      supportsMachineCollision: false,
      supportsBRep: false,
      supportsGouge: true,
      supportsClearance: true
    },
    evaluate
  };
}

export class HardAcceptanceGateP0 {
  public static runAllGates(): P0GateSuiteReport {
    const checks: P0GateCheckResult[] = [];
    const record = (gateId: string, name: string, passed: boolean, reason: string) => {
      checks.push({ gateId, name, passed, reason });
    };

    try {
      // P0-G01: Canonical status taxonomy completeness
      const taxonomyOk =
        CollisionStatus.NO_COLLISION === 'NO_COLLISION' &&
        CollisionStatus.CONTACT === 'CONTACT' &&
        CollisionStatus.PENETRATION === 'PENETRATION' &&
        CollisionStatus.CLEARANCE_VIOLATION === 'CLEARANCE_VIOLATION' &&
        CollisionStatus.GOUGE === 'GOUGE' &&
        CollisionStatus.HOLDER_COLLISION === 'HOLDER_COLLISION' &&
        CollisionStatus.FIXTURE_COLLISION === 'FIXTURE_COLLISION' &&
        CollisionStatus.MACHINE_COLLISION === 'MACHINE_COLLISION' &&
        CollisionStatus.STOCK_COLLISION === 'STOCK_COLLISION' &&
        CollisionStatus.INTERFERENCE === 'INTERFERENCE' &&
        CollisionStatus.ANALYSIS_FAILED === 'ANALYSIS_FAILED' &&
        CollisionStatus.INVALID_GEOMETRY === 'INVALID_GEOMETRY' &&
        CollisionStatus.UNKNOWN === 'UNKNOWN';
      record('P0-G01', 'Canonical status taxonomy', taxonomyOk, taxonomyOk ? 'All 13 canonical statuses present.' : 'Missing status constants.');

      // P0-G02: Missing toolAssembly in CAM domain fails closed
      CollisionAuthority.clearProviders();
      CollisionAuthority.ensureDefaultProviders();
      CollisionAuthority.registerProvider(
        makeProvider('P0_OK_PROBE', CollisionExactness.EXACT, () => ({
          status: CollisionStatus.NO_COLLISION,
          minClearanceMm: 5.0,
          maxPenetrationDepthMm: 0
        }))
      );
      const invalidCamInput = {
        ...makeBaseCamInput('P0_G02'),
        toolAssembly: undefined
      } as unknown as CanonicalCollisionInput;
      const g02 = CollisionAuthority.evaluateSync(invalidCamInput, 'P0_OK_PROBE');
      const g02Ok = g02.status === CollisionStatus.ANALYSIS_FAILED && g02.severity === CollisionSeverity.FATAL_FAILURE && g02.provenSafe === false;
      record('P0-G02', 'Required CAM toolAssembly validation', g02Ok, g02Ok ? 'Missing toolAssembly failed closed.' : `Unexpected status=${g02.status}`);

      // P0-G03: Coordinate frame mismatch fail-closed
      const mismatchInput = {
        ...makeBaseCamInput('P0_G03'),
        coordinateFrame: 'MCS'
      } as unknown as CanonicalCollisionInput;
      const g03 = CollisionAuthority.evaluateSync(mismatchInput, 'P0_OK_PROBE');
      const g03Ok = g03.status === CollisionStatus.ANALYSIS_FAILED && g03.provenSafe === false;
      record('P0-G03', 'Coordinate frame mismatch guard', g03Ok, g03Ok ? 'Frame mismatch failed closed.' : `Unexpected status=${g03.status}`);

      // P0-G04: Unregistered provider fail-closed
      const g04 = CollisionAuthority.evaluateSync(makeBaseCamInput('P0_G04'), 'NON_EXISTENT_PROVIDER_XYZ');
      const g04Ok = g04.status === CollisionStatus.ANALYSIS_FAILED && g04.provenSafe === false;
      record('P0-G04', 'Missing provider fail-closed', g04Ok, g04Ok ? 'Missing provider rejected fail-closed.' : `Unexpected status=${g04.status}`);

      // P0-G05: Default ExactNarrowPhaseProvider resolution & valid run
      CollisionAuthority.ensureDefaultProviders();
      const g05 = CollisionAuthority.evaluateSync(makeBaseCamInput('P0_G05'), 'EXACT_NARROW_PHASE_PROVIDER_P1');
      const g05Ok = g05.status === CollisionStatus.NO_COLLISION && g05.provenSafe === true;
      record('P0-G05', 'Default exact narrow-phase provider', g05Ok, g05Ok ? 'Default EXACT_NARROW_PHASE_PROVIDER_P1 evaluated safely.' : `Unexpected status=${g05.status}, diag=${g05.diagnostics.join('|')}`);

      // P0-G06: Throwing kernel provider trapped to ANALYSIS_FAILED
      CollisionAuthority.registerProvider(
        makeProvider('P0_THROW_PROBE', CollisionExactness.EXACT, () => {
          throw new Error('Injected kernel fault');
        })
      );
      const g06 = CollisionAuthority.evaluateSync(makeBaseCamInput('P0_G06'), 'P0_THROW_PROBE');
      const g06Ok = g06.status === CollisionStatus.ANALYSIS_FAILED && g06.provenSafe === false && g06.failureState.isFailed === true;
      record('P0-G06', 'Kernel exception containment', g06Ok, g06Ok ? 'Thrown provider error trapped fail-closed.' : `Unexpected status=${g06.status}`);

      // P0-G07: Legacy collision adapter parity
      const legacyAdapter = new LegacyCollisionAdapter(
        'P0_LEGACY_ADAPTER_PROBE',
        'P0 Legacy Collision Adapter',
        '1.0.0',
        CollisionExactness.APPROXIMATE,
        ['Broad-phase legacy penetration wrapper'],
        { supportsStaticCollision: true, supportsMeshMesh: true },
        () => ({ hasCollision: true, penetrationDepthMm: 0.75 })
      );
      CollisionAuthority.registerProvider(legacyAdapter);
      const legacy = CollisionAuthority.evaluateSync(makeBaseCamInput('P0_G07'), 'P0_LEGACY_ADAPTER_PROBE');
      const g07Ok = legacy.status === CollisionStatus.PENETRATION && legacy.provenSafe === false && legacy.metrics.maxPenetrationDepthMm === 0.75;
      record('P0-G07', 'Legacy adapter canonical translation', g07Ok, g07Ok ? 'Legacy adapter translated collision accurately.' : `Unexpected legacy status=${legacy.status}`);

      // P0-G08: Deep freeze immutability contract
      const g08 = CollisionAuthority.evaluateSync(makeBaseCamInput('P0_G08'), 'P0_OK_PROBE');
      let mutationBlocked = Object.isFrozen(g08);
      try {
        (g08 as unknown as Record<string, unknown>).provenSafe = false;
      } catch {
        mutationBlocked = true;
      }
      const g08Ok = mutationBlocked && g08.provenSafe === true;
      record('P0-G08', 'Result deep immutability contract', g08Ok, g08Ok ? 'CanonicalCollisionResult is deeply frozen and immutable.' : 'Result mutation was not blocked.');

      // P0-G09: Deterministic contact sorting
      CollisionAuthority.registerProvider(
        makeProvider('P0_MULTI_PROBE', CollisionExactness.EXACT, () => ({
          status: CollisionStatus.PENETRATION,
          maxPenetrationDepthMm: 2.0,
          contacts: [
            { position: { x: 1, y: 2, z: 3 }, normal: { x: 0, y: 0, z: 1 }, penetrationDepth: 1.0, entityIdA: 'FACE_Z', entityIdB: 'TOOL_B' },
            { position: { x: 4, y: 5, z: 6 }, normal: { x: 0, y: 1, z: 0 }, penetrationDepth: 2.0, entityIdA: 'FACE_A', entityIdB: 'TOOL_B' },
            { position: { x: 7, y: 8, z: 9 }, normal: { x: 1, y: 0, z: 0 }, penetrationDepth: 0.5, entityIdA: 'FACE_A', entityIdB: 'TOOL_A' }
          ]
        }))
      );
      const g09 = CollisionAuthority.evaluateSync(makeBaseCamInput('P0_G09'), 'P0_MULTI_PROBE');
      const g09Ok =
        g09.contactManifold.length === 3 &&
        g09.contactManifold[0].entityIdA === 'FACE_A' &&
        g09.contactManifold[0].entityIdB === 'TOOL_A' &&
        g09.contactManifold[1].entityIdB === 'TOOL_B' &&
        g09.contactManifold[2].entityIdA === 'FACE_Z';
      record('P0-G09', 'Deterministic contact manifold ordering', g09Ok, g09Ok ? 'Contacts sorted deterministically.' : 'Contact manifold order mismatch.');

      // P0-G10: Positive penetration overrides claimed NO_COLLISION
      CollisionAuthority.registerProvider(
        makeProvider('P0_LIAR_PROBE', CollisionExactness.EXACT, () => ({
          status: CollisionStatus.NO_COLLISION,
          maxPenetrationDepthMm: 1.25
        }))
      );
      const g10 = CollisionAuthority.evaluateSync(makeBaseCamInput('P0_G10'), 'P0_LIAR_PROBE');
      const g10Ok = g10.status === CollisionStatus.PENETRATION && g10.severity === CollisionSeverity.CRITICAL_COLLISION && g10.provenSafe === false;
      record('P0-G10', 'Inconsistent metric fail-closed override', g10Ok, g10Ok ? 'Positive penetration forced PENETRATION.' : `Claimed status=${g10.status}`);

      // P0-G11: Negative toleranceProfile fails closed
      const badTolInput: CanonicalCollisionInput = {
        ...makeBaseCamInput('P0_G11'),
        toleranceProfile: { linearToleranceMm: -0.01, angularToleranceDeg: 0.5, clearanceWarningMarginMm: 2.0, safeClearanceMarginMm: 0.5 }
      };
      const g11 = CollisionAuthority.evaluateSync(badTolInput, 'P0_OK_PROBE');
      const g11Ok = g11.status === CollisionStatus.ANALYSIS_FAILED && g11.provenSafe === false;
      record('P0-G11', 'Negative toleranceProfile rejection', g11Ok, g11Ok ? 'Negative tolerance rejected fail-closed.' : `Unexpected status=${g11.status}`);

      // P0-G12: Below-margin clearance forces CLEARANCE_VIOLATION
      CollisionAuthority.registerProvider(
        makeProvider('P0_CLR_PROBE', CollisionExactness.EXACT, () => ({
          status: CollisionStatus.NO_COLLISION,
          minClearanceMm: 0.1,
          maxPenetrationDepthMm: 0
        }))
      );
      const g12 = CollisionAuthority.evaluateSync(makeBaseCamInput('P0_G12'), 'P0_CLR_PROBE');
      const g12Ok = g12.status === CollisionStatus.CLEARANCE_VIOLATION && g12.severity === CollisionSeverity.CLEARANCE_WARNING && g12.provenSafe === false;
      record('P0-G12', 'Safe clearance margin violation enforcement', g12Ok, g12Ok ? 'Sub-margin clearance forced CLEARANCE_VIOLATION.' : `Unexpected status=${g12.status}`);

      // P0-G13: Asynchronous promise guard in evaluateSync
      const asyncProbe = makeProvider('P0_ASYNC_PROBE', CollisionExactness.EXACT, async () => ({
        status: CollisionStatus.NO_COLLISION,
        minClearanceMm: 5
      }));
      CollisionAuthority.registerProvider(asyncProbe);
      const g13 = CollisionAuthority.evaluateSync(makeBaseCamInput('P0_G13'), 'P0_ASYNC_PROBE');
      const g13Ok = g13.status === CollisionStatus.ANALYSIS_FAILED && g13.provenSafe === false;
      record('P0-G13', 'evaluateSync rejects async provider promises', g13Ok, g13Ok ? 'Async promise trapped fail-closed in evaluateSync.' : `Unexpected status=${g13.status}`);

      // P0-G14: Canonical truth-thread result hashing determinism + persistence engine binding
      const g14Second = CollisionAuthority.evaluateSync(makeBaseCamInput('P0_G08'), 'P0_OK_PROBE');
      const h1 = CollisionTruthThread.computeCanonicalEngineeringResultHash(g08);
      const h2 = CollisionTruthThread.computeCanonicalEngineeringResultHash(g14Second);
      const snapHash1 = CollisionTruthThread.computeResultHash(g08);
      const snapHash2 = CollisionTruthThread.computeResultHash(g08);
      const g14Ok =
        h1.length === 64 &&
        h1 === h2 &&
        snapHash1.length === 64 &&
        snapHash1 === snapHash2 &&
        typeof CollisionPersistenceEngine.reload === 'function';
      record('P0-G14', 'Deterministic canonical result hashing', g14Ok, g14Ok ? 'Canonical SHA-256 result hashing is deterministic.' : 'Result hash mismatch or missing persistence binding.');
    } finally {
      CollisionAuthority.clearProviders();
      CollisionAuthority.ensureDefaultProviders();
    }

    const passedGates = checks.filter(c => c.passed).length;
    return {
      allPassed: passedGates === checks.length,
      passedGates,
      totalGates: checks.length,
      checks
    };
  }
}
