import React, { useState, useMemo } from 'react';
import {
  Award,
  ShieldCheck,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  Layers,
  Cpu,
  RefreshCw,
  Search,
  Key,
  Database,
  BookOpen,
  Download,
  Fingerprint,
  Check,
  Globe,
  XCircle,
  Clock
} from 'lucide-react';
import { HardAcceptanceGate350, Gate350ExecutionReport, CertCheckItem } from '../engine/certification/HardAcceptanceGate350';
import { SECPProductionCertificationEngine } from '../engine/certification/SECPProductionCertificationEngine';
import {
  CertificationMaturityLevel,
  ProductionCertificationVerdict,
  CertificationStateMachine,
  CertifiedDomainScope,
  ProofCaseCertificationRecord,
  CertificationRiskItem
} from '../engine/certification/SECPProductionCertificationTypes';
import {
  detectTrustMetadataContradiction,
  evaluateCanonicalTrustConsumption
} from '../engine/trust/CanonicalTrustConsumptionContract';

export interface ProductionCertificationDashboardProps {
  reportOverride?: Gate350ExecutionReport | null;
  engineStateOverride?: CertificationStateMachine | null;
  scopesOverride?: CertifiedDomainScope[];
  proofCasesOverride?: ProofCaseCertificationRecord[];
  risksOverride?: CertificationRiskItem[];
  baselineOverride?: {
    revision: string;
    commit: string;
    certifiedTimestamp: number | null;
  };
}

const PIPELINE_STEPS: Array<{ state: CertificationStateMachine; label: string; desc: string }> = [
  { state: CertificationStateMachine.PREPARING, label: 'PREPARING', desc: 'Gathering Evidence' },
  { state: CertificationStateMachine.BASELINED, label: 'BASELINED', desc: 'Workspace Locked' },
  { state: CertificationStateMachine.TESTING, label: 'TESTING', desc: 'Test Execution' },
  { state: CertificationStateMachine.VERIFYING, label: 'VERIFYING', desc: 'Solver Verification' },
  { state: CertificationStateMachine.VALIDATING, label: 'VALIDATING', desc: 'Empirical Validation' },
  { state: CertificationStateMachine.AUDITING, label: 'AUDITING', desc: 'Invariant Audit' },
  { state: CertificationStateMachine.INDEPENDENT_REVIEW, label: 'INDEP. REVIEW', desc: 'External Review' },
  { state: CertificationStateMachine.CERTIFICATION_REVIEW, label: 'CERT. REVIEW', desc: 'Release Gate' },
  { state: CertificationStateMachine.CERTIFIED, label: 'CERTIFIED', desc: 'Verified Release' }
];

function isHexCommitHash(value: string | undefined | null): boolean {
  return Boolean(value && /^[0-9a-f]{12,40}$/i.test(value.trim()));
}

function formatShortDigest(value: string | undefined | null, length = 14): string {
  if (!value || !value.trim()) return 'UNAVAILABLE';
  return value.length > length ? `${value.slice(0, length)}...` : value;
}

function getCheckStatusBadge(status: CertCheckItem['status']) {
  if (status === 'PASS') {
    return {
      className: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30',
      icon: <CheckCircle2 className="w-3 h-3" />,
      label: 'PASS'
    };
  }
  if (status === 'FAIL') {
    return {
      className: 'bg-rose-500/20 text-rose-300 border border-rose-500/30',
      icon: <XCircle className="w-3 h-3" />,
      label: 'FAIL'
    };
  }
  if (status === 'INVALID') {
    return {
      className: 'bg-rose-500/30 text-rose-200 border border-rose-400/50',
      icon: <ShieldAlert className="w-3 h-3" />,
      label: 'INVALID'
    };
  }
  return {
    className: 'bg-amber-500/20 text-amber-300 border border-amber-500/30',
    icon: <AlertTriangle className="w-3 h-3" />,
    label: 'UNPROVEN'
  };
}

function getScopeStatusClasses(status: CertifiedDomainScope['validationStatus']): string {
  if (status === 'CERTIFIED') {
    return 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
  }
  if (status === 'CONDITIONALLY_CERTIFIED') {
    return 'bg-amber-500/20 text-amber-300 border border-amber-500/30';
  }
  return 'bg-slate-800 text-slate-300 border border-slate-600';
}

function getProofCaseStatusClasses(status: ProofCaseCertificationRecord['workflowStatus']): string {
  if (status === 'Completed & Certified') {
    return 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
  }
  if (status === 'In Progress') {
    return 'bg-amber-500/20 text-amber-300 border border-amber-500/30';
  }
  return 'bg-slate-800 text-slate-300 border border-slate-600';
}

