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
pub use mac::{build_nonactivating, show_over_full_screen};

#[cfg(target_os = "macos")]
pub(crate) mod mac {
  use objc2::{
    msg_send,
    rc::Retained,
    runtime::{AnyClass, AnyObject, Bool, ClassBuilder, Imp, Ivar, NSObjectProtocol, Sel},
    sel, ClassType,
  };
  use objc2_app_kit::{NSPanel, NSWindow, NSWindowCollectionBehavior, NSWindowStyleMask};
  use std::{
    cell::Cell,
    ffi::{c_void, CStr},
    sync::OnceLock,
  };
  use tao::{
    error::OsError,
    event_loop::EventLoopWindowTarget,
    platform::macos::WindowExtMacOS,
    window::{Window, WindowBuilder},
  };

  const TAO_WINDOW: &CStr = c"TaoWindow";
  /// tao's WindowState, two `Cell<bool>`, as objc2's define_class! registers it: one ivar of bytes named "ivars".
  type TaoIvars = [u8; 2];
  type AllocWithZone = extern "C-unwind" fn(&AnyClass, Sel, *mut c_void) -> *mut AnyObject;

  static INHERITED_ALLOC: OnceLock<AllocWithZone> = OnceLock::new();

  thread_local! {
    /// The class of the window tao is about to make, when it is not tao's own.
    static NEXT: Cell<Option<&'static AnyClass>> = const { Cell::new(None) };
  }

  pub fn ns_window(window: &Window) -> Option<Retained<NSWindow>> {
    // Safety: tao's ns_window is the NSWindow of this live window.
    unsafe { Retained::retain(window.ns_window() as *mut NSWindow) }
  }

  /// A window whose clicks reach the page and leave the app the user is in at the front. AppKit has that window only
  /// as an NSPanel, so tao's window is made as an NSPanel with tao's own ivars and methods. The second value tells why
  /// it is an ordinary window instead.
  pub fn build_nonactivating<T: 'static>(builder: WindowBuilder, target: &EventLoopWindowTarget<T>) -> Result<(Window, Result<(), String>), OsError> {
    let panel = panel_class(target);
    NEXT.set(panel.as_ref().ok().copied());
    let window = builder.build(target);
    NEXT.set(None);
    let window = window?;
    let nonactivating = panel.and_then(|_| prevent_activation(&window));
    Ok((window, nonactivating))
  }

  fn prevent_activation(window: &Window) -> Result<(), String> {
    let ns_window = ns_window(window).ok_or("the window has no NSWindow")?;
    if !ns_window.isKindOfClass(NSPanel::class()) {
      return Err("tao did not make it as a panel".into());
    }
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

  pub fn show_over_full_screen(window: &Window) {
    if let Some(ns_window) = ns_window(window) {
      ns_window.setCollectionBehavior(ns_window.collectionBehavior() | NSWindowCollectionBehavior::FullScreenAuxiliary);
    }
  }

  fn panel_class<T: 'static>(target: &EventLoopWindowTarget<T>) -> Result<&'static AnyClass, String> {
    static PANEL: OnceLock<Result<&'static AnyClass, String>> = OnceLock::new();
    if PANEL.get().is_none() && AnyClass::get(TAO_WINDOW).is_none() {
      // tao registers its class with the first window it makes.
      WindowBuilder::new().with_visible(false).build(target).map_err(|e| e.to_string())?;
    }
    PANEL.get_or_init(|| build_panel_class(AnyClass::get(TAO_WINDOW).ok_or("tao has no TaoWindow")?)).clone()
  }

  fn build_panel_class(window_class: &'static AnyClass) -> Result<&'static AnyClass, String> {
    let mut builder = ClassBuilder::new(c"AkanNativePanel", NSPanel::class()).ok_or("AkanNativePanel is already registered")?;
    builder.add_ivar::<TaoIvars>(c"ivars");
    let panel = builder.register();
    let layout = |ivar: &Ivar| (ivar.offset(), ivar.type_encoding().to_owned());
    let tao = window_class.instance_variable(c"ivars").map(layout);
    if tao.is_none() || panel.instance_variable(c"ivars").map(layout) != tao || panel.instance_size() != window_class.instance_size() {
      return Err("TaoWindow is no longer laid out as an NSPanel with tao's ivars".into());
    }
    // Not tao's sendEvent:, which passes the event on to NSWindow's by name and only adds a drag by the window's background.
    for sel in [sel!(canBecomeKeyWindow), sel!(canBecomeMainWindow)] {
      let method = window_class.instance_method(sel).ok_or_else(|| format!("TaoWindow has no {}", sel.name().to_string_lossy()))?;
      // Safety: the implementation and its type encoding come from the same method, on a class laid out as this one.
      unsafe { objc2::ffi::class_addMethod(panel as *const AnyClass as *mut AnyClass, sel, method.implementation(), objc2::ffi::method_getTypeEncoding(method)) };
    }
    let set_style_mask = set_style_mask as extern "C-unwind" fn(&AnyObject, Sel, NSWindowStyleMask);
    // Safety: the signature matches the type encoding "v@:Q" (void; self, _cmd, an NSUInteger mask).
    unsafe {
      objc2::ffi::class_addMethod(panel as *const AnyClass as *mut AnyClass, sel!(setStyleMask:), std::mem::transmute::<_, Imp>(set_style_mask), c"v@:Q".as_ptr())
    };
    make_panels_of(window_class)?;
    Ok(panel)
  }

  //? AppKit's observers of a window belong to the class it had when they were added, and removing one throws once that
  //? class has changed: when the title bar goes, and when the window is freed. So a panel is one from its alloc on.
  fn make_panels_of(window_class: &'static AnyClass) -> Result<(), String> {
    let sel = sel!(allocWithZone:);
    let inherited = window_class.metaclass().instance_method(sel).ok_or("TaoWindow has no allocWithZone:")?;
    // Safety: allocWithZone: is a class method that takes a pointer to a zone and returns the instance.
    let (alloc, choose) = unsafe {
      let inherited = std::mem::transmute::<Imp, AllocWithZone>(inherited.implementation());
      (inherited, std::mem::transmute::<AllocWithZone, Imp>(alloc_window))
    };
    INHERITED_ALLOC.set(alloc).map_err(|_| "TaoWindow already makes panels")?;
    // Safety: the type encoding is the one of the method it stands in front of.
    let added = unsafe {
      let metaclass = window_class.metaclass() as *const AnyClass as *mut AnyClass;
      objc2::ffi::class_addMethod(metaclass, sel, choose, objc2::ffi::method_getTypeEncoding(inherited))
    };
    if !added.as_bool() {
      return Err("TaoWindow has an allocWithZone: of its own".into());
    }
    Ok(())
  }

  extern "C-unwind" fn alloc_window(class: &AnyClass, cmd: Sel, zone: *mut c_void) -> *mut AnyObject {
    let alloc = INHERITED_ALLOC.get().expect("set before this method is added");
    alloc(NEXT.take().unwrap_or(class), cmd, zone)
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
