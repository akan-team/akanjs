import { FIELD_META } from "akanjs/base";
import type { FieldObject, FieldProps } from "akanjs/constant";

//* The list field a dotted path goes through by a field's name, or the one inside an object that it ends at.
export const nestedListOf = (fields: FieldObject, path: string): { through?: string; at?: string } => {
  const [root = "", ...rest] = path.split(".");
  let props: FieldProps | undefined = fields[root]?.getProps();
  let reached = root;
  for (const segment of rest) {
    if (props?.isArray) return /^\d+$/.test(segment) ? {} : { through: reached };
    if (!props?.isClass || !props.isScalar || props.isMap) return {};
    props = props.modelRef[FIELD_META][segment]?.getProps();
    reached = `${reached}.${segment}`;
  }
  return rest.length && props?.isArray ? { at: reached } : {};
};
