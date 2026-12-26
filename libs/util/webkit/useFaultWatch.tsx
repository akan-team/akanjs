"use client";
import type { FaultRow } from "@libs/util/common";
import { useEffect } from "react";

import { FaultWatch } from "./faultWatch";

interface UseFaultWatchOptions {
  place: string;
  onFaults: (rows: FaultRow[]) => Promise<void> | void;
  onLostFile?: () => Promise<void> | void;
  ignored?: string;
  cover?: string;
}

export const useFaultWatch = (options: UseFaultWatchOptions) => {
  useEffect(() => FaultWatch.keep(options));
};
