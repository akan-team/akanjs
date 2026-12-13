export interface ClientManifestEntry {
  id: string;
  chunks: string[];
  name: string;
  async?: boolean;
}

export type ClientManifest = Record<string, ClientManifestEntry>;
