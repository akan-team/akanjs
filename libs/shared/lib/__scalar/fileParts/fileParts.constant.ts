import { Int } from "akanjs/base";
import { via } from "akanjs/constant";

export class FileParts extends via((field) => ({
  keyHash: field(String),
  sessionId: field(String).optional(), // the session that asked for the key; its sign-out ends the key
  partSize: field(Int),
  path: field(String), // where the whole file goes in storage
  tries: field(Int, { default: 0 }), // how often an instance began to put the parts together
})) {}
