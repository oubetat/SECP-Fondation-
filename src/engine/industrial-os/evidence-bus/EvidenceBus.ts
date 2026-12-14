import { createHash } from "crypto";
import {
  EvidenceEnvelope,
  EvidencePublishRequest,
  EvidenceRoutingResult,
  EvidenceSubscription,
  EvidenceVerificationResult
} from "./types";
import { EvidenceVerifier } from "./EvidenceVerifier";
import { EvidenceEnvelopeFactory } from "./EvidenceEnvelopeFactory";
import { CapabilityRegistry } from "../capabilities/CapabilityRegistry";

interface InternalSubscription {
  subscriptionId: string;
  filter?: Partial<EvidenceEnvelope> & Record<string, unknown>;
  handler: (envelope: EvidenceEnvelope) => Promise<void> | void;
  createdAt: string;
}

export class EvidenceBus {
  private static instance: EvidenceBus;
  private storage: EvidenceEnvelope[] = [];
  private subscribers: InternalSubscription[] = [];
  private subscriptionCounter = 0;
  private capabilityRegistry?: CapabilityRegistry;
  private strictDelivery = false;
  private routingResults = new Map<string, EvidenceRoutingResult>();
  private lastRoutingResult?: EvidenceRoutingResult;

  public constructor() {}

  public static getInstance(): EvidenceBus {
    if (!this.instance) {
      this.instance = new EvidenceBus();
    }
    return this.instance;
  }

  public setCapabilityRegistry(registry?: CapabilityRegistry): void {
    this.capabilityRegistry = registry;
  }

  public getCapabilityRegistry(): CapabilityRegistry | undefined {
    return this.capabilityRegistry;
  }

  public setStrictDelivery(enabled: boolean): void {
    this.strictDelivery = enabled;
  }

  public getLastRoutingResult(): EvidenceRoutingResult | undefined {
    return this.lastRoutingResult;
  }

  public getRoutingResult(evidenceId: string): EvidenceRoutingResult | undefined {
    return this.routingResults.get(evidenceId);
  }

  public isSubscriptionActive(subscriptionId: string): boolean {
    return this.subscribers.some(sub => sub.subscriptionId === subscriptionId);
  }

  public subscribeWithReceipt(
    filter: Partial<EvidenceEnvelope> & Record<string, unknown> = {},
    handler: (envelope: EvidenceEnvelope) => Promise<void> | void
  ): EvidenceSubscription {
    const subscriptionId = `SUB-${++this.subscriptionCounter}`;
    const createdAt = new Date().toISOString();
    const sub: InternalSubscription = { subscriptionId, filter, handler, createdAt };
    this.subscribers.push(sub);

    return {
      subscriptionId,
      filter: filter as EvidenceSubscription['filter'],
      handler,
      createdAt,
      unsubscribe: () => {
        const idx = this.subscribers.indexOf(sub);
        if (idx >= 0) {
          this.subscribers.splice(idx, 1);
          return true;
        }
        return false;
      }
    };
  }

  public subscribe(
    filter: Partial<EvidenceEnvelope> & Record<string, unknown> = {},
    handler: (envelope: EvidenceEnvelope) => Promise<void> | void
  ): () => void {
    const receipt = this.subscribeWithReceipt(filter, handler);
    return () => {
      receipt.unsubscribe();
    };
  }

  public unsubscribe(handler: (envelope: EvidenceEnvelope) => Promise<void> | void): void {
    const idx = this.subscribers.findIndex(sub => sub.handler === handler);
    if (idx >= 0) {
      this.subscribers.splice(idx, 1);
    }
  }

  private matchesFilter(
    envelope: EvidenceEnvelope,
    filter?: Partial<EvidenceEnvelope> & Record<string, unknown>
  ): boolean {
    if (!filter) return true;
    for (const key in filter) {
      if (key === 'correlationId') {
        if (envelope.correlation?.correlationId !== filter[key]) return false;
        continue;
      }
      if (key === 'targetObjectId' || key === 'engineeringObjectId') {
        if (envelope.correlation?.engineeringObjectId !== filter[key]) return false;
        continue;
      }
      if (key === 'evidenceId') {
        if (envelope.evidenceId !== filter[key]) return false;
        continue;
      }
      if (key === 'sourceCapability') {
        if (envelope.provenance?.sourceCapability !== filter[key]) return false;
        continue;
      }
      if (key === 'sourceOperation') {
        if (envelope.provenance?.sourceOperation !== filter[key]) return false;
        continue;
      }
      if ((envelope as unknown as Record<string, unknown>)[key] !== filter[key]) {
        return false;
      }
    }
    return true;
  }

