//! The system frameworks only some plugins need, loaded by their first op and not linked: an app without the plugin
//! carries none of it.

use std::ffi::CStr;

use objc2::{
  msg_send,
  rc::Retained,
  runtime::{AnyClass, AnyObject, Bool},
};
use objc2_foundation::NSString;

pub fn class(name: &CStr, framework: &str) -> Result<&'static AnyClass, String> {
  let loaded = AnyClass::get(name).or_else(|| {
    let path = NSString::from_str(&format!("/System/Library/Frameworks/{framework}.framework"));
    let bundle: Option<Retained<AnyObject>> = unsafe { msg_send![AnyClass::get(c"NSBundle")?, bundleWithPath: &*path] };
    let _: Bool = unsafe { msg_send![&*bundle?, load] };
    AnyClass::get(name)
  });
  loaded.ok_or_else(|| format!("INTERNAL: {framework} cannot be loaded"))
}

/// Asking for a permission without its usage text gets the app killed by TCC (same check as the iOS plugins).
pub fn has_usage_text(key: &str) -> bool {
  let Some(bundle_class) = AnyClass::get(c"NSBundle") else { return false };
  let bundle: Retained<AnyObject> = unsafe { msg_send![bundle_class, mainBundle] };
  let value: Option<Retained<AnyObject>> = unsafe { msg_send![&*bundle, objectForInfoDictionaryKey: &*NSString::from_str(key)] };
  value.is_some()
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_framework_is_loaded_by_its_first_class() {
    assert!(AnyClass::get(c"EKEventStore").is_none(), "nothing else here loads EventKit");
    assert!(class(c"EKEventStore", "EventKit").is_ok());
    assert_eq!(class(c"NoSuchClass", "NoSuch").unwrap_err(), "INTERNAL: NoSuch cannot be loaded");
  }

  #[test]
  fn a_process_without_a_usage_text_is_told_so() {
    assert!(!has_usage_text("NSContactsUsageDescription"));
  }
}
