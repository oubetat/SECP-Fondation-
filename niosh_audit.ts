import { NIOSHEngine } from './src/engine/dhm/ergonomics/NIOSHEngine';
import { IndustrialWorkstationQualificationEngine } from './src/engine/dhm/interaction/IndustrialWorkstationQualificationEngine';

// TASK-F Inputs from IndustrialWorkstationQualificationEngine
const taskFInput = {
  loadWeightKg: 7.2,
  horizontalDistanceMm: 380,
  verticalOriginMm: 950,
  verticalTravelMm: 200,
  asymmetricAngleDeg: 15,
  frequencyPerMin: 2,
  durationHours: 0.5,
  couplingQuality: 'GOOD' as const
};

const engineResult = NIOSHEngine.evaluateLiftingEquation(taskFInput);

// Independent Recalculation Logics (Manual verification mapping)
/*
L = 7.2
H = 380 mm = 38 cm
V = 950 mm = 95 cm
D = 200 mm = 20 cm
A = 15 deg
F = 2 / min
Dur = 0.5 hr
C = GOOD

HM = 25 / H = 25 / 38 = 0.65789... -> 0.658
VM = 1 - (0.003 * |V - 75|) = 1 - (0.003 * |95 - 75|) = 1 - (0.003 * 20) = 1 - 0.06 = 0.940
DM = 0.82 + (4.5 / D) = 0.82 + (4.5 / 20) = 0.82 + 0.225 = 1.045 -> Max 1.0 = 1.000
AM = 1 - (0.0032 * A) = 1 - (0.0032 * 15) = 1 - 0.048 = 0.952
FM: V >= 75cm, F=2, Dur <= 1hr -> Table value = 0.84
CM: V >= 75cm, C=GOOD -> Table value = 1.0

RWL = 23 * 0.658 * 0.940 * 1.000 * 0.952 * 0.84 * 1.0 = 11.376...
LI = 7.2 / 11.376 = 0.6329...
*/

const auditData = {
  taskInputs: taskFInput,
  engineOutput: engineResult,
  independentRecalculation: {
    LC: 23,
    HM: 0.658,
    VM: 0.940,
    DM: 1.000,
    AM: 0.952,
    FM: 0.84,
    CM: 1.0,
    RWL: 11.376,
    LI: 0.633
  },
  reconciliationStatus: engineResult.liftingIndex !== undefined && Math.abs(engineResult.liftingIndex - 0.63) < 0.01 ? 'RECONCILED' : 'FAILED_RECONCILIATION'
};

console.log(JSON.stringify(auditData, null, 2));
