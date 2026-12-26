"use client";
import type { StepsProps } from "akanjs/ui";
import { JellyStar } from "./JellyStar";
import { JellyTurn } from "./JellyTurn";

export const JellySteps = (props: StepsProps) => {
  return (
    <>
      {props.messages.length > 0 ? <JellyTurn {...props} /> : null}
      {props.isRunning ? (
        <div aria-hidden="true" className="flex h-9 items-end pl-1">
          <JellyStar className="size-8" motion="hop" />
        </div>
      ) : null}
    </>
  );
};
