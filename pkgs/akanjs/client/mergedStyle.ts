import type { CSSProperties } from "react";
import type { TransitionStyle } from "./csrTypes";

//? One whole style in a spread, a ternary or a `??` makes the compiler work out all of the 870 properties react-spring
//? types, a quarter of the instantiations of an app's typecheck; an argument, or `condition && style`, does not.
export const mergedStyle = (...styles: (TransitionStyle | CSSProperties | null | false)[]): TransitionStyle =>
  Object.assign({}, ...styles);
