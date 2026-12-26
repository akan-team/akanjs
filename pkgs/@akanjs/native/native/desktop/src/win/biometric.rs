//! Windows Hello for the biometric plugin: UserConsentVerifier over the app's own window.
//!   biometric.status       → {"hello": UserConsentVerifierAvailability or -1, "sensors": WINBIO_BIOMETRIC_TYPE bits}
//!   biometric.authenticate {reason, window} → shows the prompt, then {"code": UserConsentVerificationResult}
//!   biometric.cancel       → takes the prompt away (the call it belongs to was given up)
//! The plugin turns the numbers into its own answers (plugins/biometric/src/desktop.ts), and lets one prompt ask at a
//! time.
//!
//! - A desktop app must name the window the prompt belongs to, else it opens behind it: the call for that is
//!   IUserConsentVerifierInterop, documented from Windows 11 (build 22000). Where the class does not have it, status
//!   says -1 and authenticate is UNSUPPORTED.
//! - The sensors come from winbio.dll, looked up at run time: a Windows Server without its biometric feature may lack
//!   it, and this DLL has to load there. It is documented for fingerprint readers only, so a face camera can read as
//!   no sensor.

use std::ffi::c_void;
use std::sync::Mutex;

use windows::core::{factory, s, w, Interface, Result as WinResult, HRESULT, HSTRING};
use windows::Security::Credentials::UI::UserConsentVerifier;
use windows::Win32::Foundation::HWND;
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_SYSTEM32};
use windows::Win32::System::WinRT::IUserConsentVerifierInterop;

use crate::json;

/// Ends the last prompt.
static CANCEL: Mutex<Option<Box<dyn Fn() + Send>>> = Mutex::new(None);

type EnumBiometricUnits = unsafe extern "system" fn(u32, *mut *mut c_void, *mut usize) -> HRESULT;
type Free = unsafe extern "system" fn(*const c_void) -> HRESULT;

fn failed(what: &str) -> impl Fn(windows::core::Error) -> String + '_ {
  move |e| format!("INTERNAL: {what} failed: {} ({})", e.message(), e.code())
}

/// The kinds of sensor the PC has: fingerprint 8, face 2, iris 16.
fn sensors() -> u32 {
  let find = || unsafe {
    let winbio = LoadLibraryExW(w!("winbio.dll"), None, LOAD_LIBRARY_SEARCH_SYSTEM32).ok()?;
    let units = GetProcAddress(winbio, s!("WinBioEnumBiometricUnits"))?;
    let free = GetProcAddress(winbio, s!("WinBioFree"))?;
    // Safety: the exports have these signatures (winbio.h); the array is only counted and given back.
    Some((std::mem::transmute::<unsafe extern "system" fn() -> isize, EnumBiometricUnits>(units), std::mem::transmute::<unsafe extern "system" fn() -> isize, Free>(free)))
  };
  let Some((units, free)) = find() else { return 0 };
  [8, 2, 16].into_iter().filter(|factor| unsafe {
    let (mut found, mut count) = (std::ptr::null_mut(), 0);
    let ok = units(*factor, &mut found, &mut count).is_ok();
    if !found.is_null() {
      let _ = free(found);
    }
    ok && count > 0
  }).sum()
}

fn interop() -> WinResult<IUserConsentVerifierInterop> {
  factory::<UserConsentVerifier, IUserConsentVerifierInterop>()
}

fn status() -> String {
  let hello = interop().and_then(|_| UserConsentVerifier::CheckAvailabilityAsync()?.join()).map_or(-1, |a| a.0);
  format!(r#"{{"hello":{hello},"sensors":{}}}"#, sensors())
}

/// The window's prompt has the type of the plain one, whose name (windows-future's IAsyncOperation) the windows crate
/// does not give.
fn like<T: Interface>(_plain: fn(&HSTRING) -> WinResult<T>, ask: impl FnOnce() -> WinResult<T>) -> WinResult<T> {
  ask()
}

fn authenticate(id: u64, cmd: &json::V, windows: &crate::Windows) -> Result<(), String> {
  let wid = match crate::window_arg(cmd)? {
    Some(w) => w,
    None => windows.primary().ok_or("there is no window")?,
  };
  let win = windows.map.get(&wid).ok_or_else(|| format!("no window {wid}"))?;
  use tao::platform::windows::WindowExtWindows;
  let owner = HWND(win.window.hwnd() as *mut c_void);
  let reason = HSTRING::from(cmd.get("reason").and_then(|v| v.as_str()).unwrap_or(""));
  let interop = interop().map_err(|e| format!("UNSUPPORTED: Windows has no Hello prompt for an app's window ({})", e.code()))?;
  let prompt = like(UserConsentVerifier::RequestVerificationAsync, || unsafe { interop.RequestVerificationForWindowAsync(owner, &reason) })
    .map_err(failed("RequestVerificationForWindowAsync"))?;
  let shown = prompt.clone();
  *CANCEL.lock().unwrap() = Some(Box::new(move || {
    let _ = shown.Cancel();
  }));
  prompt
    .when(move |result| crate::reply(id, result.map(|r| format!(r#"{{"code":{}}}"#, r.0)).map_err(failed("Windows Hello"))))
    .map_err(failed("Windows Hello"))
}

/// Handles `biometric.*` ops; false for anything else. The answer goes through `crate::reply`.
pub fn async_op(id: u64, json: &str, windows: &crate::Windows) -> bool {
  if !json.contains("\"biometric.") {
    return false;
  }
  let Ok(cmd) = json::parse(json) else { return false };
  match cmd.get("op").and_then(|v| v.as_str()) {
    Some("biometric.status") => {
      let started = std::thread::Builder::new().name("akan-native biometric".into()).spawn(move || crate::reply(id, Ok(status())));
      if let Err(e) = started {
        crate::reply(id, Err(format!("INTERNAL: cannot start a thread: {e}")));
      }
    }
    Some("biometric.authenticate") => {
      if let Err(e) = authenticate(id, &cmd, windows) {
        crate::reply(id, Err(e));
      }
    }
    Some("biometric.cancel") => {
      if let Some(cancel) = CANCEL.lock().unwrap().take() {
        cancel();
      }
      crate::reply(id, Ok("null".into()));
    }
    _ => return false,
  }
  true
}
