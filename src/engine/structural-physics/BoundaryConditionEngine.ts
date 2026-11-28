import { BoundaryCondition, BoundaryConditionType } from './StructuralPhysicsTypes';

export class BoundaryConditionEngine {
  public static createBoundaryCondition(
    id: string,
    nodeId: number,
    type: BoundaryConditionType,
    constrainedDOFs: boolean[]
  ): BoundaryCondition {
    return {
      id,
      nodeId,
      type,
      constrainedDOFs
    };
  }
}
