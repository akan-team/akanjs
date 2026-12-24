---
"akanjs": patch
---

A phone no longer downloads a wide `<Image>` at desktop size. An image with a `width` above 320 and no `sizes` offered
one file for normal screens and one for dense ones, and a phone is dense: a `width={1600}` picture came 3840 pixels
wide to fill a 390-point screen. It now offers the device widths with a `sizes` that stops at the viewport, so that
phone takes the 1080 file, and the preload of a `priority` image names the same one. Desktop screens get the files they
got before, and an image up to 320 wide keeps its 1x and 2x pair.

An image drawn wider than the screen, such as a map that scrolls sideways, now needs its real size: `sizes="1600px"`.
