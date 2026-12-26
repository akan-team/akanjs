import { mediaSession } from "./index.ts";
import { PageSession } from "./pageSession.ts";

// A frame of the app's own pages has no bridge: its sound is nobody's to control.
if (window.top === window.self) PageSession.install(window, mediaSession);
