//! D7: JavaScript alert / confirm / prompt on macOS. WRY's WKUIDelegate (the objc class
//! `WryWebViewUIDelegate`, wry/src/wkwebview/class/wry_web_view_ui_delegate.rs) has no JavaScript
//! panel methods, so WebKit returned at once (confirm false, prompt null) without showing anything.
//! The three methods are added to that class at runtime, like D4 adds applicationShouldTerminate:
//! to TAO's delegate, and show NSAlert sheets on the page's window.
//!
//! As on iOS (native/ios AkanNativeViewController, S7): no page URL in the title, prompt keeps its
//! default text, and a panel that cannot be shown completes at once: a completion handler that is
//! never called hangs the page.
//!
//! D8 for a frame inside the page: WebKit asks the same delegate, through a private method, to print a frame
//! (core/src/runtime.ts replaces print on the top window only). The print sheet shows that frame alone, in an app
//! window whose capabilities grant core:print, never in an app nobody attends.

use std::{
  cell::RefCell,
  sync::{
    atomic::{AtomicBool, Ordering},
    Once,
  },
};

use block2::{Block, RcBlock};
use objc2::{
  msg_send,
  rc::{Retained, Weak},
  runtime::{AnyClass, AnyObject, Bool, Imp, Sel},
  sel, ClassType, MainThreadMarker,
};
use objc2_app_kit::{NSAlertFirstButtonReturn, NSApplication, NSModalResponse, NSModalResponseCancel, NSPrintInfo, NSPrintOperation, NSWindow};
use objc2_foundation::{NSCopying, NSPoint, NSRect, NSSize, NSString};

use crate::panels::{end_alert_later, make_alert, TestAnswers};

static DEV: AtomicBool = AtomicBool::new(false);

thread_local! {
  /// The app's windows by their WKWebView. Any other webview of WRY's delegate class (an external view) prints nothing.
  static WINDOWS: RefCell<Vec<(Weak<AnyObject>, u32)>> = const { RefCell::new(Vec::new()) };
}

/// Adds the panel methods to the class of the webview's UI delegate (WRY's `WryWebViewUIDelegate`,
/// registered by objc2 under a versioned module path) once, then sets the delegate again: WebKit
/// reads which delegate methods exist when the delegate is set, so this webview would not see them.
pub fn install(dev: bool, webview: &wry::WebView, window: u32) {
  use wry::WebViewExtMacOS;
  let wk = webview.webview();
  let wk_object: &AnyObject = &wk;
  WINDOWS.with(|windows| {
    let mut windows = windows.borrow_mut();
    windows.retain(|(view, _)| view.load().is_some());
    windows.push((Weak::new(wk_object), window));
  });
  let delegate: *mut AnyObject = unsafe { msg_send![&*wk, UIDelegate] };
  let Some(delegate_ref) = (unsafe { delegate.as_ref() }) else {
    log!("the webview has no UI delegate: JavaScript alert/confirm/prompt stay silent");
    return;
  };
  add_methods(dev, delegate_ref.class());
  unsafe {
    let _: () = msg_send![&*wk, setUIDelegate: delegate];
  }
}

fn add_methods(dev: bool, class: &'static AnyClass) {
  static ONCE: Once = Once::new();
  ONCE.call_once(|| {
    DEV.store(dev, Ordering::Relaxed);
    let alert = alert_panel as extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject, *mut NSString, *mut AnyObject, *mut Block<dyn Fn()>);
    let confirm = confirm_panel as extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject, *mut NSString, *mut AnyObject, *mut Block<dyn Fn(Bool)>);
    let prompt = prompt_panel as extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject, *mut NSString, *mut NSString, *mut AnyObject, *mut Block<dyn Fn(*mut NSString)>);
    let print = print_frame as extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject, *mut AnyObject, NSSize, *mut Block<dyn Fn()>);
    // Safety: each signature matches its type encoding (void; self, _cmd, objects, print_frame's CGSize, a block).
    unsafe {
      add(class, sel!(webView:runJavaScriptAlertPanelWithMessage:initiatedByFrame:completionHandler:), std::mem::transmute::<_, Imp>(alert), c"v@:@@@@?");
      add(class, sel!(webView:runJavaScriptConfirmPanelWithMessage:initiatedByFrame:completionHandler:), std::mem::transmute::<_, Imp>(confirm), c"v@:@@@@?");
      add(class, sel!(webView:runJavaScriptTextInputPanelWithPrompt:defaultText:initiatedByFrame:completionHandler:), std::mem::transmute::<_, Imp>(prompt), c"v@:@@@@@?");
      add(class, sel!(_webView:printFrame:pdfFirstPageSize:completionHandler:), std::mem::transmute::<_, Imp>(print), c"v@:@@{CGSize=dd}@?");
    }
  });
}

