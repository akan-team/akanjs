---
"@akanjs/cli": patch
---

`akan test <target> --shard 1/3` runs the first of three parts of the target's test files, so that several CI jobs share
one suite. The parts are cut by file name alone: together with `--parallel` too, no two machines can leave a file to
each other. A part that does not exist, such as `4/3`, is refused with exit code 2.
