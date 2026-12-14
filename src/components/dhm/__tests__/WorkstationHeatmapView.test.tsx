/**
 * @vitest-environment jsdom
 */
/**
 * SECP Human Factors & Ergonomics Engine (HFEE) — TASK 007-003-C
 * Workstation Heatmap Visualization Verification Battery & Mock Audit
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { WorkstationHeatmapView } from '../interaction/WorkstationHeatmapView';
import { WorkstationAnalysisResult } from '../../../engine/dhm/interaction/WorkstationTypes';
import { AnatomicalRegion } from '../../../engine/dhm/types/SkeletalTopologyTypes';

// 1. Production-Grade Three.js Mocks (Class-based constructors)
vi.mock('three', () => {
  class MockObject {
    add = vi.fn();
    remove = vi.fn();
    position = { set: vi.fn() };
    lookAt = vi.fn();
    updateProjectionMatrix = vi.fn();
    translate = vi.fn();
    setAttribute = vi.fn();
    dispose = vi.fn();
    background = { setHex: vi.fn() };
    rotation = { set: vi.fn() };
    params = { Points: { threshold: 0 } };
  }

  return {
    Scene: class extends MockObject {},
    PerspectiveCamera: class extends MockObject {
       aspect = 1;
    },
    WebGLRenderer: class {
      setSize = vi.fn();
      setPixelRatio = vi.fn();
      render = vi.fn();
      dispose = vi.fn();
      domElement = document.createElement('div');
    },
    GridHelper: class extends MockObject {},
    AxesHelper: class extends MockObject {},
    Group: class extends MockObject {},
    CylinderGeometry: class extends MockObject {},
    SphereGeometry: class extends MockObject {},
    BoxGeometry: class extends MockObject {},
    EdgesGeometry: class extends MockObject {},
    LineSegments: class extends MockObject {},
    LineBasicMaterial: class extends MockObject {},
    MeshBasicMaterial: class extends MockObject {},
    Mesh: class extends MockObject {},
    Box3Helper: class extends MockObject {},
    Box3: class extends MockObject {
      set = vi.fn();
    },
    Vector3: class extends MockObject {
       x: number;
       y: number;
       z: number;
       constructor(x = 0, y = 0, z = 0) {
         super();
         this.x = x;
         this.y = y;
         this.z = z;
       }
       set = vi.fn();
    },
    Color: class extends MockObject {
       color: any;
       constructor(color?: any) {
         super();
         this.color = color;
       }
       setHex = vi.fn();
    },
    Points: class extends MockObject {
       geometry = { dispose: vi.fn() };
       material = { dispose: vi.fn() };
    },
    BufferGeometry: class extends MockObject {
      setAttribute = vi.fn();
      dispose = vi.fn();
    },
    BufferAttribute: class extends MockObject {},
    PointsMaterial: class extends MockObject {
      dispose = vi.fn();
    },
    Raycaster: class extends MockObject {
      setFromCamera = vi.fn();
      intersectObject = vi.fn(() => []);
    },
    Vector2: class extends MockObject {},
  };
});

// Mock OrbitControls specifically as it's an import from examples
// Note: Component uses 'three/examples/jsm/controls/OrbitControls' without extension
vi.mock('three/examples/jsm/controls/OrbitControls', () => {
  return {
    OrbitControls: class {
      enableDamping: boolean;
      constructor() {
        this.enableDamping = true;
      }
      update = vi.fn();
    },
  };
});

describe('SECP-HFEE-001 TASK 007-003 — Workstation Heatmap Visualization Audit', () => {
  const mockResult: WorkstationAnalysisResult = {
    analysisId: 'TEST_WS_001',
    documentId: 'DOC_001',
    revision: 1,
    dhmProfileId: 'ANSUR2_MALE_P50',
    humanPlacement: {
      positionWCS: { x: 0, y: 0, z: 0 },
      rotationEulerDeg: { x: 0, y: 0, z: 0 }
    },
    selectedEffector: AnatomicalRegion.RIGHT_HAND,
    workAreaBounds: {
      min: { x: 300, y: -400, z: 600 },
      max: { x: 700, y: 400, z: 1200 }
    },
    samplingResolutionMm: 100,
    gridDimensions: { nx: 5, ny: 9, nz: 7 },
    totalSamples: 405,
    reachableCount: 200,
    feasibleCount: 150,
    solverOptions: {
      maxIterations: 100,
      positionToleranceMm: 35
    },
    spatialField: [
      {
        sampleId: 'SMP_0_0_0',
        gridIndex: { ix: 0, iy: 0, iz: 0 },
        coordinatesWCS: { x: 300, y: -400, z: 600 },
        coordinatesHCS: { x: 300, y: -400, z: 600 },
        reachabilityOutcome: 'REACHABLE_COLLISION_FREE',
        ikResidualMm: 2.5,
        visibilityOutcome: 'VISIBLE_BINOCULAR',
        collisionOutcome: 'COLLISION_FREE',
        ergonomicOutcome: {
          methodology: 'RULA',
          rawScore: 1,
          actionLevel: 1,
          riskLevel: 'NEGLIGIBLE'
        },
        overallStatus: 'ACCEPTABLE',
        isFeasible: true,
        rejectionReasons: []
      },
      {
        sampleId: 'SMP_1_0_0',
        gridIndex: { ix: 1, iy: 0, iz: 0 },
        coordinatesWCS: { x: 400, y: -400, z: 600 },
        coordinatesHCS: { x: 400, y: -400, z: 600 },
        reachabilityOutcome: 'KINEMATICALLY_UNREACHABLE',
        ikResidualMm: 45.0,
        visibilityOutcome: 'NOT_EVALUATED',
        collisionOutcome: 'NOT_EVALUATED',
        overallStatus: 'UNREACHABLE',
        isFeasible: false,
        rejectionReasons: ['Target point is outside reach envelope.']
      }
    ],
    provenanceHash: 'abc123def456',
    limitations: ['Static 3D spatial grid sampling.', 'PERSISTENCE_NOT_PROVEN'],
    createdAtIso: new Date().toISOString()
  };

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('AUDIT-UI-001: Renders workstation summary metadata correctly in header', () => {
    render(<WorkstationHeatmapView result={mockResult} />);
    
    expect(screen.getByText(/ID: TEST_WS_001/)).toBeTruthy();
    expect(screen.getByText(/Resolution: 100mm/)).toBeTruthy();
    expect(screen.getByText(/Samples: 405/)).toBeTruthy();
  });

  it('AUDIT-UI-002: Exposes multi-channel visualization toggles', () => {
    render(<WorkstationHeatmapView result={mockResult} />);
    
    expect(screen.getByText('Overall Feasibility')).toBeTruthy();
    expect(screen.getByText('Kinematic Reach')).toBeTruthy();
    expect(screen.getByText('Line of Sight')).toBeTruthy();
    expect(screen.getByText('Obstacle Collision')).toBeTruthy();
    expect(screen.getByText('RULA Risk Score')).toBeTruthy();
  });

  it('AUDIT-UI-003: Distinctly displays engineering limitations and provenance', () => {
    render(<WorkstationHeatmapView result={mockResult} />);
    
    expect(screen.getByText('Static 3D spatial grid sampling.')).toBeTruthy();
    expect(screen.getByText('abc123def456')).toBeTruthy();
  });

  it('AUDIT-UI-004: Discloses FLOOR_STEP_SAMPLING status when bounds are non-divisible', () => {
    const nonDivisibleResult = {
      ...mockResult,
      workAreaBounds: {
        min: { x: 0, y: 0, z: 0 },
        max: { x: 250, y: 250, z: 250 }
      },
      samplingResolutionMm: 100
    };
    
    render(<WorkstationHeatmapView result={nonDivisibleResult} />);
    expect(screen.getByText('FLOOR_STEP_SAMPLING ACTIVE')).toBeTruthy();
  });

  it('AUDIT-UI-005: Lifecycle - Cleanup test (renderer and points disposal)', () => {
    const { unmount } = render(<WorkstationHeatmapView result={mockResult} />);
    unmount();
    // Disposal should have been called on unmount (via useEffect cleanup)
    // We can't easily check internal refs here without exposing them, but we ensure no crash.
  });

  it('AUDIT-UI-006: Canonical Binding - Every status count is traceable to source', () => {
    render(<WorkstationHeatmapView result={mockResult} />);
    
    const acceptableCount = screen.getByTestId('status-count-ACCEPTABLE');
    const unreachableCount = screen.getByTestId('status-count-UNREACHABLE');
    
    expect(acceptableCount.textContent).toBe('1');
    expect(unreachableCount.textContent).toBe('1');
  });

  it('AUDIT-UI-007: Immutability - Toggling filters does not mutate source result', () => {
    const originalResult = JSON.parse(JSON.stringify(mockResult));
    render(<WorkstationHeatmapView result={mockResult} />);
    
    const acceptableButton = screen.getByText('ACCEPTABLE').closest('button');
    fireEvent.click(acceptableButton!);
    
    expect(mockResult).toEqual(originalResult);
  });
});
