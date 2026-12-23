import fs from 'fs';
import path from 'path';

export interface ArtifactMetrics {
  todoCount: number;
  fixmeCount: number;
  placeholderCount: number;
  mockCount: number;
  stubCount: number;
  fakeCount: number;
  dummyCount?: number;
  scannedFiles: number;
  trueProductionBlockers: string[];
  historicalAuditReferences: string[];
  defensiveGuardReferences: string[];
  secp101ScopeBlockers: string[];
  outOfScopeArchitecturalBlockers: string[];
  classificationPolicyVersion: string;
}

export type ArtifactTokenClassification =
  | 'HISTORICAL_AUDIT_REFERENCE'
  | 'DEFENSIVE_GUARD_OR_AUDIT_RULE'
  | 'TRUE_PRODUCTION_BLOCKER';

export const ARTIFACT_CLASSIFICATION_POLICY_V2 = 'ARTIFACT_CLASSIFICATION_POLICY_V2';
export const ARTIFACT_CLASSIFICATION_POLICY_V1 = ARTIFACT_CLASSIFICATION_POLICY_V2;

const COMPOUND_TOKEN_REGEX =
  /(?:^|[^A-Za-z0-9]|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z]))(todo|fixme|placeholder|mock|stub|fake|dummy)(?=$|[^A-Za-z0-9]|(?<=[a-z])(?=[A-Z0-9])|(?<=[A-Z])(?=[A-Z][a-z])|s(?=$|[^A-Za-z0-9A-Z])|ed(?=$|[^A-Za-z0-9])|ing(?=$|[^A-Za-z0-9]))/gi;

const TOKEN_FAST_REGEX = /(todo|fixme|placeholder|mock|stub|fake|dummy)/i;

const REAL_TEST_FILE_REGEX =
  /(?:^|\/)(?:__tests__|tests)\/|\.(?:test|spec)\.tsx?$|AdversarialSuite\.ts$|TestFixtures\.ts$|\/ProductionArtifactValidator\.ts$/i;

function extractArtifactTokens(line: string): Set<string> {
  const found = new Set<string>();
  if (!TOKEN_FAST_REGEX.test(line)) return found;

  const normalized = line
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/[^A-Za-z0-9]+/g, ' ');

  for (const part of normalized.split(' ')) {
    if (!part) continue;
    const low = part.toLowerCase();
    if (low === 'todo' || low === 'todos') found.add('TODO');
    else if (low === 'fixme' || low === 'fixmes') found.add('FIXME');
    else if (low === 'placeholder' || low === 'placeholders') found.add('placeholder');
    else if (low === 'mock' || low === 'mocks' || low === 'mocked' || low === 'mocking') found.add('mock');
    else if (low === 'stub' || low === 'stubs' || low === 'stubbed' || low === 'stubbing') found.add('stub');
    else if (low === 'fake' || low === 'fakes' || low === 'faked' || low === 'faking') found.add('fake');
    else if (low === 'dummy' || low === 'dummies') found.add('dummy');
  }

  if (found.size === 0) {
    COMPOUND_TOKEN_REGEX.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = COMPOUND_TOKEN_REGEX.exec(line)) !== null) {
      const low = m[1].toLowerCase();
      if (low === 'todo') found.add('TODO');
      else if (low === 'fixme') found.add('FIXME');
      else found.add(low);
    }
  }

  return found;
}

