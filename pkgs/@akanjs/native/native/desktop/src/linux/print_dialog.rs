//! GTK's print dialog, for a page (print.rs) and for a PDF (print_file.rs).
//!
//! webkit_print_operation_run_dialog shows the same one with gtk_dialog_run, a loop inside tao's own: no shell op and no
//! answer to any page of the app gets through until the person closes it.
//!
//! GtkPrintUnixDialog is not in gtk-rs (GTK's unix-print part), but in the libgtk-3 linked here.

use std::{
  cell::{Cell, RefCell},
  collections::HashMap,
  ffi::{c_char, c_int, c_uint, c_void, CStr},
  rc::Rc,
};

use gtk::{
  glib::{self, translate::*},
  prelude::*,
};

use super::dialogs::later;
use crate::dialog_args::TestAnswers;

/// GtkPrintCapabilities: the dialog offers the printers and the file formats that take a PDF.
pub const GENERATE_PDF: c_uint = 1 << 5;
/// What WebKitGTK does with a page itself: page set, copies, collate, reverse, scale, pages per sheet and their layout.
pub const PAGE: c_uint = GENERATE_PDF | 0b11_0001_1111;

extern "C" {
  fn gtk_print_unix_dialog_new(title: *const c_char, parent: *mut gtk::ffi::GtkWindow) -> *mut gtk::ffi::GtkWidget;
  fn gtk_print_unix_dialog_set_manual_capabilities(dialog: *mut c_void, capabilities: c_uint);
  fn gtk_print_unix_dialog_set_embed_page_setup(dialog: *mut c_void, embed: c_int);
  fn gtk_print_unix_dialog_set_settings(dialog: *mut c_void, settings: *mut gtk::ffi::GtkPrintSettings);
  fn gtk_print_unix_dialog_get_selected_printer(dialog: *mut c_void) -> *mut c_void;
  fn gtk_print_unix_dialog_get_settings(dialog: *mut c_void) -> *mut gtk::ffi::GtkPrintSettings;
  fn gtk_print_unix_dialog_get_page_setup(dialog: *mut c_void) -> *mut gtk::ffi::GtkPageSetup;
}

thread_local! {
  /// The dialogs on screen by the tag the plugin gave them.
  static OPEN: RefCell<HashMap<String, gtk::Dialog>> = RefCell::default();
}

/// `print.dismiss` {tag}: the page took the call back or is gone.
pub fn dismiss(tag: &str) {
  let dialog = OPEN.with(|open| open.borrow_mut().remove(tag));
  if let Some(dialog) = dialog {
    dialog.response(gtk::ResponseType::Cancel);
  }
}

/// What the person picked.
pub struct Picked {
  /// A GtkPrinter.
  pub printer: glib::Object,
  pub settings: gtk::PrintSettings,
  pub page_setup: gtk::PageSetup,
}

/// Shows the dialog. `print` answers shell request `id` when the person printed; a closed dialog answers null.
pub fn ask(
  id: u64,
  tag: &str,
  title: Option<&CStr>,
  parent: &gtk::Window,
  capabilities: c_uint,
  test: Option<&'static TestAnswers>,
  print: impl FnOnce(Picked) -> Result<(), String> + 'static,
) {
  // Safety: a new, floating widget, which GTK's list of windows keeps until it is destroyed.
  let dialog: gtk::Dialog = unsafe {
    let widget = gtk_print_unix_dialog_new(title.map_or(std::ptr::null(), CStr::as_ptr), parent.to_glib_none().0);
    let dialog = widget as *mut c_void;
    gtk_print_unix_dialog_set_manual_capabilities(dialog, capabilities);
    if capabilities == PAGE {
      //? GTK's print backend for files crashes on a dialog that was given no settings: https://bugzilla.gnome.org/show_bug.cgi?id=703784
      gtk_print_unix_dialog_set_settings(dialog, gtk::PrintSettings::new().to_glib_none().0);
      gtk_print_unix_dialog_set_embed_page_setup(dialog, 1);
    }
    gtk::Widget::from_glib_none(widget).unsafe_cast()
  };
  dialog.set_modal(true);
  dialog.set_destroy_with_parent(true);
  let waiting = Rc::new(Cell::new(Some(print)));
  let closed = waiting.clone();
  dialog.connect_response(move |dialog, response| {
    let print = waiting.take().filter(|_| response == gtk::ResponseType::Ok);
    // Safety: `dialog` is the GtkPrintUnixDialog of above.
    let picked = print.is_some().then(|| unsafe { picked(dialog.as_ptr() as *mut c_void) }).flatten();
    unsafe { dialog.destroy() };
    let answer = match (print, picked) {
      (None, _) => return crate::reply(id, Ok("null".into())),
      (Some(_), None) => Err("NOT_FOUND: no printer was picked".into()),
      (Some(print), Some(picked)) => print(picked),
    };
    if let Err(e) = answer {
      crate::reply(id, Err(e));
    }
  });
  //? A dialog that goes with its window gives no response.
  let gone = tag.to_string();
  dialog.connect_destroy(move |_| {
    OPEN.with(|open| open.borrow_mut().remove(&gone));
    if closed.take().is_some() {
      crate::reply(id, Ok("null".into()));
    }
  });
  OPEN.with(|open| open.borrow_mut().insert(tag.to_string(), dialog.clone()));
  dialog.show();
  if let Some(t) = test {
    later(t, move || dialog.response(gtk::ResponseType::Cancel));
  }
}

/// Safety: `dialog` must be a GtkPrintUnixDialog.
unsafe fn picked(dialog: *mut c_void) -> Option<Picked> {
  let printer = gtk_print_unix_dialog_get_selected_printer(dialog) as *mut glib::gobject_ffi::GObject;
  Some(Picked {
    printer: (!printer.is_null()).then(|| from_glib_none(printer))?,
    settings: from_glib_full(gtk_print_unix_dialog_get_settings(dialog)),
    page_setup: from_glib_none(gtk_print_unix_dialog_get_page_setup(dialog)),
  })
}
