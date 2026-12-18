import { createHash } from 'crypto';
import * as THREE from 'three';
import { EngineeringDocument } from '../cad-kernel/document/CADDocument';
import { Professional3DViewportEngine } from './Professional3DViewportEngine276';
import { LODManager } from './LODManager276';
import { EngineeringSceneGraph } from './EngineeringSceneGraph276';
import { EngineeringContourMapper } from './EngineeringContourMapper276';
import { TopologyPickingEngine } from './TopologyPickingEngine';

export interface GateReport276 {
  id: string;
  verdict: 'PASS' | 'FAIL';
  checks: Array<{
    id: number;
    name: string;
    details: string;
    passed: boolean;
  }>;
  title: string;
  patch: string;
  status: 'PASSED' | 'FAILED';
  scorePercentage: number;
  testResults: Array<{
    id: number;
    name: string;
    details: string;
    passed: boolean;
  }>;
  digitalCertificateSHA256: string;
}

export class HardAcceptanceGate276 {
  public validate(): GateReport276 {
    return HardAcceptanceGate276.runGate();
  }

  public static runGate(): GateReport276 {
    const engine = new Professional3DViewportEngine();
    const results: GateReport276['testResults'] = [];

    // 1. Tessellation Cache Integrity — fail-closed if EngineeringTessellationEngine has no methods/buffers
    let tessPassed = false;
    let tessDetails = '';
    try {
      const tessEngine = engine.getTessellationEngine();
      const protoMethods = Object.getOwnPropertyNames(Object.getPrototypeOf(tessEngine)).filter(
        (name) => name !== 'constructor'
      );
      const ownProps = Object.keys(tessEngine);
      tessPassed = protoMethods.length > 0 && ownProps.length > 0;
      tessDetails = tessPassed
        ? `Tessellation engine active with ${protoMethods.length} methods and ${ownProps.length} cache fields.`
        : `NOT_IMPLEMENTED: EngineeringTessellationEngine276 exposes 0 methods (${protoMethods.length}) and 0 cache fields (${ownProps.length}); vertex buffer generation absent.`;
    } catch (err) {
      tessPassed = false;
      tessDetails = `Tessellation probe threw: ${err instanceof Error ? err.message : String(err)}`;
    }
    results.push({ id: 1, name: 'Tessellation Cache Integrity', details: tessDetails, passed: tessPassed });

    // 2. Multi-LOD Transition Smoothness — exercise real LODManager thresholds & recursive scene traversal
    let lodPassed = false;
    let lodDetails = '';
    try {
      const lodManager = new LODManager();
      const sceneGraph = new EngineeringSceneGraph();
      const roots = sceneGraph.getRoots();
      const sampleNode = roots[0];

      const lodHigh = lodManager.evaluateLOD(sampleNode, [0, 0, 100]);
      const lodMed = lodManager.evaluateLOD(sampleNode, [0, 0, 500]);
      const lodLow = lodManager.evaluateLOD(sampleNode, [0, 0, 1200]);
      const lodBox = lodManager.evaluateLOD(sampleNode, [0, 0, 2500]);

      lodManager.updateSceneLOD(roots, [0, 0, 1200]);
      const childFace = sceneGraph.findNodeByEntityId('FACE-F182');
      const childUpdated = childFace?.lodLevel === 'LOW';

      lodPassed =
        lodHigh === 'HIGH' &&
        lodMed === 'MEDIUM' &&
        lodLow === 'LOW' &&
        lodBox === 'BOUNDING_BOX' &&
        childUpdated;
      lodDetails = lodPassed
        ? `Verified LOD thresholds (${lodHigh}->${lodMed}->${lodLow}->${lodBox}) and recursive child traversal.`
        : `LOD mismatch: got [${lodHigh}, ${lodMed}, ${lodLow}, ${lodBox}], childUpdated=${String(childUpdated)}.`;
    } catch (err) {
      lodPassed = false;
      lodDetails = `LOD probe threw: ${err instanceof Error ? err.message : String(err)}`;
    }
    results.push({ id: 2, name: 'Multi-LOD Transition Smoothness', details: lodDetails, passed: lodPassed });

    // 3. Raycast Picking Precision — real THREE.Raycaster + TopologyPickingEngine + selection priority
    let pickPassed = false;
    let pickDetails = '';
    try {
      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
      camera.position.set(0, 0, 10);
      camera.lookAt(0, 0, 0);
      camera.updateMatrixWorld(true);

      const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial());
      box.userData = {
        persistentId: 'FEAT-BLOCK:FACE-TOP',
        entityType: 'FACE',
        bodyId: 'BODY-B001',
      };
      scene.add(box);
      scene.updateMatrixWorld(true);

      const doc: EngineeringDocument = {
        documentId: 'DOC-GATE-276',
        revision: 'REV-276.1',
        topologyMap: {
          faceMap: {
            'FEAT-BLOCK:FACE-TOP': {
              topologyId: 'FEAT-BLOCK:FACE-TOP',
              type: 'FACE',
              predecessorTopologyIds: [],
            },
          },
        },
        derived: {},
        evidence: [],
      };

      const picker = new TopologyPickingEngine();
      const hit = picker.pick({ x: 0, y: 0 }, { camera, scene, document: doc }, 'FACE');
      const miss = picker.pick({ x: 0.98, y: 0.98 }, { camera, scene, document: doc }, 'FACE');

      const priorityPick = engine.getSceneGraph().resolveSelectionPriority([
        { entityId: 'PART-P001', entityType: 'PART' },
        { entityId: 'FACE-F182', entityType: 'FACE' },
        { entityId: 'VTX-001', entityType: 'VERTEX' },
      ]);

      pickPassed =
        hit !== null &&
        hit.topologyId === 'FEAT-BLOCK:FACE-TOP' &&
        hit.canonicalReference.targetFeatureId === 'FEAT-BLOCK' &&
        miss === null &&
        priorityPick?.entityType === 'VERTEX';
      pickDetails = pickPassed
        ? `Raycast resolved ${hit?.topologyId} at dist=${hit?.hitDistance.toFixed(2)}, miss=null, priority=${priorityPick?.entityType}.`
        : `Raycast probe failed: hit=${hit?.topologyId ?? 'null'}, miss=${miss ? 'hit' : 'null'}, priority=${priorityPick?.entityType ?? 'null'}.`;
    } catch (err) {
      pickPassed = false;
      pickDetails = `Raycast probe threw: ${err instanceof Error ? err.message : String(err)}`;
    }
    results.push({ id: 3, name: 'Raycast Picking Precision', details: pickDetails, passed: pickPassed });