/// Never replaces a method the class (or a superclass) already has: a newer WRY may implement it.
unsafe fn add(class: &AnyClass, sel: Sel, imp: Imp, types: &std::ffi::CStr) {
  if class.instance_method(sel).is_some() {
    log!("{} already implements {}; keeping it", class.name().to_string_lossy(), sel.name().to_string_lossy());
    return;
  }
  objc2::ffi::class_addMethod(class as *const AnyClass as *mut AnyClass, sel, imp, types.as_ptr());
}

fn text(s: *mut NSString) -> String {
  unsafe { s.as_ref() }.map(|s| s.to_string()).unwrap_or_default()
}

/// AppKit's own text for a button ("OK", "Cancel"), in the language it draws its controls in.
fn appkit_text(key: &str) -> String {
  let key = NSString::from_str(key);
  let text: Option<Retained<NSString>> = unsafe {
    let bundle: Option<Retained<AnyObject>> = AnyClass::get(c"NSBundle").and_then(|class| msg_send![class, bundleForClass: NSApplication::class()]);
    bundle.and_then(|bundle| msg_send![&*bundle, localizedStringForKey: &*key, value: &*key, table: &*NSString::from_str("Common")])
  };
  text.unwrap_or(key).to_string()
}

/// Shows the alert as a sheet on the webview's window and calls `done(button, text)` once.
/// Without a visible window it answers `None` at once.
fn show(webview: *mut AnyObject, message: &str, buttons: &[(&str, &str)], input: Option<&str>, done: impl Fn(Option<isize>, Option<String>) + 'static) {
  let window: Option<Retained<NSWindow>> = unsafe { webview.as_ref() }.and_then(|w| unsafe { msg_send![w, window] });
  let (Some(mtm), Some(window)) = (MainThreadMarker::new(), window) else { return done(None, None) };
  if !window.isVisible() {
    return done(None, None);
  }
  let buttons: Vec<(String, String)> = buttons.iter().map(|(t, s)| (appkit_text(t), s.to_string())).collect();
  let (alert, field) = make_alert(mtm, "", message, &buttons, input.map(|t| (t, "")));
  let f = field.clone();
  let handler = RcBlock::new(move |response: NSModalResponse| {
    done(Some(response - NSAlertFirstButtonReturn), f.as_ref().map(|f| f.stringValue().to_string()));
  });
  alert.beginSheetModalForWindow_completionHandler(&window, Some(&handler));
  if let Some(t) = TestAnswers::get(DEV.load(Ordering::Relaxed)) {
    end_alert_later(t, &window, &alert, field);
  }
}

extern "C-unwind" fn alert_panel(_this: &AnyObject, _cmd: Sel, webview: *mut AnyObject, message: *mut NSString, _frame: *mut AnyObject, handler: *mut Block<dyn Fn()>) {
  let Some(handler) = (unsafe { RcBlock::copy(handler) }) else { return };
  show(webview, &text(message), &[("OK", "default")], None, move |_, _| handler.call(()));
}

extern "C-unwind" fn confirm_panel(_this: &AnyObject, _cmd: Sel, webview: *mut AnyObject, message: *mut NSString, _frame: *mut AnyObject, handler: *mut Block<dyn Fn(Bool)>) {
  let Some(handler) = (unsafe { RcBlock::copy(handler) }) else { return };
  show(webview, &text(message), &[("OK", "default"), ("Cancel", "cancel")], None, move |button, _| handler.call((Bool::new(button == Some(0)),)));
}

