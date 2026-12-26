//! The print plugin on macOS: NSPrintOperation over the window's WKWebView.
//!   print.printers → {"printers":[{"name","isDefault"}]}
//!   print.open     {title?,tag?} → null when the print sheet is closed, printed or not
//!   print.dismiss  {tag} → null; closes that sheet
//!   print.send     {title?,printer?,paper?,copies} → null when the queue has the job
//!   print.pdf      {path,title?,paper?} → null when the file is written
//!   print.openFile {path,title,tag?}, print.sendFile {path,title,printer?,paper?,copies}: the same for a PDF (print_pdf.rs)
//!   print.queue    {printer?} → {"queue"}: CUPS' name of the printer, for `lp`
//!
//! WKWebView makes its pages in the web process while the operation runs, so every job runs modal for its window
//! (runOperation would wait for pages this thread has to receive) and answers from the delegate. Without a print and a
//! progress panel nothing is shown.

use std::{cell::RefCell, collections::HashMap, ffi::c_void};

use objc2::{
  define_class, msg_send,
  rc::Retained,
  runtime::{AnyObject, Bool, NSObject},
  sel, ClassType, MainThreadMarker,
};
use objc2_app_kit::{NSModalResponseCancel, NSPrintCopies, NSPrintInfo, NSPrintJobSavingURL, NSPrintOperation, NSPrintSaveJob, NSPrinter, NSWindow};
use objc2_foundation::{NSCopying, NSNumber, NSPoint, NSRect, NSSize, NSString, NSURL};
use wry::WebViewExtMacOS;

use crate::dialog_args::TestAnswers;
use crate::json;
use crate::print_args::{no_printer, printers_answer, Job, MM_PER_INCH};

const POINTS_PER_INCH: f64 = 72.0;

/// The shell request a running job answers, and whether a person may end it without printing.
struct Running {
  id: u64,
  cancellable: bool,
  tag: String,
}

define_class!(
  // SAFETY: NSObject has no subclassing requirements; PrintDelegate has no Drop.
  #[unsafe(super(NSObject))]
  #[name = "AkanNativePrintDelegate"]
  struct PrintDelegate;

  impl PrintDelegate {
    #[unsafe(method(printOperationDidRun:success:contextInfo:))]
    fn did_run(&self, _operation: &NSPrintOperation, success: Bool, context: *mut c_void) {
      // Safety: `run` made it with Box::into_raw, and an operation reports its end once.
      let running = unsafe { Box::from_raw(context as *mut Running) };
      OPEN.with(|open| open.borrow_mut().remove(&running.tag));
      let ended = success.as_bool() || running.cancellable;
      crate::reply(running.id, if ended { Ok("null".into()) } else { Err("INTERNAL: macOS did not print this".into()) });
    }
  }
);

/// A window with a print sheet, and the sheet it had before: a second one waits for the first to close.
type Asked = (Retained<NSWindow>, Option<Retained<NSWindow>>);

thread_local! {
  /// By the tag the plugin gave the print sheet.
  static OPEN: RefCell<HashMap<String, Asked>> = RefCell::default();
  static DELEGATE: Retained<PrintDelegate> = unsafe { msg_send![PrintDelegate::class(), new] };
}

