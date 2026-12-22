import crypto from 'crypto';
import { desc } from 'drizzle-orm';
import { db } from './index.ts';
import { gateReports } from './schema.ts';

export interface SavedGateReport {
  readonly reportKey: string;
  readonly phase: string;
  readonly results: Record<string, unknown>;
  readonly sha256: string;
  readonly persistenceStatus: 'PERSISTED' | 'FAILED';
  readonly executedByUid: string;
  readonly savedAtIso: string;
}

export async function saveGateReportToSql(params: {
  phase: string;
  results: Record<string, unknown>;
  executedByUid: string;
}): Promise<SavedGateReport> {
  const savedAtIso = new Date().toISOString();
  const reportKey = `GATE-${params.phase.toUpperCase()}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const serialized = JSON.stringify(params.results);
  const sha256 = crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');

  try {
    await db.insert(gateReports).values({
      reportKey,
      phase: params.phase,
      resultsJson: params.results,
      sha256,
      persistenceStatus: 'PERSISTED',
      executedByUid: params.executedByUid,
      savedAtIso,
    });
    return {
      reportKey,
      phase: params.phase,
      results: params.results,
      sha256,
      persistenceStatus: 'PERSISTED',
      executedByUid: params.executedByUid,
      savedAtIso,
    };
  } catch (error) {
    console.error('Database gate report insert failed:', error);
    throw new Error('Database operation failed. Please try again later.', { cause: error });
  }
}

export async function getLatestGateReportFromSql(): Promise<{
  persistenceStatus: 'PERSISTED' | 'EMPTY' | 'CORRUPTED';
  reportKey: string | null;
  phase: string | null;
  savedAtIso: string | null;
  sha256: string | null;
  reports: Record<string, unknown>;
}> {
  try {
    const rows = await db
      .select()
      .from(gateReports)
      .orderBy(desc(gateReports.id))
      .limit(1);

    if (rows.length === 0) {
      return {
        persistenceStatus: 'EMPTY',
        reportKey: null,
        phase: null,
        savedAtIso: null,
        sha256: null,
        reports: {},
      };
    }

    const row = rows[0];
    const serialized = JSON.stringify(row.resultsJson);
    const computed = crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
    if (computed !== row.sha256) {
      return {
        persistenceStatus: 'CORRUPTED',
        reportKey: row.reportKey,
        phase: row.phase,
        savedAtIso: row.savedAtIso,
        sha256: row.sha256,
        reports: {},
      };
    }

    return {
      persistenceStatus: 'PERSISTED',
      reportKey: row.reportKey,
      phase: row.phase,
      savedAtIso: row.savedAtIso,
      sha256: row.sha256,
      reports: row.resultsJson as Record<string, unknown>,
    };
  } catch (error) {
    console.error('Database gate report read failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
