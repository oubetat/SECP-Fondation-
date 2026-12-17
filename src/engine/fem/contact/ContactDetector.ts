import { ContactPair } from './ContactPair';
import { CandidatePair, ContactSearchEngine } from './ContactSearchEngine';
import { ClosestPointResult } from './types';

export class ContactDetector {
  public static broadPhaseSearch(pair: ContactPair): CandidatePair[] {
    if (!pair?.slaveSurface || !pair?.masterSurface) return [];
    return ContactSearchEngine.broadPhaseSearch(pair);
  }

  public static narrowPhaseSearch(
    pair: ContactPair,
    candidates?: CandidatePair[] | string[]
  ): { projections: Map<string, ClosestPointResult> } {
    if (!pair?.slaveSurface || !pair?.masterSurface) {
      return { projections: new Map() };
    }

    let candidatePairs: CandidatePair[];
    if (!candidates || candidates.length === 0) {
      candidatePairs = ContactSearchEngine.broadPhaseSearch(pair);
    } else if (typeof candidates[0] === 'string') {
      const idSet = new Set(candidates as string[]);
      candidatePairs = ContactSearchEngine.broadPhaseSearch(pair).filter(c => idSet.has(c.slaveNodeId));
    } else {
      candidatePairs = candidates as CandidatePair[];
    }

    const projections = ContactSearchEngine.narrowPhaseSearch(pair, candidatePairs);
    return { projections };
  }
}
