---
"akanjs": patch
---

The in-page agent's pointer now moves through a whole run instead of popping up once. It travels in to its first control (from where it last left the screen, else from the far corner), for 320 to 600 ms by distance, and the press lands before the pointer drifts to its waiting spot. A call with a press waits for it to land, up to 600 ms, as a navigate call already did. The pointer presses controls it used to skip: one within 24 px of the screen's edge (a top bar's buttons, a bottom dock's links), one marked on a wrapper with no box of its own (`display: contents`), and, for `cancelEditOf<Model>`, the close button at the top corner of the dialog holding that form. It stays up for 6 s after a turn, so a run made of several short turns no longer shows it coming and going, and a control that is covered is tried once more and then leaves the pointer where it is rather than taking it off the screen.

Upgrading needs no step. An app that styles `.akan-agent-cursor` with its own `transition` on `transform` should read the travel time from `--akan-agent-travel`, or its pointer arrives before or after the press.