export const ProductionCertificationDashboard: React.FC<ProductionCertificationDashboardProps> = ({
  reportOverride,
  engineStateOverride,
  scopesOverride,
  proofCasesOverride,
  risksOverride,
  baselineOverride
}) => {
  const gate = useMemo(() => HardAcceptanceGate350.getInstance(), []);
  const engine = useMemo(() => SECPProductionCertificationEngine.getInstance(), []);

  const [internalReport, setInternalReport] = useState<Gate350ExecutionReport>(() => gate.executeCertificationGate());
  const [activeTab, setActiveTab] = useState<'SUMMARY' | 'SCOPES' | 'PROOF_CASES' | 'TESTS' | 'RISKS' | 'MANIFEST'>('SUMMARY');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [severityFilter, setSeverityFilter] = useState<string>('ALL');
  const [isRunningGate, setIsRunningGate] = useState(false);

  const report = reportOverride !== undefined ? reportOverride : internalReport;
  const engineState = engineStateOverride !== undefined
    ? (engineStateOverride ?? CertificationStateMachine.PREPARING)
    : engine.getCurrentState();
  const scopes = scopesOverride ?? engine.getCertifiedScopes();
  const proofCases = proofCasesOverride ?? engine.getProofCases();
  const risks = risksOverride ?? engine.getRiskRegister();
  const baselineDetails = baselineOverride ?? engine.getBaselineDetails();

  const totalChecks = report?.totalChecks ?? 0;
  const passedChecks = report?.passedChecks ?? 0;
  const failedChecks = report?.failedChecks ?? 0;
  const invalidChecks = report?.invalidChecks ?? 0;
  const unprovenChecks = report?.unprovenChecks ?? (report ? Math.max(0, totalChecks - passedChecks - failedChecks - invalidChecks) : 0);
  const results = report?.results ?? [];
  const manifest = report?.manifest ?? null;

  const openRisks = useMemo(() => risks.filter(r => r.status === 'OPEN'), [risks]);
  const openCriticalRisks = useMemo(
    () => openRisks.filter(r => r.severity === 'CRITICAL'),
    [openRisks]
  );

  const certifiedScopesCount = useMemo(
    () => scopes.filter(s => s.validationStatus === 'CERTIFIED').length,
    [scopes]
  );
  const completedProofCasesCount = useMemo(
    () => proofCases.filter(p => p.workflowStatus === 'Completed & Certified').length,
    [proofCases]
  );

  const signatureStatus = manifest?.signatureStatus ?? 'UNAVAILABLE';
  const hasAuthenticSignature = Boolean(
    manifest &&
    signatureStatus === 'AUTHENTIC' &&
    manifest.cryptographicSignature &&
    manifest.cryptographicSignature.trim().length > 0
  );
  const hasEvidenceAnchor = Boolean(manifest && manifest.evidenceBusBlockHeight > 0);
  const hasCompleteChecks = Boolean(
    report &&
    totalChecks > 0 &&
    report.passed === true &&
    passedChecks === totalChecks &&
    failedChecks === 0 &&
    invalidChecks === 0 &&
    unprovenChecks === 0
  );

  // Strict fail-closed derivation: UI never claims CERTIFIED or LEVEL_7 unless every canonical condition
  // AND the Canonical Trust Consumption Contract are satisfied with zero contradictions.
  const trustContradictions = useMemo(
    () => (report ? [...detectTrustMetadataContradiction(report), ...detectTrustMetadataContradiction(manifest)] : []),
    [report, manifest]
  );

  const trustContractDecision = useMemo(() => {
    if (!report) {
      return null;
    }
    return evaluateCanonicalTrustConsumption({
      integrityStatus: failedChecks > 0 || invalidChecks > 0 ? 'FAILED' : hasCompleteChecks ? 'INTACT' : 'UNPROVEN',
      signatureStatus:
        signatureStatus === 'AUTHENTIC'
          ? 'AUTHENTIC'
          : signatureStatus === 'INVALID'
            ? 'INVALID'
            : signatureStatus === 'UNAVAILABLE'
              ? 'UNAVAILABLE'
              : 'UNPROVEN',
      hasSignatureBytes: Boolean(manifest?.cryptographicSignature && manifest.cryptographicSignature.trim().length > 0),
      producerAuthorizationStatus:
        report.trustStatus === 'PASS' && report.isProductionAuthoritative === true
          ? 'AUTHORIZED'
          : report.trustStatus === 'FAIL' || report.trustStatus === 'INVALID'
            ? 'UNAUTHORIZED'
            : 'UNPROVEN',
      trustAuthorityStatus: report.trustAuthorityStatus,
      isProductionAuthoritative: report.isProductionAuthoritative,
      engineeringValidationStatus: failedChecks > 0 ? 'FAILED' : hasCompleteChecks ? 'VALIDATED' : 'UNPROVEN',
      trustStatus: report.trustStatus,
      certificationStatus: report.verdict,
      requireProductionAuthority: true
    });
  }, [report, manifest, failedChecks, invalidChecks, hasCompleteChecks, signatureStatus]);

  const isVerifiedCertified = Boolean(
    report &&
    report.verdict === ProductionCertificationVerdict.CERTIFIED &&
    report.maturityTier === CertificationMaturityLevel.LEVEL_7 &&
    engineState === CertificationStateMachine.CERTIFIED &&
    hasCompleteChecks &&
    hasAuthenticSignature &&
    openCriticalRisks.length === 0 &&
    trustContradictions.length === 0 &&
    trustContractDecision?.eligibleForProductionCertification === true &&
    trustContractDecision?.isProductionAuthoritative === true
  );

  const isClaimRejected = Boolean(
    report &&
    (report.verdict === ProductionCertificationVerdict.CERTIFIED ||
      report.maturityTier === CertificationMaturityLevel.LEVEL_7) &&
    !isVerifiedCertified
  );

  const effectiveVerdictLabel = isVerifiedCertified
    ? ProductionCertificationVerdict.CERTIFIED
    : !report || totalChecks === 0
      ? 'UNPROVEN'
      : ProductionCertificationVerdict.NOT_CERTIFIED;

  const effectiveMaturityLabel = isVerifiedCertified
    ? report!.maturityTier
    : report && report.maturityTier !== CertificationMaturityLevel.LEVEL_7
      ? report.maturityTier
      : CertificationMaturityLevel.LEVEL_0;

  const currentStepIndex = PIPELINE_STEPS.findIndex(s => s.state === engineState);
  const baselineCommitDisplay = isHexCommitHash(baselineDetails.commit)
    ? baselineDetails.commit.slice(0, 8)
    : (baselineDetails.commit || 'UNAVAILABLE');
  const manifestTimestampDisplay = manifest?.timestamp
    ? new Date(manifest.timestamp).toISOString()
    : 'UNAVAILABLE';

  const handleRunLiveCertification = () => {
    setIsRunningGate(true);
    setTimeout(() => {
      const newReport = gate.executeCertificationGate();
      setInternalReport(newReport);
      setIsRunningGate(false);
    }, 300);
  };

  const filteredTests = useMemo(() => {
    return results.filter(item => {
      const matchesSearch = item.id.toLowerCase().includes(searchTerm.toLowerCase()) ||
                            item.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                            item.details.toLowerCase().includes(searchTerm.toLowerCase());
      const matchesCategory = categoryFilter === 'ALL' || item.category === categoryFilter;
      const matchesSeverity = severityFilter === 'ALL' || item.severity === severityFilter;
      return matchesSearch && matchesCategory && matchesSeverity;
    });
  }, [results, searchTerm, categoryFilter, severityFilter]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    results.forEach(r => set.add(r.category));
    return Array.from(set);
  }, [results]);

  const downloadManifestJson = () => {
    if (!report) return;
    const dataStr = 'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(report, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute(
      'download',
      `SECP_GATE350_REPORT_${manifest?.certificationRunId ?? 'UNPROVEN'}.json`
    );
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  return (
    <div className="flex flex-col h-full bg-slate-950 text-slate-100 p-6 overflow-y-auto font-sans">
      {/* Top Banner Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between pb-6 border-b border-slate-800 gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="px-2.5 py-1 text-xs font-bold font-mono tracking-wider uppercase bg-slate-800 text-slate-200 border border-slate-700 rounded flex items-center gap-1.5">
              <Award className="w-3.5 h-3.5" /> GATE 350 STATUS
            </span>
            <span
              data-testid="certification-status-badge"
              className={`px-2.5 py-1 text-xs font-bold font-mono tracking-wider uppercase rounded flex items-center gap-1.5 ${
                isVerifiedCertified
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                  : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
              }`}
            >
              {isVerifiedCertified ? (
                <ShieldCheck className="w-3.5 h-3.5" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5" />
              )}
              {isVerifiedCertified
                ? `${effectiveMaturityLabel} — ${effectiveVerdictLabel}`
                : `${effectiveVerdictLabel === 'UNPROVEN' ? 'UNPROVEN' : 'NOT CERTIFIED'} — ${effectiveMaturityLabel}`}
            </span>
            <span className="text-xs text-slate-400 font-mono">
              Baseline: <strong className="text-slate-200">{baselineDetails.revision || 'UNAVAILABLE'}</strong> | Git:{' '}
              <strong className="text-slate-200">{baselineCommitDisplay}</strong>
            </span>
          </div>
          <h1 className="text-2xl font-black tracking-tight text-white mt-1.5 flex items-center gap-2.5">
            <Award className={`w-7 h-7 ${isVerifiedCertified ? 'text-emerald-400' : 'text-amber-400'}`} />
            SECP Production Certification Gate
          </h1>
          <p className="text-sm text-slate-400 mt-1 max-w-4xl">
            {isVerifiedCertified
              ? 'All canonical Gate 350 checks, authentic signature verification, and critical risk closure requirements are satisfied.'
              : 'Displays canonical Gate 350 evaluation state directly from the engine. Missing checks, open critical risks, or missing cryptographic signatures fail closed to NOT CERTIFIED / UNPROVEN.'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={downloadManifestJson}
            disabled={!report}
            className="px-3.5 py-2 text-xs font-bold font-mono text-slate-300 bg-slate-900 hover:bg-slate-800 border border-slate-700 rounded transition flex items-center gap-2 disabled:opacity-50"
          >
            <Download className="w-4 h-4 text-slate-400" /> Export Report JSON
          </button>
          <button
            onClick={handleRunLiveCertification}
            disabled={isRunningGate || reportOverride !== undefined}
            className="px-4 py-2 text-xs font-bold font-mono text-slate-950 bg-gradient-to-r from-amber-400 to-amber-300 hover:from-amber-300 hover:to-amber-200 rounded shadow-lg transition flex items-center gap-2 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isRunningGate ? 'animate-spin' : ''}`} />
            {isRunningGate ? `Evaluating ${totalChecks} Gate Checks...` : 'Re-Run Gate Evaluation'}
          </button>
        </div>
      </div>

      {/* State Machine Stepper */}
      <div className="my-6 bg-slate-900/90 border border-slate-800 rounded-xl p-4">
        <div className="text-xs font-mono font-bold text-slate-400 uppercase tracking-wider mb-3 flex flex-wrap items-center justify-between gap-2">
          <span>Certification Pipeline State Machine</span>
          <span
            className={`font-bold flex items-center gap-1.5 ${
              isVerifiedCertified
                ? 'text-emerald-400'
                : engineState === CertificationStateMachine.FAILED
                  ? 'text-rose-400'
                  : 'text-amber-400'
            }`}
          >
            {isVerifiedCertified ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <Clock className="w-3.5 h-3.5" />
            )}
            Pipeline State: {engineState === CertificationStateMachine.CERTIFIED && !isVerifiedCertified ? 'UNPROVEN' : engineState}
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 lg:grid-cols-9 gap-2">
          {PIPELINE_STEPS.map((step, idx) => {
            const isCertifiedStep = step.state === CertificationStateMachine.CERTIFIED;
            const isCompleted = isCertifiedStep
              ? isVerifiedCertified
              : currentStepIndex > idx && engineState !== CertificationStateMachine.FAILED;
            const isCurrent = step.state === engineState && !(isCertifiedStep && !isVerifiedCertified);

            return (
              <div
                key={step.state}
                className={`bg-slate-950 rounded-lg p-2.5 text-center flex flex-col justify-between border ${
                  isCompleted
                    ? 'border-emerald-500/40'
                    : isCurrent
                      ? 'border-amber-500/50'
                      : 'border-slate-800'
                }`}
              >
                <div
                  className={`flex items-center justify-center gap-1 text-[10px] font-bold font-mono ${
                    isCompleted
                      ? 'text-emerald-400'
                      : isCurrent
                        ? 'text-amber-300'
                        : 'text-slate-500'
                  }`}
                >
                  {isCompleted ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : isCurrent ? (
                    <Clock className="w-3 h-3 text-amber-300" />
                  ) : null}
                  {step.label}
                </div>
                <div className="text-[10px] text-slate-500 mt-1 font-mono">{step.desc}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4 mb-6">
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
          <div className="text-xs font-mono text-slate-400 uppercase tracking-wider flex items-center justify-between">
            Official Verdict
            {isVerifiedCertified ? (
              <Award className="w-4 h-4 text-emerald-400" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-rose-400" />
            )}
          </div>
          <div
            data-testid="kpi-verdict"
            className={`mt-2 text-xl font-black ${isVerifiedCertified ? 'text-emerald-400' : 'text-rose-400'}`}
          >
            {effectiveVerdictLabel}
          </div>
          <div className="mt-1 text-xs text-slate-400 font-mono">
            {isClaimRejected
              ? 'Unproven claim rejected (fail-closed)'
              : isVerifiedCertified
                ? 'Verified against Gate 350 criteria'
                : unprovenChecks > 0
                  ? `${unprovenChecks} unproven check(s) remain`
                  : failedChecks > 0
                    ? `${failedChecks} failed check(s) remain`
                    : 'Missing required verification evidence'}
          </div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
          <div className="text-xs font-mono text-slate-400 uppercase tracking-wider flex items-center justify-between">
            Maturity Classification
            <ShieldCheck className={`w-4 h-4 ${isVerifiedCertified ? 'text-emerald-400' : 'text-slate-400'}`} />
          </div>
          <div
            data-testid="kpi-maturity"
            className={`mt-2 text-sm font-black truncate ${isVerifiedCertified ? 'text-emerald-400' : 'text-slate-200'}`}
          >
            {effectiveMaturityLabel}
          </div>
          <div className="mt-1 text-xs text-slate-400 font-mono">
            {isVerifiedCertified ? 'Verified production maturity' : 'Not certified for production'}
          </div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
          <div className="text-xs font-mono text-slate-400 uppercase tracking-wider flex items-center justify-between">
            Gate 350 Checks
            <CheckCircle2 className="w-4 h-4 text-sky-400" />
          </div>
          <div className="mt-2 text-2xl font-black text-white flex items-baseline gap-1.5">
            <span className={passedChecks === totalChecks && totalChecks > 0 ? 'text-emerald-400' : 'text-amber-300'}>
              {passedChecks}
            </span>
            <span className="text-slate-500 text-sm">/ {totalChecks} PASS</span>
          </div>
          <div
            className={`mt-1 text-xs font-mono ${
              failedChecks > 0 || invalidChecks > 0 ? 'text-rose-400' : unprovenChecks > 0 ? 'text-amber-300' : 'text-emerald-400'
            }`}
          >
            {failedChecks} Fail, {unprovenChecks} Unproven{invalidChecks > 0 ? `, ${invalidChecks} Invalid` : ''}
          </div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
          <div className="text-xs font-mono text-slate-400 uppercase tracking-wider flex items-center justify-between">
            Proof Cases
            <Cpu className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="mt-2 text-2xl font-black text-indigo-300">
            {completedProofCasesCount} / {proofCases.length}
          </div>
          <div className="mt-1 text-xs text-slate-400 font-mono">
            {proofCases.length - completedProofCasesCount} Unproven / Pending
          </div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
          <div className="text-xs font-mono text-slate-400 uppercase tracking-wider flex items-center justify-between">
            Evidence Bus Anchor
            <Fingerprint className="w-4 h-4 text-teal-400" />
          </div>
          <div className="mt-2 text-sm font-mono font-bold text-slate-200 truncate">
            {hasEvidenceAnchor ? `Block #${manifest!.evidenceBusBlockHeight}` : 'UNAVAILABLE'}
          </div>
          <div className="mt-1 text-xs text-slate-400 font-mono truncate">
            Sig: {signatureStatus}
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 pb-3">
        <button
          onClick={() => setActiveTab('SUMMARY')}
          className={`px-4 py-2 text-xs font-bold font-mono rounded-lg transition flex items-center gap-2 ${
            activeTab === 'SUMMARY'
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <Layers className="w-4 h-4" /> Summary & Status
        </button>
        <button
          onClick={() => setActiveTab('SCOPES')}
          className={`px-4 py-2 text-xs font-bold font-mono rounded-lg transition flex items-center gap-2 ${
            activeTab === 'SCOPES'
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <Globe className="w-4 h-4" /> Domain Scopes ({certifiedScopesCount}/{scopes.length})
        </button>
        <button
          onClick={() => setActiveTab('PROOF_CASES')}
          className={`px-4 py-2 text-xs font-bold font-mono rounded-lg transition flex items-center gap-2 ${
            activeTab === 'PROOF_CASES'
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <Cpu className="w-4 h-4" /> Proof Cases ({proofCases.length})
        </button>
        <button
          onClick={() => setActiveTab('TESTS')}
          className={`px-4 py-2 text-xs font-bold font-mono rounded-lg transition flex items-center gap-2 ${
            activeTab === 'TESTS'
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <CheckCircle2 className="w-4 h-4" /> Gate Checks ({results.length})
        </button>
        <button
          onClick={() => setActiveTab('RISKS')}
          className={`px-4 py-2 text-xs font-bold font-mono rounded-lg transition flex items-center gap-2 ${
            activeTab === 'RISKS'
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <BookOpen className="w-4 h-4" /> Risk Register ({openRisks.length} Open)
        </button>
        <button
          onClick={() => setActiveTab('MANIFEST')}
          className={`px-4 py-2 text-xs font-bold font-mono rounded-lg transition flex items-center gap-2 ${
            activeTab === 'MANIFEST'
              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
          }`}
        >
          <Database className="w-4 h-4" /> Manifest
        </button>
      </div>

      {/* Tab Contents */}
      <div className="mt-6 flex-1">
        {/* Tab 1: Certification Summary */}
        {activeTab === 'SUMMARY' && (
          <div className="space-y-6">
            <div
              className={`bg-slate-900/80 border rounded-xl p-6 ${
                isVerifiedCertified ? 'border-emerald-500/40' : 'border-rose-500/40'
              }`}
            >
              <h3
                className={`text-sm font-bold font-mono uppercase tracking-wider mb-2 flex items-center gap-2 ${
                  isVerifiedCertified ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {isVerifiedCertified ? (
                  <ShieldCheck className="w-4 h-4" />
                ) : (
                  <ShieldAlert className="w-4 h-4" />
                )}
                Certification Status Statement
              </h3>
              {isVerifiedCertified ? (
                <p className="text-xs text-slate-300 leading-relaxed">
                  All {totalChecks} Gate 350 checks passed with zero failures and zero unproven entries, an authentic cryptographic
                  signature is present, and zero critical risks remain open.
                </p>
              ) : (
                <p className="text-xs text-slate-300 leading-relaxed">
                  Current status is <strong>{effectiveVerdictLabel}</strong> ({effectiveMaturityLabel}). Production certification is
                  withheld because canonical verification evidence is incomplete or unavailable: {passedChecks}/{totalChecks} checks
                  passed, {failedChecks} failed, {unprovenChecks} unproven, signature status is <strong>{signatureStatus}</strong>,
                  and <strong>{openCriticalRisks.length}</strong> critical risk(s) remain open.
                </p>
              )}

              <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4 font-mono text-xs">
                <div className="bg-slate-950 p-4 rounded-lg border border-slate-800">
                  <div className="text-slate-300 font-bold">1. Gate Check Execution</div>
                  <div className="text-slate-400 text-[11px] mt-1">
                    {passedChecks} passed, {failedChecks} failed, {unprovenChecks} unproven out of {totalChecks} registered checks.
                  </div>
                </div>
                <div className="bg-slate-950 p-4 rounded-lg border border-slate-800">
                  <div className="text-slate-300 font-bold">2. Cryptographic Signature</div>
                  <div className="text-slate-400 text-[11px] mt-1">
                    Status: {signatureStatus}. Evidence Bus Anchor:{' '}
                    {hasEvidenceAnchor ? `Block #${manifest!.evidenceBusBlockHeight}` : 'UNAVAILABLE'}.
                  </div>
                </div>
                <div className="bg-slate-950 p-4 rounded-lg border border-slate-800">
                  <div className="text-slate-300 font-bold">3. Open Risk Blockers</div>
                  <div className="text-slate-400 text-[11px] mt-1">
                    {openCriticalRisks.length} critical open risk(s) out of {openRisks.length} total open ({risks.length} tracked).
                  </div>
                </div>
              </div>
            </div>

            {/* Derived Truth Chain */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-6">
              <h3 className="text-xs font-bold font-mono text-slate-300 uppercase tracking-wider mb-3 flex items-center gap-2">
                <Layers className="w-4 h-4 text-teal-400" /> Certification Evidence Chain (Canonical Engine Status)
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                {[
                  'BASELINE',
                  'GATE CHECKS',
                  'DOMAIN SCOPES',
                  'PROOF CASES',
                  'RISK REGISTER',
                  'SIGNATURE',
                  effectiveVerdictLabel
                ].map((item, idx, arr) => {
                  const isFinal = idx === arr.length - 1;
                  return (
                    <React.Fragment key={idx}>
                      <span
                        className={`px-2.5 py-1 rounded border font-bold ${
                          isFinal
                            ? isVerifiedCertified
                              ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                              : 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                            : 'bg-slate-950 border-slate-800 text-slate-200'
                        }`}
                      >
                        {item}
                      </span>
                      {idx < arr.length - 1 && (
                        <span className="text-slate-500 font-bold">→</span>
                      )}
                    </React.Fragment>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Domain Scopes & Boundaries */}
        {activeTab === 'SCOPES' && (
          <div className="bg-slate-900/80 border border-slate-800 rounded-xl overflow-hidden font-mono">
            <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-slate-300 uppercase tracking-wider">
                Declared Domain Scopes vs Out-of-Scope Boundaries ({certifiedScopesCount}/{scopes.length} Certified)
              </h3>
              <span className="text-xs text-slate-400">
                Statuses reflect engine-reported validation state
              </span>
            </div>

            <div className="divide-y divide-slate-800">
              {scopes.map((scope, idx) => (
                <div key={idx} className="p-4 hover:bg-slate-800/30 transition space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className={`px-2 py-0.5 rounded font-bold text-[10px] ${getScopeStatusClasses(scope.validationStatus)}`}>
                        {scope.validationStatus}
                      </span>
                      <span className="font-bold text-white text-xs">{scope.domain}</span>
                    </div>
                    <span className="text-slate-400 text-[10px] bg-slate-950 px-2 py-0.5 rounded border border-slate-800">
                      Tol: <strong className="text-amber-300">{scope.numericalTolerance}</strong> | Evidence:{' '}
                      <strong className="text-slate-200">{scope.verificationEvidenceId || 'UNVERIFIED'}</strong>
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-1">
                    <div className="bg-slate-950 p-3 rounded border border-slate-800">
                      <div
                        className={`font-bold text-[11px] mb-1 flex items-center gap-1.5 ${
                          scope.validationStatus === 'CERTIFIED' ? 'text-emerald-400' : 'text-slate-300'
                        }`}
                      >
                        {scope.validationStatus === 'CERTIFIED' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                        )}
                        {scope.validationStatus === 'CERTIFIED'
                          ? 'Certified Engineering Scope'
                          : 'Target Engineering Scope (Unverified)'}
                      </div>
                      <div className="text-slate-300 text-[11px] leading-relaxed">
                        {scope.certifiedScope}
                      </div>
                    </div>

                    <div className="bg-slate-950 p-3 rounded border border-amber-500/20">
                      <div className="text-amber-400 font-bold text-[11px] mb-1 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5" /> Out-of-Scope Operational Boundary
                      </div>
                      <div className="text-slate-400 text-[11px] leading-relaxed">
                        {scope.outOfScopeBoundary}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab 3: Proof Cases */}
        {activeTab === 'PROOF_CASES' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 font-mono">
            {proofCases.map(item => (
              <div key={item.caseId} className="bg-slate-900/80 border border-slate-800 rounded-xl p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2 gap-2">
                  <div>
                    <span className="text-[10px] text-amber-400 font-bold">{item.caseId}</span>
                    <h4 className="text-xs font-bold text-white mt-0.5">{item.name}</h4>
                  </div>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold shrink-0 ${getProofCaseStatusClasses(item.workflowStatus)}`}>
                    {item.workflowStatus}
                  </span>
                </div>

                <div className="space-y-1.5 text-xs text-slate-300">
                  <div className="flex justify-between">
                    <span className="text-slate-500">Industry:</span>
                    <span className="text-slate-200 font-bold">{item.industryCategory}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Part Count:</span>
                    <span className="text-sky-300 font-bold">{item.partsCount.toLocaleString()} components</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500">Multiphysics Coupled:</span>
                    <span className="text-indigo-300 text-[11px] text-right font-bold">{item.physicsCoupled}</span>
                  </div>
                  <div className="flex justify-between pt-1 border-t border-slate-800/80 text-[10px]">
                    <span className="text-slate-500">Evidence Digest:</span>
                    <span className={item.evidenceMerkle ? 'text-teal-300 font-mono' : 'text-slate-500 font-mono'}>
                      {formatShortDigest(item.evidenceMerkle, 16)}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Tab 4: Gate Checks */}
        {activeTab === 'TESTS' && (
          <div className="space-y-4">
            {/* Filter bar */}
            <div className="flex flex-col md:flex-row gap-3 items-center justify-between bg-slate-900/80 p-3 rounded-lg border border-slate-800 font-mono text-xs">
              <div className="relative flex-1 w-full">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Filter by check ID, requirement name, or details..."
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-3 py-1.5 bg-slate-950 border border-slate-800 rounded text-xs font-mono text-slate-200 focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="flex gap-2 w-full md:w-auto">
                <select
                  value={categoryFilter}
                  onChange={e => setCategoryFilter(e.target.value)}
                  className="bg-slate-950 border border-slate-800 text-xs font-mono text-slate-300 rounded px-2.5 py-1.5 focus:outline-none"
                >
                  <option value="ALL">All Categories ({results.length})</option>
                  {categories.map(cat => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>

                <select
                  value={severityFilter}
                  onChange={e => setSeverityFilter(e.target.value)}
                  className="bg-slate-950 border border-slate-800 text-xs font-mono text-slate-300 rounded px-2.5 py-1.5 focus:outline-none"
                >
                  <option value="ALL">All Severities</option>
                  <option value="CRITICAL">CRITICAL</option>
                  <option value="HIGH">HIGH</option>
                </select>
              </div>
            </div>

            {/* Checks Table */}
            <div className="bg-slate-900/80 border border-slate-800 rounded-xl overflow-hidden font-mono text-xs">
              <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
                <table className="w-full text-left">
                  <thead className="bg-slate-950 text-slate-400 sticky top-0 border-b border-slate-800 z-10">
                    <tr>
                      <th className="p-3">Status</th>
                      <th className="p-3">Requirement Identifier</th>
                      <th className="p-3">Scope & Description</th>
                      <th className="p-3">Category</th>
                      <th className="p-3">Severity</th>
                      <th className="p-3">Latency</th>
                      <th className="p-3">Evidence Digest</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800">
                    {filteredTests.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-6 text-center text-slate-500">
                          No gate check results available.
                        </td>
                      </tr>
                    ) : (
                      filteredTests.map(test => {
                        const badge = getCheckStatusBadge(test.status);
                        return (
                          <tr key={test.id} className="hover:bg-slate-800/40">
                            <td className="p-3">
                              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold ${badge.className}`}>
                                {badge.icon} {badge.label}
                              </span>
                            </td>
                            <td className="p-3 font-bold text-amber-300">
                              {test.id}
                            </td>
                            <td className="p-3 text-slate-300">
                              <div className="font-bold text-white">{test.name}</div>
                              <div className="text-[11px] text-slate-400 mt-0.5">{test.details}</div>
                            </td>
                            <td className="p-3">
                              <span className="px-2 py-0.5 rounded bg-slate-800 text-[10px] border border-slate-700 text-slate-300">
                                {test.category}
                              </span>
                            </td>
                            <td className="p-3">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                test.severity === 'CRITICAL' ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30' :
                                'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                              }`}>
                                {test.severity}
                              </span>
                            </td>
                            <td className="p-3 text-slate-400 text-[11px]">
                              {test.status === 'UNPROVEN' && test.executionMs === 0 ? '—' : `${test.executionMs}ms`}
                            </td>
                            <td className="p-3 text-slate-500 text-[10px]">
                              {formatShortDigest(test.evidenceDigest, 14)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Tab 5: Risk Register */}
        {activeTab === 'RISKS' && (
          <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-5 font-mono space-y-4">
            <h3 className="text-xs font-bold text-amber-400 uppercase tracking-wider flex items-center gap-2">
              <BookOpen className="w-4 h-4" /> Production Certification Risk Register
            </h3>
            <p className={`text-xs ${openCriticalRisks.length > 0 ? 'text-rose-300' : 'text-slate-400'}`}>
              {openCriticalRisks.length > 0
                ? `${openCriticalRisks.length} critical open blocker(s) detected (${openRisks.length} of ${risks.length} risks remain OPEN).`
                : openRisks.length > 0
                  ? `${openRisks.length} of ${risks.length} risks remain OPEN (0 critical).`
                  : `0 open risks across ${risks.length} tracked item(s).`}
            </p>

            <div className="space-y-3">
              {risks.map(risk => {
                const isOpen = risk.status === 'OPEN';
                return (
                  <div
                    key={risk.riskId}
                    className={`bg-slate-950 p-4 rounded-lg border space-y-2 ${
                      isOpen && risk.severity === 'CRITICAL' ? 'border-rose-500/40' : 'border-slate-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-amber-400 font-bold text-xs">{risk.riskId}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            risk.severity === 'CRITICAL'
                              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                              : risk.severity === 'HIGH'
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                : 'bg-slate-800 text-slate-300 border border-slate-700'
                          }`}
                        >
                          {risk.severity}
                        </span>
                        <span className="text-white font-bold text-xs">{risk.title}</span>
                      </div>
                      <span
                        className={`font-bold text-[10px] flex items-center gap-1 ${
                          isOpen ? 'text-rose-400' : 'text-emerald-400'
                        }`}
                      >
                        {isOpen ? (
                          <AlertTriangle className="w-3 h-3" />
                        ) : (
                          <CheckCircle2 className="w-3 h-3" />
                        )}
                        {risk.status} / {risk.residualRisk}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs text-slate-400 pt-1">
                      <div><strong className="text-slate-300">Impact:</strong> {risk.impact}</div>
                      <div><strong className="text-slate-300">Mitigation:</strong> {risk.mitigation}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Tab 6: Manifest */}
        {activeTab === 'MANIFEST' && (
          <div className="bg-slate-900/80 border border-slate-800 rounded-xl p-6 space-y-4 font-mono">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Database className="w-4 h-4 text-teal-400" /> SECP Gate 350 Manifest
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  {hasAuthenticSignature && hasEvidenceAnchor
                    ? `Signed manifest anchored into Evidence Bus Block #${manifest!.evidenceBusBlockHeight}.`
                    : `Unsigned / unanchored manifest (signatureStatus: ${signatureStatus}, Evidence Bus Anchor: ${
                        hasEvidenceAnchor ? `Block #${manifest!.evidenceBusBlockHeight}` : 'UNAVAILABLE'
                      }).`}
                </p>
              </div>
              <button
                onClick={downloadManifestJson}
                disabled={!report}
                className="px-3 py-1.5 bg-teal-500/20 text-teal-300 border border-teal-500/30 rounded text-xs font-bold hover:bg-teal-500/30 transition flex items-center gap-1.5 disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" /> Download Manifest JSON
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="bg-slate-950 p-4 rounded-lg border border-slate-800 space-y-2">
                <div className="text-slate-400">Certification Run ID:</div>
                <div className="text-white font-bold">{manifest?.certificationRunId || 'UNAVAILABLE'}</div>

                <div className="text-slate-400 pt-2">Repository Revision:</div>
                <div className="text-white font-bold">{manifest?.repositoryRevision || 'UNAVAILABLE'}</div>

                <div className="text-slate-400 pt-2">Git Commit Hash:</div>
                <div className="text-white font-bold text-[11px]">{manifest?.gitCommitHash || 'UNAVAILABLE'}</div>

                <div className="text-slate-400 pt-2">Kernel Version:</div>
                <div className="text-white font-bold">{manifest?.kernelVersion || 'UNAVAILABLE'}</div>
              </div>

              <div className="bg-slate-950 p-4 rounded-lg border border-slate-800 space-y-2">
                <div className="text-slate-400">Payload Digest (SHA-256):</div>
                <div className="text-amber-300 font-bold text-[11px] break-all">
                  {manifest?.evidencePackageHash || 'UNAVAILABLE'}
                </div>

                <div className="text-slate-400 pt-2">Cryptographic Signature ({signatureStatus}):</div>
                <div className={`font-bold text-[11px] break-all ${hasAuthenticSignature ? 'text-teal-300' : 'text-rose-400'}`}>
                  {manifest?.cryptographicSignature ? manifest.cryptographicSignature : `UNAVAILABLE (${signatureStatus})`}
                </div>

                <div className="text-slate-400 pt-2">Evaluation Timestamp:</div>
                <div className="text-slate-200">{manifestTimestampDisplay}</div>
              </div>
            </div>

            <div className="bg-slate-950 p-4 rounded-lg border border-slate-800">
              <div className="text-xs text-slate-400 uppercase tracking-wider mb-2 font-bold flex items-center gap-2">
                <Key className="w-3.5 h-3.5 text-amber-400" /> External Verification Status
              </div>
              {isVerifiedCertified && hasEvidenceAnchor && manifest ? (
                <pre className="text-[11px] text-emerald-400 bg-slate-900 p-3 rounded overflow-x-auto">
{`secp-cert-cli verify --run-id ${manifest.certificationRunId} \\
  --merkle-root ${manifest.evidencePackageHash} \\
  --block ${manifest.evidenceBusBlockHeight}`}
                </pre>
              ) : (
                <div className="text-[11px] text-amber-300 bg-slate-900 p-3 rounded border border-amber-500/20">
                  CLI verification unavailable: manifest is not cryptographically signed with a trusted production key or anchored to an Evidence Bus block.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

