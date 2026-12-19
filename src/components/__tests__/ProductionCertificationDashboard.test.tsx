// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react';
import { ProductionCertificationDashboard } from '../ProductionCertificationDashboard';
import { HardAcceptanceGate350, Gate350ExecutionReport } from '../../engine/certification/HardAcceptanceGate350';
import {
  CertificationMaturityLevel,
  CertificationStateMachine,
  ProductionCertificationVerdict
} from '../../engine/certification/SECPProductionCertificationTypes';

afterEach(() => {
  cleanup();
});

function buildUnverifiedClaimReport(overrides?: Partial<Gate350ExecutionReport>): Gate350ExecutionReport {
  const base = HardAcceptanceGate350.getInstance().executeCertificationGate();
  return {
    ...base,
    passed: true,
    passedChecks: base.totalChecks,
    failedChecks: 0,
    unprovenChecks: 0,
    verdict: ProductionCertificationVerdict.CERTIFIED,
    maturityTier: CertificationMaturityLevel.LEVEL_7,
    truthScore: 100,
    manifest: {
      ...base.manifest,
      verdict: ProductionCertificationVerdict.CERTIFIED,
      maturityTier: CertificationMaturityLevel.LEVEL_7,
      passedChecks: base.totalChecks,
      unprovenChecks: 0,
      signatureStatus: 'UNAVAILABLE',
      cryptographicSignature: '',
      evidenceBusBlockHeight: 0
    },
    ...overrides
  };
}

