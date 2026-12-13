"use client";
import Remove, { type RemoveProps } from "./Remove";

type SureToRemoveProps = Omit<RemoveProps, "name" | "children" | "action" | "modal" | "irreversible"> & {
  name: string;
};
export default function SureToRemove(props: SureToRemoveProps) {
  return <Remove {...props} irreversible />;
}