  public route(
    envelope: EvidenceEnvelope,
    options?: { strictSubscriberDelivery?: boolean }
  ): EvidenceRoutingResult {
    const mutableRecord: {
      evidenceId: string;
      matchedSubscriptions: number;
      successfulDeliveries: number;
      failedDeliveries: number;
      errors: Array<{ subscriptionId: string; error: string }>;
    } = {
      evidenceId: envelope.evidenceId,
      matchedSubscriptions: 0,
      successfulDeliveries: 0,
      failedDeliveries: 0,
      errors: []
    };

    for (const sub of [...this.subscribers]) {
      if (!this.matchesFilter(envelope, sub.filter)) {
        continue;
      }
      mutableRecord.matchedSubscriptions++;
      try {
        const maybePromise = sub.handler(envelope);
        if (maybePromise && typeof (maybePromise as Promise<void>).then === 'function') {
          mutableRecord.successfulDeliveries++;
          (maybePromise as Promise<void>).catch((err: unknown) => {
            mutableRecord.successfulDeliveries = Math.max(0, mutableRecord.successfulDeliveries - 1);
            mutableRecord.failedDeliveries++;
            mutableRecord.errors.push({
              subscriptionId: sub.subscriptionId,
              error: err instanceof Error ? err.message : String(err)
            });
            const snapshot = Object.freeze({
              evidenceId: mutableRecord.evidenceId,
              matchedSubscriptions: mutableRecord.matchedSubscriptions,
              successfulDeliveries: mutableRecord.successfulDeliveries,
              failedDeliveries: mutableRecord.failedDeliveries,
              errors: Object.freeze(mutableRecord.errors.map(e => Object.freeze({ ...e })))
            });
            this.lastRoutingResult = snapshot;
            this.routingResults.set(envelope.evidenceId, snapshot);
          });
        } else {
          mutableRecord.successfulDeliveries++;
        }
      } catch (e: unknown) {
        mutableRecord.failedDeliveries++;
        mutableRecord.errors.push({
          subscriptionId: sub.subscriptionId,
          error: e instanceof Error ? e.message : String(e)
        });
      }
    }

    const result: EvidenceRoutingResult = Object.freeze({
      evidenceId: mutableRecord.evidenceId,
      matchedSubscriptions: mutableRecord.matchedSubscriptions,
      successfulDeliveries: mutableRecord.successfulDeliveries,
      failedDeliveries: mutableRecord.failedDeliveries,
      errors: Object.freeze(mutableRecord.errors.map(e => Object.freeze({ ...e })))
    });

    this.lastRoutingResult = result;
    this.routingResults.set(envelope.evidenceId, result);

    const strict = options?.strictSubscriberDelivery ?? this.strictDelivery;
    if (strict && result.failedDeliveries > 0) {
      throw new Error(
        `[EvidenceBus] Subscriber delivery failed for '${envelope.evidenceId}': ${result.errors.map(e => `${e.subscriptionId}: ${e.error}`).join('; ')}`
      );
    }

    return result;
  }

  public correlate(arg: string | { correlationId?: string; subjectIdentityId?: string }): EvidenceEnvelope[] {
    const id = typeof arg === 'string' ? arg : arg.correlationId || arg.subjectIdentityId || '';
    const filter: Partial<EvidenceEnvelope> & Record<string, unknown> = {};
    filter['correlationId'] = id;
    return this.query(filter);
  }

  public verify(envelope: EvidenceEnvelope): EvidenceVerificationResult {
    return EvidenceVerifier.verify(envelope);
  }

