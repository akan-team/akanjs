//! How often a page draws on macOS. WebKit keeps a WKWebView near 60 frames a second on a 120 Hz screen too, while the
//! scrolling itself and Core Animation go at the screen's rate, so what a page's script moves lags behind both. Only a
//! feature of the view's preferences ends it: private API, as wry's `drawsBackground` is, so it stays out of iOS.

use objc2::{
  msg_send,
  rc::Retained,
  runtime::{AnyClass, AnyObject, Bool},
  sel,
};
use objc2_foundation::{NSArray, NSString};

//? The user default of its name, WebKitPreferPageRenderingUpdatesNear60FPSEnabled, changes nothing (macOS 26.5).
pub const NEAR_60: &str = "PreferPageRenderingUpdatesNear60FPSEnabled";

fn feature(name: &str) -> Option<Retained<AnyObject>> {
  let preferences = AnyClass::get(c"WKPreferences")?;
  let listed: bool = unsafe { msg_send![preferences, respondsToSelector: sel!(_features)] };
  if !listed {
    return None;
  }
  let all: Option<Retained<NSArray>> = unsafe { msg_send![preferences, _features] };
  all?.iter().find(|feature| {
    let named: bool = unsafe { msg_send![&**feature, respondsToSelector: sel!(key)] };
    let key: Option<Retained<NSString>> = if named { unsafe { msg_send![&**feature, key] } } else { None };
    key.is_some_and(|key| key.to_string() == name)
  })
}

/// `webview` is a WKWebView, whose page follows at once, so it may be loading already. False where this WebKit has no
/// such feature.
pub fn switch_off(webview: &AnyObject, name: &str) -> bool {
  let Some(feature) = feature(name) else { return false };
  // Safety: main thread; WKWebView's public API, and the private setter only where it answers.
  unsafe {
    let config: Retained<AnyObject> = msg_send![webview, configuration];
    let preferences: Retained<AnyObject> = msg_send![&*config, preferences];
    let can: bool = msg_send![&*preferences, respondsToSelector: sel!(_setEnabled:forFeature:)];
    if can {
      let _: () = msg_send![&*preferences, _setEnabled: Bool::NO, forFeature: &*feature];
    }
    can
  }
}
