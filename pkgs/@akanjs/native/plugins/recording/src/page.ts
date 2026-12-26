import { HeldMicrophone } from "./heldMicrophone.ts";
import { recording } from "./index.ts";

// A frame of the app's own pages has no bridge.
if (window.top === window.self) HeldMicrophone.install(window, recording);