  public publishSync(
    request: EvidencePublishRequest,
    registryOverride?: CapabilityRegistry
  ): EvidenceEnvelope {
    const sequence = this.storage.length + 1;
    const previousEnvelope = this.storage[this.storage.length - 1];
    const previousEvidenceHash = previousEnvelope ? previousEnvelope.integrity.envelopeHash : undefined;
    const runSequence =
      'runSequence' in request && typeof request.runSequence === 'number'
        ? request.runSequence
        : sequence;

    const fullEnvelope = EvidenceEnvelopeFactory.createEnvelope(
      request,
      sequence,
      runSequence,
      previousEvidenceHash,
      sequence - 1,
      registryOverride ?? this.capabilityRegistry
    );

    const proxyEnvelope = new Proxy(fullEnvelope, {
      get(target, prop, receiver) {
        if (prop === 'envelope') {
          return proxyEnvelope;
        }
        if (prop === 'id') {
          return target.evidenceId;
        }
        if (prop === 'sequence') {
          return target.identity.sequence;
        }
        return Reflect.get(target, prop, receiver);
      },
      has(target, prop) {
        if (prop === 'id' || prop === 'envelope' || prop === 'sequence') {
          return true;
        }
        return Reflect.has(target, prop);
      }
    });

    this.storage.push(proxyEnvelope);
    this.route(proxyEnvelope);

    return proxyEnvelope;
  }

  public async publish(
    request: EvidencePublishRequest,
    registryOverride?: CapabilityRegistry
  ): Promise<EvidenceEnvelope> {
    return this.publishSync(request, registryOverride);
  }

  public query(filter: Partial<EvidenceEnvelope> & Record<string, unknown>): EvidenceEnvelope[] {
    return this.storage.filter(env => {
      for (const key in filter) {
        if (filter[key] === undefined) {
          continue;
        }
        if (key === 'correlationId') {
          if (env.correlation?.correlationId !== filter[key]) {
            return false;
          }
          continue;
        }
        if (key === 'targetObjectId' || key === 'engineeringObjectId') {
          if (
            env.correlation?.engineeringObjectId !== filter[key] &&
            env.identity?.targetObjectId !== filter[key]
          ) {
            return false;
          }
          continue;
        }
        if (key === 'subjectIdentityId') {
          if (env.correlation?.subjectIdentityId !== filter[key]) {
            return false;
          }
          continue;
        }
        if (key === 'sourceIdentityId') {
          if (env.correlation?.sourceIdentityId !== filter[key]) {
            return false;
          }
          continue;
        }
        if (key === 'producerIdentityId') {
          if (env.correlation?.producerIdentityId !== filter[key]) {
            return false;
          }
          continue;
        }
        if (key === 'workflowId') {
          if (env.correlation?.workflowId !== filter[key]) {
            return false;
          }
          continue;
        }
        if (key === 'runId') {
          if (env.correlation?.runId !== filter[key]) {
            return false;
          }
          continue;
        }
        if (key === 'eventId') {
          if (env.correlation?.eventId !== filter[key]) {
            return false;
          }
          continue;
        }
        if (key === 'parentEvidenceId') {
          if (env.correlation?.parentEvidenceId !== filter[key]) {
            return false;
          }
          continue;
        }
        if (key === 'tag') {
          const tag = filter[key];
          if (typeof tag !== 'string' || !env.correlation?.tags?.includes(tag)) {
            return false;
          }
          continue;
        }
        if (key === 'evidenceId') {
          if (env.evidenceId !== filter[key]) {
            return false;
          }
          continue;
        }
        if (key === 'sourceCapability') {
          if (env.provenance?.sourceCapability !== filter[key]) {
            return false;
          }
          continue;
        }
        if (key === 'sourceOperation') {
          if (env.provenance?.sourceOperation !== filter[key]) {
            return false;
          }
          continue;
        }
        if ((env as unknown as Record<string, unknown>)[key] !== filter[key]) {
          return false;
        }
      }
      return true;
    });
  }

  public getStorage(): EvidenceEnvelope[] {
    return [...this.storage];
  }

  public captureSnapshot(): {
    storage: EvidenceEnvelope[];
    routingResults: Map<string, EvidenceRoutingResult>;
    lastRoutingResult?: EvidenceRoutingResult;
  } {
    return {
      storage: [...this.storage],
      routingResults: new Map(this.routingResults),
      lastRoutingResult: this.lastRoutingResult
    };
  }

  public restoreSnapshot(snapshot: {
    storage: EvidenceEnvelope[];
    routingResults: Map<string, EvidenceRoutingResult>;
    lastRoutingResult?: EvidenceRoutingResult;
  }): void {
    this.storage = [...snapshot.storage];
    this.routingResults = new Map(snapshot.routingResults);
    this.lastRoutingResult = snapshot.lastRoutingResult;
  }

  public clear(): void {
    this.storage = [];
    this.subscribers = [];
    this.routingResults.clear();
    this.lastRoutingResult = undefined;
    this.capabilityRegistry = undefined;
    this.strictDelivery = false;
  }
}
