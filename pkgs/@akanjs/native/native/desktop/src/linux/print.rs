//! The print plugin on Linux: WebKitPrintOperation, and GTK's list of printers (CUPS and what else GTK has a print
//! backend for).
//!   print.printers → {"printers":[{"name","isDefault"}]}
//!   print.open     → null when the dialog is closed, printed or not
//!   print.send     {printer?,paper?,copies} → null when the queue has the job
//!   print.pdf      {path,paper?} → null when the file is written
//!   print.openFile → print_file.rs
//!
//! - WebKitGTK names a job after the app and takes no other name.
//! - A PDF is a job for GTK's own printer for files. Its name is translated, so it is found by its backend.
//! - The printer list is not in gtk-rs (GtkPrinter is GTK's unix-print part), but it is in the libgtk-3 linked here.

use std::{
  cell::RefCell,
  ffi::{c_char, c_int, c_void, CStr},
  rc::Rc,
};

use gtk::{gio, glib, prelude::*};
use tao::platform::unix::WindowExtUnix;
use webkit2gtk::{PrintError, PrintOperation, PrintOperationExt, PrintOperationResponse};
use wry::WebViewExtUnix;

use super::dialogs::later;
use crate::dialog_args::TestAnswers;
use crate::json::{self, V};
use crate::print_args::{no_printer, printers_answer, Job, Paper};

type PrinterFunc = unsafe extern "C" fn(*mut c_void, *mut c_void) -> c_int;

extern "C" {
  fn gtk_enumerate_printers(func: PrinterFunc, data: *mut c_void, destroy: unsafe extern "C" fn(*mut c_void), wait: c_int);
  fn gtk_printer_get_name(printer: *mut c_void) -> *const c_char;
  fn gtk_printer_is_default(printer: *mut c_void) -> c_int;
  fn gtk_printer_is_virtual(printer: *mut c_void) -> c_int;
  fn gtk_printer_get_backend(printer: *mut c_void) -> *mut c_void;
}

struct Printer {
  name: String,
  is_default: bool,
  is_virtual: bool,
  to_file: bool,
}

struct Listing {
  printers: Vec<Printer>,
  done: Box<dyn FnOnce(Vec<Printer>)>,
}

unsafe extern "C" fn listed(printer: *mut c_void, data: *mut c_void) -> c_int {
  let listing = &mut *(data as *mut Listing);
  let backend = gtk_printer_get_backend(printer);
  let backend = if backend.is_null() { std::ptr::null() } else { glib::gobject_ffi::g_type_name_from_instance(backend as *mut _) };
  let text = |s: *const c_char| if s.is_null() { String::new() } else { CStr::from_ptr(s).to_string_lossy().into_owned() };
  listing.printers.push(Printer {
    name: text(gtk_printer_get_name(printer)),
    is_default: gtk_printer_is_default(printer) != 0,
    is_virtual: gtk_printer_is_virtual(printer) != 0,
    to_file: text(backend) == "GtkPrintBackendFile",
  });
  0
}

unsafe extern "C" fn all_listed(data: *mut c_void) {
  let listing = Box::from_raw(data as *mut Listing);
  //? GTK is still taking its backends apart here, and a print job lists the printers again.
  glib::idle_add_local_once(move || (listing.done)(listing.printers));
}

fn list_printers(done: impl FnOnce(Vec<Printer>) + 'static) {
  let listing = Box::new(Listing { printers: Vec::new(), done: Box::new(done) });
  // Safety: GTK calls `listed` for each printer, then `all_listed` once, on this thread.
  unsafe { gtk_enumerate_printers(listed, Box::into_raw(listing) as *mut c_void, all_listed, 0) }
}

