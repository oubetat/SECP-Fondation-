/**
 * SECP Human Factors & Ergonomics Engine (HFEE) — TASK 007-003
 * Workstation Heatmap Visualization & Interaction Layer
 * 
 * Visualizes 3D spatial analysis from WorkstationAnalysisEngine.
 * Implements evidence-driven interaction, coordinate transforms, 
 * and multi-channel filtering.
 */

import React, { useState, useMemo, useRef, useEffect } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { 
  Box, 
  Info, 
  Filter, 
  Eye, 
  Accessibility, 
  ShieldAlert, 
  ShieldCheck,
  Activity, 
  Maximize2, 
  User, 
  Hash, 
  CheckCircle2, 
  AlertTriangle, 
  XCircle, 
  Clock, 
  Crosshair,
  Search,
  Settings
} from 'lucide-react';
import { 
  WorkstationAnalysisResult, 
  SpatialSampleResult, 
  SpatialSampleOverallStatus,
  convertSecpToThree
} from '../../../engine/dhm/interaction/WorkstationTypes';

interface WorkstationHeatmapViewProps {
  result: WorkstationAnalysisResult;
  onSampleSelect?: (sample: SpatialSampleResult | null) => void;
  className?: string;
}

type VisualizationChannel = 'OVERALL' | 'REACHABILITY' | 'VISIBILITY' | 'COLLISION' | 'ERGONOMICS';

const STATUS_COLORS: Record<SpatialSampleOverallStatus, number> = {
  'ACCEPTABLE': 0x10b981, // Emerald 500
  'ERGONOMIC_LIMIT_EXCEEDED': 0xf59e0b, // Amber 500
  'UNREACHABLE': 0x64748b, // Slate 500
  'OCCLUDED': 0x6366f1, // Indigo 500
  'COLLISION': 0xef4444, // Red 500
  'IK_UNSOLVED': 0xec4899, // Pink 500
  'INSUFFICIENT_DATA': 0x94a3b8, // Gray 400
  'NOT_EVALUATED': 0x475569, // Slate 600
  'SUBSYSTEM_FAILURE': 0x991b1b, // Red 800
};

const CHANNEL_LABELS: Record<VisualizationChannel, string> = {
  'OVERALL': 'Overall Feasibility',
  'REACHABILITY': 'Kinematic Reach',
  'VISIBILITY': 'Line of Sight',
  'COLLISION': 'Obstacle Collision',
  'ERGONOMICS': 'RULA Risk Score'
};

