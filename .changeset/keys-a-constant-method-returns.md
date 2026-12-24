---
"@akanjs/devkit": patch
"@akanjs/cli": patch
---

A page that shows `l(cnst.Invite.refusalKeyOf(error))` no longer loads the dictionary of every module. The build now
reads the keys a constant class's static method can return, when each `return` of it is a written key, as it already
read a static table of them. Such a page loads its own modules' texts like any other.
