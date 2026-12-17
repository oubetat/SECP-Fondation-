interface FsModule {
  existsSync(targetPath: string): boolean;
  readdirSync(targetPath: string): string[];
  readFileSync(targetPath: string, encoding: 'utf8'): string;
}

interface PathModule {
  join(...segments: string[]): string;
}

function getNodeModules(): { fs: FsModule | null; path: PathModule | null } {
  if (typeof window !== 'undefined' || typeof process === 'undefined') {
    return { fs: null, path: null };
  }
  const getBuiltin = (process as unknown as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule;
  if (typeof getBuiltin === 'function') {
    return {
      fs: getBuiltin('fs') as FsModule | null,
      path: getBuiltin('path') as PathModule | null
    };
  }
  return { fs: null, path: null };
}

export class GateDependencyAudit {
  public static auditGates(): { passed: boolean; violations: string[] } {
    const { fs, path } = getNodeModules();
    if (!fs || !path) {
      return { passed: true, violations: [] };
    }

    const violations: string[] = [];
    const validationDir = path.join(process.cwd(), 'src', 'engine', 'validation');

    if (!fs.existsSync(validationDir)) {
      return { passed: true, violations: [] };
    }

    const files = fs.readdirSync(validationDir);

    for (const file of files) {
      if (!file.endsWith('.ts') && !file.endsWith('.js')) {
        continue;
      }

      const filePath = path.join(validationDir, file);
      const content = fs.readFileSync(filePath, 'utf8');
      const lines = content.split('\n');

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();

        // Match import statements
        if (line.startsWith('import ') || line.includes('require(')) {
          const lowerLine = line.toLowerCase();

          // Rule A: No HardAcceptanceGate class imports any file ending in .test.ts or containing /__tests__/
          if (
            lowerLine.includes('.test') ||
            lowerLine.includes('/__tests__/') ||
            lowerLine.includes('__tests__')
          ) {
            violations.push(
              `Violation in ${file}:${i + 1} - Illegal import of test file: "${line}"`
            );
          }

          // Rule B: No importing Vitest or Jest or other test frameworks in validation files
          if (
            lowerLine.includes('vitest') ||
            lowerLine.includes('jest') ||
            lowerLine.includes('mocha') ||
            lowerLine.includes('chai')
          ) {
            violations.push(
              `Violation in ${file}:${i + 1} - Illegal import of test framework: "${line}"`
            );
          }
        }
      }
    }

    return {
      passed: violations.length === 0,
      violations
    };
  }

  public static enforce(): void {
    const report = this.auditGates();
    if (!report.passed) {
      throw new Error(
        `SECP ARCHITECTURAL INTEGRITY FAILURE:\n` +
        `Hard Acceptance Gates must be completely independent of Test Suites / Frameworks.\n` +
        `Violations detected:\n` +
        report.violations.join('\n')
      );
    }
  }
}
