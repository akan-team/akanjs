# passkeyPrompt Abstract

What the server answers when a passkey is about to be made or used: the options the browser takes, or the proof still missing.

## Rules

- `ticket` and `options` come together, or neither does and `asks` says what the person has to prove first.
- The ticket stands for one challenge on the server, is taken by the first answer whatever its outcome, and lasts ten minutes.
- `options` is the browser standard's own JSON; nothing but `usePasskey` reads it.
