import React, { useState } from 'react';
import { 
  Award, 
  ShieldCheck, 
  CheckCircle2, 
  XCircle, 
  RefreshCw, 
  Activity, 
  FileCheck, 
  Sliders, 
  FileSignature, 
  Lock, 
  Key
} from 'lucide-react';
import { HardAcceptanceGate186, Gate186Result } from '../../engine/certification/HardAcceptanceGate186';
import { EngineeringCertificationEngine } from '../../engine/certification/EngineeringCertificationEngine';
import { CertificationLevel, EngineeringCertificate } from '../../engine/certification/CertificationTypes';

export const CertificationEnginePanel: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'OVERVIEW' | 'CLAIMS' | 'GATE186'>('OVERVIEW');
  const [isRunning, setIsRunning] = useState(false);
  const [gateResult, setGateResult] = useState<Gate186Result | null>(null);
  const [certRootHash, setCertRootHash] = useState<string>('');
  const [feedback, setFeedback] = useState<string>('');

  const handleRunGate186 = async () => {
    setIsRunning(true);
    setFeedback('Executing Certification Engine & Integrity Evaluation (PATCH-186)...');

    setTimeout(async () => {
      try {
        const gate = new HardAcceptanceGate186();
        const issuedAt = new Date().toISOString();
        const claims: EngineeringCertificate['claims'] = [
          {
            claimId: 'CLM-01',
            domain: 'GEOMETRY',
            description: 'Zero B-Rep Topological Faults',
            requirementId: 'REQ-CAD-001',
            status: 'PROVEN',
            evidenceIds: ['EVD-318-01', 'EVD-319-04'],
            testIds: ['TEST-CAD-001'],
            validatorVersion: '1.0.0',
            timestamp: issuedAt,
            hash: 'SHA256-CLM-01'
          },
          {
            claimId: 'CLM-02',
            domain: 'MANUFACTURABILITY',
            description: 'G-Code Collision Free Path',
            requirementId: 'REQ-CAM-002',
            status: 'PROVEN',
            evidenceIds: ['EVD-259-09'],
            testIds: ['TEST-CAM-002'],
            validatorVersion: '1.0.0',
            timestamp: issuedAt,
            hash: 'SHA256-CLM-02'
          }
        ];
        const evidenceRootHash = 'SHA256-EVD-BUNDLE-8841';
        const computedRootHash = EngineeringCertificationEngine.computeCertificateRootHash({
          artifactId: 'SECP-CANONICAL-ASSY-8841',
          artifactHash: '0x3344a1b89c',
          domain: 'ENGINEERING_FULL',
          claims,
          evidenceRootHash
        });
        setCertRootHash(computedRootHash);

        const certCandidate: EngineeringCertificate = {
          certificateId: 'CERT-2026-SECP-8841',
          version: '1.0.0',
          artifactId: 'SECP-CANONICAL-ASSY-8841',
          artifactHash: '0x3344a1b89c',
          level: CertificationLevel.LEVEL_3_REPRODUCIBLE,
          domain: 'ENGINEERING_FULL',
          status: 'UNDER_REVIEW',
          issuer: 'SECP Certification Engine v3',
          issuedAt,
          scope: {
            modelId: 'SECP-CANONICAL-ASSY-8841',
            revision: 'REV-1',
            solverVersion: 'SECP-CORE-3.0',
            meshId: 'MESH-01',
            materialId: 'AL-7075-T6',
            operatingConditions: 'Standard Nominal Envelope',
            limitations: ['Client/sandbox evaluation without external HSM/PKI producer trust authority'],
            assumptions: ['Deterministic nominal boundary conditions under AL-7075-T6 isotropic baseline'],
            validRange: { min: {}, max: {} }
          },
          claims,
          evidenceSummary: {
            count: 3,
            rootHash: evidenceRootHash,
            hashes: {
              'EVD-318-01': 'SHA256-EVD-318-01',
              'EVD-319-04': 'SHA256-EVD-319-04',
              'EVD-259-09': 'SHA256-EVD-259-09'
            }
          },
          confidenceScore: 1.0,
          rootHash: computedRootHash,
          signature: `SIG-SHA256-INTEGRITY-ONLY-${computedRootHash.slice(12, 36)}`,
          signatureScheme: 'LEGACY_SHA256_INTEGRITY_DIGEST_NON_CRYPTO',
          trustStatus: 'UNPROVEN',
          isProductionAuthoritative: false,
          trustAuthorityStatus: 'UNAVAILABLE'
        };
        const result = await gate.execute(certCandidate, { requireProductionAuthority: true });
        setGateResult(result);
        setFeedback(
          `Gate 186 evaluated: ${result.verdict} (Integrity Score: ${result.score}/100, Trust Authority: ${result.trustAuthorityStatus}).`
        );
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        setFeedback(`Error running Gate 186: ${message}`);
      } finally {
        setIsRunning(false);
      }
    }, 250);
  };

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-slate-100 flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <Award className="w-6 h-6 text-emerald-400" />
            <h2 className="text-xl font-bold tracking-tight">Certification Engine & Gate 186</h2>
            <span className="px-2.5 py-0.5 text-xs font-mono bg-amber-950 text-amber-300 border border-amber-800 rounded-full">
              PATCH-SECP-186 (INTEGRITY SCOPE)
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Evaluates engineering truth certificate integrity across CAD, CAM, and CAE pipelines. Production certification requires an external TrustedProducerAuthority.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={handleRunGate186}
            disabled={isRunning}
            className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-indigo-600 hover:from-emerald-500 hover:to-indigo-500 text-white font-medium text-xs rounded-lg transition shadow-md flex items-center gap-2 font-mono"
          >
            {isRunning ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
            {isRunning ? 'Evaluating...' : 'RUN CERT GATE 186'}
          </button>
        </div>
      </div>

      {feedback && (
        <div className="p-3.5 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-amber-300 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-amber-400 animate-pulse" />
            <span>{feedback}</span>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-800 pb-2">
        <button
          onClick={() => setActiveTab('OVERVIEW')}
          className={`px-4 py-2 rounded-lg text-xs font-bold transition flex items-center gap-2 ${activeTab === 'OVERVIEW' ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/40' : 'text-slate-400 hover:bg-slate-800/50'}`}
        >
          <Sliders className="w-3.5 h-3.5" /> Overview
        </button>
        <button
          onClick={() => setActiveTab('CLAIMS')}
          className={`px-4 py-2 rounded-lg text-xs font-bold transition flex items-center gap-2 ${activeTab === 'CLAIMS' ? 'bg-emerald-600/20 text-emerald-400 border border-emerald-500/40' : 'text-slate-400 hover:bg-slate-800/50'}`}
        >
          <FileSignature className="w-3.5 h-3.5" /> Evidence Claims
        </button>
        <button
          onClick={() => setActiveTab('GATE186')}
          className={`px-4 py-2 rounded-lg text-xs font-bold transition flex items-center gap-2 ${activeTab === 'GATE186' ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/40' : 'text-slate-400 hover:bg-slate-800/50'}`}
        >
          <ShieldCheck className="w-3.5 h-3.5" /> Gate 186 Assertions
        </button>
      </div>

      {/* Content */}
      {activeTab === 'OVERVIEW' && (
        <div className="space-y-6">
          {gateResult ? (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-1">
                <span className="text-[10px] text-slate-400 uppercase font-bold">Integrity Score</span>
                <div className="text-2xl font-mono font-bold text-emerald-400 flex items-center gap-2">
                  <Award className="w-5 h-5" /> {gateResult.score} / 100
                </div>
                <span className="text-[10px] text-slate-500">
                  {gateResult.isProductionAuthoritative ? 'Production Authoritative' : `Non-Authoritative (${gateResult.trustAuthorityStatus})`}
                </span>
              </div>

              <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-1">
                <span className="text-[10px] text-slate-400 uppercase font-bold">Checks Passed</span>
                <div className="text-2xl font-mono font-bold text-sky-400">
                  {gateResult.checks.filter(c => c.status === 'PASS').length} / {gateResult.checks.length}
                </div>
                <span className="text-[10px] text-slate-500">Evidence Bound</span>
              </div>

              <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-1">
                <span className="text-[10px] text-slate-400 uppercase font-bold">SHA-256 Root</span>
                <div className="text-xs font-mono text-emerald-400 truncate mt-1">
                  {certRootHash ? `${certRootHash.slice(0, 24)}...` : 'UNCOMPUTED'}
                </div>
                <span className="text-[10px] text-slate-500">Deterministic SHA-256 Digest</span>
              </div>

              <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-1">
                <span className="text-[10px] text-slate-400 uppercase font-bold">Gate 186 Verdict</span>
                <div className={`text-lg font-mono font-bold mt-1 ${
                  gateResult.verdict === 'PASS' ? 'text-emerald-400' : gateResult.verdict === 'UNPROVEN' ? 'text-amber-400' : 'text-rose-400'
                }`}>
                  {gateResult.verdict}
                </div>
                <span className="text-[10px] text-slate-500">
                  {gateResult.passed ? 'Gate 186 Production Certified' : 'Blocked — External Trust Authority Unavailable'}
                </span>
              </div>
            </div>
          ) : (
            <div className="p-12 text-center bg-slate-950 border border-slate-800 rounded-xl text-slate-500 text-xs">
              Click 'RUN CERT GATE 186' to evaluate the engineering truth certificate integrity and canonical trust state.
            </div>
          )}
        </div>
      )}

      {activeTab === 'CLAIMS' && (
        <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl space-y-3">
          <h3 className="text-xs font-bold text-slate-200 uppercase tracking-wider">Claims & Evidence Chain</h3>
          <p className="text-xs text-slate-400">
            Every claim in an engineering certificate requires an unbroken SHA-256 evidence chain from point-cloud capture through B-Rep reconstruction to G-Code verification, plus canonical TrustedProducerAuthority authorization for production claims.
          </p>
        </div>
      )}

      {activeTab === 'GATE186' && (
        <div className="space-y-3">
          {gateResult ? (
            gateResult.checks.map((c) => (
              <div key={c.id} className="p-3.5 bg-slate-950 border border-slate-800 rounded-xl flex items-center justify-between">
                <div className="flex items-center gap-3">
                  {c.status === 'PASS' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <XCircle className="w-4 h-4 text-amber-400" />
                  )}
                  <div>
                    <span className="text-xs font-bold text-white font-mono">{c.id}: </span>
                    <span className="text-xs text-slate-300">{c.description}</span>
                  </div>
                </div>
                <span className={`text-xs font-mono px-2 py-0.5 rounded bg-slate-900 border border-slate-700 ${
                  c.status === 'PASS' ? 'text-emerald-300' : 'text-amber-300'
                }`}>
                  {c.value || c.status}
                </span>
              </div>
            ))
          ) : (
            <div className="p-8 text-center bg-slate-950 border border-slate-800 rounded-xl text-slate-500 text-xs">
              Execute Gate 186 to view checks.
            </div>
          )}
        </div>
      )}
    </div>
  );
};

