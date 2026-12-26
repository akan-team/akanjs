//! The Microsoft Store's review sheet, for the store-review plugin: StoreContext over the app's own window.
//!   review.request {window} → {"asked": bool} once the sheet is closed
//! `asked` is false while the window is not the one in front, or nobody attends the app, and where the Store could not
//! be asked: without a network, and in an app run as administrator. UNSUPPORTED in an app that is not from the
//! Microsoft Store: from a folder or an installer, or an .msix somebody else signed.

use std::ffi::c_void;

use windows::core::{Error, Interface};
use windows::ApplicationModel::{Package, PackageSignatureKind};
use windows::Services::Store::{StoreContext, StoreRateAndReviewStatus};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::Shell::IInitializeWithWindow;

use crate::json;

fn failed(e: Error) -> String {
  format!("INTERNAL: the Microsoft Store's review sheet: {} ({})", e.message(), e.code())
}

fn is_from_store() -> bool {
  Package::Current().and_then(|package| package.SignatureKind()).is_ok_and(|kind| kind == PackageSignatureKind::Store)
}

fn answer(status: StoreRateAndReviewStatus) -> String {
  let asked = status == StoreRateAndReviewStatus::Succeeded || status == StoreRateAndReviewStatus::CanceledByUser;
  format!(r#"{{"asked":{asked}}}"#)
}

fn request(id: u64, cmd: &json::V, windows: &crate::Windows) -> Result<(), String> {
  let wid = match crate::window_arg(cmd)? {
    Some(w) => w,
    None => windows.primary().ok_or("there is no window")?,
  };
  let win = windows.map.get(&wid).ok_or_else(|| format!("no window {wid}"))?;
  if !is_from_store() {
    return Err("UNSUPPORTED: the app is not from the Microsoft Store".into());
  }
  if !win.window.is_focused() || crate::unattended() {
    crate::reply(id, Ok(r#"{"asked":false}"#.into()));
    return Ok(());
  }
  use tao::platform::windows::WindowExtWindows;
  let store = StoreContext::GetDefault().map_err(failed)?;
  // Without its window a desktop app is refused with ERROR_INVALID_WINDOW_HANDLE.
  let owned: IInitializeWithWindow = store.cast().map_err(failed)?;
  unsafe { owned.Initialize(HWND(win.window.hwnd() as *mut c_void)) }.map_err(failed)?;
  let sheet = store.RequestRateAndReviewAppAsync().map_err(failed)?;
  sheet.when(move |result| crate::reply(id, result.and_then(|r| r.Status()).map(answer).map_err(failed))).map_err(failed)
}

/// Handles `review.*` ops; false for anything else. The answer goes through `crate::reply`.
pub fn async_op(id: u64, json: &str, windows: &crate::Windows) -> bool {
  if !json.contains("\"review.") {
    return false;
  }
  let Ok(cmd) = json::parse(json) else { return false };
  if cmd.get("op").and_then(|v| v.as_str()) != Some("review.request") {
    return false;
  }
  if let Err(e) = request(id, &cmd, windows) {
    crate::reply(id, Err(e));
  }
  true
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn an_app_without_a_package_is_not_from_the_store() {
    assert!(!is_from_store());
  }

  #[test]
  fn a_sheet_that_never_opened_was_not_asked() {
    assert_eq!(answer(StoreRateAndReviewStatus::Succeeded), r#"{"asked":true}"#);
    assert_eq!(answer(StoreRateAndReviewStatus::CanceledByUser), r#"{"asked":true}"#);
    assert_eq!(answer(StoreRateAndReviewStatus::NetworkError), r#"{"asked":false}"#);
    assert_eq!(answer(StoreRateAndReviewStatus::Error), r#"{"asked":false}"#);
  }
}
