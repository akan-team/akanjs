//! What tao 0.37 has no option for: a level above floating, a window a click does not activate, a full-screen Space.

use crate::json;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Level {
  Normal,
  Floating,
  Status,
  ScreenSaver,
}

impl Level {
  pub fn parse(v: Option<&json::V>) -> Result<Self, String> {
    match v.and_then(|v| v.as_str()) {
      Some("normal") => Ok(Self::Normal),
      Some("floating") => Ok(Self::Floating),
      Some("status") => Ok(Self::Status),
      Some("screenSaver") => Ok(Self::ScreenSaver),
      _ => Err(r#"level must be "normal", "floating", "status" or "screenSaver""#.into()),
    }
  }
}

pub fn set_level(window: &tao::window::Window, level: Level) {
  #[cfg(target_os = "macos")]
  {
    use objc2_app_kit::{NSFloatingWindowLevel, NSNormalWindowLevel, NSScreenSaverWindowLevel, NSStatusWindowLevel};
    //? Set now: tao's set_always_on_top queues its level on the main queue, where it would land after this one.
    if let Some(ns_window) = mac::ns_window(window) {
      ns_window.setLevel(match level {
        Level::Normal => NSNormalWindowLevel,
        Level::Floating => NSFloatingWindowLevel,
        Level::Status => NSStatusWindowLevel,
        Level::ScreenSaver => NSScreenSaverWindowLevel,
      });
    }
  }
  #[cfg(not(target_os = "macos"))]
  window.set_always_on_top(level != Level::Normal);
}

#[cfg(target_os = "macos")]
pub use mac::{make_nonactivating, show_over_full_screen};

#[cfg(target_os = "macos")]
mod mac {
  use objc2::{
    msg_send,
    rc::Retained,
    runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Imp, NSObjectProtocol, Sel},
    sel, ClassType,
  };
  use objc2_app_kit::{NSPanel, NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask};
  use std::sync::OnceLock;
  use tao::platform::macos::WindowExtMacOS;

  pub fn ns_window(window: &tao::window::Window) -> Option<Retained<NSWindow>> {
    // Safety: tao's ns_window is the NSWindow of this live window.
    unsafe { Retained::retain(window.ns_window() as *mut NSWindow) }
  }

  /// A click reaches the page and leaves the app the user is in at the front. AppKit has that window only as an
  /// NSPanel, so tao's window takes the class of an NSPanel with tao's own ivar and methods.
  pub fn make_nonactivating(window: &tao::window::Window) -> Result<(), String> {
    let ns_window = ns_window(window).ok_or("the window has no NSWindow")?;
    let panel = panel_class(ns_window.class())?;
    // Safety: panel_class checked that the panel's instances have the window class's size and ivar offset.
    unsafe { objc2::ffi::object_setClass(Retained::as_ptr(&ns_window) as *mut AnyObject, panel) };
    ns_window.setStyleMask(ns_window.styleMask());
    //? Set up as an NSWindow it keeps showing when the app deactivates; NSPanel's own default is to hide.
    ns_window.setHidesOnDeactivate(false);
    //? A panel made non-activating after it was created still moved the front app on a click (macOS 26) until this
    //? private setter, which AppKit calls only for a panel created so, said it too.
    let prevents = sel!(_setPreventsActivation:);
    if !ns_window.respondsToSelector(prevents) {
      return Err("NSWindow has no _setPreventsActivation:".into());
    }
    unsafe {
      let _: () = msg_send![&*ns_window, _setPreventsActivation: Bool::YES];
    }
    Ok(())
  }

  pub fn show_over_full_screen(window: &tao::window::Window) {
    if let Some(ns_window) = ns_window(window) {
      ns_window.setCollectionBehavior(ns_window.collectionBehavior() | NSWindowCollectionBehavior::FullScreenAuxiliary);
    }
  }

  fn panel_class(window_class: &'static AnyClass) -> Result<&'static AnyClass, String> {
    static PANEL: OnceLock<Result<&'static AnyClass, String>> = OnceLock::new();
    PANEL.get_or_init(|| build_panel_class(window_class)).clone()
  }

  fn build_panel_class(window_class: &'static AnyClass) -> Result<&'static AnyClass, String> {
    let mut builder = ClassBuilder::new(c"AkanNativePanel", NSPanel::class()).ok_or("AkanNativePanel is already registered")?;
    builder.add_ivar::<Bool>(c"focusable");
    let panel = builder.register();
    let offset = |class: &AnyClass| class.instance_variable(c"focusable").map(|ivar| ivar.offset());
    if offset(window_class).is_none() || offset(panel) != offset(window_class) || panel.instance_size() != window_class.instance_size() {
      return Err(format!("{} is no longer laid out as an NSPanel with tao's ivar", window_class.name().to_string_lossy()));
    }
    for sel in [sel!(canBecomeKeyWindow), sel!(canBecomeMainWindow), sel!(sendEvent:)] {
      let method = window_class.instance_method(sel).ok_or_else(|| format!("{} has no {}", window_class.name().to_string_lossy(), sel.name().to_string_lossy()))?;
      // Safety: the implementation and its type encoding come from the same method, on a class laid out as this one.
      unsafe { objc2::ffi::class_addMethod(panel as *const AnyClass as *mut AnyClass, sel, method.implementation(), objc2::ffi::method_getTypeEncoding(method)) };
    }
    let set_style_mask = set_style_mask as extern "C-unwind" fn(&AnyObject, Sel, NSWindowStyleMask);
    // Safety: the signature matches the type encoding "v@:Q" (void; self, _cmd, an NSUInteger mask).
    unsafe {
      objc2::ffi::class_addMethod(panel as *const AnyClass as *mut AnyClass, sel!(setStyleMask:), std::mem::transmute::<_, Imp>(set_style_mask), c"v@:Q".as_ptr())
    };
    Ok(panel)
  }

  //? tao rebuilds the style mask on setDecorations and around full screen, which would drop the panel's bit.
  extern "C-unwind" fn set_style_mask(this: &AnyObject, _cmd: Sel, mask: NSWindowStyleMask) {
    unsafe {
      let _: () = msg_send![super(this, NSPanel::class()), setStyleMask: mask | NSWindowStyleMask::NonactivatingPanel];
    }
  }

  #[cfg(test)]
  mod tests {
    use super::*;

    #[test]
    fn an_nspanel_is_laid_out_as_an_nswindow() {
      assert_eq!(NSPanel::class().instance_size(), NSWindow::class().instance_size());
    }
  }
}