    // 4. Display Mode Shaders & Contour Mapping — exercise real display modes, contour color ramps & stale overlay tracking
    let displayPassed = false;
    let displayDetails = '';
    try {
      engine.setDisplayMode('WIREFRAME');
      const modeAfterWireframe = engine.getDisplayMode();
      engine.setDisplayMode('CAE_ANALYSIS');
      engine.setSimulationOverlay('VON_MISES_STRESS');
      const overlay = engine.getSimulationOverlay();
      const bins = EngineeringContourMapper.generateLegendBins(overlay.contourScale);
      const minColor = EngineeringContourMapper.mapValueToColorHex(0, 0, 100, 'JET');
      const maxColor = EngineeringContourMapper.mapValueToColorHex(100, 0, 100, 'JET');
      const noDataColor = EngineeringContourMapper.mapValueToColorHex(Number.NaN, 0, 100, 'RAINBOW');

      engine.setModelRevision('REV-276.2');
      const staleState = engine.getViewportState().isStaleView;

      displayPassed =
        modeAfterWireframe === 'WIREFRAME' &&
        engine.getDisplayMode() === 'CAE_ANALYSIS' &&
        bins.length === 6 &&
        minColor !== maxColor &&
        noDataColor === '#64748b' &&
        staleState === true;
      displayDetails = displayPassed
        ? `Display modes & CAE contour mapping verified (bins=${bins.length}, min=${minColor}, max=${maxColor}, stale=${staleState}).`
        : `Display/contour verification failed: mode=${modeAfterWireframe}, bins=${bins.length}, stale=${String(staleState)}.`;
    } catch (err) {
      displayPassed = false;
      displayDetails = `Display/contour probe threw: ${err instanceof Error ? err.message : String(err)}`;
    }
    results.push({ id: 4, name: 'Display Mode Shaders', details: displayDetails, passed: displayPassed });

    // 5. Camera Frame Occlusion — fail-closed if EngineeringCamera276 ignores preset mutations & lacks Z-buffer occlusion
    let camPassed = false;
    let camDetails = '';
    try {
      const cam = engine.getCamera();
      cam.setPreset('TOP');
      const stateAfterTop = cam.getState();
      const presetHonored = stateAfterTop?.preset === 'TOP';
      const hasOcclusion =
        'checkOcclusion' in cam && typeof Reflect.get(cam, 'checkOcclusion') === 'function';

      camPassed = presetHonored && hasOcclusion;
      camDetails = camPassed
        ? `Camera preset updated to ${stateAfterTop.preset} with Z-buffer occlusion active.`
        : `NOT_IMPLEMENTED: EngineeringCamera276.setPreset('TOP') ignored (state.preset='${String(stateAfterTop?.preset)}') and Z-buffer occlusion is unimplemented.`;
    } catch (err) {
      camPassed = false;
      camDetails = `Camera probe threw: ${err instanceof Error ? err.message : String(err)}`;
    }
    results.push({ id: 5, name: 'Camera Frame Occlusion', details: camDetails, passed: camPassed });

    const passedCount = results.filter((r) => r.passed).length;
    const scorePercentage = Math.round((passedCount / results.length) * 100);
    const status: 'PASSED' | 'FAILED' = scorePercentage >= 100 ? 'PASSED' : 'FAILED';
    const verdict: 'PASS' | 'FAIL' = status === 'PASSED' ? 'PASS' : 'FAIL';

    const payload = JSON.stringify({
      patch: 'PATCH-276',
      status,
      scorePercentage,
      results: results.map((r) => ({ id: r.id, passed: r.passed, details: r.details })),
    });
    const digitalCertificateSHA256 = createHash('sha256').update(payload, 'utf8').digest('hex');
    const id = `GATE-276-${digitalCertificateSHA256.substring(0, 8)}`;

    return {
      id,
      verdict,
      checks: results,
      title: 'Viewport Rendering & Visualization Security Gate',
      patch: 'PATCH-276',
      status,
      scorePercentage,
      testResults: results,
      digitalCertificateSHA256,
    };
  }
}
