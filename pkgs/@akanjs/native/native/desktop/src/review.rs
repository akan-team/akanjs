//! The App Store's review sheet on macOS, for the store-review plugin: StoreKit, called with `msg_send!`.
//!   review.request {window, sandboxed} → {"asked": bool}
//! `asked` is false while the window is not the one in front, or nobody attends the app. UNSUPPORTED in an app that is
//! not from the Mac App Store, whose people could not leave a review; a `--sandbox` build may ask, to see the sheet.
//!
//! `AppStore.requestReview(in:)` is there for Swift alone, so this is its elder: SKStoreReviewController, deprecated
//! since macOS 15.

use objc2::{
  msg_send,
  rc::Retained,
  runtime::{AnyClass, AnyObject},
  sel,
};
use objc2_foundation::NSString;

use crate::{frameworks, json};

/// The App Store puts a receipt into every app it installs.
fn is_from_store() -> bool {
  let Some(bundle_class) = AnyClass::get(c"NSBundle") else { return false };
  let path: Option<Retained<NSString>> = unsafe {
    let bundle: Retained<AnyObject> = msg_send![bundle_class, mainBundle];
    let receipt: Option<Retained<AnyObject>> = msg_send![&*bundle, appStoreReceiptURL];
    receipt.and_then(|url| msg_send![&*url, path])
  };
  path.is_some_and(|path| std::path::Path::new(&path.to_string()).exists())
}

fn sheet() -> Result<&'static AnyClass, String> {
  let class = frameworks::class(c"SKStoreReviewController", "StoreKit")?;
  if class.class_method(sel!(requestReview)).is_none() {
    return Err("UNSUPPORTED: this macOS has no review sheet for an app's own call".into());
  }
  Ok(class)
}

fn request(may_ask: bool, is_in_front: bool, ask: impl FnOnce() -> Result<(), String>) -> Result<String, String> {
  if !may_ask {
    return Err("UNSUPPORTED: the app is not from the Mac App Store".into());
  }
  if is_in_front {
    ask()?;
  }
  Ok(format!(r#"{{"asked":{is_in_front}}}"#))
}

fn answer(cmd: &json::V, windows: &crate::Windows) -> Result<String, String> {
  let wid = match crate::window_arg(cmd)? {
    Some(w) => w,
    None => windows.primary().ok_or("there is no window")?,
  };
  let win = windows.map.get(&wid).ok_or_else(|| format!("no window {wid}"))?;
  let sandboxed = cmd.get("sandboxed").and_then(|v| v.as_bool()).unwrap_or(false);
  request(sandboxed || is_from_store(), win.window.is_focused() && !crate::unattended(), || {
    let _: () = unsafe { msg_send![sheet()?, requestReview] };
    Ok(())
  })
}

/// Handles `review.*` ops; false for anything else. The answer goes through `crate::reply`.
pub fn shell_op(id: u64, json_text: &str, windows: &crate::Windows) -> bool {
  if !json_text.contains("\"review.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  if cmd.get("op").and_then(|v| v.as_str()) != Some("review.request") {
    return false;
  }
  crate::reply(id, answer(&cmd, windows));
  true
}

#[cfg(test)]
mod tests {
  use super::*;

  /// The tests are no app of the store, so nothing here opens a sheet.
  #[test]
  fn an_app_without_a_receipt_is_not_from_the_store() {
    assert!(!is_from_store());
    let refused = request(is_from_store(), true, || panic!("asked")).unwrap_err();
    assert_eq!(refused, "UNSUPPORTED: the app is not from the Mac App Store");
  }

  #[test]
  fn the_store_is_asked_only_for_the_window_in_front() {
    assert_eq!(request(true, false, || panic!("asked")).unwrap(), r#"{"asked":false}"#);
    let mut asked = 0;
    assert_eq!(request(true, true, || { asked += 1; Ok(()) }).unwrap(), r#"{"asked":true}"#);
    assert_eq!(asked, 1);
    assert!(request(true, true, sheet_is_gone).unwrap_err().starts_with("UNSUPPORTED: "));
  }

  fn sheet_is_gone() -> Result<(), String> {
    Err("UNSUPPORTED: gone".into())
  }

  #[test]
  fn storekit_still_has_the_sheet() {
    assert!(sheet().is_ok());
  }
}
