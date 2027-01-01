import { st } from "akanjs/store";
import { modelStateAt, type ModelStateRole, type ModelStateValues } from "../store/modelState";

interface NamedStore {
  do: { [action: string]: (...args: any[]) => Promise<void> };
  use: { [key: string]: (option?: { agent?: boolean }) => unknown };
  get: () => { [key: string]: unknown };
  set: (updater: (state: { [key: string]: unknown }) => void) => void;
  sel: <Ret>(selector: (state: { [key: string]: unknown }) => Ret) => Ret;
}

/** The app's store by the names generated for a model or a slice, which its own type cannot list in this package. */
export const namedStore = st as unknown as NamedStore;

type RoleNames<Role extends ModelStateRole> = { [role in NoInfer<Role>]: string };

/** `st.use` of one slot, by the role its generated name stands for. */
export const useModelState = <Role extends ModelStateRole>(
  names: RoleNames<Role>,
  role: Role,
  option?: { agent?: boolean },
) => namedStore.use[names[role]](option) as ModelStateValues[Role];

/** `st.get()` of one slot, by the role its generated name stands for. */
export const modelStateNow = <Role extends ModelStateRole>(names: RoleNames<Role>, role: Role) =>
  modelStateAt(namedStore.get(), names, role);