/// Handles `print.*`; false for any other op.
pub fn async_op(id: u64, json_text: &str, windows: &crate::Windows) -> bool {
  if !json_text.contains("\"print.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  let Some(op) = cmd.get("op").and_then(|v| v.as_str()).filter(|op| op.starts_with("print.")) else { return false };
  if op == "print.printers" {
    list_printers(move |all| {
      let real: Vec<(String, bool)> = all.into_iter().filter(|p| !p.is_virtual).map(|p| (p.name, p.is_default)).collect();
      crate::reply(id, Ok(printers_answer(&real)));
    });
  } else if op == "print.openFile" {
    if let Err(e) = super::print_file::open(id, &cmd, windows) {
      crate::reply(id, Err(e));
    }
  } else if let Err(e) = run(id, op, &cmd, windows) {
    crate::reply(id, Err(e));
  }
  true
}

fn run(id: u64, op: &str, cmd: &V, windows: &crate::Windows) -> Result<(), String> {
  let job = Job::parse(cmd)?;
  let wid = match crate::window_arg(cmd)? {
    Some(w) => w,
    None => windows.primary().ok_or("there is no window")?,
  };
  let win = windows.map.get(&wid).ok_or_else(|| format!("no window {wid}"))?;
  let operation = PrintOperation::new(&win.webview.webview());
  let printer = job.printer.clone();
  let failure: Rc<RefCell<Option<String>>> = Rc::default();
  let failed = failure.clone();
  operation.connect_failed(move |_, error| {
    let missing = error.kind::<PrintError>() == Some(PrintError::PrinterNotFound);
    *failed.borrow_mut() = Some(if missing { no_printer(printer.as_deref()) } else { format!("INTERNAL: {}", error.message()) });
  });
  let pdf = cmd.get("path").and_then(|v| v.as_str()).map(str::to_string);
  operation.connect_finished(move |_| {
    let failure = failure.borrow_mut().take();
    //? A web process that hands over no pages ends the job as finished, without a failure.
    let unwritten = pdf.as_deref().filter(|path| !std::path::Path::new(path).exists());
    let answer = match (failure, unwritten) {
      (Some(failure), _) => Err(failure),
      (None, Some(_)) => Err("INTERNAL: WebKitGTK did not write the PDF".into()),
      (None, None) => Ok("null".into()),
    };
    crate::reply(id, answer);
  });
  if op == "print.open" {
    if crate::unattended() {
      return Err("NOT_ALLOWED: an app nobody attends (desktop.recovery \"reload\") opens no print dialog".into());
    }
    if !win.window.is_visible() {
      win.window.set_visible(true);
    }
    if let Some(t) = TestAnswers::get(windows.shell.devtools) {
      later(t, cancel_dialog);
    }
    if operation.run_dialog(Some(win.window.gtk_window())) != PrintOperationResponse::Print {
      crate::reply(id, Ok("null".into()));
    }
    return Ok(());
  }
  let settings = gtk::PrintSettings::new();
  settings.set_n_copies(job.copies);
  if let Some(paper) = &job.paper {
    operation.set_page_setup(&page_setup(paper));
  }
  match op {
    "print.send" => {
      if let Some(name) = &job.printer {
        settings.set_printer(name);
      }
      operation.set_print_settings(&settings);
      operation.print();
      Ok(())
    }
    "print.pdf" => {
      let path = cmd.get("path").and_then(|v| v.as_str()).ok_or("path must be a string")?;
      settings.set(gtk::PRINT_SETTINGS_OUTPUT_URI, Some(&gio::File::for_path(path).uri()));
      settings.set(gtk::PRINT_SETTINGS_OUTPUT_FILE_FORMAT, Some("pdf"));
      list_printers(move |all| {
        let Some(file) = all.into_iter().find(|p| p.to_file) else {
          return crate::reply(id, Err("UNSUPPORTED: GTK has no print backend for files here".into()));
        };
        settings.set_printer(&file.name);
        operation.set_print_settings(&settings);
        operation.print();
      });
      Ok(())
    }
    _ => Err(format!("unknown op {op}")),
  }
}

pub fn cancel_dialog() {
  let dialogs = gtk::Window::list_toplevels().into_iter().filter(|w| w.type_().name() == "GtkPrintUnixDialog");
  for dialog in dialogs.filter_map(|w| w.downcast::<gtk::Dialog>().ok()) {
    dialog.response(gtk::ResponseType::Cancel);
  }
}

fn page_setup(paper: &Paper) -> gtk::PageSetup {
  let setup = gtk::PageSetup::new();
  let name = format!("{}x{}mm", paper.width, paper.height);
  setup.set_paper_size(&gtk::PaperSize::new_custom(&name, &name, paper.width, paper.height, gtk::Unit::Mm));
  setup.set_top_margin(paper.margin, gtk::Unit::Mm);
  setup.set_bottom_margin(paper.margin, gtk::Unit::Mm);
  setup.set_left_margin(paper.margin, gtk::Unit::Mm);
  setup.set_right_margin(paper.margin, gtk::Unit::Mm);
  setup
}
