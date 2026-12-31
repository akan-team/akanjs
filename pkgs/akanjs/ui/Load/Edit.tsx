import { deepObjectify, type DynamicRecord, isThenable, modelNames } from "akanjs/common";
import type { ServerEdit } from "akanjs/fetch";

import Edit_Client, { type EditProps } from "./Edit_Client";

//? One for each read, as a page is drawn again with it: a new one would pass for a read of whoever is there by then.
const formReads = new WeakMap<object, Promise<unknown>>();

export default function Edit<T extends string, Full extends { id: string }>({ edit, ...props }: EditProps<T, Full>) {
  const getObjEdit = (edit: ServerEdit<T, Full> | Partial<Full>) => {
    const editType: "edit" | "new" =
      (edit as ServerEdit<string, Full>).refName &&
      ((edit as DynamicRecord)[modelNames((edit as ServerEdit<string, Full>).refName).modelObj] as Full)
        ? "edit"
        : "new";
    //? As in `Model.NewWrapper`: a whole model's dates are not named by anybody.
    return editType === "edit" ? edit : deepObjectify({ ...edit }, { serializable: true });
  };
  const readOf = (read: object) => {
    const known = formReads.get(read) ?? Promise.resolve(edit).then(getObjEdit);
    formReads.set(read, known);
    return known;
  };
  const objEdit = isThenable(edit) ? readOf(edit) : getObjEdit(edit);
  return <Edit_Client edit={objEdit as ServerEdit<T, Full> | Partial<Full> | Promise<Partial<Full>>} {...props} />;
}
