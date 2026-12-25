/** @internal */
export interface ClientManifestEntry {
  id: string;
  chunks: string[];
  name: string;
  async?: boolean;
}

/** @internal */
export type ClientManifest = Record<string, ClientManifestEntry>;
