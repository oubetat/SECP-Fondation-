import { EvidenceQueryService } from './EvidenceQueryService';
import { EvidenceLineageInfo } from './types';

export class EvidenceLineageResolver {
  public static resolve(evidenceId: string, query: EvidenceQueryService): EvidenceLineageInfo {
    if (!evidenceId || typeof evidenceId !== 'string') {
      throw new Error('EvidenceLineageResolver.resolve requires a non-empty evidenceId');
    }
    if (!query || typeof query.getEvidenceLineage !== 'function') {
      throw new Error('EvidenceLineageResolver.resolve requires a valid EvidenceQueryService instance');
    }
    return query.getEvidenceLineage(evidenceId);
  }
}
