import { CanonicalDomainBindingEngine } from "../../../crossdomain/CanonicalDomainBindingEngine";

export function executeIndirectReflect(binding: unknown) {
  const fn: { apply: (thisArg: unknown, argArray: unknown[]) => unknown } = Reflect.get(CanonicalDomainBindingEngine, "sealBinding");
  return fn.apply(null, [binding, null]);
}
