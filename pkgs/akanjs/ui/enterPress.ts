import type { KeyboardEvent } from "react";
import { isComposingKey } from "../webkit/composingKey";

//? The Enter that ends an input method's composition is one keydown and the Enter after it another.
export const isEnterPress = ({ key, nativeEvent }: KeyboardEvent) => key === "Enter" && !isComposingKey(nativeEvent);

export const isEscapePress = ({ key, nativeEvent }: KeyboardEvent) => key === "Escape" && !isComposingKey(nativeEvent);
