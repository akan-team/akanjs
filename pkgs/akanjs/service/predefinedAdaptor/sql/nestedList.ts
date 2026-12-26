import { FIELD_META } from "akanjs/base";
import type { FieldObject, FieldProps } from "akanjs/constant";
import { ModelPath } from "../../../document/modelPath";

//* The list a dotted path goes through by a field's name, or the one inside an object or a list that it ends at.
export const nestedListOf = (fields: FieldObject, path: string): { through?: string; at?: string } => {
  const [root = "", ...rest] = path.split(".");
  let props: FieldProps | undefined = fields[root]?.getProps();
  let lists = props?.arrDepth ?? 0;
  let reached = root;
  for (const segment of rest) {
    if (lists && !ModelPath.isPlace(segment)) return { through: reached };
    if (lists) lists -= 1;
    else {
      if (!props?.isClass || !props.isScalar || props.isMap) return {};
      props = props.modelRef[FIELD_META][segment]?.getProps();
      lists = props?.arrDepth ?? 0;
    }
    reached = `${reached}.${segment}`;
  }
  return rest.length && lists ? { at: reached } : {};
};
