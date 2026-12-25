import { ID, Int } from "akanjs/base";
import { via } from "akanjs/constant";

export class FileUploadKey extends via((field) => ({
  fileId: field(ID),
  key: field(String), // sends the parts of this one file and nothing else
  partSize: field(Int), // every part but the last has this many bytes
  expiresAt: field(Date),
})) {}
