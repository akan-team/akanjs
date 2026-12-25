import type { BaseInsight, BaseObject } from "akanjs/constant";
import type { BaseState, DraftState, SliceStateValues } from "./state";

export type ModelStateValues = Omit<BaseState<"model", BaseObject, BaseObject>, "modelFormDraft"> & {
  modelDraft: DraftState | null;
} & SliceStateValues<BaseObject, BaseObject, BaseInsight, unknown[], string>;
export type ModelStateRole = keyof ModelStateValues;

/** One slot of a store's state, by the role its generated name stands for; the name alone gives it no type. */
export const modelStateAt = <Role extends ModelStateRole>(
  state: { [key: string]: unknown },
  names: { [role in NoInfer<Role>]: string },
  role: Role,
) => state[names[role]] as ModelStateValues[Role];
