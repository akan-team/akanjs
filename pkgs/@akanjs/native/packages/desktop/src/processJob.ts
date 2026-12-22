// Windows: a job object of a child's own (ctx.spawn, the carried server), so what the child starts ends with it. The job
// Bun puts a child in lets what that child starts leave it silently (relaunch.ts), so those would outlive the app.

import { dlopen, FFIType } from "bun:ffi";

const PROCESS_TERMINATE = 0x0001;
const PROCESS_SET_QUOTA = 0x0100;
const EXTENDED_LIMIT_INFORMATION = 9;
//? JOBOBJECT_EXTENDED_LIMIT_INFORMATION on x64 and arm64, with LimitFlags at byte 16.
const LIMIT_INFORMATION_SIZE = 144;
const LIMIT_FLAGS_OFFSET = 16;
const BREAKAWAY_OK = 0x0800;
const KILL_ON_JOB_CLOSE = 0x2000;

const openKernel = () =>
  dlopen("kernel32.dll", {
    CreateJobObjectW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i64 },
    SetInformationJobObject: { args: [FFIType.i64, FFIType.i32, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
    OpenProcess: { args: [FFIType.u32, FFIType.i32, FFIType.u32], returns: FFIType.i64 },
    AssignProcessToJobObject: { args: [FFIType.i64, FFIType.i64], returns: FFIType.i32 },
    TerminateJobObject: { args: [FFIType.i64, FFIType.u32], returns: FFIType.i32 },
    CloseHandle: { args: [FFIType.i64], returns: FFIType.i32 },
  }).symbols;

let kernel: ReturnType<typeof openKernel> | undefined;

export interface ProcessJob {
  /** Ends every process in the job. */
  terminate(): void;
  /** Lets what is still in the job run on; being nested in Bun's job, it still ends with this process. */
  release(): void;
}

/**
 * Puts the running process `pid` in a new job that ends with this process; null where Windows refuses. What the process
 * started before this call is not in it.
 */
export function createProcessJob(pid: number): ProcessJob | null {
  const symbols = (kernel ??= openKernel());
  const job = symbols.CreateJobObjectW(null, null);
  if (!job) return null;
  const limit = (flags: number) => {
    const information = new Uint8Array(LIMIT_INFORMATION_SIZE);
    new DataView(information.buffer).setUint32(LIMIT_FLAGS_OFFSET, flags, true);
    return symbols.SetInformationJobObject(job, EXTENDED_LIMIT_INFORMATION, information, information.length) !== 0;
  };
  const handle = symbols.OpenProcess(PROCESS_TERMINATE | PROCESS_SET_QUOTA, 0, pid);
  //? BREAKAWAY_OK, not the silent one: a program leaves only by asking to (CREATE_BREAKAWAY_FROM_JOB).
  const assigned =
    !!handle && limit(KILL_ON_JOB_CLOSE | BREAKAWAY_OK) && !!symbols.AssignProcessToJobObject(job, handle);
  if (handle) symbols.CloseHandle(handle);
  if (!assigned) {
    symbols.CloseHandle(job);
    return null;
  }
  let open = true;
  return {
    terminate() {
      if (open) symbols.TerminateJobObject(job, 1);
    },
    release() {
      if (!open) return;
      open = false;
      limit(BREAKAWAY_OK);
      symbols.CloseHandle(job);
    },
  };
}
