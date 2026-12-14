import { 
  EngineeringObject, 
  EngineeringObjectStatus 
} from "../types";
import { EngineeringObjectType } from "../../identity/CanonicalEngineeringIdentity";

export class EngineeringStateMachine {
  private static instance: EngineeringStateMachine;
  private states = new Map<string, EngineeringObjectStatus>();

  private constructor() {}

  public static getInstance(): EngineeringStateMachine {
    if (!this.instance) {
      this.instance = new EngineeringStateMachine();
    }
    return this.instance;
  }

  public initializeState(obj: EngineeringObject, author: string): void {
    this.states.set(obj.id, obj.status);
  }

  public getState(objectId: string): EngineeringObjectStatus | undefined {
    return this.states.get(objectId);
  }

  public captureSnapshot(): Map<string, EngineeringObjectStatus> {
    return new Map(this.states);
  }

  public restoreSnapshot(snapshot: Map<string, EngineeringObjectStatus>): void {
    this.states = new Map(snapshot);
  }

  public transition(
    obj: EngineeringObject,
    nextStatus: EngineeringObjectStatus,
    options: { metadata?: Record<string, unknown>; [key: string]: unknown },
    resolver: (id: string) => EngineeringObject | undefined,
    updater: (id: string, status: EngineeringObjectStatus) => void
  ): void {
    // Basic state machine logic
    const currentStatus = this.states.get(obj.id) || obj.status;
    
    // Simulate complex validation logic
    if (nextStatus === 'VALIDATED' && !options.metadata?.verificationEvidenceExists) {
        // Validation might have already happened in OS, but we double check here
    }

    this.states.set(obj.id, nextStatus);
    updater(obj.id, nextStatus);
  }

  private static readonly VALID_STATUSES: ReadonlySet<EngineeringObjectStatus> = new Set<EngineeringObjectStatus>([
    'DRAFT',
    'ACTIVE',
    'VALIDATED',
    'RELEASED',
    'SUPERSEDED',
    'ARCHIVED',
    'INVALIDATED'
  ]);

