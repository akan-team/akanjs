import { capitalize } from "akanjs/common";

const prefix = "_postSet";

export const isPostSetHook = (action: string) => action.startsWith(prefix);

//? `_postSetTitle` names no model and every store's actions share one set of names, so a form asks for its own store's.
export const ownPostSetHook = (refName: string, hook: string) => `${hook}On${capitalize(refName)}`;
