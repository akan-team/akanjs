import { type Cls, type EnumInstance, isEnum, PrimitiveRegistry, type PrimitiveScalar } from "akanjs/base";

type Ref = Cls | EnumInstance | typeof PrimitiveScalar;

//? `isEnum` and `PrimitiveRegistry.has` answer a plain boolean, and every app that calls them was typed with that.
export const isEnumRef = (ref: Ref): ref is EnumInstance => isEnum(ref);

export const isScalarRef = (ref: Ref): ref is typeof PrimitiveScalar => PrimitiveRegistry.has(ref);