/// Handles `print.*`; false for any other op.
pub fn shell_op(id: u64, json_text: &str, windows: &crate::Windows) -> bool {
  if !json_text.contains("\"print.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  let Some(op) = cmd.get("op").and_then(|v| v.as_str()).filter(|op| op.starts_with("print.")) else { return false };
  if op == "print.printers" {
    crate::reply(id, Ok(printers_answer(&printers())));
  } else if op == "print.queue" {
    crate::reply(id, crate::print_pdf::queue(cmd.get("printer").and_then(|v| v.as_str())));
  } else if op == "print.dismiss" {
    let asked = OPEN.with(|open| open.borrow_mut().remove(cmd.get("tag").and_then(|v| v.as_str()).unwrap_or("")));
    if let Some((window, _)) = asked.filter(|(window, before)| window.attachedSheet() != *before) {
      close_sheet(&window);
    }
    crate::reply(id, Ok("null".into()));
  } else if let Err(e) = run(id, op, &cmd, windows) {
    crate::reply(id, Err(e));
  }
  true
}

fn close_sheet(window: &NSWindow) {
  if let Some(sheet) = window.attachedSheet() {
    window.endSheet_returnCode(&sheet, NSModalResponseCancel);
  }
}

fn printers() -> Vec<(String, bool)> {
  let default = NSPrintInfo::defaultPrinter().map(|p| p.name().to_string());
  NSPrinter::printerNames().iter().map(|name| name.to_string()).map(|name| (name.clone(), Some(&name) == default.as_ref())).collect()
}

fn run(id: u64, op: &str, cmd: &json::V, windows: &crate::Windows) -> Result<(), String> {
  let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
  let job = Job::parse(cmd)?;
  let wid = match crate::window_arg(cmd)? {
    Some(w) => w,
    None => windows.primary().ok_or("there is no window")?,
  };
  let win = windows.map.get(&wid).ok_or_else(|| format!("no window {wid}"))?;
  let info = NSPrintInfo::sharedPrintInfo().copy();
  match op {
    "print.open" | "print.openFile" => {
      if crate::unattended() {
        return Err("NOT_ALLOWED: an app nobody attends (desktop.recovery \"reload\") opens no print dialog".into());
      }
      //? A sheet on a hidden window never appears and never ends.
      if !win.window.is_visible() {
        win.window.set_visible(true);
      }
    }
    "print.send" | "print.sendFile" => {
      if job.printer.is_some() || NSPrintInfo::defaultPrinter().is_none() {
        let printer = job.printer.as_deref().and_then(|name| NSPrinter::printerWithName(&NSString::from_str(name)));
        let printer = printer.ok_or_else(|| no_printer(job.printer.as_deref()))?;
        info.setPrinter(&printer);
      }
      // Safety: the attribute's documented type.
      unsafe { attribute(&info, NSPrintCopies, &NSNumber::new_i32(job.copies)) };
    }
    "print.pdf" => {
      let path = cmd.get("path").and_then(|v| v.as_str()).ok_or("path must be a string")?;
      info.setJobDisposition(unsafe { NSPrintSaveJob });
      // Safety: the attribute's documented type.
      unsafe { attribute(&info, NSPrintJobSavingURL, &NSURL::fileURLWithPath(&NSString::from_str(path))) };
    }
    _ => return Err(format!("unknown op {op}")),
  }
  if let Some(paper) = &job.paper {
    let points = |mm: f64| mm / MM_PER_INCH * POINTS_PER_INCH;
    info.setPaperSize(NSSize::new(points(paper.width), points(paper.height)));
    info.setTopMargin(points(paper.margin));
    info.setBottomMargin(points(paper.margin));
    info.setLeftMargin(points(paper.margin));
    info.setRightMargin(points(paper.margin));
  }
  let operation: Retained<NSPrintOperation> = if matches!(op, "print.openFile" | "print.sendFile") {
    let path = cmd.get("path").and_then(|v| v.as_str()).ok_or("path must be a string")?;
    crate::print_pdf::operation(&info, path)?
  } else {
    let webview = win.webview.webview();
    // Safety: the method WKWebView has since macOS 11, the shell's minimum.
    let operation: Retained<NSPrintOperation> = unsafe { msg_send![&*webview, printOperationWithPrintInfo: &*info] };
    //? WKWebView gives its printing view no size, and AppKit refuses to count the pages of an empty view.
    if let Some(view) = operation.view() {
      view.setFrame(NSRect::new(NSPoint::new(0.0, 0.0), info.paperSize()));
    }
    operation
  };
  let dialog = matches!(op, "print.open" | "print.openFile");
  operation.setShowsPrintPanel(dialog);
  operation.setShowsProgressPanel(dialog);
  operation.setCanSpawnSeparateThread(true);
  if let Some(title) = cmd.get("title").and_then(|v| v.as_str()).filter(|title| !title.is_empty()) {
    operation.setJobTitle(Some(&NSString::from_str(title)));
  }
  let window = win.webview.ns_window();
  let tag = cmd.get("tag").and_then(|v| v.as_str()).unwrap_or("").to_string();
  if dialog {
    OPEN.with(|open| open.borrow_mut().insert(tag.clone(), (window.clone(), window.attachedSheet())));
  }
  let running = Box::into_raw(Box::new(Running { id, cancellable: dialog, tag }));
  let _ = mtm;
  DELEGATE.with(|delegate| {
    let delegate: &AnyObject = delegate;
    // Safety: the selector's signature is did_run's; did_run frees `running`.
    unsafe {
      operation.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
        &window,
        Some(delegate),
        Some(sel!(printOperationDidRun:success:contextInfo:)),
        running as *mut c_void,
      )
    }
  });
  if let Some(t) = TestAnswers::get(windows.shell.devtools).filter(|_| dialog) {
    let window = window.clone();
    t.later(move || close_sheet(&window));
  }
  Ok(())
}

/// Safety: `value` must have the type AppKit documents for `key`.
pub unsafe fn attribute(info: &NSPrintInfo, key: &NSString, value: &AnyObject) {
  let attributes: Retained<AnyObject> = msg_send![info, dictionary];
  let _: () = msg_send![&*attributes, setObject: value, forKey: key];
}
