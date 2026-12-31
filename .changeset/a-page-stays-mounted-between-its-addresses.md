---
"akanjs": patch
---

A page can now stay mounted as the visitor goes from one of its addresses to the next, such as from one chat room to another. Set `remount: false` in its `.config()`, where the page turns in place (`transition: "none"`): the next room is made ready out of sight, and the page on screen then turns to it in one step, instead of being torn down and built again. The state of your components outlives the move, so give a `key` to what belongs to one address alone, such as typed text, a scroll place, an open sheet or a timer. `Load.Units` and `Load.Edit` follow the address by themselves, and those of a layout that does not read it stay as they are. A Back costs a read: the room gone back to is asked for again, while the one being left stays on screen for two seconds at most. So with the server out of reach a Back shows a notice, where a page without the option comes back from memory. On the web it makes a difference to a page with a `.loading()` only, since every other page stays mounted there already. An address opened from another page is mounted on its own, as before. Without the option nothing changes.

API-compatible: `PageConfig` only gains the optional `remount`, and a page that leaves it out moves as before.
