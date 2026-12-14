import { describe, it, expect } from 'vitest';
import { AssemblyCore, AssemblyComponent, PartDefinition } from '../AssemblyCore';
import { BomEngine } from '../../bomEngine';
import { EngineeringDocument } from '../../cad-kernel/document/CADDocument';

function createCleanCore(): AssemblyCore {
  const core = new AssemblyCore();
  for (const inst of core.getAllInstances()) {
    core.removeInstance(inst.instanceId);
  }
  core.clearConstraints();
  return core;
}

describe('AssemblyCore & Downstream Missing/Malformed Part Reference Adversarial Defense', () => {
  it('rejects unregistered partId in addInstance without creating placeholder PartDefinition', () => {
    const core = createCleanCore();
    const partsCountBefore = core.getAllParts().length;

    const badInstance = new AssemblyComponent({
      id: 'inst-unregistered',
      instanceId: 'inst-unregistered',
      partId: 'non-existent-part-999',
      name: 'Ghost Part Instance'
    });

    expect(() => core.addInstance(badInstance)).toThrow(/\[SECP_MISSING_PART_REFERENCE\]/);
    expect(core.getPart('non-existent-part-999')).toBeUndefined();
    expect(core.getAllParts().length).toBe(partsCountBefore);
    expect(core.getAllInstances().length).toBe(0);
  });

  it('does not fabricate default p-001 partId in AssemblyComponent constructor and rejects missing/malformed partIds', () => {
    const core = createCleanCore();

    const missingPartComp = new AssemblyComponent({
      id: 'inst-missing',
      instanceId: 'inst-missing',
      name: 'No Part Id'
    });
    expect(missingPartComp.partId).toBeUndefined();
    expect(() => core.addInstance(missingPartComp)).toThrow(/\[SECP_INVALID_PART_REFERENCE\]/);

    const malformedIds = ['', '   ', '\t\n', ' part-block', 'part-block ', 'part\x00bad'];
    for (const badId of malformedIds) {
      const comp = new AssemblyComponent({
        id: 'inst-bad',
        instanceId: 'inst-bad',
        partId: badId,
        name: 'Malformed Part Id'
      });
      expect(() => core.addInstance(comp)).toThrow(/\[SECP_INVALID_PART_REFERENCE\]/);
    }

    expect(() => core.addInstance(null as unknown as AssemblyComponent)).toThrow(/\[SECP_INVALID_INSTANCE\]/);
    expect(core.getAllInstances().length).toBe(0);
  });

  it('rejects unregistered or malformed part references in rebuildFromDocument', () => {
    const core = createCleanCore();

    const docMissingRef: EngineeringDocument = {
      documentId: 'DOC-BAD-ASM-01',
      revision: 1,
      units: { system: 'SI_MM', length: 'mm', mass: 'kg', force: 'N', pressure: 'MPa', angle: 'deg' },
      sketches: [],
      constraints: [],
      features: [],
      parameters: [],
      derived: {},
      evidence: [],
      assembly: {
        instances: [
          { instanceId: 'i-empty', documentId: '   ', name: 'Bad Ref' }
        ],
        mates: []
      }
    };
    expect(() => core.rebuildFromDocument(docMissingRef)).toThrow(/\[SECP_INVALID_PART_REFERENCE\]/);

    const docUnregisteredWithCatalog: EngineeringDocument & { components: any[] } = {
      ...docMissingRef,
      components: [{ id: 'part-known', partId: 'part-known', name: 'Known', revision: 1 }],
      assembly: {
        instances: [
          { instanceId: 'i-unknown', documentId: 'part-unknown', name: 'Unknown' }
        ],
        mates: []
      }
    };
    expect(() => core.rebuildFromDocument(docUnregisteredWithCatalog)).toThrow(/\[SECP_MISSING_PART_REFERENCE\]/);
  });

  it('blocks downstream mass properties, part-update rebuild, and BOM derivation for missing/unregistered parts', async () => {
    const core = createCleanCore();
    core.registerPart(new PartDefinition({
      id: 'part-real',
      partId: 'part-real',
      name: 'Real Bracket',
      massKg: 2.5,
      volumeM3: 0.0005,
      revision: 1
    }));

    // Inject a tampered instance bypassing addInstance to verify downstream defense-in-depth
    const ghostInst = new AssemblyComponent({
      id: 'inst-ghost',
      instanceId: 'inst-ghost',
      partId: 'missing-downstream-part',
      name: 'Ghost'
    });
    core.getAllInstances().push(ghostInst);

    expect(() => core.calculateMassProperties()).toThrow(/\[SECP_MISSING_PART_REFERENCE\]/);
    await expect(core.rebuildAssemblyOnPartUpdate('missing-downstream-part', 'HASH', null))
      .rejects.toThrow(/\[SECP_MISSING_PART_REFERENCE\]/);
    expect(() => BomEngine.deriveBomFromAssemblyCore(core)).toThrow(/\[SECP_MISSING_PART_REFERENCE\]/);

    // Verify valid registered instance succeeds without placeholder fallbacks
    core.removeInstance('inst-ghost');
    core.addInstance(new AssemblyComponent({
      id: 'inst-real',
      instanceId: 'inst-real',
      partId: 'part-real',
      name: 'Real Instance'
    }));
    const mass = core.calculateMassProperties();
    expect(mass.totalMassKg).toBe(2.5);
    expect(mass.totalVolumeM3).toBe(0.0005);

    const bomFromCore = BomEngine.deriveBomFromAssemblyCore(core, 'Valid Assembly');
    expect(bomFromCore.totalItemCount).toBe(1);
    expect(bomFromCore.totalWeightKg).toBe(2.5);

    const badDoc: EngineeringDocument & { components?: any[] } = {
      documentId: 'DOC-BOM-BAD',
      revision: 1,
      units: { system: 'SI_MM', length: 'mm', mass: 'kg', force: 'N', pressure: 'MPa', angle: 'deg' },
      sketches: [],
      constraints: [],
      features: [],
      parameters: [],
      derived: {},
      evidence: [],
      assembly: {
        instances: [{ instanceId: 'bad-1', name: 'Orphan' }],
        mates: []
      }
    };
    expect(() => BomEngine.deriveBomFromDocument(badDoc)).toThrow(/\[SECP_INVALID_PART_REFERENCE\]/);

    badDoc.components = [{ id: 'part-real', partId: 'part-real', name: 'Real', revision: 1 }];
    badDoc.assembly!.instances = [{ instanceId: 'bad-2', documentId: 'missing-part', name: 'Missing' }];
    expect(() => BomEngine.deriveBomFromDocument(badDoc)).toThrow(/\[SECP_MISSING_PART_REFERENCE\]/);
  });
});
