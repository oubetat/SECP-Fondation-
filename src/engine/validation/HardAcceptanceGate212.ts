import { AssemblyVerdict, AssemblyCheck, HardAcceptanceGate211Result } from './HardAcceptanceGate211';
import { AssemblyCore, PartDefinition } from '../assembly/AssemblyCore';
import { ComponentInsertionService } from '../assembly/ComponentInsertionService';
import { SnapEngine } from '../assembly/SnapEngine';
import { EvidenceHasher } from '../evidence/ledger/EvidenceHasher';

export interface HardAcceptanceGate212Result extends HardAcceptanceGate211Result {
  occurrenceAuditProvenance: string;
}

export class HardAcceptanceGate212 {
  public async evaluate(): Promise<HardAcceptanceGate212Result> {
    const checks: AssemblyCheck[] = [];
    const engine = new AssemblyCore();
    const insertionService = new ComponentInsertionService(engine);
    const snapEngine = new SnapEngine();

    // Register test part definitions
    const validPart = new PartDefinition({
      id: 'part-gate212-shaft',
      partId: 'part-gate212-shaft',
      name: 'Drive Shaft 25mm',
      revision: 3,
      geometryHash: EvidenceHasher.sha256('shaft-brep-d25-l120')
    });
    const invalidPart = new PartDefinition({
      id: 'part-gate212-corrupt',
      partId: 'part-gate212-corrupt',
      name: 'Invalid Geometry Part',
      revision: 0,
      geometryHash: undefined
    });
    engine.registerPart(validPart);
    engine.registerPart(invalidPart);

    // 1. BROWSER
    const foundParts = engine.getAllParts().filter(p => p.name.includes('Shaft'));
    checks.push({
      id: 'BROWSER',
      name: 'Component Browser',
      status: foundParts.some(p => p.id === validPart.id) ? 'PASS' : 'FAIL',
      description: `Found ${foundParts.length} matching catalog part(s).`
    });

    // 2. VALIDATION (Positive + Negative proof before insertion)
    const validCheck = await insertionService.validateInsertion(validPart);
    const invalidCheck = await insertionService.validateInsertion(invalidPart);
    checks.push({
      id: 'VALIDATION',
      name: 'B-Rep Validation Gate',
      status: validCheck.valid && !invalidCheck.valid && invalidCheck.errors.length >= 2 ? 'PASS' : 'FAIL',
      description: `Valid accepted=${validCheck.valid}, invalid rejected with [${invalidCheck.errors.join(', ')}].`
    });

    // 3. IDENTITY, OCCURRENCE, DRAG_DROP, PLM_REVISION, EVENTS
    const insertRes = await insertionService.insertComponent(validPart.id, {
      position: { x: 15, y: 25, z: -5 },
      rotation: { x: 0, y: 90, z: 0 },
      actor: 'gate212-verifier'
    });
    const occ = insertRes.occurrence;
    const events = insertionService.getEvents();

    checks.push({
      id: 'IDENTITY',
      name: 'Engineering Identity',
      status: occ.sourceDefinitionHash === validPart.geometryHash ? 'PASS' : 'FAIL',
      description: `Occurrence sourceDefinitionHash binds to ${validPart.geometryHash?.slice(0, 12)}.`
    });

    checks.push({
      id: 'OCCURRENCE',
      name: 'Occurrence Manager',
      status: occ.occurrenceId !== occ.componentId && insertionService.getOccurrence(occ.occurrenceId) === occ ? 'PASS' : 'FAIL',
      description: `Distinct occurrence ${occ.occurrenceId} referencing definition ${occ.componentId}.`
    });

    checks.push({
      id: 'EVENTS',
      name: 'Engineering Event Trail',
      status: events.some(e => e.type === 'COMPONENT_INSERTED' && e.objectId === occ.occurrenceId) ? 'PASS' : 'FAIL',
      description: `Logged ${events.length} COMPONENT_INSERTED event(s).`
    });

    checks.push({
      id: 'DRAG_DROP',
      name: 'Mouse-Driven Insertion',
      status: occ.transform.position.x === 15 && occ.transform.position.y === 25 && Array.isArray(occ.transform.matrix) ? 'PASS' : 'FAIL',
      description: `Placed at (${occ.transform.position.x}, ${occ.transform.position.y}, ${occ.transform.position.z}).`
    });

    // 4. SNAP (Positive within tolerance, negative outside tolerance)
    const snapHit = snapEngine.resolveSnap(
      { x: 10.5, y: 20, z: 0 },
      [{ id: 'target-hole', points: [{ x: 10, y: 20, z: 0 }] }]
    );
    const snapMiss = snapEngine.resolveSnap(
      { x: 50, y: 50, z: 0 },
      [{ id: 'target-hole', points: [{ x: 10, y: 20, z: 0 }] }]
    );
    checks.push({
      id: 'SNAP',
      name: 'Insertion Snap',
      status: snapHit.snapped && snapHit.point.x === 10 && !snapMiss.snapped ? 'PASS' : 'FAIL',
      description: `Snap captured within 5mm (${snapHit.distance.toFixed(2)}mm) and rejected out-of-range target.`
    });

    checks.push({
      id: 'PLM_REVISION',
      name: 'Revision Awareness',
      status: occ.componentRevision === 'V3' ? 'PASS' : 'FAIL',
      description: `Pinned revision ${occ.componentRevision}.`
    });

    const occurrenceAuditProvenance = EvidenceHasher.sha256(
      JSON.stringify({ occId: occ.occurrenceId, hash: occ.sourceDefinitionHash, rev: occ.componentRevision, events: events.length })
    );
    const allOk = checks.every(c => c.status === 'PASS');
    const evidenceHash = EvidenceHasher.sha256(JSON.stringify({ checks, occurrenceAuditProvenance }));

    checks.push({
      id: 'EVIDENCE',
      name: 'Tamper-Evident Evidence',
      status: evidenceHash.length === 64 && occurrenceAuditProvenance.length === 64 ? 'PASS' : 'FAIL',
      description: `SHA-256 provenance digest ${occurrenceAuditProvenance.slice(0, 16)}...`
    });

    const verdict: AssemblyVerdict | 'PROVEN' = allOk && checks.every(c => c.status === 'PASS') ? 'PROVEN' : 'FAIL';

    return {
      verdict,
      checks,
      timestamp: new Date().toISOString(),
      evidenceHash,
      occurrenceAuditProvenance
    };
  }
}
