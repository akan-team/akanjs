import "@akanjs/native/core";
import { shellBoot } from "../base/shellBoot";
import { NativeErrorReport } from "./nativeErrorReport";
import { sessionPerson } from "./sessionIdentity";

//? What Android kept of a call when it ended the app is handed only to the person who made it (takeRestored).
Object.assign(shellBoot() ?? {}, { person: sessionPerson });
NativeErrorReport.listen();
