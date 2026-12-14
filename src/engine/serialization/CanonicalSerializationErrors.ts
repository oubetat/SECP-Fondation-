export class InvalidCanonicalStructureError extends Error {}
export class CircularReferenceError extends InvalidCanonicalStructureError {}
export class NonFiniteNumberError extends InvalidCanonicalStructureError {}
export class UndefinedInArrayError extends InvalidCanonicalStructureError {}
export class UnsupportedTypeError extends InvalidCanonicalStructureError {}
export class PrototypePollutionAttemptError extends InvalidCanonicalStructureError {}
