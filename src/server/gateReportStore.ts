import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

export interface GateReportSnapshot {
  readonly savedAtIso: string;
  readonly sha256: string;
  readonly reports: Record<string, unknown>;
}

export interface GateReportStoreStatus {
  readonly persistenceStatus: 'PERSISTED' | 'EMPTY' | 'FAILED';
  readonly storageFile: string;
  readonly error?: string;
}

/**
 * Atomic filesystem store for collision gate execution reports so restarts do not
 * silently discard the last recorded gate outcomes. Confines all reads/writes strictly
 * within the configured base directory using trailing `path.sep` checks.
 */
export class GateReportStore {
  private readonly baseDir: string;
  private readonly targetFile: string;
  private cached: GateReportSnapshot | null = null;

  constructor(customBaseDir?: string) {
    const rawBase =
      customBaseDir ??
      process.env.SECP_GATE_REPORTS_DIR ??
      path.join(process.cwd(), '.secp_runtime', 'gate_reports');
    this.baseDir = path.resolve(rawBase);
    this.targetFile = path.resolve(this.baseDir, 'latest-gate-reports.json');
    if (!this.targetFile.startsWith(this.baseDir + path.sep)) {
      throw new Error('GateReportStore path confinement violation.');
    }
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.targetFile)) return;
      const raw = fs.readFileSync(this.targetFile, 'utf8');
      const parsed = JSON.parse(raw) as GateReportSnapshot;
      if (parsed && typeof parsed === 'object' && parsed.reports && typeof parsed.reports === 'object') {
        const expected = crypto
          .createHash('sha256')
          .update(JSON.stringify(parsed.reports), 'utf8')
          .digest('hex');
        if (parsed.sha256 === expected) {
          this.cached = parsed;
        }
      }
    } catch {
      this.cached = null;
    }
  }

  public getLatest(): {
    reports: Record<string, unknown>;
    savedAtIso: string | null;
    sha256: string | null;
    persistenceStatus: 'PERSISTED' | 'EMPTY';
  } {
    if (!this.cached) {
      return { reports: {}, savedAtIso: null, sha256: null, persistenceStatus: 'EMPTY' };
    }
    return {
      reports: this.cached.reports,
      savedAtIso: this.cached.savedAtIso,
      sha256: this.cached.sha256,
      persistenceStatus: 'PERSISTED'
    };
  }

  public save(reports: Record<string, unknown>): GateReportStoreStatus {
    const savedAtIso = new Date().toISOString();
    const serializedReports = JSON.stringify(reports);
    const sha256 = crypto.createHash('sha256').update(serializedReports, 'utf8').digest('hex');
    const snapshot: GateReportSnapshot = { savedAtIso, sha256, reports };
    const tmpFile = path.resolve(
      this.baseDir,
      `.tmp-gate-reports-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.json`
    );
    if (!tmpFile.startsWith(this.baseDir + path.sep)) {
      return { persistenceStatus: 'FAILED', storageFile: this.targetFile, error: 'Invalid temporary file path.' };
    }

    try {
      fs.mkdirSync(this.baseDir, { recursive: true });
      const fd = fs.openSync(tmpFile, 'w', 0o600);
      try {
        fs.writeFileSync(fd, JSON.stringify(snapshot, null, 2) + '\n', 'utf8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmpFile, this.targetFile);
      this.cached = snapshot;
      return { persistenceStatus: 'PERSISTED', storageFile: this.targetFile };
    } catch (err: any) {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {
        // Ignore cleanup failure
      }
      return {
        persistenceStatus: 'FAILED',
        storageFile: this.targetFile,
        error: err?.message || String(err)
      };
    }
  }
}
