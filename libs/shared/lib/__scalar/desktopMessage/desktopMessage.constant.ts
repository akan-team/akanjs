import { Int } from "akanjs/base";
import { via } from "akanjs/constant";

export class DesktopMessage extends via((field) => ({
  messageId: field(String), // a UUIDv7, so the order of the ids is the order the messages were sent in
  title: field(String).optional(), // unset on a message that sets the badge and shows nothing
  subtitle: field(String).optional(),
  body: field(String).optional(),
  url: field(String).optional(),
  imageUrl: field(String).optional(),
  tag: field(String).optional(),
  badge: field(Int).optional(),
})) {}
