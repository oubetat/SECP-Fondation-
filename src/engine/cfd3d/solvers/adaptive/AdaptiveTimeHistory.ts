/**
 * SECP Industrial OS v2 — CFD Ascension Framework
 * PATCH-068: Adaptive Timestep History Manager
 */

import { AdaptiveTimeRecord } from './AdaptiveTypes';

export interface AdaptiveCheckpointSnapshot {
  readonly timestepIndex: number;
  readonly time: number;
  readonly dt: number;
  readonly fields: Readonly<Record<string, readonly number[]>>;
  readonly stateHash: string;
}

export interface HistoryRollbackResult {
  readonly restoredRecord: AdaptiveTimeRecord | undefined;
  readonly restoredCheckpoint: AdaptiveCheckpointSnapshot | undefined;
  readonly discardedRecords: readonly AdaptiveTimeRecord[];
}

function cloneFieldsMap(
  fields: Readonly<Record<string, readonly number[]>>
): Record<string, number[]> {
  const cloned: Record<string, number[]> = {};
  for (const [key, arr] of Object.entries(fields)) {
    cloned[key] = [...arr];
  }
  return cloned;
}

export class AdaptiveTimeHistory {
  private records: AdaptiveTimeRecord[] = [];
  private checkpoints: AdaptiveCheckpointSnapshot[] = [];

  public append(record: AdaptiveTimeRecord): void {
    this.records.push(record);
  }

  public getRecords(): readonly AdaptiveTimeRecord[] {
    return this.records;
  }

  public pushCheckpoint(snapshot: AdaptiveCheckpointSnapshot): void {
    this.checkpoints.push({
      timestepIndex: snapshot.timestepIndex,
      time: snapshot.time,
      dt: snapshot.dt,
      fields: cloneFieldsMap(snapshot.fields),
      stateHash: snapshot.stateHash
    });
  }

  public getCheckpoints(): readonly AdaptiveCheckpointSnapshot[] {
    return this.checkpoints.map((cp) => ({
      ...cp,
      fields: cloneFieldsMap(cp.fields)
    }));
  }

  public getLatestCheckpoint(): AdaptiveCheckpointSnapshot | undefined {
    if (this.checkpoints.length === 0) return undefined;
    const cp = this.checkpoints[this.checkpoints.length - 1];
    return {
      ...cp,
      fields: cloneFieldsMap(cp.fields)
    };
  }

  public hasPrevious(): boolean {
    if (this.checkpoints.length > 1) return true;
    if (this.checkpoints.length === 1 && this.records.length > 0) return true;
    return this.checkpoints.length === 0 && this.records.length > 0;
  }

  public rollback(targetTimestepIndex?: number): HistoryRollbackResult {
    if (!this.hasPrevious()) {
      throw new Error('ROLLBACK_FAILED: No previous checkpoint or history record available for rollback');
    }

    const discardedRecords: AdaptiveTimeRecord[] = [];

    if (targetTimestepIndex !== undefined) {
      if (this.checkpoints.length > 0) {
        let targetCpIdx = -1;
        for (let i = this.checkpoints.length - 1; i >= 0; i--) {
          if (this.checkpoints[i].timestepIndex <= targetTimestepIndex) {
            targetCpIdx = i;
            break;
          }
        }
        if (targetCpIdx === -1) {
          throw new Error(
            `ROLLBACK_FAILED: No checkpoint exists at or before timestepIndex=${targetTimestepIndex}`
          );
        }
        const targetStep = this.checkpoints[targetCpIdx].timestepIndex;
        this.checkpoints = this.checkpoints.slice(0, targetCpIdx + 1);
        while (
          this.records.length > 0 &&
          this.records[this.records.length - 1].timestepIndex > targetStep
        ) {
          const popped = this.records.pop();
          if (popped) discardedRecords.unshift(popped);
        }
        const restoredCheckpoint = this.getLatestCheckpoint();
        const restoredRecord =
          this.records.length > 0 ? this.records[this.records.length - 1] : undefined;
        return { restoredRecord, restoredCheckpoint, discardedRecords };
      }

      let targetRecIdx = -1;
      for (let i = this.records.length - 1; i >= 0; i--) {
        if (this.records[i].timestepIndex <= targetTimestepIndex) {
          targetRecIdx = i;
          break;
        }
      }
      if (targetRecIdx === -1) {
        throw new Error(
          `ROLLBACK_FAILED: No record exists at or before timestepIndex=${targetTimestepIndex}`
        );
      }
      while (this.records.length - 1 > targetRecIdx) {
        const popped = this.records.pop();
        if (popped) discardedRecords.unshift(popped);
      }
      return {
        restoredRecord: this.records[this.records.length - 1],
        restoredCheckpoint: undefined,
        discardedRecords
      };
    }

    if (this.checkpoints.length > 0) {
      const topCheckpoint = this.checkpoints[this.checkpoints.length - 1];
      const latestRecord =
        this.records.length > 0 ? this.records[this.records.length - 1] : undefined;

      // If there are rejected or uncommitted records newer than the latest checkpoint,
      // discard those failed attempt records back to the active checkpoint.
      if (
        latestRecord &&
        (!latestRecord.accepted || latestRecord.timestepIndex > topCheckpoint.timestepIndex)
      ) {
        while (
          this.records.length > 0 &&
          (!this.records[this.records.length - 1].accepted ||
            this.records[this.records.length - 1].timestepIndex > topCheckpoint.timestepIndex)
        ) {
          const popped = this.records.pop();
          if (popped) discardedRecords.unshift(popped);
        }
        const restoredRecord =
          this.records.length > 0 ? this.records[this.records.length - 1] : undefined;
        return {
          restoredRecord,
          restoredCheckpoint: this.getLatestCheckpoint(),
          discardedRecords
        };
      }

      if (this.checkpoints.length <= 1) {
        throw new Error('ROLLBACK_FAILED: Cannot roll back past initial checkpoint');
      }

      const removedCheckpoint = this.checkpoints.pop()!;
      const restoredCheckpoint = this.getLatestCheckpoint()!;
      while (
        this.records.length > 0 &&
        this.records[this.records.length - 1].timestepIndex >= removedCheckpoint.timestepIndex
      ) {
        const popped = this.records.pop();
        if (popped) discardedRecords.unshift(popped);
      }
      const restoredRecord =
        this.records.length > 0 ? this.records[this.records.length - 1] : undefined;
      return { restoredRecord, restoredCheckpoint, discardedRecords };
    }

    const popped = this.records.pop();
    if (popped) discardedRecords.push(popped);
    const restoredRecord =
      this.records.length > 0 ? this.records[this.records.length - 1] : undefined;
    return { restoredRecord, restoredCheckpoint: undefined, discardedRecords };
  }

  public clear(): void {
    this.records = [];
    this.checkpoints = [];
  }
}
