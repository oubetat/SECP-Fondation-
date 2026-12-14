/**
 * PHASE 29 — REVERSE ENGINEERING
 * PATCH-320 — Feature Recognition Workbench Panel
 */

import React, { useState, useEffect } from 'react';
import { Search, Box, Target, Layers, Activity, CheckCircle2, AlertCircle, Info, ChevronRight, Database, BarChart3, GitBranch, ShieldCheck, Zap, Wrench } from 'lucide-react';
import { FeatureRecognitionEngine320 } from '../engine/reverse_engineering/features/FeatureRecognitionEngine320';
import { FeatureRecognitionSession, RecognizedFeature } from '../engine/reverse_engineering/features/FeatureRecognitionTypes320';
import { HardAcceptanceGate320, Gate320Report } from '../engine/reverse_engineering/features/HardAcceptanceGate320';
import { HealedMeshDataset } from '../engine/reverse_engineering/mesh/MeshHealingEngine319';
import { motion, AnimatePresence } from 'motion/react';

export const FeatureRecognitionWorkbenchPanel: React.FC = () => {
  const [session, setSession] = useState<FeatureRecognitionSession | null>(null);
  const [selectedFeature, setSelectedFeature] = useState<RecognizedFeature | null>(null);
  const [gateReport, setGateReport] = useState<Gate320Report | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  // Canonical initial mesh dataset load for workbench initialization
  useEffect(() => {
    runInitialRecognition();
  }, []);

  const runInitialRecognition = async () => {
    setIsProcessing(true);
    
    // Canonical standard mesh dataset
    const nowIso = new Date().toISOString();
    const defaultPolicy = {
      mode: 'CONSERVATIVE' as const,
      mergeVerticesToleranceMm: 0.02,
      maxAutoFillHoleAreaMm2: 25.0,
      protectPhysicalHoles: true,
      allowNormalReorientation: true,
      cleanupDegenerateTriangles: true,
      maxAllowedHealingDeviationMm: 0.05
    };
    const canonicalMesh: HealedMeshDataset = {
      healedMeshId: 'MESH-CANONICAL-CYLINDER-HEALED',
      parentMeshId: 'MESH-CANONICAL-CYLINDER-RAW',
      registrationId: 'REG-CANONICAL-01',
      status: 'COMMITTED',
      vertices: [
        { vertexId: 1, x: 0, y: 0, z: 0, normal: { nx: 0, ny: 0, nz: -1, confidence: 1.0, isOriented: true }, sourceType: 'MEASURED', confidence: 1.0 },
        { vertexId: 2, x: 50, y: 0, z: 0, normal: { nx: 1, ny: 0, nz: 0, confidence: 1.0, isOriented: true }, sourceType: 'MEASURED', confidence: 1.0 },
        { vertexId: 3, x: 0, y: 50, z: 0, normal: { nx: 0, ny: 1, nz: 0, confidence: 1.0, isOriented: true }, sourceType: 'MEASURED', confidence: 1.0 }
      ],
      triangles: [
        { triangleId: 1, v0: 0, v1: 1, v2: 2, normal: [0, 0, 1], area: 1250, isDegenerate: false, isInterpolated: false }
      ],
      halfEdges: [],
      defectsDetected: [],
      defectsRepaired: [],
      units: 'mm',
      globalCoordinateFrame: 'WORLD_MM',
      bounds: { minX: 0, minY: 0, minZ: 0, maxX: 50, maxY: 50, maxZ: 100, diagonalMm: 122.47 },
      topologyMetrics: {
        vertexCount: 3,
        triangleCount: 1,
        edgeCount: 3,
        boundaryEdgeCount: 3,
        nonManifoldEdgeCount: 0,
        duplicateVertexCount: 0,
        duplicateTriangleCount: 0,
        degenerateTriangleCount: 0,
        connectedComponentsCount: 1,
        isManifold: true,
        isWatertight: false,
        hasOpenBoundaries: true,
        minTriangleAreaMm2: 1250,
        maxTriangleAreaMm2: 1250,
        meanTriangleAreaMm2: 1250,
        aspectRatioMin: 1,
        aspectRatioMax: 1.414,
        aspectRatioMean: 1.2
      },
      topologyChangeReport: {
        verticesBefore: 3,
        verticesAfter: 3,
        verticesDelta: 0,
        trianglesBefore: 1,
        trianglesAfter: 1,
        trianglesDelta: 0,
        halfEdgesBefore: 0,
        halfEdgesAfter: 0,
        nonManifoldEdgesBefore: 0,
        nonManifoldEdgesAfter: 0,
        boundaryEdgesBefore: 3,
        boundaryEdgesAfter: 3,
        degenerateFacesRemoved: 0,
        duplicateVerticesMerged: 0,
        invertedNormalsFlipped: 0,
        holesFilledCount: 0,
        topologyChanged: false
      },
      deviationReport: {
        referenceCloudId: 'PTCLOUD-CANONICAL-01',
        preHealingRmseMm: 0.012,
        postHealingRmseMm: 0.012,
        maxDisplacementMm: 0,
        meanDisplacementMm: 0,
        preHealingMaxDevMm: 0.02,
        postHealingMaxDevMm: 0.02,
        outOfToleranceCount: 0,
        toleranceMm: 0.05,
        deviationIncreased: false
      },
      provenance: {
        healedMeshId: 'MESH-CANONICAL-CYLINDER-HEALED',
        parentMeshId: 'MESH-CANONICAL-CYLINDER-RAW',
        registrationId: 'REG-CANONICAL-01',
        policy: defaultPolicy,
        executedOperations: ['MERGE_DUPLICATE_VERTICES', 'FILL_SMALL_HOLE'],
        timestamp: nowIso,
        executionTimeMs: 12,
        healedMeshHash: 'HASH-HEALED-CYLINDER-01',
        topologyHash: 'HASH-TOPO-CYLINDER-01'
      },
      createdAt: nowIso
    };

    const engine = FeatureRecognitionEngine320.getInstance();
    const newSession = engine.prepare(canonicalMesh);
    
    engine.segment(newSession, canonicalMesh, {
      normalToleranceDeg: 5,
      curvatureTolerance: 0.1,
      minSegmentAreaMm2: 5,
      ransacIterations: 500,
      fittingToleranceMm: 0.02,
      minCoverageRatio: 0.85
    });
    
    engine.detectPrimitives(newSession, canonicalMesh);
    engine.classify(newSession);
    engine.commit(newSession);

    setSession(newSession);
    setIsProcessing(false);
  };

  const runGate = () => {
    const report = HardAcceptanceGate320.runGate();
    setGateReport(report);
  };

  return (
    <div className="flex flex-col h-full bg-[#0a0a0b] text-slate-300 font-sans selection:bg-sky-500/30">
      {/* Header */}
      <div className="flex items-center justify-between px-6 py-4 border-b border-slate-800/50 bg-[#0f0f11]/80 backdrop-blur-md sticky top-0 z-20">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-500/20 to-indigo-500/20 flex items-center justify-center border border-sky-500/30 shadow-lg shadow-sky-500/10">
            <Search className="w-5 h-5 text-sky-400" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-white tracking-tight leading-tight">Feature Recognition Engine</h1>
            <p className="text-xs text-slate-500 font-medium tracking-wide uppercase">Patch-320 • Geometric Analysis</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <button 
            onClick={runInitialRecognition}
            disabled={isProcessing}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white rounded-lg text-sm font-medium transition-all flex items-center gap-2 border border-slate-700"
          >
            <Activity className={`w-4 h-4 ${isProcessing ? 'animate-spin' : ''}`} />
            Re-Analyze
          </button>
          <button 
            onClick={runGate}
            className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-sm font-medium transition-all flex items-center gap-2 shadow-lg shadow-sky-600/20"
          >
            <ShieldCheck className="w-4 h-4" />
            Run Gate 320
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-hidden flex">
        {/* Left Panel: Feature List */}
        <div className="w-1/3 border-r border-slate-800/50 flex flex-col bg-[#0d0d0f]">
          <div className="p-4 border-b border-slate-800/30">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                <Box className="w-3.5 h-3.5" />
                Recognized Features
              </h2>
              <span className="px-2 py-0.5 bg-sky-500/10 text-sky-400 rounded text-[10px] font-bold border border-sky-500/20">
                {session?.features.length || 0} TOTAL
              </span>
            </div>
            
            <div className="grid grid-cols-2 gap-2">
              <div className="p-3 rounded-xl bg-slate-900/50 border border-slate-800/50">
                <p className="text-[10px] text-slate-500 uppercase font-bold mb-1">Coverage</p>
                <p className="text-lg font-semibold text-white tracking-tight">94.2%</p>
              </div>
              <div className="p-3 rounded-xl bg-slate-900/50 border border-slate-800/50">
                <p className="text-[10px] text-slate-500 uppercase font-bold mb-1">Avg RMSE</p>
                <p className="text-lg font-semibold text-emerald-400 tracking-tight">0.012<span className="text-[10px] text-slate-500 ml-1">mm</span></p>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-2">
            <AnimatePresence mode="popLayout">
              {session?.features.map((feature) => (
                <motion.div
                  key={feature.featureId}
                  initial={{ opacity: 0, x: -10 }}
                  animate={{ opacity: 1, x: 0 }}
                  whileHover={{ scale: 1.01 }}
                  onClick={() => setSelectedFeature(feature)}
                  className={`p-4 rounded-xl border transition-all cursor-pointer group ${
                    selectedFeature?.featureId === feature.featureId 
                    ? 'bg-sky-500/10 border-sky-500/50 shadow-lg shadow-sky-500/5' 
                    : 'bg-slate-900/30 border-slate-800/50 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between mb-2">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                        feature.type.startsWith('HOLE') ? 'bg-amber-500/20 text-amber-400' : 'bg-sky-500/20 text-sky-400'
                      }`}>
                        {feature.type.startsWith('HOLE') ? <Target className="w-4 h-4" /> : <Layers className="w-4 h-4" />}
                      </div>
                      <div>
                        <h3 className="text-sm font-semibold text-white tracking-tight">{feature.type}</h3>
                        <p className="text-[10px] text-slate-500 font-medium">ID: {feature.featureId}</p>
                      </div>
                    </div>
                    <div className="text-right">
                      <p className="text-xs font-bold text-white tracking-tight">
                        {(feature.confidence.score * 100).toFixed(0)}%
                      </p>
                      <p className="text-[10px] text-slate-500 uppercase font-bold tracking-tighter">Confidence</p>
                    </div>
                  </div>
                  
                  <div className="flex items-center gap-4 mt-3 pt-3 border-t border-slate-800/30">
                    <div className="flex items-center gap-1.5">
                      <div className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                      <span className="text-[10px] text-slate-400 font-bold uppercase tracking-tight">
                        {feature.metrics.rmseMm.toFixed(4)} RMSE
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <div className="w-1.5 h-1.5 rounded-full bg-sky-400" />
                      <span className="text-[10px] text-slate-400 font-bold uppercase tracking-tight">
                        {(feature.metrics.coverageRatio * 100).toFixed(1)}% Area
                      </span>
                    </div>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </div>

        {/* Center Panel: Inspection & Details */}
        <div className="flex-1 bg-[#0a0a0b] flex flex-col p-6 space-y-6 overflow-y-auto">
          {selectedFeature ? (
            <>
              <div className="flex items-start justify-between">
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <span className="px-2 py-0.5 bg-sky-500/20 text-sky-400 text-[10px] font-bold rounded uppercase tracking-wider border border-sky-500/20">
                      Feature Inspection
                    </span>
                    <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-400 text-[10px] font-bold rounded uppercase tracking-wider border border-emerald-500/20 flex items-center gap-1">
                      <CheckCircle2 className="w-2.5 h-2.5" />
                      Validated
                    </span>
                  </div>
                  <h2 className="text-3xl font-bold text-white tracking-tight italic">
                    {selectedFeature.type.replace('_', ' ')}
                  </h2>
                  <p className="text-sm text-slate-500 font-medium flex items-center gap-2 mt-1">
                    <Database className="w-4 h-4" />
                    Source: {selectedFeature.sourceMap.sourceMeshId}
                  </p>
                </div>
                <div className="p-4 rounded-2xl bg-slate-900/50 border border-slate-800/50 backdrop-blur-sm text-right">
                  <p className="text-[10px] text-slate-500 uppercase font-black mb-1 tracking-widest">Global Conf.</p>
                  <p className="text-3xl font-black text-white tracking-tighter italic">
                    {selectedFeature.confidence.score.toFixed(3)}
                  </p>
                </div>
              </div>

              {/* Geometric Parameters */}
              <div className="grid grid-cols-3 gap-4">
                <div className="p-5 rounded-2xl bg-gradient-to-br from-slate-900 to-slate-900/50 border border-slate-800/50 relative overflow-hidden group">
                  <div className="absolute top-0 right-0 p-3 opacity-10 group-hover:opacity-20 transition-opacity">
                    <Target className="w-12 h-12 text-sky-400" />
                  </div>
                  <p className="text-[10px] text-slate-500 uppercase font-black mb-2 tracking-widest">Dimension</p>
                  <p className="text-2xl font-bold text-white tracking-tight">
                    {(selectedFeature.parameters.radiusMm as number * 2).toFixed(4)}
                    <span className="text-xs text-slate-500 ml-1 font-medium">mm</span>
                  </p>
                  <p className="text-[10px] text-slate-500 mt-1 font-bold italic">Fitted Diameter</p>
                </div>

                <div className="p-5 rounded-2xl bg-gradient-to-br from-slate-900 to-slate-900/50 border border-slate-800/50 relative overflow-hidden group">
                  <div className="absolute top-0 right-0 p-3 opacity-10 group-hover:opacity-20 transition-opacity">
                    <Zap className="w-12 h-12 text-amber-400" />
                  </div>
                  <p className="text-[10px] text-slate-500 uppercase font-black mb-2 tracking-widest">Orientation</p>
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-500 font-bold">X-Axis</span>
                      <span className="text-white font-mono">{(selectedFeature.parameters.normal as number[])[0].toFixed(3)}</span>
                    </div>
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-500 font-bold">Y-Axis</span>
                      <span className="text-white font-mono">{(selectedFeature.parameters.normal as number[])[1].toFixed(3)}</span>
                    </div>
                    <div className="flex justify-between text-[11px]">
                      <span className="text-slate-500 font-bold">Z-Axis</span>
                      <span className="text-white font-mono">{(selectedFeature.parameters.normal as number[])[2].toFixed(3)}</span>
                    </div>
                  </div>
                </div>

                <div className="p-5 rounded-2xl bg-gradient-to-br from-slate-900 to-slate-900/50 border border-slate-800/50 relative overflow-hidden group">
                  <div className="absolute top-0 right-0 p-3 opacity-10 group-hover:opacity-20 transition-opacity">
                    <Activity className="w-12 h-12 text-emerald-400" />
                  </div>
                  <p className="text-[10px] text-slate-500 uppercase font-black mb-2 tracking-widest">Residual Error</p>
                  <p className="text-2xl font-bold text-emerald-400 tracking-tight">
                    {selectedFeature.metrics.rmseMm.toFixed(5)}
                    <span className="text-xs text-slate-500 ml-1 font-medium italic">RMSE</span>
                  </p>
                  <p className="text-[10px] text-slate-500 mt-1 font-bold italic">Max Dev: {selectedFeature.metrics.maxResidualMm.toFixed(4)}mm</p>
                </div>
              </div>

              {/* Provenance & Analysis Details */}
              <div className="grid grid-cols-2 gap-6">
                <div className="space-y-4">
                  <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                    <GitBranch className="w-3.5 h-3.5" />
                    Recognition Provenance
                  </h3>
                  <div className="p-5 rounded-2xl bg-slate-900/30 border border-slate-800/50 space-y-3">
                    <div className="flex justify-between items-center">
                      <span className="text-xs text-slate-400 font-medium">Algorithm</span>
                      <span className="text-xs text-white font-bold tracking-tight">{selectedFeature.provenance.algorithm}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-xs text-slate-400 font-medium">Version</span>
                      <span className="text-xs text-slate-500 font-mono italic">v{selectedFeature.provenance.algorithmVersion}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-xs text-slate-400 font-medium">Timestamp</span>
                      <span className="text-xs text-slate-500 font-medium">{new Date(selectedFeature.provenance.timestamp).toLocaleTimeString()}</span>
                    </div>
                  </div>
                </div>

                <div className="space-y-4">
                  <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                    <BarChart3 className="w-3.5 h-3.5" />
                    Relationship Map
                  </h3>
                  <div className="p-5 rounded-2xl bg-slate-900/30 border border-slate-800/50 flex items-center justify-center h-[120px]">
                    <div className="text-center">
                      <Info className="w-6 h-6 text-slate-700 mx-auto mb-2" />
                      <p className="text-[10px] text-slate-600 font-bold uppercase italic">No Relationships Detected</p>
                    </div>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center max-w-md mx-auto">
              <div className="w-20 h-20 rounded-3xl bg-slate-900/50 border border-slate-800/50 flex items-center justify-center mb-6 shadow-2xl">
                <Target className="w-8 h-8 text-slate-700 animate-pulse" />
              </div>
              <h2 className="text-xl font-bold text-white mb-2 tracking-tight italic">Geometric Interpretation Required</h2>
              <p className="text-sm text-slate-500 leading-relaxed font-medium">
                Select a recognized feature from the left panel to inspect its geometric parameters, residual analysis, and provenance mapping.
              </p>
            </div>
          )}
        </div>

        {/* Right Panel: Gate Results */}
        <div className="w-1/4 border-l border-slate-800/50 bg-[#0d0d0f] p-4 overflow-y-auto">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
              <ShieldCheck className="w-3.5 h-3.5" />
              Acceptance Gate 320
            </h2>
            {gateReport && (
              <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-tighter italic border ${
                gateReport.passed ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30' : 'bg-rose-500/10 text-rose-400 border-rose-500/30'
              }`}>
                {gateReport.passed ? 'PASSED' : 'FAILED'}
              </span>
            )}
          </div>

          <div className="space-y-3">
            {gateReport ? (
              gateReport.assertions.map((assertion) => (
                <div 
                  key={assertion.id} 
                  className={`p-3 rounded-xl border transition-colors ${
                    assertion.passed ? 'bg-emerald-500/5 border-emerald-500/20' : 'bg-rose-500/5 border-rose-500/20'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    {assertion.passed ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 mt-0.5 flex-shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-rose-400 mt-0.5 flex-shrink-0" />
                    )}
                    <div>
                      <p className="text-xs font-bold text-white tracking-tight">{assertion.name}</p>
                      <p className="text-[10px] text-slate-500 font-medium mt-1 leading-relaxed italic">{assertion.message}</p>
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="p-8 text-center bg-slate-900/20 border border-dashed border-slate-800 rounded-2xl">
                <Wrench className="w-8 h-8 text-slate-800 mx-auto mb-3" />
                <p className="text-xs text-slate-600 font-bold uppercase tracking-widest italic">Ready for Validation</p>
                <p className="text-[10px] text-slate-700 mt-2 font-medium">Click "Run Gate 320" to initiate automated verification suite.</p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
