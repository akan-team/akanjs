//! libtest runs tests off the main thread, where tao and AppKit make no window, so this one is its own `main`.
#![allow(dead_code, unused_imports)]

#[path = "../src/json.rs"]
mod json;
#[path = "../src/overlay.rs"]
mod overlay;

#[cfg(not(target_os = "macos"))]
fn main() {}

#[cfg(target_os = "macos")]
fn main() {
  use std::time::{Duration, Instant};
  use tao::{
    event::{Event, StartCause},
    event_loop::{ControlFlow, EventLoop},
    platform::{
      macos::{ActivationPolicy, EventLoopExtMacOS},
      run_return::EventLoopExtRunReturn,
    },
  };

  mac::note_exceptions();
  let mut event_loop = EventLoop::new();
  event_loop.set_activation_policy(ActivationPolicy::Prohibited);
  event_loop.set_activate_ignoring_other_apps(false);
  let mut closed = Vec::new();
  event_loop.run_return(|event, target, flow| match event {
    Event::NewEvents(StartCause::Init) => {
      for (focusable, framed) in [(false, false), (false, true), (true, false), (true, true)] {
        closed.push(mac::open_and_close(target, focusable, framed));
      }
      *flow = ControlFlow::WaitUntil(Instant::now() + Duration::from_millis(500));
    }
    Event::NewEvents(StartCause::ResumeTimeReached { .. }) => *flow = ControlFlow::Exit,
    _ => {}
  });
  assert!(closed.iter().all(|window| window.load().is_none()), "a closed window is still there");
  assert_eq!(mac::exceptions(), [""; 0], "AppKit threw");
  println!("a tao window that does not activate the app opens, changes and closes");
}

#[cfg(target_os = "macos")]
mod mac {
  use crate::overlay;
  use objc2::{
    msg_send,
    rc::{Retained, Weak},
    runtime::AnyObject,
    ClassType,
  };
  use objc2_app_kit::{NSPanel, NSWindow, NSWindowStyleMask};
  use objc2_foundation::{NSObjectProtocol, NSString};
  use std::{ffi::c_void, sync::Mutex};
  use tao::{
    event_loop::EventLoopWindowTarget,
    platform::macos::{WindowBuilderExtMacOS, WindowExtMacOS},
    window::WindowBuilder,
  };

  static EXCEPTIONS: Mutex<Vec<String>> = Mutex::new(Vec::new());

  extern "C" {
    fn objc_setExceptionPreprocessor(preprocessor: extern "C" fn(*mut AnyObject) -> *mut AnyObject) -> *const c_void;
  }

  extern "C" fn note(exception: *mut AnyObject) -> *mut AnyObject {
    let text: Retained<NSString> = unsafe { msg_send![exception, description] };
    EXCEPTIONS.lock().unwrap().push(text.to_string());
    exception
  }

  /// NSApplication's run loop catches what a closing window throws, so nothing else would tell.
  pub fn note_exceptions() {
    unsafe { objc_setExceptionPreprocessor(note) };
  }

  pub fn exceptions() -> Vec<String> {
    EXCEPTIONS.lock().unwrap().clone()
  }

  pub fn open_and_close(target: &EventLoopWindowTarget<()>, focusable: bool, framed: bool) -> Weak<NSWindow> {
    let builder = || {
      let builder = WindowBuilder::new().with_title("panel").with_visible(false).with_focusable(focusable);
      builder.with_decorations(framed).with_has_shadow(framed)
    };
    let look = |window: &NSWindow| (window.title(), window.frame(), window.contentView().map(|view| view.frame()), window.hasShadow());
    let ns_window = |window: &tao::window::Window| unsafe { Retained::retain(window.ns_window() as *mut NSWindow) }.expect("an NSWindow");

    let (window, nonactivating) = overlay::build_nonactivating(builder(), target).expect("a window");
    nonactivating.expect("a click activates the app");
    let panel = ns_window(&window);
    let plain = builder().build(target).expect("a window");
    assert_eq!(look(&panel), look(&ns_window(&plain)));
    assert!(!ns_window(&plain).isKindOfClass(NSPanel::class()), "the window after a panel is a panel too");

    let is_panel = || panel.isKindOfClass(NSPanel::class()) && panel.styleMask().contains(NSWindowStyleMask::NonactivatingPanel);
    assert!(is_panel());
    assert_eq!((panel.canBecomeKeyWindow(), panel.canBecomeMainWindow()), (focusable, focusable));
    window.set_focusable(!focusable);
    assert_eq!(panel.canBecomeKeyWindow(), !focusable, "tao's own state is not where its methods read it");
    window.set_decorations(!framed);
    window.set_resizable(false);
    window.set_decorations(framed);
    assert!(is_panel(), "tao rebuilt the style mask without the panel's bit");
    Weak::from_retained(&panel)
  }
}
