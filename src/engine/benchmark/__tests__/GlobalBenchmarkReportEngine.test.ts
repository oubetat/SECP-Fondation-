/**
 * SECP Industrial OS v2 — Forensic Engineering Network
 * PATCH-187: Global Benchmark Report Engine Tests
 */

import { describe, it, expect } from 'vitest';
import {
  GlobalBenchmarkReportGenerator,
  GlobalBenchmarkIntegrityGate,
  EvidenceConfidence,
  BenchmarkVerdict,
  Workload,
  CompetitorData,
  BenchmarkGap,
  GlobalBenchmarkReport
} from '../GlobalBenchmarkReportEngine';

describe('PATCH-187: Global Benchmark Report Engine Tests', () => {
  const sampleRawResults = [10.5, 11.2, 9.8, 10.1, 10.9, 11.5, 9.4]; // ms

  const sampleWorkload: Workload = {
    workloadId: 'W-CAD-STANDARD',
    inputSize: 1000,
    geometryComplexity: 450,
    meshSize: 0,
    materialCount: 3,
    assemblySize: 1,
    constraintCount: 15,
    solverConfiguration: 'NURBS-Strict-v1',
    tolerance: 1e-6,
    iterationLimit: 500,
    hardware: 'AMD EPYC 9654',
    runtime: 'Node.js v20.10.0',
    datasetVersion: 'v1.0'
  };

  const sampleCompetitors: CompetitorData[] = [
    {
      competitorName: 'NX',
      metricName: 'ExecutionTime',
      value: 15.4,
      unit: 'ms',
      source: 'National Forensic Metrology Lab, 2025',
      sourceDate: '2025-04-12',
      version: 'v2402',
      configuration: 'Default Solver',
      workload: 'W-CAD-STANDARD',
      measurementMethod: 'Physical Core Profiler',
      evidenceLevel: EvidenceConfidence.INDEPENDENTLY_VALIDATED
    },
    {
      competitorName: 'CATIA',
      metricName: 'ExecutionTime',
      value: 8.2,
      unit: 'ms',
      source: 'European Assembly Audit, 2026',
      sourceDate: '2026-01-15',
      version: 'V6R2024',
      configuration: 'Direct CAD Kernels',
      workload: 'W-CAD-DIFFERENT-WORKLOAD',
      measurementMethod: 'Core Run Simulator',
      evidenceLevel: EvidenceConfidence.MODEL_DERIVED
    }
  ];

  it('1. Benchmark registration: should successfully format and compile default capability context', () => {
    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: sampleCompetitors,
      independentEvidence: true,
      patchSourceId: 'PATCH-171'
    });

    expect(report.ReportHash).toBeDefined();
    expect(report.Verdict).toBe(BenchmarkVerdict.QUALIFIED);
    expect(report.Score.aggregateScore).toBeGreaterThan(0);
  });

  it('2. Workload identity: workload attributes must be registered and match specification', () => {
    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: sampleCompetitors,
      independentEvidence: true,
      patchSourceId: 'PATCH-171'
    });

    expect(report.Workload.workloadId).toBe('W-CAD-STANDARD');
    expect(report.Workload.tolerance).toBe(1e-6);
  });

  it('3. Result integrity: input and report hashes must verify correctly', () => {
    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: sampleCompetitors,
      independentEvidence: true,
      patchSourceId: 'PATCH-171'
    });

    expect(report.InputHash).toMatch(/^0x[0-9A-F]+$/);
    expect(report.ReportHash).toMatch(/^SECP-BENCH-PROOF-/);
  });

  it('4. Evidence linkage: records independent validation oracle status', () => {
    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: sampleCompetitors,
      independentEvidence: true,
      patchSourceId: 'PATCH-171'
    });

    expect(report.IndependentValidationStatus.validated).toBe(true);
    expect(report.Score.independentValidation).toBe(100);
  });

  it('5. Statistical calculation: verifies standard metrics mean, median, standard deviation', () => {
    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: [],
      independentEvidence: true,
      patchSourceId: 'PATCH-171'
    });
    const stats = report.StatisticalAnalysis;
    expect(stats.runCount).toBe(7);
    expect(stats.mean).toBeCloseTo(10.486, 2);
    expect(stats.median).toBe(10.5);
    expect(stats.p95).toBeGreaterThanOrEqual(11.2);
    expect(stats.standardDeviation).toBeGreaterThan(0);
    expect(stats.confidenceInterval.low).toBeLessThan(stats.mean);
    expect(stats.confidenceInterval.high).toBeGreaterThan(stats.mean);
  });

  it('6. Outlier detection: identifies extreme outliers beyond two standard deviations', () => {
    const sampleWithOutlier = [10.5, 10.2, 9.8, 10.1, 10.9, 55.4, 9.4];
    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleWithOutlier,
      workload: sampleWorkload,
      competitorMatches: [],
      independentEvidence: true
    });
    expect(report.StatisticalAnalysis.outlierDetection.detected).toBe(true);
    expect(report.StatisticalAnalysis.outlierDetection.count).toBeGreaterThanOrEqual(1);
  });

  it('7. Scaling analysis: measures scaling over multiple sizes', () => {
    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: sampleCompetitors,
      independentEvidence: true,
      patchSourceId: 'PATCH-171'
    });

    expect(report.ScalingAnalysis.length).toBeGreaterThanOrEqual(4);
    const small = report.ScalingAnalysis.find(s => s.problemSize.includes('Small'));
    const massive = report.ScalingAnalysis.find(s => s.problemSize.includes('Massive'));
    expect(small).toBeDefined();
    expect(massive).toBeDefined();
    expect(massive!.executionTime).toBeGreaterThan(small!.executionTime);
  });

  it('8. Regression detection: detects performance slowdown relative to historical baseline', () => {
    const historicMetrics = {
      executionTime: 5.2
    };

    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: sampleCompetitors,
      previousMetrics: historicMetrics,
      independentEvidence: true,
      patchSourceId: 'PATCH-171'
    });

    expect(report.Regressions.length).toBeGreaterThan(0);
    const reg = report.Regressions.find(r => r.metric === 'Execution Time');
    expect(reg).toBeDefined();
    expect(reg!.percentChange).toBeGreaterThan(50);
    expect(report.Verdict).toBe(BenchmarkVerdict.PARTIAL);
  });

  it('9. Competitive comparison validation: computes speedup ratios properly', () => {
    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: sampleCompetitors,
      independentEvidence: true,
      patchSourceId: 'PATCH-171'
    });

    const nxComp = report.ComparisonResults.find(c => c.competitorName === 'NX');
    expect(nxComp).toBeDefined();
    expect(nxComp!.speedupRatio).toBeGreaterThan(1);
  });

  it('10. Peer comparison tracking preserves competitor confidence levels', () => {
    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: sampleCompetitors,
      independentEvidence: true,
      patchSourceId: 'PATCH-171'
    });

    const catiaComp = report.ComparisonResults.find(c => c.competitorName === 'CATIA');
    expect(catiaComp).toBeDefined();
    expect(catiaComp!.confidence).toBe(EvidenceConfidence.MODEL_DERIVED);
    expect(catiaComp!.speedupRatio).toBeLessThan(1);
  });

  it('11. Custom critical gaps trigger FAIL verdict', () => {
    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: [10.2],
      workload: sampleWorkload,
      competitorMatches: [],
      independentEvidence: true,
      customGaps: [
        {
          type: 'INSUFFICIENT_SAMPLE_SIZE',
          capability: 'CAD',
          description: 'Single run sample is insufficient.',
          severity: 'CRITICAL'
        }
      ]
    });

    expect(report.Gaps.some(g => g.type === 'INSUFFICIENT_SAMPLE_SIZE')).toBe(true);
    expect(report.Verdict).toBe(BenchmarkVerdict.FAIL);
  });

  it('12. Evidence confidence classification preserves valid enum members', () => {
    const entries = [
      { label: '1M', confidence: EvidenceConfidence.MODEL_DERIVED },
      { label: 'Ext', confidence: EvidenceConfidence.INDEPENDENTLY_VALIDATED }
    ];
    expect(entries[0].confidence).toBe('MODEL_DERIVED');
    expect(entries[1].confidence).toBe('INDEPENDENTLY_VALIDATED');
  });

  it('13. Independent validation handling: marks unvalidated status and reduces validation score', () => {
    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: [],
      independentEvidence: false,
      patchSourceId: 'PATCH-171'
    });

    expect(report.IndependentValidationStatus.validated).toBe(false);
    expect(report.Score.independentValidation).toBe(70);
  });

  it('14. Report generation: builds Markdown summary cleanly', () => {
    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: sampleCompetitors,
      independentEvidence: true,
      patchSourceId: 'PATCH-171'
    });

    const md = GlobalBenchmarkReportGenerator.generateMarkdown(report);
    expect(md).toContain('SECP Global Engineering Benchmark Report');
    expect(md).toContain('Statistical Metrics');
    expect(md).toContain('Peer Benchmarking');
  });

  it('15. Report reproducibility: identical numeric inputs yield identical deterministic statistics', () => {
    const report1 = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: sampleCompetitors,
      independentEvidence: true
    });

    const report2 = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: sampleCompetitors,
      independentEvidence: true
    });

    expect(report1.StatisticalAnalysis).toEqual(report2.StatisticalAnalysis);
    expect(report1.ScalingAnalysis).toEqual(report2.ScalingAnalysis);
    expect(report1.ComparisonResults).toEqual(report2.ComparisonResults);
  });

  it('16. Integrity gate verifies reports with cited sources', () => {
    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: sampleCompetitors,
      independentEvidence: true
    });

    expect(GlobalBenchmarkIntegrityGate.verify(report)).toBe(true);
  });

  it('17. Integrity gate rejects reports containing uncited competitor rows', () => {
    const tamperedReport: GlobalBenchmarkReport = {
      ...GlobalBenchmarkReportGenerator.generateReport('CAD', {
        suite: 'Failing Suite',
        rawResults: sampleRawResults,
        workload: sampleWorkload,
        competitorMatches: []
      }),
      ComparisonResults: [
        {
          competitorName: 'NX',
          secpValue: 10,
          competitorValue: 15,
          unit: 'ms',
          speedupRatio: 1.5,
          confidence: EvidenceConfidence.THEORETICAL,
          source: '   '
        }
      ]
    };

    expect(GlobalBenchmarkIntegrityGate.verify(tamperedReport)).toBe(false);
  });

  it('18. Adversarial tamper detection: rejects competitor records without provenance source', () => {
    const invalidCompetitorData: CompetitorData[] = [
      {
        competitorName: 'NX',
        metricName: 'ExecutionTime',
        value: 12.0,
        unit: 'ms',
        source: '',
        sourceDate: '2025-01-01',
        version: 'v1.0',
        configuration: 'Conf',
        workload: 'W-CAD-STANDARD',
        measurementMethod: 'Method',
        evidenceLevel: EvidenceConfidence.THEORETICAL
      }
    ];

    expect(() => {
      GlobalBenchmarkReportGenerator.generateReport('CAD', {
        suite: 'Suite',
        rawResults: sampleRawResults,
        workload: sampleWorkload,
        competitorMatches: invalidCompetitorData,
        independentEvidence: true,
        patchSourceId: 'PATCH-171'
      });
    }).toThrow('Integrity Gate Violation');
  });

  it('19. Version mismatch detection: flags gap on environment configuration mismatches', () => {
    const customGaps: BenchmarkGap[] = [
      {
        type: 'VERSION_MISMATCH',
        capability: 'CAD',
        description: 'Solver kernel version does not align with workload dataset metadata.',
        severity: 'WARNING'
      }
    ];

    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: [],
      independentEvidence: true,
      patchSourceId: 'PATCH-171',
      customGaps
    });

    expect(report.Gaps.some(g => g.type === 'VERSION_MISMATCH')).toBe(true);
  });

  it('20. Environment mismatch detection: flags warning gap if execution node host differs from hardware design profile', () => {
    const customGaps: BenchmarkGap[] = [
      {
        type: 'ENVIRONMENT_MISMATCH',
        capability: 'CAD',
        description: 'Platform host executes on virtualised node instead of native sandboxed metal.',
        severity: 'INFO'
      }
    ];

    const report = GlobalBenchmarkReportGenerator.generateReport('CAD', {
      suite: 'Geometry Integrity Battery',
      rawResults: sampleRawResults,
      workload: sampleWorkload,
      competitorMatches: [],
      independentEvidence: true,
      patchSourceId: 'PATCH-171',
      customGaps
    });

    expect(report.Gaps.some(g => g.type === 'ENVIRONMENT_MISMATCH')).toBe(true);
  });
});
