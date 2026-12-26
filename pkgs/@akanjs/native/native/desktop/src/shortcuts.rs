//! The menu of the app's Dock icon on macOS (shortcuts plugin):
//!   shortcuts.set {items: [{"id","label"}]} → null   an empty list takes the menu away
//! A click pushes {"type":"shortcut","shortcut":<id>}.
//!
//! AppKit asks its delegate for the menu each time the person opens it (applicationDockMenu:) and puts it above the
//! items of its own. TAO's delegate has no such method, so the first shortcuts.set adds it to the class.

use std::cell::RefCell;

use objc2::{
  rc::Retained,
  runtime::{AnyClass, AnyObject, Imp, Sel},
  sel,
};
use objc2_app_kit::NSMenu;

use crate::{
  json::V,
  menu::{self, Source},
};

thread_local! {
  static MENU: RefCell<Option<Retained<NSMenu>>> = const { RefCell::new(None) };
}

pub fn shell_op(op: &str, cmd: &V) -> Option<Result<String, String>> {
  (op == "shortcuts.set").then(|| set(cmd).map(|()| "null".into()))
}

fn set(cmd: &V) -> Result<(), String> {
  let items = cmd.get("items").ok_or("items is required")?;
  let menu = menu::build(items, &Source::Dock)?;
  install()?;
  MENU.with(|m| *m.borrow_mut() = (menu.numberOfItems() > 0).then_some(menu));
  Ok(())
}

extern "C-unwind" fn dock_menu(_this: &AnyObject, _sel: Sel, _sender: *mut AnyObject) -> *mut NSMenu {
  MENU.with(|m| m.borrow().clone()).map_or(std::ptr::null_mut(), Retained::autorelease_return)
}

fn install() -> Result<(), String> {
  let class = AnyClass::get(c"TaoAppDelegateParent").ok_or("INTERNAL: the app has no delegate to ask for a Dock menu")?;
  if class.instance_method(sel!(applicationDockMenu:)).is_some() {
    return Ok(());
  }
  let imp = dock_menu as extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject) -> *mut NSMenu;
  // Safety: the signature matches the type encoding "@@:@" (object return, self, _cmd, sender).
  unsafe {
    objc2::ffi::class_addMethod(
      class as *const AnyClass as *mut AnyClass,
      sel!(applicationDockMenu:),
      std::mem::transmute::<_, Imp>(imp),
      c"@@:@".as_ptr(),
    );
  }
  Ok(())
}
