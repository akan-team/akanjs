import { Int } from "akanjs/base";
import { via } from "akanjs/constant";

export class FileParts extends via((field) => ({
  keyHash: field(String),
  sessionId: field(String).optional(), // the session that asked for the key; its sign-out ends the key
  partSize: field(Int),
  path: field(String), // where the whole file goes in storage
})) {}