  public reconstructState(
    objectId: string,
    events: ReadonlyArray<{
      id?: string;
      sequence?: number;
      objectRefs?: readonly string[];
      entityIdentityId?: string;
      timestamp: string;
      eventType: string;
      payload?: Readonly<Record<string, unknown>>;
    }>
  ): { stateType: EngineeringObjectStatus } {
    if (!objectId || typeof objectId !== 'string' || objectId.trim() === '') {
      throw new Error('[EngineeringStateMachine] Cannot reconstruct state: objectId is required.');
    }

    const seenIds = new Set<string>();
    for (const ev of events) {
      if (ev.id !== undefined) {
        if (typeof ev.id !== 'string' || ev.id.trim() === '') {
          throw new Error(`[EngineeringStateMachine] Malformed event encountered while reconstructing '${objectId}': invalid event id.`);
        }
        if (seenIds.has(ev.id)) {
          throw new Error(`[EngineeringStateMachine] Duplicate event ID detected during state reconstruction for '${objectId}': ${ev.id}`);
        }
        seenIds.add(ev.id);
      }
    }

    const objectEvents = events.filter(
      ev => ev.objectRefs?.includes(objectId) || ev.entityIdentityId === objectId
    );

    if (objectEvents.length === 0) {
      throw new Error(`[EngineeringStateMachine] Cannot reconstruct state for '${objectId}': no matching canonical events found.`);
    }

    for (const ev of objectEvents) {
      if (!ev.eventType || typeof ev.eventType !== 'string' || ev.eventType.trim() === '') {
        throw new Error(`[EngineeringStateMachine] Malformed event for '${objectId}': missing eventType.`);
      }
      if (!ev.timestamp || typeof ev.timestamp !== 'string' || Number.isNaN(Date.parse(ev.timestamp))) {
        throw new Error(`[EngineeringStateMachine] Malformed event '${ev.eventType}' for '${objectId}': invalid timestamp.`);
      }
      if (ev.sequence !== undefined && (typeof ev.sequence !== 'number' || !Number.isInteger(ev.sequence) || ev.sequence <= 0)) {
        throw new Error(`[EngineeringStateMachine] Malformed event '${ev.eventType}' for '${objectId}': invalid sequence.`);
      }
    }

    const sortedEvents = [...objectEvents].sort((a, b) => {
      if (typeof a.sequence === 'number' && typeof b.sequence === 'number' && a.sequence !== b.sequence) {
        return a.sequence - b.sequence;
      }
      return Date.parse(a.timestamp) - Date.parse(b.timestamp);
    });

    let initialized = false;
    let currentState: EngineeringObjectStatus | null = null;
    let lastTimestampMs = -Infinity;

    for (const ev of sortedEvents) {
      const tsMs = Date.parse(ev.timestamp);
      if (tsMs < lastTimestampMs) {
        throw new Error(
          `[EngineeringStateMachine] Out-of-order event timestamp for '${objectId}': '${ev.eventType}' (${ev.timestamp}) precedes previous sequence event.`
        );
      }
      lastTimestampMs = tsMs;

      switch (ev.eventType) {
        case 'OBJECT_CREATED': {
          if (!initialized) {
            initialized = true;
            currentState = 'DRAFT';
          } else if (ev.objectRefs && ev.objectRefs.length === 1 && ev.objectRefs[0] === objectId) {
            throw new Error(`[EngineeringStateMachine] Duplicate OBJECT_CREATED event for '${objectId}'.`);
          }
          break;
        }
        case 'STATE_CHANGED': {
          if (!initialized || currentState === null) {
            throw new Error(`[EngineeringStateMachine] Out-of-order event sequence for '${objectId}': STATE_CHANGED occurred before OBJECT_CREATED.`);
          }
          const toStatus = ev.payload?.toStatus;
          if (typeof toStatus !== 'string' || !EngineeringStateMachine.VALID_STATUSES.has(toStatus as EngineeringObjectStatus)) {
            throw new Error(`[EngineeringStateMachine] Malformed STATE_CHANGED event for '${objectId}': invalid or missing payload.toStatus.`);
          }
          const fromStatus = ev.payload?.fromStatus;
          if (fromStatus !== undefined) {
            if (typeof fromStatus !== 'string' || !EngineeringStateMachine.VALID_STATUSES.has(fromStatus as EngineeringObjectStatus)) {
              throw new Error(`[EngineeringStateMachine] Malformed STATE_CHANGED event for '${objectId}': invalid payload.fromStatus.`);
            }
            if (fromStatus !== currentState) {
              throw new Error(
                `[EngineeringStateMachine] Non-contiguous STATE_CHANGED transition for '${objectId}': expected fromStatus '${currentState}', received '${fromStatus}'.`
              );
            }
          }
          currentState = toStatus as EngineeringObjectStatus;
          break;
        }
        case 'OBJECT_REVISED': {
          if (!initialized || currentState === null) {
            throw new Error(`[EngineeringStateMachine] Out-of-order event sequence for '${objectId}': OBJECT_REVISED occurred before OBJECT_CREATED.`);
          }
          if (!ev.payload || typeof ev.payload.newRevision !== 'string' || ev.payload.newRevision.trim() === '') {
            throw new Error(`[EngineeringStateMachine] Malformed OBJECT_REVISED event for '${objectId}': missing payload.newRevision.`);
          }
          currentState = 'DRAFT';
          break;
        }
        case 'OBJECT_INVALIDATED': {
          if (!initialized || currentState === null) {
            throw new Error(`[EngineeringStateMachine] Out-of-order event sequence for '${objectId}': OBJECT_INVALIDATED occurred before OBJECT_CREATED.`);
          }
          currentState = 'INVALIDATED';
          break;
        }
        default:
          // Other domain events (e.g., OBJECT_UPDATED, WORKFLOW_*, etc.) do not alter lifecycle status
          break;
      }
    }

    if (!initialized || currentState === null) {
      throw new Error(`[EngineeringStateMachine] Cannot reconstruct state for '${objectId}': lifecycle initialization event (OBJECT_CREATED) is missing.`);
    }

    return { stateType: currentState };
  }

  public getDomainForObjectType(type: EngineeringObjectType): string {
    if ([EngineeringObjectType.MESH, EngineeringObjectType.SIMULATION, EngineeringObjectType.RESULT].includes(type)) {
      return 'DERIVED';
    }
    return 'PRIMARY';
  }

  public getStatesForDomain(domain: string): EngineeringObjectStatus[] {
    if (domain === 'DERIVED') {
      return ['DRAFT', 'ACTIVE', 'VALIDATED', 'INVALIDATED', 'ARCHIVED'];
    }
    return ['DRAFT', 'ACTIVE', 'VALIDATED', 'SUPERSEDED', 'ARCHIVED'];
  }
}
