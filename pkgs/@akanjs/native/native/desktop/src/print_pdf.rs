//! What the print plugin needs on macOS beside the web view: a PDF as a print operation, and the names CUPS knows
//! printers by.
//!
//! PDFKit is loaded by the first PDF, not linked: an app without the plugin carries none of it.

use std::ffi::c_void;

use objc2::{
  msg_send,
  rc::{Allocated, Retained},
  runtime::{AnyClass, AnyObject, Bool},
};
use objc2_app_kit::{NSPrintInfo, NSPrintOperation};
use objc2_foundation::{NSString, NSURL};

use crate::print_args::no_printer;

/// PDFPrintScalingMode: a page larger than the paper is made smaller, no page is made larger.
const SCALE_DOWN_TO_FIT: isize = 2;

#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
  fn PMServerCreatePrinterList(server: *const c_void, list: *mut *const c_void) -> i32;
  fn PMPrinterGetName(printer: *const c_void) -> *const NSString;
  fn PMPrinterGetID(printer: *const c_void) -> *const NSString;
  fn PMPrinterIsDefault(printer: *const c_void) -> u8;
}

#[link(name = "CoreFoundation", kind = "framework")]
extern "C" {
  fn CFArrayGetCount(array: *const c_void) -> isize;
  fn CFArrayGetValueAtIndex(array: *const c_void, index: isize) -> *const c_void;
  fn CFRelease(object: *const c_void);
}

fn pdf_document_class() -> Option<&'static AnyClass> {
  AnyClass::get(c"PDFDocument").or_else(|| {
    let bundle_class = AnyClass::get(c"NSBundle")?;
    let path = NSString::from_str("/System/Library/Frameworks/Quartz.framework/Frameworks/PDFKit.framework");
    // Safety: NSBundle's documented methods.
    let bundle: Option<Retained<AnyObject>> = unsafe { msg_send![bundle_class, bundleWithPath: &*path] };
    let _: Bool = unsafe { msg_send![&*bundle?, load] };
    AnyClass::get(c"PDFDocument")
  })
}

pub fn operation(info: &NSPrintInfo, path: &str) -> Result<Retained<NSPrintOperation>, String> {
  let class = pdf_document_class().ok_or("INTERNAL: PDFKit cannot be loaded")?;
  let url = NSURL::fileURLWithPath(&NSString::from_str(path));
  // Safety: PDFDocument's documented methods, each with the types its header names.
  unsafe {
    let new: Allocated<AnyObject> = msg_send![class, alloc];
    let document: Option<Retained<AnyObject>> = msg_send![new, initWithURL: &*url];
    let document = document.ok_or("INVALID_ARGS: macOS cannot read this PDF")?;
    let locked: Bool = msg_send![&*document, isLocked];
    if locked.as_bool() {
      return Err("INVALID_ARGS: this PDF asks for a password".into());
    }
    let allowed: Bool = msg_send![&*document, allowsPrinting];
    if !allowed.as_bool() {
      return Err("NOT_ALLOWED: whoever made this PDF does not allow printing it".into());
    }
    let operation: Option<Retained<NSPrintOperation>> =
      msg_send![&*document, printOperationForPrintInfo: info, scalingMode: SCALE_DOWN_TO_FIT, autoRotate: true];
    operation.ok_or_else(|| "INTERNAL: PDFKit made no print job of this PDF".into())
  }
}

/// (the name people see, CUPS' name, is the default) of every printer.
fn queues() -> Vec<(String, String, bool)> {
  let text = |s: *const NSString| unsafe { s.as_ref() }.map(|s| s.to_string()).unwrap_or_default();
  let mut list = std::ptr::null();
  // Safety: the list is ours to release, and what its printers answer lives as long as they do.
  unsafe {
    if PMServerCreatePrinterList(std::ptr::null(), &mut list) != 0 || list.is_null() {
      return Vec::new();
    }
    let printers = (0..CFArrayGetCount(list)).map(|index| CFArrayGetValueAtIndex(list, index));
    let queues = printers.map(|p| (text(PMPrinterGetName(p)), text(PMPrinterGetID(p)), PMPrinterIsDefault(p) != 0)).collect();
    CFRelease(list);
    queues
  }
}

