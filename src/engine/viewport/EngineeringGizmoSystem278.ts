/**
 * PATCH-278: Engineering Gizmo System
 * Manages gizmo orchestration, coordinate frames, deterministic quaternion accumulation,
 * DOF constraints, exact numeric input, AABB clearance checks, transactional undo/redo,
 * and post-transform topological integrity validation.
 */

import * as THREE from 'three';
import {
  GizmoState278,
  TransformMode,
  CoordinateSystem,
  TransformTransaction,
  TransformState,
  DofConstraints278,
  ClearanceWarning278,
  GizmoAABB278,
  NumericTransformInput278,
  TopologyValidationResult278,
} from './GizmoTypes278';
import { PersistentEntityId } from './ViewportTypes276';

export class EngineeringGizmoSystem {
  private state: GizmoState278;
  private listeners: ((state: GizmoState278) => void)[] = [];
  private transactionHistory: TransformTransaction[] = [];
  private redoStack: TransformTransaction[] = [];

  constructor() {
    this.state = {
      activeEntity: null,
      mode: 'TRANSLATE',
      coordinateSystem: 'GLOBAL',
      origin: [0, 0, 0],
      orientation: [0, 0, 0, 1],
      activeHandle: null,
      snap: {
        enabled: true,
        gridSize: 1.0,
        angleStep: 15,
        increment: 5.0,
        snapToEntities: true,
      },
      previewTransform: {
        translation: [0, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
      isDragging: false,
      constraints: {
        lockedAxes: [],
        lockRotation: false,
      },
      clearanceWarnings: [],
    };
  }

  public syncWithSelection(
    selection: PersistentEntityId | null,
    pivot: [number, number, number]
  ): void {
    this.state.activeEntity = selection;
    this.state.origin = [...pivot] as [number, number, number];
    this.resetPreview();
    this.notify();
  }

  public setMode(mode: TransformMode): void {
    this.state.mode = mode;
    this.notify();
  }

  public setCoordinateSystem(cs: CoordinateSystem): void {
    this.state.coordinateSystem = cs;
    this.notify();
  }

  public setDofConstraints(constraints: DofConstraints278): void {
    this.state.constraints = {
      lockedAxes: [...constraints.lockedAxes],
      lockRotation: Boolean(constraints.lockRotation),
    };
    this.notify();
  }

  public applyDofConstraints(
    deltaTranslation: [number, number, number]
  ): [number, number, number] {
    const locked = this.state.constraints?.lockedAxes ?? [];
    return [
      locked.includes('X') ? 0 : deltaTranslation[0],
      locked.includes('Y') ? 0 : deltaTranslation[1],
      locked.includes('Z') ? 0 : deltaTranslation[2],
    ];
  }

  public startDragging(handleId: string): void {
    this.state.isDragging = true;
    this.state.activeHandle = handleId;
    this.notify();
  }

  public updatePreview(
    deltaTranslation: [number, number, number],
    deltaRotation: [number, number, number, number]
  ): void {
    if (!this.state.isDragging) return;

    // 1. Apply DOF axis locks before snapping
    let [tx, ty, tz] = this.applyDofConstraints(deltaTranslation);

    // 2. Apply snapping logic if enabled
    if (this.state.snap.enabled && this.state.snap.increment > 0) {
      const inc = this.state.snap.increment;
      tx = Math.round(tx / inc) * inc;
      ty = Math.round(ty / inc) * inc;
      tz = Math.round(tz / inc) * inc;
    }

    this.state.previewTransform.translation = [tx, ty, tz];

    // 3. Deterministic normalized quaternion multiplication (qCurr * qDelta)
    const qCurr = new THREE.Quaternion(
      this.state.orientation[0],
      this.state.orientation[1],
      this.state.orientation[2],
      this.state.orientation[3]
    ).normalize();

    if (this.state.constraints?.lockRotation) {
      this.state.previewTransform.rotation = [qCurr.x, qCurr.y, qCurr.z, qCurr.w];
    } else {
      const qDelta = new THREE.Quaternion(
        deltaRotation[0],
        deltaRotation[1],
        deltaRotation[2],
        deltaRotation[3]
      );
      if (qDelta.lengthSq() > 1e-12) {
        qDelta.normalize();
        const qNext = qCurr.clone().multiply(qDelta).normalize();
        this.state.previewTransform.rotation = [qNext.x, qNext.y, qNext.z, qNext.w];
      } else {
        this.state.previewTransform.rotation = [qCurr.x, qCurr.y, qCurr.z, qCurr.w];
      }
    }

    this.notify();
  }

  public stopDragging(commit: boolean): TransformTransaction | null {
    if (!this.state.isDragging) return null;

    let transaction: TransformTransaction | null = null;

    if (commit && this.state.activeEntity) {
      const nextPosition: [number, number, number] = [
        this.state.origin[0] + this.state.previewTransform.translation[0],
        this.state.origin[1] + this.state.previewTransform.translation[1],
        this.state.origin[2] + this.state.previewTransform.translation[2],
      ];
      const nextRotation: [number, number, number, number] = [
        ...this.state.previewTransform.rotation,
      ] as [number, number, number, number];

      transaction = {
        transactionId: `TX-${Date.now()}`,
        entityId: this.state.activeEntity.entityId,
        before: {
          position: [...this.state.origin] as [number, number, number],
          rotation: [...this.state.orientation] as [number, number, number, number],
          scale: [1, 1, 1],
        },
        after: {
          position: nextPosition,
          rotation: nextRotation,
          scale: [1, 1, 1],
        },
        revision: 'REV-NEW',
        timestamp: new Date().toISOString(),
      };
      this.transactionHistory.push(transaction);
      this.redoStack = [];

      // Commit both position and accumulated orientation
      this.state.origin = [...nextPosition] as [number, number, number];
      this.state.orientation = [...nextRotation] as [number, number, number, number];
    }

    this.state.isDragging = false;
    this.state.activeHandle = null;
    this.resetPreview();
    this.notify();

    return transaction;
  }

  /**
   * Applies exact numeric transform (bypasses snap rounding), honoring DOF constraints
   * and validating all coordinates/quaternion components are finite.
   */
  public applyNumericInput(
    input: NumericTransformInput278
  ): TransformTransaction | null {
    if (!this.state.activeEntity) return null;

    const mode = input.mode ?? 'ABSOLUTE';
    const locked = this.state.constraints?.lockedAxes ?? [];

    let nextPosition: [number, number, number] = [
      ...this.state.origin,
    ] as [number, number, number];
    if (input.translation !== undefined) {
      this.assertFiniteVec3(input.translation, 'translation');
      if (mode === 'ABSOLUTE') {
        nextPosition = [
          locked.includes('X') ? this.state.origin[0] : input.translation[0],
          locked.includes('Y') ? this.state.origin[1] : input.translation[1],
          locked.includes('Z') ? this.state.origin[2] : input.translation[2],
        ];
      } else {
        const [dx, dy, dz] = this.applyDofConstraints(input.translation);
        nextPosition = [
          this.state.origin[0] + dx,
          this.state.origin[1] + dy,
          this.state.origin[2] + dz,
        ];
      }
    }

    let nextRotation: [number, number, number, number] = [
      ...this.state.orientation,
    ] as [number, number, number, number];
    if (input.rotation !== undefined) {
      this.assertFiniteQuat(input.rotation, 'rotation');
      if (!this.state.constraints?.lockRotation) {
        const qIn = new THREE.Quaternion(
          input.rotation[0],
          input.rotation[1],
          input.rotation[2],
          input.rotation[3]
        );
        if (qIn.lengthSq() <= 1e-12) {
          throw new RangeError('rotation quaternion must have non-zero magnitude.');
        }
        qIn.normalize();
        if (mode === 'ABSOLUTE') {
          nextRotation = [qIn.x, qIn.y, qIn.z, qIn.w];
        } else {
          const qCurr = new THREE.Quaternion(
            this.state.orientation[0],
            this.state.orientation[1],
            this.state.orientation[2],
            this.state.orientation[3]
          ).normalize();
          const qNext = qCurr.multiply(qIn).normalize();
          nextRotation = [qNext.x, qNext.y, qNext.z, qNext.w];
        }
      }
    }

    const transaction: TransformTransaction = {
      transactionId: `TX-${Date.now()}`,
      entityId: this.state.activeEntity.entityId,
      before: {
        position: [...this.state.origin] as [number, number, number],
        rotation: [...this.state.orientation] as [number, number, number, number],
        scale: [1, 1, 1],
      },
      after: {
        position: nextPosition,
        rotation: nextRotation,
        scale: [1, 1, 1],
      },
      revision: 'REV-NEW',
      timestamp: new Date().toISOString(),
    };

    this.transactionHistory.push(transaction);
    this.redoStack = [];
    this.state.origin = [...nextPosition] as [number, number, number];
    this.state.orientation = [...nextRotation] as [number, number, number, number];
    this.resetPreview();
    this.notify();
    return transaction;
  }

  /**
   * Computes minimum AABB separation distances against obstacles and updates clearanceWarnings.
   */
  public checkInterference(
    targetBox: GizmoAABB278,
    obstacles: GizmoAABB278[],
    minClearanceMm: number = 0
  ): ClearanceWarning278[] {
    const warnings: ClearanceWarning278[] = [];
    this.assertFiniteVec3(targetBox.min, 'targetBox.min');
    this.assertFiniteVec3(targetBox.max, 'targetBox.max');

    for (const obs of obstacles) {
      if (obs.id === targetBox.id) continue;
      this.assertFiniteVec3(obs.min, `obstacle(${obs.id}).min`);
      this.assertFiniteVec3(obs.max, `obstacle(${obs.id}).max`);

      const distanceMm = this.computeAabbDistance(targetBox, obs);
      const penetrating = distanceMm <= 0;
      if (penetrating || distanceMm < minClearanceMm) {
        warnings.push({
          obstacleId: obs.id,
          distanceMm,
          minClearanceMm,
          penetrating,
        });
      }
    }

    this.state.clearanceWarnings = warnings;
    this.notify();
    return [...warnings];
  }

  public undo(): TransformTransaction | null {
    const tx = this.transactionHistory.pop();
    if (!tx) return null;
    this.redoStack.push(tx);
    this.state.origin = [...tx.before.position] as [number, number, number];
    this.state.orientation = [...tx.before.rotation] as [number, number, number, number];
    this.resetPreview();
    this.notify();
    return tx;
  }

  public redo(): TransformTransaction | null {
    const tx = this.redoStack.pop();
    if (!tx) return null;
    this.transactionHistory.push(tx);
    this.state.origin = [...tx.after.position] as [number, number, number];
    this.state.orientation = [...tx.after.rotation] as [number, number, number, number];
    this.resetPreview();
    this.notify();
    return tx;
  }

  public validateTopology(
    transform: TransformState,
    entityId?: string
  ): TopologyValidationResult278 {
    const issues: string[] = [];
    const targetId = entityId ?? this.state.activeEntity?.entityId ?? '';
    if (typeof targetId !== 'string' || targetId.trim().length === 0) {
      issues.push('Missing or empty entityId.');
    }

    if (
      !Array.isArray(transform.position) ||
      transform.position.length !== 3 ||
      !transform.position.every(Number.isFinite)
    ) {
      issues.push('Position must contain 3 finite numbers.');
    }

    if (
      !Array.isArray(transform.rotation) ||
      transform.rotation.length !== 4 ||
      !transform.rotation.every(Number.isFinite)
    ) {
      issues.push('Rotation quaternion must contain 4 finite numbers.');
    } else {
      const qLen = Math.hypot(
        transform.rotation[0],
        transform.rotation[1],
        transform.rotation[2],
        transform.rotation[3]
      );
      if (Math.abs(qLen - 1) > 1e-4) {
        issues.push(`Rotation quaternion must be unit length (got ${qLen.toFixed(6)}).`);
      }
    }

    if (
      !Array.isArray(transform.scale) ||
      transform.scale.length !== 3 ||
      !transform.scale.every((s) => Number.isFinite(s) && s > 0)
    ) {
      issues.push('Scale must contain 3 positive finite numbers.');
    }

    return {
      valid: issues.length === 0,
      issues,
    };
  }

  private computeAabbDistance(a: GizmoAABB278, b: GizmoAABB278): number {
    let sumSq = 0;
    for (let axis = 0; axis < 3; axis++) {
      const aMin = Math.min(a.min[axis], a.max[axis]);
      const aMax = Math.max(a.min[axis], a.max[axis]);
      const bMin = Math.min(b.min[axis], b.max[axis]);
      const bMax = Math.max(b.min[axis], b.max[axis]);
      if (aMax < bMin) {
        const d = bMin - aMax;
        sumSq += d * d;
      } else if (bMax < aMin) {
        const d = aMin - bMax;
        sumSq += d * d;
      }
    }
    return Math.sqrt(sumSq);
  }

  private resetPreview(): void {
    this.state.previewTransform = {
      translation: [0, 0, 0],
      rotation: [...this.state.orientation] as [number, number, number, number],
      scale: [1, 1, 1],
    };
  }

  private notify(): void {
    this.listeners.forEach((l) => l(this.getState()));
  }

  public addListener(l: (state: GizmoState278) => void): void {
    this.listeners.push(l);
  }

  public getState(): GizmoState278 {
    return {
      ...this.state,
      origin: [...this.state.origin] as [number, number, number],
      orientation: [...this.state.orientation] as [number, number, number, number],
      snap: { ...this.state.snap },
      previewTransform: {
        translation: [...this.state.previewTransform.translation] as [number, number, number],
        rotation: [...this.state.previewTransform.rotation] as [number, number, number, number],
        scale: [...this.state.previewTransform.scale] as [number, number, number],
      },
      constraints: this.state.constraints
        ? {
            lockedAxes: [...this.state.constraints.lockedAxes],
            lockRotation: this.state.constraints.lockRotation,
          }
        : undefined,
      clearanceWarnings: this.state.clearanceWarnings
        ? this.state.clearanceWarnings.map((w) => ({ ...w }))
        : undefined,
    };
  }

  private assertFiniteVec3(v: [number, number, number], label: string): void {
    if (
      !Array.isArray(v) ||
      v.length !== 3 ||
      !Number.isFinite(v[0]) ||
      !Number.isFinite(v[1]) ||
      !Number.isFinite(v[2])
    ) {
      throw new RangeError(`${label} must be a finite 3-tuple.`);
    }
  }

  private assertFiniteQuat(
    q: [number, number, number, number],
    label: string
  ): void {
    if (
      !Array.isArray(q) ||
      q.length !== 4 ||
      !Number.isFinite(q[0]) ||
      !Number.isFinite(q[1]) ||
      !Number.isFinite(q[2]) ||
      !Number.isFinite(q[3])
    ) {
      throw new RangeError(`${label} must be a finite 4-tuple quaternion.`);
    }
  }
}
