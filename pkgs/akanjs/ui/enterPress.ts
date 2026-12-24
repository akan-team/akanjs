import type { KeyboardEvent } from "react";

//? The Enter that ends an input method's composition is one keydown and the Enter after it another. Safari has already
//? ended the composition by the first, which only its legacy key code still tells apart.
export const isEnterPress = ({ key, nativeEvent }: KeyboardEvent) =>
  key === "Enter" && !nativeEvent.isComposing && nativeEvent.keyCode !== 229;
