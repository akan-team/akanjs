//! libtest runs tests off the main thread, where WebKit makes no view, so this one is its own `main`. It opens no window.

#[cfg(target_os = "macos")]
#[path = "../src/page_rate.rs"]
mod page_rate;

#[cfg(not(target_os = "macos"))]
fn main() {}

#[cfg(target_os = "macos")]
fn main() {
  use objc2::{
    msg_send,
    rc::{Allocated, Retained},
    runtime::{AnyClass, AnyObject},
  };
  use objc2_foundation::{NSArray, NSPoint, NSRect, NSSize, NSString};
  use page_rate::{switch_off, NEAR_60};

  #[link(name = "WebKit", kind = "framework")]
  extern "C" {}

  let class = |name| AnyClass::get(name).unwrap_or_else(|| panic!("no {name:?}"));
  let view: Retained<AnyObject> = unsafe {
    let config: Retained<AnyObject> = msg_send![class(c"WKWebViewConfiguration"), new];
    let store: Retained<AnyObject> = msg_send![class(c"WKWebsiteDataStore"), nonPersistentDataStore];
    let _: () = msg_send![&*config, setWebsiteDataStore: &*store];
    let view: Allocated<AnyObject> = msg_send![class(c"WKWebView"), alloc];
    let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(100.0, 100.0));
    msg_send![view, initWithFrame: frame, configuration: &*config]
  };
  let on = || {
    let all: Retained<NSArray> = unsafe { msg_send![class(c"WKPreferences"), _features] };
    let mut names = Vec::new();
    for feature in all.iter() {
      unsafe {
        let config: Retained<AnyObject> = msg_send![&*view, configuration];
        let preferences: Retained<AnyObject> = msg_send![&*config, preferences];
        let enabled: bool = msg_send![&*preferences, _isEnabledForFeature: &*feature];
        let key: Retained<NSString> = msg_send![&*feature, key];
        if enabled {
          names.push(key.to_string());
        }
      }
    }
    names
  };
  let before = on();
  assert!(before.iter().any(|name| name == NEAR_60), "WebKit no longer keeps a page near 60 frames a second by itself");
  assert!(!switch_off(&view, "AFeatureThisWebKitDoesNotHave"));
  assert_eq!(on(), before);
  assert!(switch_off(&view, NEAR_60));
  assert_eq!(on(), before.iter().filter(|name| *name != NEAR_60).cloned().collect::<Vec<_>>());
  println!("a view draws at its screen's rate, every other feature is as it was, and one WebKit lacks is no error");
}
