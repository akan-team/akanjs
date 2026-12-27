"use client";
import { use } from "react";
import { useNow } from "../../webkit/useNow";

const suspensions = new Map<string, Promise<void>>();

export const NowProbe = ({ label, suspendMs }: { label: string; suspendMs?: number }) => {
  if (suspendMs) {
    const suspension = suspensions.get(label) ?? Bun.sleep(suspendMs);
    suspensions.set(label, suspension);
    use(suspension);
  }
  return <b>{useNow().valueOf()}</b>;
};