export const WorkstationHeatmapView: React.FC<WorkstationHeatmapViewProps> = ({ 
  result, 
  onSampleSelect,
  className = "" 
}) => {
  const mountRef = useRef<HTMLDivElement>(null);
  const [activeChannel, setActiveChannel] = useState<VisualizationChannel>('OVERALL');
  const [selectedSample, setSelectedSample] = useState<SpatialSampleResult | null>(null);
  const [visibleStatuses, setStatusFilter] = useState<Set<SpatialSampleOverallStatus>>(new Set([
    'ACCEPTABLE', 'ERGONOMIC_LIMIT_EXCEEDED', 'UNREACHABLE', 'OCCLUDED', 'COLLISION', 'IK_UNSOLVED'
  ]));
  const [pointSize, setPointSize] = useState(5.0);
  const [showBounds, setShowBounds] = useState(true);

  // Scene Refs
  const sceneRef = useRef<THREE.Scene | null>(null);
  const pointsRef = useRef<THREE.Points | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);

  // 1. Filtered Samples
  const filteredSamples = useMemo(() => {
    return result.spatialField.filter(s => visibleStatuses.has(s.overallStatus));
  }, [result.spatialField, visibleStatuses]);

  // 2. Initialize Three.js
  useEffect(() => {
    if (!mountRef.current) return;

    const width = mountRef.current.clientWidth;
    const height = mountRef.current.clientHeight;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0f172a); // Slate 950
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(45, width / height, 1, 10000);
    camera.position.set(1500, 1000, 1500);
    cameraRef.current = camera;

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(width, height);
    renderer.setPixelRatio(window.devicePixelRatio);
    mountRef.current.appendChild(renderer.domElement);
    rendererRef.current = renderer;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controlsRef.current = controls;

    // Helpers
    const gridHelper = new THREE.GridHelper(2000, 20, 0x334155, 0x1e293b);
    scene.add(gridHelper);

    const axesHelper = new THREE.AxesHelper(500);
    scene.add(axesHelper);

    // Human Marker (simplified)
    const humanGroup = new THREE.Group();
    const hp = result.humanPlacement.positionWCS;
    humanGroup.position.set(hp.x, hp.z, -hp.y); // Transform WCS (X,Y,Z) to Three (X,Z,-Y) for Z-up
    
    const humanGeom = new THREE.CylinderGeometry(50, 50, 1800, 8);
    humanGeom.translate(0, 900, 0);
    const humanMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.3, wireframe: true });
    const humanMesh = new THREE.Mesh(humanGeom, humanMat);
    humanGroup.add(humanMesh);

    const headGeom = new THREE.SphereGeometry(120, 16, 16);
    headGeom.translate(0, 1700, 0);
    const headMesh = new THREE.Mesh(headGeom, humanMat);
    humanGroup.add(headMesh);
    
    scene.add(humanGroup);

    // Bounds Box
    const bounds = result.workAreaBounds;
    const boxWidth = bounds.max.x - bounds.min.x;
    const boxHeight = bounds.max.y - bounds.min.y;
    const boxDepth = bounds.max.z - bounds.min.z;
    
    const boundsGeom = new THREE.BoxGeometry(boxWidth, boxHeight, boxDepth);
    const boundsEdges = new THREE.EdgesGeometry(boundsGeom);
    const boundsLine = new THREE.LineSegments(boundsEdges, new THREE.LineBasicMaterial({ color: 0x475569 }));
    boundsLine.position.set(
      (bounds.min.x + bounds.max.x) / 2,
      (bounds.min.z + bounds.max.z) / 2, // Three Z is WCS Y
      -(bounds.min.y + bounds.max.y) / 2  // Three Y is WCS Z
    );
    // Correcting axis mapping for Three.js (Y-up) from SECP (Z-up)
    // SECP X -> Three X
    // SECP Y -> Three -Z
    // SECP Z -> Three Y
    boundsLine.position.set(
      (bounds.min.x + bounds.max.x) / 2,
      (bounds.min.z + bounds.max.z) / 2,
      -(bounds.min.y + bounds.max.y) / 2
    );
    // Actually let's use a simpler mapping for now if it's confusing.
    // Let's stick to X=X, Y=Z, Z=-Y as above.
    
    // Bounds visualization
    const boxHelper = new THREE.Box3Helper(
      new THREE.Box3(
        new THREE.Vector3(bounds.min.x, bounds.min.z, -bounds.max.y),
        new THREE.Vector3(bounds.max.x, bounds.max.z, -bounds.min.y)
      ),
      new THREE.Color(0x475569)
    );
    scene.add(boxHelper);

    const animate = () => {
      requestAnimationFrame(animate);
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    const handleResize = () => {
      if (!mountRef.current || !cameraRef.current || !rendererRef.current) return;
      const w = mountRef.current.clientWidth;
      const h = mountRef.current.clientHeight;
      cameraRef.current.aspect = w / h;
      cameraRef.current.updateProjectionMatrix();
      rendererRef.current.setSize(w, h);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      renderer.dispose();
      if (mountRef.current) mountRef.current.removeChild(renderer.domElement);
    };
  }, [result.workAreaBounds, result.humanPlacement]);

  // 3. Update Points when samples or channel change
  useEffect(() => {
    if (!sceneRef.current) return;

    if (pointsRef.current) {
      sceneRef.current.remove(pointsRef.current);
      pointsRef.current.geometry.dispose();
      (pointsRef.current.material as THREE.PointsMaterial).dispose();
    }

    const count = filteredSamples.length;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const color = new THREE.Color();

    filteredSamples.forEach((sample, i) => {
      const threePos = convertSecpToThree(sample.coordinatesWCS);
      positions[i * 3] = threePos.x;
      positions[i * 3 + 1] = threePos.y; 
      positions[i * 3 + 2] = threePos.z; 

      // Color mapping by channel
      let displayColor = STATUS_COLORS[sample.overallStatus];

      if (activeChannel === 'REACHABILITY') {
        if (sample.reachabilityOutcome === 'REACHABLE_COLLISION_FREE') displayColor = 0x10b981;
        else if (sample.reachabilityOutcome === 'REACHABLE_WITH_COLLISION') displayColor = 0xf59e0b;
        else if (sample.reachabilityOutcome === 'KINEMATICALLY_UNREACHABLE') displayColor = 0xef4444;
        else displayColor = 0x475569;
      } else if (activeChannel === 'VISIBILITY') {
        if (sample.visibilityOutcome === 'VISIBLE_BINOCULAR') displayColor = 0x10b981;
        else if (sample.visibilityOutcome === 'VISIBLE_MONOCULAR') displayColor = 0x84cc16;
        else if (sample.visibilityOutcome === 'FULLY_OCCLUDED') displayColor = 0x6366f1;
        else displayColor = 0x475569;
      } else if (activeChannel === 'COLLISION') {
        if (sample.collisionOutcome === 'COLLISION_FREE') displayColor = 0x10b981;
        else if (sample.collisionOutcome === 'COLLISION_DETECTED') displayColor = 0xef4444;
        else displayColor = 0x475569;
      } else if (activeChannel === 'ERGONOMICS') {
        if (sample.ergonomicOutcome) {
          const al = sample.ergonomicOutcome.actionLevel;
          if (al === 1) displayColor = 0x10b981;
          else if (al === 2) displayColor = 0xfacc15;
          else if (al === 3) displayColor = 0xf97316;
          else if (al >= 4) displayColor = 0xef4444;
        } else {
          displayColor = 0x475569;
        }
      }

      color.setHex(displayColor);
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    });

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const material = new THREE.PointsMaterial({
      size: pointSize,
      vertexColors: true,
      sizeAttenuation: false
    });

    const points = new THREE.Points(geometry, material);
    sceneRef.current.add(points);
    pointsRef.current = points;

  }, [filteredSamples, activeChannel, pointSize]);

  // 4. Interaction Handlers
  const toggleStatus = (status: SpatialSampleOverallStatus) => {
    const next = new Set(visibleStatuses);
    if (next.has(status)) next.delete(status);
    else next.add(status);
    setStatusFilter(next);
  };

  const handlePointClick = (event: React.MouseEvent) => {
    if (!mountRef.current || !cameraRef.current || !pointsRef.current) return;
    
    const rect = mountRef.current.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    const raycaster = new THREE.Raycaster();
    if (raycaster.params.Points) {
      raycaster.params.Points.threshold = 20;
    }
    raycaster.setFromCamera(new THREE.Vector2(x, y), cameraRef.current);

    const intersects = raycaster.intersectObject(pointsRef.current);
    if (intersects.length > 0) {
      const index = intersects[0].index;
      if (index !== undefined) {
        const sample = filteredSamples[index];
        setSelectedSample(sample);
        onSampleSelect?.(sample);
      }
    } else {
      setSelectedSample(null);
      onSampleSelect?.(null);
    }
  };

  const isFloorSampling = useMemo(() => {
    const b = result.workAreaBounds;
    const res = result.samplingResolutionMm;
    const dx = b.max.x - b.min.x;
    return (dx % res) !== 0;
  }, [result.workAreaBounds, result.samplingResolutionMm]);

  return (
    <div className={`flex flex-col bg-slate-900 border border-slate-800 rounded-xl overflow-hidden h-[800px] ${className}`}>
      {/* Header */}
      <div className="px-6 py-4 border-b border-slate-800 bg-slate-900/90 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-emerald-500/10 text-emerald-400">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-white">Workstation Ergonomic Heatmap</h3>
            <p className="text-[11px] text-slate-400 font-mono">
              ID: {result.analysisId} • Resolution: {result.samplingResolutionMm}mm • Samples: {result.totalSamples}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          <div className="flex bg-slate-950 p-1 rounded-lg border border-slate-800">
            {(['OVERALL', 'REACHABILITY', 'VISIBILITY', 'COLLISION', 'ERGONOMICS'] as VisualizationChannel[]).map(ch => (
              <button
                key={ch}
                onClick={() => setActiveChannel(ch)}
                className={`px-3 py-1.5 rounded-md text-[10px] font-bold transition-all ${
                  activeChannel === ch 
                    ? 'bg-slate-800 text-cyan-400 shadow-sm' 
                    : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                {CHANNEL_LABELS[ch]}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex-1 flex overflow-hidden">
        {/* Sidebar Filters */}
        <div className="w-64 border-r border-slate-800 bg-slate-950/50 p-4 overflow-y-auto flex flex-col gap-6">
          <div>
            <div className="flex items-center gap-2 mb-3">
              <Filter className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">Status Filters</span>
            </div>
            <div className="flex flex-col gap-2">
              {(Object.keys(STATUS_COLORS) as SpatialSampleOverallStatus[]).map(status => (
                <button
                  key={status}
                  onClick={() => toggleStatus(status)}
                  className="flex items-center justify-between group"
                >
                  <div className="flex items-center gap-2">
                    <div 
                      className="w-2.5 h-2.5 rounded-full border border-white/10" 
                      style={{ 
                        backgroundColor: `#${STATUS_COLORS[status].toString(16).padStart(6, '0')}`,
                        opacity: visibleStatuses.has(status) ? 1 : 0.2 
                      }}
                    />
                    <span className={`text-[11px] transition-colors ${visibleStatuses.has(status) ? 'text-slate-200' : 'text-slate-600'}`}>
                      {status.replace(/_/g, ' ')}
                    </span>
                  </div>
                  <div 
                    data-testid={`status-count-${status}`}
                    className={`text-[10px] font-mono ${visibleStatuses.has(status) ? 'text-slate-400' : 'text-slate-700'}`}
                  >
                    {result.spatialField.filter(s => s.overallStatus === status).length}
                  </div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="flex items-center gap-2 mb-3">
              <Settings className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-[11px] font-bold text-slate-300 uppercase tracking-wider">Visual Options</span>
            </div>
            <div className="space-y-4">
              <div>
                <label className="text-[10px] text-slate-500 block mb-1">Point Size: {pointSize}px</label>
                <input 
                  type="range" min="1" max="20" step="1" 
                  value={pointSize} onChange={e => setPointSize(Number(e.target.value))}
                  className="w-full h-1 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-cyan-500"
                />
              </div>
              <button 
                onClick={() => setShowBounds(!showBounds)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-lg border text-[11px] font-medium transition-all ${
                  showBounds ? 'bg-slate-800 border-slate-700 text-cyan-400' : 'bg-slate-900 border-slate-800 text-slate-500'
                }`}
              >
                <span>Bounding Box</span>
                {showBounds ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          <div className="mt-auto">
            <div className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-2">
              <div className="flex items-center gap-2 text-cyan-400 mb-1">
                <ShieldCheck className="h-3.5 w-3.5" />
                <span className="text-[10px] font-bold">Provenance Digest</span>
              </div>
              <div className="font-mono text-[9px] text-slate-500 break-all leading-relaxed">
                {result.provenanceHash}
              </div>
              <div className="text-[9px] text-slate-500 flex items-center gap-1">
                <Clock className="h-2.5 w-2.5" />
                {new Date(result.createdAtIso).toLocaleString()}
              </div>
            </div>
          </div>
        </div>

        {/* Viewport Area */}
        <div className="flex-1 relative bg-slate-950">
          <div 
            ref={mountRef} 
            className="w-full h-full cursor-crosshair" 
            onClick={handlePointClick}
          />
          
          {/* Overlay Coordinates */}
          <div className="absolute bottom-4 left-4 flex gap-3 pointer-events-none">
            <div className="px-3 py-1.5 rounded-lg bg-slate-900/80 backdrop-blur border border-slate-700/50 flex items-center gap-3">
              <div className="flex items-center gap-2">
                <Crosshair className="h-3 w-3 text-cyan-400" />
                <span className="text-[10px] text-slate-400 uppercase font-bold tracking-tight">Viewport</span>
              </div>
              <span className="text-[10px] font-mono text-slate-300">Z-UP (Mathematical)</span>
            </div>
            
            {isFloorSampling && (
              <div className="px-3 py-1.5 rounded-lg bg-amber-950/40 backdrop-blur border border-amber-800/40 flex items-center gap-2 text-amber-400">
                <Info className="h-3 w-3" />
                <span className="text-[10px] font-bold uppercase tracking-tight">FLOOR_STEP_SAMPLING ACTIVE</span>
              </div>
            )}
          </div>
        </div>

        {/* Inspection Panel */}
        <div className="w-80 border-l border-slate-800 bg-slate-950/80 p-5 overflow-y-auto">
          {selectedSample ? (
            <div className="space-y-6">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div 
                    className="w-3 h-3 rounded-full" 
                    style={{ backgroundColor: `#${STATUS_COLORS[selectedSample.overallStatus].toString(16).padStart(6, '0')}` }}
                  />
                  <span className="text-xs font-bold text-white uppercase tracking-wider">{selectedSample.overallStatus.replace(/_/g, ' ')}</span>
                </div>
                <span className="text-[10px] font-mono text-slate-500 bg-slate-900 px-1.5 py-0.5 rounded border border-slate-800">
                  {selectedSample.sampleId}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-slate-900/60 border border-slate-800">
                  <span className="text-[9px] text-slate-500 uppercase block mb-1">WCS Coordinates</span>
                  <div className="font-mono text-[10px] text-slate-200">
                    X: {selectedSample.coordinatesWCS.x.toFixed(1)}<br/>
                    Y: {selectedSample.coordinatesWCS.y.toFixed(1)}<br/>
                    Z: {selectedSample.coordinatesWCS.z.toFixed(1)}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-900/60 border border-slate-800">
                  <span className="text-[9px] text-slate-500 uppercase block mb-1">HCS Coordinates</span>
                  <div className="font-mono text-[10px] text-cyan-400">
                    X: {selectedSample.coordinatesHCS.x.toFixed(1)}<br/>
                    Y: {selectedSample.coordinatesHCS.y.toFixed(1)}<br/>
                    Z: {selectedSample.coordinatesHCS.z.toFixed(1)}
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <div className="flex items-start gap-3">
                  <div className={`p-1.5 rounded bg-slate-900 border ${selectedSample.reachabilityOutcome.includes('REACHABLE') ? 'border-emerald-800 text-emerald-400' : 'border-red-800 text-red-400'}`}>
                    <Accessibility className="h-3.5 w-3.5" />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-300 block">Reachability</span>
                    <span className="text-[10px] text-slate-500">{selectedSample.reachabilityOutcome.replace(/_/g, ' ')}</span>
                    <div className="flex items-baseline gap-2 mt-1">
                      <span className="text-[9px] text-slate-600 uppercase">IK Residual:</span>
                      <span className="text-[10px] font-mono text-slate-300">{selectedSample.ikResidualMm.toFixed(3)}mm</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className={`p-1.5 rounded bg-slate-900 border ${selectedSample.visibilityOutcome.includes('VISIBLE') ? 'border-emerald-800 text-emerald-400' : 'border-indigo-800 text-indigo-400'}`}>
                    <Eye className="h-3.5 w-3.5" />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-300 block">Visibility</span>
                    <span className="text-[10px] text-slate-500">{selectedSample.visibilityOutcome.replace(/_/g, ' ')}</span>
                  </div>
                </div>

                <div className="flex items-start gap-3">
                  <div className={`p-1.5 rounded bg-slate-900 border ${selectedSample.collisionOutcome === 'COLLISION_FREE' ? 'border-emerald-800 text-emerald-400' : 'border-red-800 text-red-400'}`}>
                    <ShieldAlert className="h-3.5 w-3.5" />
                  </div>
                  <div>
                    <span className="text-[10px] font-bold text-slate-300 block">Collision</span>
                    <span className="text-[10px] text-slate-500">{selectedSample.collisionOutcome.replace(/_/g, ' ')}</span>
                  </div>
                </div>

                {selectedSample.ergonomicOutcome && (
                  <div className="flex items-start gap-3">
                    <div className={`p-1.5 rounded bg-slate-900 border ${selectedSample.ergonomicOutcome.actionLevel <= 2 ? 'border-emerald-800 text-emerald-400' : 'border-amber-800 text-amber-400'}`}>
                      <Activity className="h-3.5 w-3.5" />
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-slate-300 block">Ergonomics ({selectedSample.ergonomicOutcome.methodology})</span>
                      <div className="flex items-center gap-2">
                        <span className="text-[10px] text-slate-500">Score: {selectedSample.ergonomicOutcome.rawScore}</span>
                        <div className="h-1.5 w-1.5 rounded-full bg-slate-700" />
                        <span className="text-[10px] text-slate-500">Level: {selectedSample.ergonomicOutcome.actionLevel}</span>
                      </div>
                      <span className="text-[10px] font-bold uppercase text-slate-400 mt-1 block">Risk: {selectedSample.ergonomicOutcome.riskLevel}</span>
                    </div>
                  </div>
                )}
              </div>

              {selectedSample.rejectionReasons.length > 0 && (
                <div className="p-4 rounded-xl bg-red-950/20 border border-red-900/30">
                  <div className="flex items-center gap-2 text-red-400 mb-2">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span className="text-[10px] font-bold uppercase tracking-wider">Rejection Reasons</span>
                  </div>
                  <ul className="space-y-1.5">
                    {selectedSample.rejectionReasons.map((reason, i) => (
                      <li key={i} className="text-[10px] text-red-300/70 leading-relaxed flex gap-2">
                        <span className="text-red-500">•</span>
                        {reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center opacity-50 px-6">
              <div className="p-4 rounded-2xl bg-slate-900 mb-4">
                <Search className="h-8 w-8 text-slate-600" />
              </div>
              <h4 className="text-sm font-bold text-white mb-2">Inspect Sample</h4>
              <p className="text-[11px] text-slate-400">Click a point in the 3D viewport to view high-fidelity forensic data and multi-channel results.</p>
            </div>
          )}
        </div>
      </div>

      {/* Limitations Footer */}
      <div className="px-6 py-3 border-t border-slate-800 bg-slate-950 flex items-center justify-between">
        <div className="flex items-center gap-4">
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Formal Engineering Limitations</span>
          <div className="flex gap-4">
            {result.limitations.map((lim, i) => (
              <div key={i} className="flex items-center gap-1.5">
                <AlertTriangle className="h-3 w-3 text-slate-600" />
                <span className="text-[10px] text-slate-400">{lim.split(':')[0]}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="text-[10px] font-mono text-slate-600">
          SEC-HFEE v1.0.0-PROD
        </div>
      </div>
    </div>
  );
};

export default WorkstationHeatmapView;
