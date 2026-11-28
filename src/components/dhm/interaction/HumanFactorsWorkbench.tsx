/**
 * SECP Human Factors & Ergonomics Engine (HFEE) — TASK 007-003
 * Human Factors Workbench & Workstation Analysis Controller
 */

import React, { useState, useMemo } from 'react';
import { 
  User, 
  Settings2, 
  Play, 
  RefreshCw, 
  Layers, 
  Box, 
  Search, 
  Info,
  Activity,
  ShieldCheck,
  ChevronRight
} from 'lucide-react';
import { WorkstationAnalysisEngine } from '../../../engine/dhm/interaction/WorkstationAnalysisEngine';
import { WorkstationAnalysisResult, WorkstationAnalysisInput } from '../../../engine/dhm/interaction/WorkstationTypes';
import { AnatomicalRegion } from '../../../engine/dhm/types/SkeletalTopologyTypes';
import { WorkstationHeatmapView } from './WorkstationHeatmapView';
import { IndustrialWorkstationQualificationView } from './IndustrialWorkstationQualificationView';

export const HumanFactorsWorkbench: React.FC = () => {
  const [workbenchMode, setWorkbenchMode] = useState<'HEATMAP' | 'INDUSTRIAL_QUALIFICATION'>('INDUSTRIAL_QUALIFICATION');
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [result, setResult] = useState<WorkstationAnalysisResult | null>(null);
  
  // Input States
  const [samplingResolution, setSamplingResolution] = useState(100);
  const [selectedEffector, setSelectedEffector] = useState<AnatomicalRegion>(AnatomicalRegion.RIGHT_HAND);
  const [dhmProfile, setDhmProfile] = useState('ANSUR2_MALE_P50');

  const handleRunAnalysis = () => {
    setIsAnalyzing(true);
    
    setTimeout(() => {
      try {
        const input: WorkstationAnalysisInput = {
          analysisId: `WS_ANALYSIS_${Date.now()}`,
          documentId: 'DOC_WORKSTATION_PROTOTYPE_001',
          revision: 1,
          dhmProfileId: dhmProfile,
          humanPlacement: {
            positionWCS: { x: 0, y: 0, z: 0 },
            rotationEulerDeg: { x: 0, y: 0, z: 0 }
          },
          selectedEffector,
          workAreaBounds: {
            min: { x: 300, y: -400, z: 600 },
            max: { x: 700, y: 400, z: 1200 }
          },
          samplingResolutionMm: samplingResolution,
          requiresVisibility: true,
          ergonomicMethodology: 'RULA',
          maxAllowableActionLevel: 2,
          solverOptions: {
            maxIterations: 100,
            positionToleranceMm: 35.0
          }
        };

        const res = WorkstationAnalysisEngine.analyzeWorkstation(input);
        setResult(res);
      } catch (err) {
        console.error("Workstation Analysis Failed:", err);
      } finally {
        setIsAnalyzing(false);
      }
    }, 800);
  };

  return (
    <div className="flex flex-col gap-5 h-full overflow-hidden">
      {/* View Mode Selector Bar */}
      <div className="flex items-center justify-between p-2 rounded-2xl bg-slate-900 border border-slate-800">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setWorkbenchMode('INDUSTRIAL_QUALIFICATION')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              workbenchMode === 'INDUSTRIAL_QUALIFICATION'
                ? 'bg-cyan-600 text-white shadow-md shadow-cyan-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <ShieldCheck className="h-4 w-4" />
            TASK007-004 — Real Industrial Qualification Cell
          </button>
          <button
            onClick={() => setWorkbenchMode('HEATMAP')}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              workbenchMode === 'HEATMAP'
                ? 'bg-cyan-600 text-white shadow-md shadow-cyan-950'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Box className="h-4 w-4" />
            TASK007-003 — 3D Workstation Spatial Heatmap
          </button>
        </div>

        <div className="flex items-center gap-3 px-3 text-[11px] font-mono text-slate-500">
          <span>HFEE KERNEL: v1.0.0-PROD</span>
        </div>
      </div>

      {workbenchMode === 'INDUSTRIAL_QUALIFICATION' ? (
        <div className="flex-1 min-h-0 overflow-y-auto">
          <IndustrialWorkstationQualificationView />
        </div>
      ) : (
        <div className="flex flex-col gap-6 flex-1 min-h-0 overflow-hidden">
          {/* Configuration Header */}
          <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
            <div className="lg:col-span-3 p-5 rounded-2xl bg-slate-900 border border-slate-800 flex items-center justify-between shadow-sm">
              <div className="flex items-center gap-6">
                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block">Digital Human Profile</label>
                  <select 
                    value={dhmProfile}
                    onChange={(e) => setDhmProfile(e.target.value)}
                    className="bg-slate-950 border border-slate-800 text-xs text-white px-3 py-2 rounded-lg focus:ring-1 focus:ring-cyan-500 outline-none w-48"
                  >
                    <option value="ANSUR2_MALE_P50">ANSUR II Male (P50)</option>
                    <option value="ANSUR2_FEMALE_P50">ANSUR II Female (P50)</option>
                    <option value="ANSUR2_MALE_P95">ANSUR II Male (P95)</option>
                    <option value="ANSUR2_FEMALE_P5">ANSUR II Female (P5)</option>
                  </select>
                </div>

                <div className="h-10 w-px bg-slate-800" />

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block">Target Effector</label>
                  <select 
                    value={selectedEffector}
                    onChange={(e) => setSelectedEffector(Number(e.target.value) as unknown as AnatomicalRegion)}
                    className="bg-slate-950 border border-slate-800 text-xs text-white px-3 py-2 rounded-lg focus:ring-1 focus:ring-cyan-500 outline-none w-40"
                  >
                    <option value={AnatomicalRegion.RIGHT_HAND}>Right Hand</option>
                    <option value={AnatomicalRegion.LEFT_HAND}>Left Hand</option>
                    <option value={AnatomicalRegion.RIGHT_FOOT}>Right Foot</option>
                    <option value={AnatomicalRegion.LEFT_FOOT}>Left Foot</option>
                  </select>
                </div>

                <div className="h-10 w-px bg-slate-800" />

                <div className="space-y-1">
                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block">Sampling Resolution</label>
                  <div className="flex items-center gap-3">
                    <input 
                      type="number" 
                      value={samplingResolution}
                      onChange={(e) => setSamplingResolution(Number(e.target.value))}
                      className="bg-slate-950 border border-slate-800 text-xs text-white px-3 py-2 rounded-lg focus:ring-1 focus:ring-cyan-500 outline-none w-20 font-mono"
                    />
                    <span className="text-xs text-slate-600 font-medium">mm</span>
                  </div>
                </div>
              </div>

              <button 
                onClick={handleRunAnalysis}
                disabled={isAnalyzing}
                className={`flex items-center gap-2 px-6 py-2.5 rounded-xl font-bold text-xs transition-all active:scale-95 shadow-lg ${
                  isAnalyzing 
                    ? 'bg-slate-800 text-slate-500 cursor-not-allowed' 
                    : 'bg-cyan-600 hover:bg-cyan-500 text-white shadow-cyan-900/20'
                }`}
              >
                {isAnalyzing ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4 fill-current" />
                )}
                {isAnalyzing ? 'Processing Spatial Field...' : 'Execute Workstation Analysis'}
              </button>
            </div>

            <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 flex flex-col justify-center shadow-sm">
              <div className="flex items-center gap-3 text-emerald-400 mb-1">
                <ShieldCheck className="h-4 w-4" />
                <span className="text-[10px] font-bold uppercase tracking-widest">Analysis Engine</span>
              </div>
              <div className="text-sm font-bold text-white">HFEE v1.0.0-PROD</div>
              <div className="text-[10px] text-slate-500 mt-1 font-mono uppercase tracking-tighter">Deterministic B-Rep Interaction</div>
            </div>
          </div>

          {/* Main View Area */}
          <div className="flex-1 flex flex-col min-h-0">
            {result ? (
              <WorkstationHeatmapView result={result} />
            ) : (
              <div className="flex-1 rounded-2xl bg-slate-950 border-2 border-dashed border-slate-800 flex flex-col items-center justify-center text-center p-12">
                <div className="p-6 rounded-3xl bg-slate-900/50 mb-6 text-slate-700">
                  <Box className="h-16 w-16" />
                </div>
                <h3 className="text-xl font-bold text-white mb-3">No Active Workstation Analysis</h3>
                <p className="text-sm text-slate-500 max-w-md mx-auto leading-relaxed">
                  Configure your human operator profile and work area bounds above, then execute a 3D spatial analysis to generate an ergonomic heatmap.
                </p>
                <div className="mt-10 flex items-center gap-8 text-[11px] font-bold uppercase tracking-widest text-slate-600">
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-1.5 rounded-full bg-slate-700" />
                    IK Reachability
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-1.5 rounded-full bg-slate-700" />
                    Line of Sight
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-1.5 rounded-full bg-slate-700" />
                    Obstacle Collision
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 w-1.5 rounded-full bg-slate-700" />
                    RULA Scoring
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default HumanFactorsWorkbench;
