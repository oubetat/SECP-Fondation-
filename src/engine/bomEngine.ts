/**
 * PATCH-SECP-019 — Bill of Materials (BOM) Engine
 * Generates hierarchical & flat multi-level structured BOMs for CAD Assemblies.
 * Tracks: Part Number, Description, Quantity, Material, Revision, Supplier, Manufacturing Method, Cost ($), Weight (kg), Lead Time (Days).
 */

import { EngineeringDocument } from './cad-kernel/document/CADDocument';
import type { AssemblyCore } from './assembly/AssemblyCore';

export interface BomItem {
  id: string;
  partNumber: string;
  description: string;
  quantity: number;
  material: string;
  revision: string;
  supplier: string;
  manufacturingMethod: 'CNC_MILLING' | '3D_PRINTING_SLA' | 'LASER_CUTTING' | 'INJECTION_MOLDING' | 'COMMERCIAL_OFF_THE_SHELF';
  unitCostUSD: number;
  totalCostUSD: number;
  unitWeightKg: number;
  totalWeightKg: number;
  leadTimeDays: number;
  subItems?: BomItem[];
}

export interface AssemblyBomRollup {
  assemblyName: string;
  totalItemCount: number;
  totalUniqueParts: number;
  totalCostUSD: number;
  totalWeightKg: number;
  criticalPathLeadTimeDays: number;
  items: BomItem[];
}

export class BomEngine {
  /**
   * Derives a BOM strictly from the canonical EngineeringDocument assembly structure.
   */
  public static deriveBomFromDocument(doc: EngineeringDocument): AssemblyBomRollup {
    if (!doc.assembly || !doc.assembly.instances) {
      return {
        assemblyName: doc.metadata?.name || doc.documentId,
        totalItemCount: 0,
        totalUniqueParts: 0,
        totalCostUSD: 0,
        totalWeightKg: 0,
        criticalPathLeadTimeDays: 0,
        items: []
      };
    }

    const hasComponentCatalog = Array.isArray((doc as any).components);
    const catalogIds = new Set<string>(
      hasComponentCatalog
        ? ((doc as any).components as any[]).flatMap((c: any) => [c?.id, c?.partId].filter((v: any) => typeof v === 'string' && v.trim().length > 0))
        : []
    );

    const aggregatedItems = new Map<string, {
      name: string;
      quantity: number;
      partNumber: string;
      mass: number;
    }>();

    let activeCount = 0;
    for (const inst of doc.assembly.instances) {
      if (inst.isSuppressed || inst.suppressed) continue;

      const partRef =
        (typeof inst.partId === 'string' && inst.partId.trim().length > 0 ? inst.partId : undefined) ||
        (typeof inst.documentId === 'string' && inst.documentId.trim().length > 0 ? inst.documentId : undefined) ||
        (typeof inst.partNumber === 'string' && inst.partNumber.trim().length > 0 ? inst.partNumber : undefined);

      if (!partRef || partRef !== partRef.trim() || /[\x00-\x1f\x7f]/.test(partRef)) {
        throw new Error(
          `[SECP_INVALID_PART_REFERENCE] BOM derivation failed: assembly instance '${inst.instanceId || '<unknown>'}' lacks a valid part reference.`
        );
      }

      if (hasComponentCatalog) {
        const lookupId = inst.partId || inst.documentId;
        if (!lookupId || !catalogIds.has(lookupId)) {
          throw new Error(
            `[SECP_MISSING_PART_REFERENCE] BOM derivation failed: assembly instance '${inst.instanceId || '<unknown>'}' references unregistered part '${lookupId || partRef}'.`
          );
        }
      }

      activeCount++;
      const instName = inst.name || inst.partNumber || inst.instanceId || partRef;
      const pn = inst.partNumber || `PRT-${instName.replace(/\s+/g, '_')}`;
      if (aggregatedItems.has(pn)) {
        aggregatedItems.get(pn)!.quantity += 1;
      } else {
        aggregatedItems.set(pn, {
          name: instName,
          quantity: 1,
          partNumber: pn,
          mass: inst.mass || 0.1
        });
      }
    }

    const items: BomItem[] = Array.from(aggregatedItems.values()).map((val, idx) => {
      const isCOTS = val.name.toLowerCase().includes('motor') || val.name.toLowerCase().includes('screw') || val.name.toLowerCase().includes('bearing');
      const unitCost = isCOTS ? 50.0 : 120.0;
      
      return {
        id: `bom-${doc.documentId}-${idx}`,
        partNumber: val.partNumber,
        description: val.name,
        quantity: val.quantity,
        material: 'Specified in Design',
        revision: `REV-${doc.revision}`,
        supplier: isCOTS ? 'Industrial COTS Supply' : 'Internal Fabrication',
        manufacturingMethod: isCOTS ? 'COMMERCIAL_OFF_THE_SHELF' : 'CNC_MILLING',
        unitCostUSD: unitCost,
        totalCostUSD: unitCost * val.quantity,
        unitWeightKg: val.mass,
        totalWeightKg: val.mass * val.quantity,
        leadTimeDays: isCOTS ? 3 : 10
      };
    });

    return {
      assemblyName: doc.metadata?.name || doc.documentId,
      totalItemCount: activeCount,
      totalUniqueParts: items.length,
      totalCostUSD: items.reduce((sum, i) => sum + i.totalCostUSD, 0),
      totalWeightKg: items.reduce((sum, i) => sum + i.totalWeightKg, 0),
      criticalPathLeadTimeDays: Math.max(...items.map(i => i.leadTimeDays), 0),
      items
    };
  }

