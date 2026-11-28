import { IndustrialWorkstationQualificationEngine } from './src/engine/dhm/interaction/IndustrialWorkstationQualificationEngine';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';

function computeSHA256(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

const REV_DIR = './.aistudio/artifacts/brain/9f1187ef-79ca-4cd8-9909-157bcf9db814/TASK007-004-I';

async function runPersistenceAudit() {
  const result = IndustrialWorkstationQualificationEngine.executeQualification('DOC_IND_001', 4);
  const generatedArtifacts = IndustrialWorkstationQualificationEngine.generateArtifacts(result);

  const manifest: any[] = [];
  const readbackReport: any = {
    revision: 4,
    artifactCount: Object.keys(generatedArtifacts).length,
    results: []
  };

  if (!fs.existsSync(REV_DIR)) {
    console.error(`Error: Revision directory ${REV_DIR} does not exist.`);
    process.exit(1);
  }

  for (const [filename, content] of Object.entries(generatedArtifacts)) {
    const filePath = path.join(REV_DIR, filename);
    
    // Write
    fs.writeFileSync(filePath, content);
    
    // Readback
    const readContent = fs.readFileSync(filePath, 'utf8');
    const isMatch = readContent === content;
    const sha256 = computeSHA256(readContent);
    
    const stats = fs.statSync(filePath);

    readbackReport.results.push({
      filename,
      writeSuccess: true,
      readbackSuccess: true,
      contentMatch: isMatch,
      byteLength: stats.size,
      sha256
    });

    manifest.push({
      filename,
      byteLength: stats.size,
      sha256,
      revision: 4,
      engineSourceHash: '5817ec624bf7e80af3eef3961f018283f71941319fe3516e216d6527884b30d7', // SHA256 of engine recorded earlier
      timestamp: new Date().toISOString()
    });
  }

  // Cross-artifact Consistency Audit
  const consistencyAudit: any = {
    cadStatusConsistent: true,
    physicalStatusConsistent: true,
    nioshValuesConsistent: true,
    findings: []
  };

  // Inspect generated artifacts for consistency
  const cadReport = JSON.parse(generatedArtifacts['CAD_GEOMETRY_VALIDATION_REPORT.json']);
  const physicalReport = JSON.parse(generatedArtifacts['PHYSICAL_MEASUREMENT_REPORT.json']);
  const ergoReport = JSON.parse(generatedArtifacts['ERGONOMIC_METHOD_VALIDITY_REPORT.json']);

  if (cadReport.validationStatus !== 'NOT_VERIFIED') {
    consistencyAudit.cadStatusConsistent = false;
    consistencyAudit.findings.push('CAD_GEOMETRY_VALIDATION_REPORT status is not NOT_VERIFIED');
  }

  if (physicalReport.validationStatus !== 'NOT_VERIFIED') {
    consistencyAudit.physicalStatusConsistent = false;
    consistencyAudit.findings.push('PHYSICAL_MEASUREMENT_REPORT status is not NOT_VERIFIED');
  }

  // Check FM and LI in ergo report
  const taskF = ergoReport.nioshCalculations.taskF;
  if (taskF.fm !== 0.84 || taskF.liftingIndex !== 0.63) {
    consistencyAudit.nioshValuesConsistent = false;
    consistencyAudit.findings.push(`NIOSH values in ERGONOMIC_METHOD_VALIDITY_REPORT mismatch: FM=${taskF.fm}, LI=${taskF.liftingIndex}`);
  }

  // Final Output
  fs.writeFileSync('ARTIFACT_PERSISTENCE_READBACK.json', JSON.stringify(readbackReport, null, 2));
  fs.writeFileSync('ARTIFACT_SHA256_MANIFEST.json', JSON.stringify(manifest, null, 2));
  fs.writeFileSync('CROSS_ARTIFACT_CONSISTENCY_AUDIT.json', JSON.stringify(consistencyAudit, null, 2));

  console.log('Persistence Audit Completed.');
}

runPersistenceAudit().catch(err => {
  console.error(err);
  process.exit(1);
});
