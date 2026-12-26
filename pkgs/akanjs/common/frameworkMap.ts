import type { AkanGraphLocation } from "./akanGraph";

/** @internal */
export interface FrameworkClass {
  name: string;
  members: number;
  at: AkanGraphLocation;
}

/** @internal */
export interface FrameworkFacet {
  id: string;
  name: string;
  packageName: string;
  layer: number;
  files: number;
  classes: FrameworkClass[];
}

/** @internal */
export interface FrameworkImport {
  from: string;
  to: string;
  value: number;
  type: number;
  dynamic: number;
  at: AkanGraphLocation;
}

/** @internal */
export interface FrameworkSite {
  owner: string;
  count: number;
  at: AkanGraphLocation;
}

/** @internal */
export interface FrameworkMessage {
  type: string;
  at: AkanGraphLocation;
  senders: FrameworkSite[];
  handlers: FrameworkSite[];
}

/** @internal */
export interface FrameworkChannel {
  name: string;
  label: string;
  at: AkanGraphLocation;
  messages: FrameworkMessage[];
}

/** @internal */
export interface FrameworkPackage {
  name: string;
  root: string;
}

/** @internal */
export interface FrameworkMap {
  version: 1;
  packages: FrameworkPackage[];
  facets: FrameworkFacet[];
  imports: FrameworkImport[];
  channels: FrameworkChannel[];
  missing: string[];
  cycles: string[][];
}
