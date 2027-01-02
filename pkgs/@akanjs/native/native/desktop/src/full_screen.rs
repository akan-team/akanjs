//! macOS gives a full-screen window a space of its own, which stays on screen, black, once the window is ordered out of
//! it. So a window that is to go leaves full screen first, and is ordered out as that has ended (0.6 s with the system's
//! animation). A window that is shown meanwhile stays.

use std::{cell::RefCell, collections::HashMap, ptr::NonNull};

use block2::RcBlock;
use objc2::{msg_send, rc::Retained, runtime::AnyObject};
use objc2_app_kit::NSWindowDidExitFullScreenNotification;
use objc2_foundation::NSNotificationCenter;
use tao::window::{Window, WindowId};

use crate::overlay::mac::ns_window;

thread_local! {
  /// The windows on their way out of full screen to be hidden, by what listens for its end (main thread).
  static LEAVING: RefCell<HashMap<WindowId, Retained<AnyObject>>> = RefCell::default();
}

fn stop_leaving(id: WindowId) {
  let Some(observer) = LEAVING.with_borrow_mut(|leaving| leaving.remove(&id)) else { return };
  // Safety: the observer is the token addObserverForName returned.
  unsafe { NSNotificationCenter::defaultCenter().removeObserver(&observer) };
}

pub fn set_visible(window: &Window, visible: bool) {
  let id = window.id();
  if visible {
    stop_leaving(id);
    return window.set_visible(true);
  }
  if LEAVING.with_borrow(|leaving| leaving.contains_key(&id)) {
    return;
  }
  let Some(ns_window) = ns_window(window).filter(|_| window.fullscreen().is_some()) else { return window.set_visible(false) };
  let left = ns_window.clone();
  let block = RcBlock::new(move |_note: NonNull<AnyObject>| {
    stop_leaving(id);
    left.orderOut(None);
  });
  let queue = std::ptr::null::<AnyObject>();
  // Safety: addObserverForName:object:queue:usingBlock: copies the block; without a queue it runs on the thread that
  // posts, which for a window's notifications is the main one.
  let observer = unsafe {
    msg_send![&NSNotificationCenter::defaultCenter(), addObserverForName: NSWindowDidExitFullScreenNotification, object: &*ns_window, queue: queue, usingBlock: &*block]
  };
  LEAVING.with_borrow_mut(|leaving| leaving.insert(id, observer));
  window.set_fullscreen(None);
}