describe('ProductionCertificationDashboard — SECP-PRODUCTION-CERTIFICATION-DASHBOARD-TRUTH-ALIGNMENT-001', () => {
  it('renders honest NOT_CERTIFIED / UNPROVEN / LEVEL_0 state from the real engine with zero misleading claims across all tabs', () => {
    const realReport = HardAcceptanceGate350.getInstance().executeCertificationGate();
    const { container } = render(<ProductionCertificationDashboard />);

    // Banner and KPIs must fail closed
    const badge = screen.getByTestId('certification-status-badge');
    expect(badge.textContent).toContain('NOT CERTIFIED');
    expect(badge.textContent).toContain('LEVEL_0');
    expect(badge.textContent).not.toMatch(/LEVEL[_\s]?7/i);
    expect(badge.textContent).not.toMatch(/PRODUCTION CERTIFIED/i);

    const kpiVerdict = screen.getByTestId('kpi-verdict');
    expect(kpiVerdict.textContent?.trim()).toBe('NOT_CERTIFIED');

    const kpiMaturity = screen.getByTestId('kpi-maturity');
    expect(kpiMaturity.textContent).toContain('LEVEL_0');

    // Forbidden hardcoded marketing claims must not appear anywhere
    expect(container.textContent).not.toMatch(/LEVEL[_\s]?7/i);
    expect(container.textContent).not.toMatch(/PRODUCTION CERTIFIED/i);
    expect(container.textContent).not.toMatch(/Full commercial scope approved/i);
    expect(container.textContent).not.toMatch(/Apex engineering truth tier/i);
    expect(container.textContent).not.toMatch(/Zero Failures \(0 Fail, 0 Skip\)/i);
    expect(container.textContent).not.toMatch(/Block #0/i);
    expect(container.textContent).toContain(`${realReport.failedChecks} Fail, ${realReport.unprovenChecks} Unproven`);
    expect(container.textContent).toContain('UNAVAILABLE');
    expect(container.textContent).toContain('Pipeline State: PREPARING');

    // Tab: Domain Scopes
    fireEvent.click(screen.getByRole('button', { name: /Domain Scopes/i }));
    expect(container.textContent).toContain('0/9 Certified');
    expect(container.textContent).toContain('UNPROVEN');
    expect(container.textContent).toContain('Target Engineering Scope (Unverified)');

    // Tab: Proof Cases
    fireEvent.click(screen.getByRole('button', { name: /Proof Cases/i }));
    expect(container.textContent).not.toMatch(/Completed & Certified/i);
    expect(container.textContent).toContain('UNPROVEN');
    expect(container.textContent).toContain('UNAVAILABLE');

    // Tab: Gate Checks — every row must render UNPROVEN, never hardcoded PASS
    fireEvent.click(screen.getByRole('button', { name: /Gate Checks/i }));
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.length).toBe(realReport.totalChecks);
    for (const row of rows) {
      const statusCell = within(row).getAllByRole('cell')[0];
      expect(statusCell.textContent?.trim()).toBe('UNPROVEN');
      expect(statusCell.textContent?.trim()).not.toBe('PASS');
    }

    // Tab: Risk Register — critical open blockers must be shown truthfully
    fireEvent.click(screen.getByRole('button', { name: /Risk Register/i }));
    expect(container.textContent).toContain('RISK-SECP-PKI-01');
    expect(container.textContent).toContain('RISK-SECP-GATE350-01');
    expect(container.textContent).toContain('OPEN / REJECTED');
    expect(container.textContent).toMatch(/critical open blocker\(s\) detected/i);
    expect(container.textContent).not.toMatch(/zero unhandled critical blockers/i);

    // Tab: Manifest — unsigned/unanchored and no --enforce-level-7 CLI claim
    fireEvent.click(screen.getByRole('button', { name: /^Manifest$/i }));
    expect(container.textContent).toMatch(/Unsigned \/ unanchored manifest/i);
    expect(container.textContent).toMatch(/CLI verification unavailable/i);
    expect(container.textContent).not.toMatch(/--enforce-level-7/i);
    expect(container.textContent).not.toMatch(/Block #0/i);
  });

  it('fails closed to UNPROVEN and LEVEL_0 when report data is missing (null)', () => {
    const { container } = render(<ProductionCertificationDashboard reportOverride={null} />);

    expect(screen.getByTestId('certification-status-badge').textContent).toContain('UNPROVEN');
    expect(screen.getByTestId('certification-status-badge').textContent).toContain('LEVEL_0');
    expect(screen.getByTestId('kpi-verdict').textContent?.trim()).toBe('UNPROVEN');
    expect(screen.getByTestId('kpi-maturity').textContent).toContain('LEVEL_0');
    expect(container.textContent).not.toMatch(/LEVEL[_\s]?7/i);
    expect(container.textContent).not.toMatch(/PRODUCTION CERTIFIED/i);
  });

  it('rejects a CERTIFIED / LEVEL_7 report claim when signature is unavailable', () => {
    const spoofedReport = buildUnverifiedClaimReport();
    const { container } = render(
      <ProductionCertificationDashboard
        reportOverride={spoofedReport}
        engineStateOverride={CertificationStateMachine.CERTIFIED}
        risksOverride={[]}
      />
    );

    expect(screen.getByTestId('kpi-verdict').textContent?.trim()).toBe('NOT_CERTIFIED');
    expect(screen.getByTestId('kpi-maturity').textContent).toContain('LEVEL_0');
    expect(container.textContent).toContain('Unproven claim rejected (fail-closed)');
    expect(container.textContent).not.toMatch(/LEVEL[_\s]?7/i);
    expect(container.textContent).not.toMatch(/PRODUCTION CERTIFIED/i);
  });

  it('rejects a CERTIFIED / LEVEL_7 report claim when critical risks remain OPEN even if signature field is populated', () => {
    const baseClaim = buildUnverifiedClaimReport();
    const reportWithOpenRisk: Gate350ExecutionReport = {
      ...baseClaim,
      manifest: {
        ...baseClaim.manifest,
        signatureStatus: 'AUTHENTIC',
        cryptographicSignature: 'test-non-empty-placeholder',
        evidenceBusBlockHeight: 1
      }
    };
    const { container } = render(
      <ProductionCertificationDashboard
        reportOverride={reportWithOpenRisk}
        engineStateOverride={CertificationStateMachine.CERTIFIED}
        // Uses default real engine risks, which contain OPEN CRITICAL blockers
      />
    );

    expect(screen.getByTestId('kpi-verdict').textContent?.trim()).toBe('NOT_CERTIFIED');
    expect(screen.getByTestId('kpi-maturity').textContent).toContain('LEVEL_0');
    expect(container.textContent).toContain('Unproven claim rejected (fail-closed)');
    expect(container.textContent).not.toMatch(/LEVEL[_\s]?7/i);
    expect(container.textContent).not.toMatch(/PRODUCTION CERTIFIED/i);
  });

  it('rejects a CERTIFIED / LEVEL_7 report claim when unproven checks remain', () => {
    const baseClaim = buildUnverifiedClaimReport();
    const reportWithUnproven: Gate350ExecutionReport = {
      ...baseClaim,
      passed: false,
      unprovenChecks: 1,
      passedChecks: baseClaim.totalChecks - 1,
      manifest: {
        ...baseClaim.manifest,
        signatureStatus: 'AUTHENTIC',
        cryptographicSignature: 'test-non-empty-placeholder',
        evidenceBusBlockHeight: 1
      }
    };
    const { container } = render(
      <ProductionCertificationDashboard
        reportOverride={reportWithUnproven}
        engineStateOverride={CertificationStateMachine.CERTIFIED}
        risksOverride={[]}
      />
    );

    expect(screen.getByTestId('kpi-verdict').textContent?.trim()).toBe('NOT_CERTIFIED');
    expect(screen.getByTestId('kpi-maturity').textContent).toContain('LEVEL_0');
    expect(container.textContent).not.toMatch(/LEVEL[_\s]?7/i);
    expect(container.textContent).not.toMatch(/PRODUCTION CERTIFIED/i);
  });
});