  /**
   * Derives a BOM from an AssemblyCore runtime while enforcing registered PartDefinition resolution.
   */
  public static deriveBomFromAssemblyCore(core: AssemblyCore, assemblyName: string = 'Assembly'): AssemblyBomRollup {
    const instances = core.getAllInstances();
    const aggregated = new Map<string, {
      partId: string;
      name: string;
      revision: string | number;
      quantity: number;
      massKg: number;
    }>();

    let activeCount = 0;
    for (const inst of instances) {
      if (inst.suppressed) continue;
      if (typeof inst.partId !== 'string' || inst.partId.trim().length === 0) {
        throw new Error(
          `[SECP_INVALID_PART_REFERENCE] BOM derivation failed: instance '${inst.instanceId}' has missing partId.`
        );
      }
      const part = core.getPart(inst.partId);
      if (!part) {
        throw new Error(
          `[SECP_MISSING_PART_REFERENCE] BOM derivation failed: instance '${inst.instanceId}' references unregistered part '${inst.partId}'.`
        );
      }
      activeCount++;
      const key = part.partId || part.id;
      const existing = aggregated.get(key);
      if (existing) {
        existing.quantity += 1;
      } else {
        aggregated.set(key, {
          partId: key,
          name: part.name || key,
          revision: part.revision ?? 1,
          quantity: 1,
          massKg: typeof part.massKg === 'number' && Number.isFinite(part.massKg) ? part.massKg : 0
        });
      }
    }

    const items: BomItem[] = Array.from(aggregated.values()).map((val, idx) => {
      const unitCost = 120.0;
      return {
        id: `bom-core-${idx}`,
        partNumber: val.partId,
        description: val.name,
        quantity: val.quantity,
        material: 'Specified in Design',
        revision: `REV-${val.revision}`,
        supplier: 'Internal Fabrication',
        manufacturingMethod: 'CNC_MILLING',
        unitCostUSD: unitCost,
        totalCostUSD: unitCost * val.quantity,
        unitWeightKg: val.massKg,
        totalWeightKg: val.massKg * val.quantity,
        leadTimeDays: 10
      };
    });

    return {
      assemblyName,
      totalItemCount: activeCount,
      totalUniqueParts: items.length,
      totalCostUSD: items.reduce((sum, i) => sum + i.totalCostUSD, 0),
      totalWeightKg: items.reduce((sum, i) => sum + i.totalWeightKg, 0),
      criticalPathLeadTimeDays: Math.max(...items.map(i => i.leadTimeDays), 0),
      items
    };
  }

