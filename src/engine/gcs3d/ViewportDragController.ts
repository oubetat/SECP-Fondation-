import { Spatial3DEntity, Production3DConstraint } from './Production3DGCSTypes';
import { NonlinearSpatialSolver } from './NonlinearSpatialSolver';

export class ViewportDragController {
  private entities: Record<string, Spatial3DEntity>;
  private constraints: Production3DConstraint[];
  private activeEntityId: string | null = null;
  private dragOffset: { x: number; y: number; z: number } = { x: 0, y: 0, z: 0 };

  constructor(entities: Record<string, Spatial3DEntity>, constraints: Production3DConstraint[]) {
    this.entities = { ...entities };
    this.constraints = [...constraints];
  }

  public startDrag(entityId: string, position: { x: number; y: number; z: number }): void {
    const ent = this.entities[entityId];
    if (!ent || ent.isFixed) {
      this.activeEntityId = null;
      return;
    }
    this.activeEntityId = entityId;
    if (ent.geometry.type === 'POINT_3D' || ent.geometry.type === 'DATUM_POINT') {
      const p = ent.geometry.data;
      if (p.isFixed) {
        this.activeEntityId = null;
        return;
      }
      this.dragOffset = { x: p.x - position.x, y: p.y - position.y, z: p.z - position.z };
    } else {
      this.dragOffset = { x: 0, y: 0, z: 0 };
    }
  }

  public updateDrag(position: { x: number; y: number; z: number }): { entities: Record<string, Spatial3DEntity> } {
    if (!this.activeEntityId) {
      return { entities: this.entities };
    }
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z)) {
      return { entities: this.entities };
    }

    const updated: Record<string, Spatial3DEntity> = { ...this.entities };
    const ent = updated[this.activeEntityId];
    if (!ent || ent.isFixed) {
      return { entities: updated };
    }

    if (ent.geometry.type === 'POINT_3D' || ent.geometry.type === 'DATUM_POINT') {
      if (ent.geometry.data.isFixed) return { entities: updated };

      updated[this.activeEntityId] = {
        ...ent,
        geometry: {
          type: ent.geometry.type,
          data: {
            ...ent.geometry.data,
            x: position.x + this.dragOffset.x,
            y: position.y + this.dragOffset.y,
            z: position.z + this.dragOffset.z
          }
        }
      };

      const drivingConstraints = this.constraints.filter(c => c.driving);
      if (drivingConstraints.length > 0) {
        const solved = NonlinearSpatialSolver.solve(updated, drivingConstraints, { tolerance: 1e-6, maxIterations: 80 });
        if (solved.converged) {
          for (const id of Object.keys(solved.entities)) {
            const orig = this.entities[id];
            const isFixed =
              Boolean(orig?.isFixed) ||
              Boolean((orig?.geometry?.data as unknown as Record<string, unknown> | undefined)?.isFixed);
            updated[id] = isFixed ? orig : solved.entities[id];
          }
        }
      }
    }

    this.entities = updated;
    return { entities: this.entities };
  }

  public endDrag(): void {
    this.activeEntityId = null;
    this.dragOffset = { x: 0, y: 0, z: 0 };
  }

  public onDragStart(entityId: string): void {
    const ent = this.entities[entityId];
    if (ent && (ent.geometry.type === 'POINT_3D' || ent.geometry.type === 'DATUM_POINT')) {
      this.startDrag(entityId, { x: ent.geometry.data.x, y: ent.geometry.data.y, z: ent.geometry.data.z });
    }
  }

  public onDragMove(position: { x: number; y: number; z: number }): void {
    this.updateDrag(position);
  }

  public onDragEnd(): void {
    this.endDrag();
  }
}
