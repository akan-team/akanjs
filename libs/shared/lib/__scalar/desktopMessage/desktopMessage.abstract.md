# desktopMessage Abstract
One push on its way to a desktop app: what the app shows, and the id it confirms.

## Rules
- `messageId` orders the messages of a device and names the one it confirms. The same message can come twice, live and among
  the waiting ones, so a device shows each id once.
- A message without a `title` only sets the badge.
- The texts are cut to the lengths every push is cut to, before the message is kept or sent.
