"use client";
import { cn } from "akanjs/client";
import { QueryMakerKey } from "./QueryMakerKey";
import { QueryMakerArgs } from "./RefPicker";
import { type QueryMakerProps, useQueryMaker } from "./useQueryMaker";

export default function QueryMaker({ className, slice, query, onApply }: QueryMakerProps) {
  const state = useQueryMaker({ slice, query, onApply });
  return (
    <div className={cn("flex w-full flex-col gap-1", className)}>
      <QueryMakerKey className="w-full md:w-72" slice={slice} state={state} />
      <QueryMakerArgs slice={slice} state={state} />
    </div>
  );
}