extern "C-unwind" fn prompt_panel(
  _this: &AnyObject,
  _cmd: Sel,
  webview: *mut AnyObject,
  prompt: *mut NSString,
  default_text: *mut NSString,
  _frame: *mut AnyObject,
  handler: *mut Block<dyn Fn(*mut NSString)>,
) {
  let Some(handler) = (unsafe { RcBlock::copy(handler) }) else { return };
  let default_text = text(default_text);
  show(webview, &text(prompt), &[("OK", "default"), ("Cancel", "cancel")], Some(&default_text), move |button, typed| {
    if button == Some(0) {
      let value = NSString::from_str(&typed.unwrap_or_default());
      handler.call((Retained::as_ptr(&value) as *mut NSString,));
    } else {
      handler.call((std::ptr::null_mut(),));
    }
  });
}

extern "C-unwind" fn print_frame(_this: &AnyObject, _cmd: Sel, webview: *mut AnyObject, frame: *mut AnyObject, _pdf_first_page: NSSize, handler: *mut Block<dyn Fn()>) {
  let Some(handler) = (unsafe { RcBlock::copy(handler) }) else { return };
  if let Err(e) = open_sheet(webview, frame) {
    log!("a frame's print() opens nothing: {e}");
  }
  handler.call(());
}

fn window_of(webview: &AnyObject) -> Option<u32> {
  WINDOWS.with(|windows| windows.borrow().iter().find(|(view, _)| view.load().is_some_and(|view| std::ptr::eq(&*view, webview))).map(|(_, id)| *id))
}

fn open_sheet(webview: *mut AnyObject, frame: *mut AnyObject) -> Result<(), String> {
  let (Some(webview), Some(frame)) = (unsafe { webview.as_ref() }, unsafe { frame.as_ref() }) else { return Err("WebKit named no frame".into()) };
  let id = window_of(webview).ok_or("the webview is not an app window's")?;
  if crate::unattended() {
    return Err("an app nobody attends (desktop.recovery \"reload\") opens no print dialog".into());
  }
  if !crate::navigation::acl().is_none_or(|acl| acl.permits("core", "print", id)) {
    return Err(format!("window {id} is not granted core:print"));
  }
  let window: Option<Retained<NSWindow>> = unsafe { msg_send![webview, window] };
  //? A sheet on a hidden window never appears and never ends.
  let window = window.filter(|window| window.isVisible()).ok_or("the window is not visible")?;
  let private = sel!(_printOperationWithPrintInfo:forFrame:);
  let known: bool = unsafe { msg_send![webview, respondsToSelector: private] };
  if !known {
    return Err("this WebKit has no _printOperationWithPrintInfo:forFrame:".into());
  }
  let info = NSPrintInfo::sharedPrintInfo().copy();
  let operation: Option<Retained<NSPrintOperation>> = unsafe { msg_send![webview, _printOperationWithPrintInfo: &*info, forFrame: frame] };
  let operation = operation.ok_or("WebKit made no print operation for the frame")?;
  operation.setShowsPrintPanel(true);
  operation.setShowsProgressPanel(true);
  operation.setCanSpawnSeparateThread(true);
  //? WKWebView gives its printing view no size, and AppKit refuses to count the pages of an empty view.
  if let Some(view) = operation.view() {
    view.setFrame(NSRect::new(NSPoint::new(0.0, 0.0), info.paperSize()));
  }
  // Safety: no delegate, so AppKit calls no selector with the context.
  unsafe { operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(&window, None, None, std::ptr::null_mut()) };
  if let Some(t) = TestAnswers::get(DEV.load(Ordering::Relaxed)) {
    t.later(move || {
      if let Some(sheet) = window.attachedSheet() {
        window.endSheet_returnCode(&sheet, NSModalResponseCancel);
      }
    });
  }
  Ok(())
}
