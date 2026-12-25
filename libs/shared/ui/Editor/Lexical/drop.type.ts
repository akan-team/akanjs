import type { UploadKind } from "./media";
import type { LinkedMention } from "./mention.type";

export interface DroppedFile {
  name: string;
  src: string;
}

export interface EditorDropped {
  mentions?: readonly LinkedMention[];
  files?: readonly DroppedFile[];
}

export interface EditorDropSource {
  /** Set on the field, for a host that finds by them where its own drags may land. */
  rootAttrs: readonly string[];
  /** A dropped file of any other kind is left out. */
  fileKinds: readonly UploadKind[];
  /** Asked while the drag is still in the air, when a browser tells its types and not yet its data. */
  takes: (data: DataTransfer) => boolean;
  read: (data: DataTransfer) => EditorDropped;
}