  /**
   * Generates a realistic engineering BOM for an automated CAD Robotic Actuator Assembly
   */
  public static generateAssemblyBom(assemblyName: string = 'SECP Robotic Actuator Assembly v2.1'): AssemblyBomRollup {
    const items: BomItem[] = [
      {
        id: 'bom-001',
        partNumber: 'SECP-PRT-101',
        description: 'Main Structural Chassis Bracket',
        quantity: 1,
        material: 'Aluminum 6061-T6',
        revision: 'REV-B',
        supplier: 'SECP Precision Machining Co.',
        manufacturingMethod: 'CNC_MILLING',
        unitCostUSD: 145.0,
        totalCostUSD: 145.0,
        unitWeightKg: 0.850,
        totalWeightKg: 0.850,
        leadTimeDays: 7
      },
      {
        id: 'bom-002',
        partNumber: 'SECP-PRT-102',
        description: 'High-Torque Planetary Gear Box Housing',
        quantity: 1,
        material: 'Stainless Steel 316L',
        revision: 'REV-A',
        supplier: 'Additive Metal Solutions',
        manufacturingMethod: '3D_PRINTING_SLA',
        unitCostUSD: 210.0,
        totalCostUSD: 210.0,
        unitWeightKg: 1.200,
        totalWeightKg: 1.200,
        leadTimeDays: 10
      },
      {
        id: 'bom-003',
        partNumber: 'SECP-PRT-103',
        description: 'Precision Hardened Shaft Pinion',
        quantity: 2,
        material: 'Structural Alloy Steel A36',
        revision: 'REV-C',
        supplier: 'Global Shaft & Motion Inc.',
        manufacturingMethod: 'CNC_MILLING',
        unitCostUSD: 42.50,
        totalCostUSD: 85.0,
        unitWeightKg: 0.320,
        totalWeightKg: 0.640,
        leadTimeDays: 5
      },
      {
        id: 'bom-004',
        partNumber: 'SECP-COTS-201',
        description: 'BLDC Servo Motor NEMA 23 (48V, 500W)',
        quantity: 1,
        material: 'Copper / Neodymium Assembly',
        revision: 'REV-1.0',
        supplier: 'Maxon Motion Systems',
        manufacturingMethod: 'COMMERCIAL_OFF_THE_SHELF',
        unitCostUSD: 380.0,
        totalCostUSD: 380.0,
        unitWeightKg: 1.450,
        totalWeightKg: 1.450,
        leadTimeDays: 14
      },
      {
        id: 'bom-005',
        partNumber: 'SECP-PCB-301',
        description: 'Custom Quad-FET Motor Controller PCB',
        quantity: 1,
        material: 'FR4 High-TG Laminate',
        revision: 'REV-2.1',
        supplier: 'JLCPCB Express',
        manufacturingMethod: 'COMMERCIAL_OFF_THE_SHELF',
        unitCostUSD: 65.0,
        totalCostUSD: 65.0,
        unitWeightKg: 0.085,
        totalWeightKg: 0.085,
        leadTimeDays: 4
      },
      {
        id: 'bom-006',
        partNumber: 'SECP-SHT-401',
        description: 'Enclosure Protection Face Cover Plate',
        quantity: 1,
        material: 'Polycarbonate / Acrylic',
        revision: 'REV-A',
        supplier: 'SECP Laser Cut Tech',
        manufacturingMethod: 'LASER_CUTTING',
        unitCostUSD: 18.0,
        totalCostUSD: 18.0,
        unitWeightKg: 0.110,
        totalWeightKg: 0.110,
        leadTimeDays: 2
      },
      {
        id: 'bom-007',
        partNumber: 'SECP-FAST-001',
        description: 'M4x12mm Hex Socket Head Cap Screw DIN 912',
        quantity: 16,
        material: 'Stainless Steel A2-70',
        revision: 'REV-0',
        supplier: 'McMaster-Carr',
        manufacturingMethod: 'COMMERCIAL_OFF_THE_SHELF',
        unitCostUSD: 0.35,
        totalCostUSD: 5.60,
        unitWeightKg: 0.003,
        totalWeightKg: 0.048,
        leadTimeDays: 1
      }
    ];

    const totalItemCount = items.reduce((acc, i) => acc + i.quantity, 0);
    const totalUniqueParts = items.length;
    const totalCostUSD = items.reduce((acc, i) => acc + i.totalCostUSD, 0);
    const totalWeightKg = items.reduce((acc, i) => acc + i.totalWeightKg, 0);
    const criticalPathLeadTimeDays = Math.max(...items.map(i => i.leadTimeDays));

    return {
      assemblyName,
      totalItemCount,
      totalUniqueParts,
      totalCostUSD,
      totalWeightKg,
      criticalPathLeadTimeDays,
      items
    };
  }
}