/// `print.queue`: the name `lp` takes for the printer a page names, or for the default one.
pub fn queue(printer: Option<&str>) -> Result<String, String> {
  let found = queues().into_iter().find(|(name, _, default)| printer.map_or(*default, |wanted| name == wanted));
  found.map(|(_, queue, _)| format!(r#"{{"queue":{}}}"#, crate::json::quote(&queue))).ok_or_else(|| no_printer(printer))
}

#[cfg(test)]
mod tests {
  use objc2_app_kit::{NSPrintJobSavingURL, NSPrintSaveJob};
  use objc2_foundation::{NSCopying, NSSize};

  use super::*;

  const RECEIPT: &str = "BT /F1 12 Tf 20 500 Td (Invoice 7) Tj ET";

  fn pdf(content: &str) -> String {
    let objects = [
      "<</Type/Catalog/Pages 2 0 R>>".to_string(),
      "<</Type/Pages/Kids[3 0 R]/Count 1>>".to_string(),
      "<</Type/Page/Parent 2 0 R/MediaBox[0 0 227 567]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>".to_string(),
      format!("<</Length {}>>stream\n{content}\nendstream", content.len()),
      "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>".to_string(),
    ];
    let mut text = "%PDF-1.4\n".to_string();
    let mut table = "0000000000 65535 f \n".to_string();
    for (index, object) in objects.iter().enumerate() {
      table += &format!("{:010} 00000 n \n", text.len());
      text += &format!("{} 0 obj\n{object}\nendobj\n", index + 1);
    }
    let start = text.len();
    text + &format!("xref\n0 6\n{table}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n{start}\n%%EOF\n")
  }

  /// The words of a PDF and the size of its first page, as PDFKit reads them.
  fn read(path: &str) -> (String, NSSize) {
    let url = NSURL::fileURLWithPath(&NSString::from_str(path));
    unsafe {
      let new: Allocated<AnyObject> = msg_send![pdf_document_class().unwrap(), alloc];
      let document: Retained<AnyObject> = msg_send![new, initWithURL: &*url];
      let words: Retained<NSString> = msg_send![&*document, string];
      let page: Retained<AnyObject> = msg_send![&*document, pageAtIndex: 0usize];
      let bounds: objc2_foundation::NSRect = msg_send![&*page, boundsForBox: 0isize];
      (words.to_string(), bounds.size)
    }
  }

  /// The job goes into a file: no printer and no panel takes part.
  #[test]
  fn a_pdf_is_printed_at_its_own_size() {
    let folder = std::env::temp_dir().join(format!("akan-native-print-{}", std::process::id()));
    std::fs::create_dir_all(&folder).unwrap();
    let (from, to) = (folder.join("from.pdf"), folder.join("to.pdf"));
    std::fs::write(&from, pdf(RECEIPT)).unwrap();
    let info = NSPrintInfo::sharedPrintInfo().copy();
    info.setPaperSize(NSSize::new(227.0, 567.0));
    info.setJobDisposition(unsafe { NSPrintSaveJob });
    let saved = NSURL::fileURLWithPath(&NSString::from_str(to.to_str().unwrap()));
    unsafe { crate::print::attribute(&info, NSPrintJobSavingURL, &saved) };
    let operation = operation(&info, from.to_str().unwrap()).unwrap();
    operation.setShowsPrintPanel(false);
    operation.setShowsProgressPanel(false);
    assert!(operation.runOperation());
    let (words, size) = read(to.to_str().unwrap());
    assert_eq!((words.trim(), size.width.round(), size.height.round()), ("Invoice 7", 227.0, 567.0));

    std::fs::write(&from, "%PDF-1.4 and nothing else").unwrap();
    let info = NSPrintInfo::sharedPrintInfo();
    assert!(super::operation(&info, from.to_str().unwrap()).is_err_and(|e| e.starts_with("INVALID_ARGS")));
    std::fs::remove_dir_all(&folder).unwrap();
  }

  #[test]
  fn a_printer_nobody_set_up_has_no_queue() {
    assert!(queue(Some("no such printer")).is_err_and(|e| e.starts_with("NOT_FOUND")));
    let names: Vec<String> = objc2_app_kit::NSPrinter::printerNames().iter().map(|n| n.to_string()).collect();
    for (name, queue, _) in queues() {
      assert!(names.contains(&name) && !queue.is_empty() && !queue.contains(' '), "{name}: {queue}");
    }
  }
}
