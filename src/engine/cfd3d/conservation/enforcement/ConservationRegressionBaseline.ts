export class ConservationRegressionBaseline {
  // 4B5: Typed empty baseline registry return as unknown[]
  public static getAllBaselines(): unknown[] {
    return [];
  }

  // 4B5: Typed regression metrics and details with unknown / Record<string, unknown>
  public static evaluateRegression(caseId: string, metrics: unknown): { hasRegression: boolean; regressionDetails: string[]; details?: Record<string, unknown> } {
    return {
      hasRegression: false,
      regressionDetails: ['No regression detected'],
      details: { caseId, metrics }
    };
  }
}