export function isGenuineBlockerLine(line: string): boolean {
  const trimmed = line.trim();
  const tokens = extractArtifactTokens(trimmed);
  if (tokens.size === 0) return false;

  if (/(?:\/\/|\/\*|\*)\s*(?:TODO|FIXME)\b/i.test(trimmed)) return true;

  if (
    /\b(?:class|function|interface|type|enum)\s+[A-Za-z0-9_]*(?:Mock|Stub|Fake|Dummy|Placeholder)[A-Za-z0-9_]*/.test(
      trimmed
    ) ||
    /\b(?:class|function|interface|type|enum)\s+(?:mock|stub|fake|dummy|placeholder)[A-Za-z0-9_]*/.test(trimmed)
  ) {
    return true;
  }

  if (
    /\b(?:const|let|var|public|private|protected|readonly)\s+[A-Za-z0-9_]*(?:Mock|Stub|Fake|Dummy|Placeholder)[A-Za-z0-9_]*\s*[:=]?/.test(
      trimmed
    ) ||
    /\b(?:const|let|var|public|private|protected|readonly)\s+(?:mock|stub|fake|dummy|placeholder)[A-Za-z0-9_]*\s*[:=]?/.test(
      trimmed
    )
  ) {
    return true;
  }

  const returnMatch = trimmed.match(/\breturn\b(.*)$/);
  if (returnMatch) {
    const returnTokens = extractArtifactTokens(returnMatch[1]);
    if (
      returnTokens.has('placeholder') ||
      returnTokens.has('mock') ||
      returnTokens.has('stub') ||
      returnTokens.has('fake') ||
      returnTokens.has('dummy')
    ) {
      return true;
    }
  }

  if (
    /['"`](?:MOCK|FAKE|STUB|DUMMY|PLACEHOLDER|TODO|FIXME)[-_][A-Za-z0-9_-]*['"`]/.test(trimmed) &&
    !/\.(?:includes|startsWith|endsWith)\s*\(/.test(trimmed) &&
    !/\.test\s*\(/.test(trimmed) &&
    !/\bthrow\s+new\s+Error\b/.test(trimmed) &&
    !/\b(?:violations|failureReasons|findings|errors|discrepancies|flags)\.push\b/.test(trimmed)
  ) {
    return true;
  }

  return false;
}

export function isDefensiveGuardOrAuditLine(
  fullPath: string,
  line: string,
  linesContext?: { inBlockComment?: boolean }
): boolean {
  const trimmed = line.trim();
  const normalizedPath = fullPath.replace(/\\/g, '/');
  void linesContext;

  const tokens = extractArtifactTokens(trimmed);
  if (tokens.size === 0) return false;

  if (/(?:\/\/|\/\*|\*)\s*(?:TODO|FIXME)\b/i.test(trimmed)) return false;

  const isPureAntiSpoofRegexOrPredicate =
    /^(?:const|let|var)\s+(?:has|is|contains|rejects?|forbid(?:s|den)?)(?:Mock|Stub|Fake|Dummy|Forged|Placeholder|Spoof)[A-Za-z0-9_]*\s*=/.test(
      trimmed
    ) &&
    (/\.(?:includes|startsWith|endsWith|test|match)\s*\(/.test(trimmed) || /\/.*\/[gimsuy]*\.test\(/.test(trimmed));

  const isStaticScannerRule =
    (normalizedPath.includes('/audit/') || normalizedPath.includes('/validation/baseline/')) &&
    (trimmed.includes('lower.includes(') ||
      trimmed.includes('.test(content)') ||
      trimmed.includes('.match(') ||
      trimmed.includes("'return\\\\s+true;"));

  if (isPureAntiSpoofRegexOrPredicate || isStaticScannerRule) {
    return true;
  }

  if (isGenuineBlockerLine(trimmed)) {
    return false;
  }

  if (
    tokens.size === 1 &&
    tokens.has('TODO') &&
    (/\bstatus\s*[:?]\s*['"][A-Z_]+['"](?:\s*\|\s*['"][A-Z_]+['"])+/.test(trimmed) ||
      /\.status\s*===\s*['"]TODO['"]/.test(trimmed) ||
      /case\s+['"]TODO['"]\s*:/.test(trimmed))
  ) {
    return true;
  }

  if (
    /\.(?:includes|startsWith|endsWith)\s*\(\s*['"](?:FAKE|MOCK|STUB|DUMMY|PLACEHOLDER|FORGED)[-_A-Z0-9]*['"]\s*\)/i.test(
      trimmed
    ) ||
    /\/[^/]*(?:fake|mock|stub|dummy|placeholder|forged)[^/]*\/[gimsuy]*\.test\s*\(/i.test(trimmed)
  ) {
    return true;
  }

  if (
    (/\b(?:throw\s+new\s+Error|violations\.push|failureReasons\.push|findings\.push|discrepancies\.push|errors\.push|flags\.push)\s*\(/.test(
      trimmed
    ) ||
      /\bfailClosedReason\s*[:=]/.test(trimmed)) &&
    !tokens.has('TODO') &&
    !tokens.has('FIXME')
  ) {
    return true;
  }

  if (
    (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) &&
    !tokens.has('TODO') &&
    !tokens.has('FIXME') &&
    /\b(?:no|zero|without|never|forbid(?:s|den|ding)?|prohibit(?:s|ed|ion)?|reject(?:s|ed|ing)?|eliminates?|anti-?spoof|anti-?fabrication|must not|cannot|disallow(?:s|ed)?|ban(?:s|ned)?|prevent(?:s|ing)?)\b[^.;]{0,50}\b(?:fake|mock|stub|placeholder|dummy)s?\b/i.test(
      trimmed
    )
  ) {
    return true;
  }

  if (
    /^\s*(?:readonly\s+)?(?:FORBIDDEN|BANNED|DISALLOWED|INVALID|REJECTED|SPOOF)_[A-Z0-9_]*\s*(?::[^=]+)?=\s*\[/.test(
      trimmed
    ) ||
    (/['"](?:fake|mock|stub|dummy|placeholder|forged)['"]/i.test(trimmed) &&
      /\b(?:FORBIDDEN|BANNED|DISALLOWED|REJECTED|SPOOF|ANTI_SPOOF)\b/.test(trimmed))
  ) {
    return true;
  }

  return false;
}

export function classifyLine(
  fullPath: string,
  line: string
): ArtifactTokenClassification | null {
  const tokens = extractArtifactTokens(line);
  if (tokens.size === 0) return null;
  if (isDefensiveGuardOrAuditLine(fullPath, line)) {
    return 'DEFENSIVE_GUARD_OR_AUDIT_RULE';
  }
  return 'TRUE_PRODUCTION_BLOCKER';
}

export class ProductionArtifactValidator {
  private scanDir(dir: string, rootDir: string, metrics: ArtifactMetrics): void {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');

      if (entry.isDirectory()) {
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') {
          continue;
        }
        this.scanDir(fullPath, rootDir, metrics);
      } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
        metrics.scannedFiles++;

        if (REAL_TEST_FILE_REGEX.test(relPath) || REAL_TEST_FILE_REGEX.test('/' + relPath)) {
          continue;
        }

        const rawContent = fs.readFileSync(fullPath, 'utf8');
        const lines = rawContent.split('\n');
        const blockerCategories = new Set<string>();
        const guardLines: string[] = [];

        lines.forEach((line, idx) => {
          const tokens = extractArtifactTokens(line);
          if (tokens.size === 0) return;

          if (tokens.has('TODO')) metrics.todoCount++;
          if (tokens.has('FIXME')) metrics.fixmeCount++;
          if (tokens.has('placeholder')) metrics.placeholderCount++;
          if (tokens.has('mock')) metrics.mockCount++;
          if (tokens.has('stub')) metrics.stubCount++;
          if (tokens.has('fake')) metrics.fakeCount++;
          if (tokens.has('dummy')) metrics.dummyCount = (metrics.dummyCount ?? 0) + 1;

          const cls = classifyLine(fullPath, line);
          if (cls === 'DEFENSIVE_GUARD_OR_AUDIT_RULE') {
            guardLines.push(`${fullPath}:${idx + 1}: Defensive guard/audit rule reference`);
          } else if (cls === 'TRUE_PRODUCTION_BLOCKER') {
            for (const tok of tokens) {
              blockerCategories.add(tok);
            }
          }
        });

        for (const guardRef of guardLines) {
          metrics.defensiveGuardReferences.push(guardRef);
        }

        const isSecp101Scope = relPath.includes('WasmKernels') || relPath.includes('hpc/runtime/');
        for (const cat of blockerCategories) {
          const msg = `${fullPath}: Contains ${cat}`;
          metrics.trueProductionBlockers.push(msg);
          if (isSecp101Scope) {
            metrics.secp101ScopeBlockers.push(msg);
          } else {
            metrics.outOfScopeArchitecturalBlockers.push(msg);
          }
        }
      }
    }
  }

  public validate(baseDir: string): ArtifactMetrics {
    const metrics: ArtifactMetrics = {
      todoCount: 0,
      fixmeCount: 0,
      placeholderCount: 0,
      mockCount: 0,
      stubCount: 0,
      fakeCount: 0,
      dummyCount: 0,
      scannedFiles: 0,
      trueProductionBlockers: [],
      historicalAuditReferences: [],
      defensiveGuardReferences: [],
      secp101ScopeBlockers: [],
      outOfScopeArchitecturalBlockers: [],
      classificationPolicyVersion: ARTIFACT_CLASSIFICATION_POLICY_V2
    };

    this.scanDir(baseDir, baseDir, metrics);

    return metrics;
  }
}
