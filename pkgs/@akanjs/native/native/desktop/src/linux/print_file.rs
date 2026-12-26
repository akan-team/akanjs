//! `print.openFile` {path,title} on Linux: GTK's print dialog, the one WebKitGTK opens for a page, then the PDF as it is
//! to the printer the person picked. null when the dialog is closed, printed or not. `sendFile` needs no dialog and goes
//! through `lp` (plugins/print/src/desktop.ts).
//!
//! GtkPrintUnixDialog and GtkPrintJob are not in gtk-rs (GTK's unix-print part), but in the libgtk-3 linked here.

use std::ffi::{c_char, c_int, c_uint, c_void, CString};

use gtk::{
  glib::{self, translate::*},
  prelude::*,
};
use tao::platform::unix::WindowExtUnix;

use super::{dialogs::later, print::cancel_dialog};
use crate::dialog_args::TestAnswers;
use crate::json::V;

/// GtkPrintCapabilities: the dialog offers the printers and the file formats that take a PDF.
const GENERATE_PDF: c_uint = 1 << 5;

type JobDone = unsafe extern "C" fn(*mut c_void, *mut c_void, *const glib::ffi::GError);

extern "C" {
  fn gtk_print_unix_dialog_new(title: *const c_char, parent: *mut gtk::ffi::GtkWindow) -> *mut gtk::ffi::GtkWidget;
  fn gtk_print_unix_dialog_set_manual_capabilities(dialog: *mut c_void, capabilities: c_uint);
  fn gtk_print_unix_dialog_get_selected_printer(dialog: *mut c_void) -> *mut c_void;
  fn gtk_print_unix_dialog_get_settings(dialog: *mut c_void) -> *mut gtk::ffi::GtkPrintSettings;
  fn gtk_print_unix_dialog_get_page_setup(dialog: *mut c_void) -> *mut gtk::ffi::GtkPageSetup;
  fn gtk_print_job_new(title: *const c_char, printer: *mut c_void, settings: *mut gtk::ffi::GtkPrintSettings, page_setup: *mut gtk::ffi::GtkPageSetup) -> *mut glib::gobject_ffi::GObject;
  fn gtk_print_job_set_source_file(job: *mut c_void, path: *const c_char, error: *mut *mut glib::ffi::GError) -> c_int;
  fn gtk_print_job_send(job: *mut c_void, done: JobDone, data: *mut c_void, destroy: Option<unsafe extern "C" fn(*mut c_void)>);
}

/// The jobs of one call: it is answered when CUPS has the last of them.
struct Jobs {
  id: u64,
  left: usize,
  error: Option<String>,
}

unsafe extern "C" fn job_done(_job: *mut c_void, jobs: *mut c_void, error: *const glib::ffi::GError) {
  let jobs = jobs as *mut Jobs;
  let error: Option<glib::Error> = from_glib_none(error);
  (*jobs).error = (*jobs).error.take().or(error.map(|e| format!("INTERNAL: {}", e.message())));
  (*jobs).left -= 1;
  if (*jobs).left == 0 {
    let jobs = Box::from_raw(jobs);
    crate::reply(jobs.id, jobs.error.map_or(Ok("null".into()), Err));
  }
}

pub fn open(id: u64, cmd: &V, windows: &crate::Windows) -> Result<(), String> {
  if crate::unattended() {
    return Err("NOT_ALLOWED: an app nobody attends (desktop.recovery \"reload\") opens no print dialog".into());
  }
  let text = |key: &str| cmd.get(key).and_then(|v| v.as_str()).and_then(|s| CString::new(s).ok());
  let path = text("path").ok_or("path must be a string")?;
  let title = text("title").unwrap_or_default();
  let wid = match crate::window_arg(cmd)? {
    Some(w) => w,
    None => windows.primary().ok_or("there is no window")?,
  };
  let win = windows.map.get(&wid).ok_or_else(|| format!("no window {wid}"))?;
  if !win.window.is_visible() {
    win.window.set_visible(true);
  }
  let parent: &gtk::Window = win.window.gtk_window().upcast_ref();
  // Safety: a new, floating widget, which GTK's list of windows keeps until it is destroyed.
  let dialog: gtk::Dialog = unsafe {
    let widget = gtk_print_unix_dialog_new(title.as_ptr(), parent.to_glib_none().0);
    gtk_print_unix_dialog_set_manual_capabilities(widget as *mut c_void, GENERATE_PDF);
    gtk::Widget::from_glib_none(widget).unsafe_cast()
  };
  dialog.set_modal(true);
  dialog.connect_response(move |dialog, response| {
    if response != gtk::ResponseType::Ok {
      crate::reply(id, Ok("null".into()));
    } else if let Err(e) = unsafe { print(id, dialog.as_ptr() as *mut c_void, &title, &path) } {
      crate::reply(id, Err(e));
    }
    unsafe { dialog.destroy() };
  });
  dialog.show();
  if let Some(t) = TestAnswers::get(windows.shell.devtools) {
    later(t, cancel_dialog);
  }
  Ok(())
}

/// Safety: `dialog` must be a GtkPrintUnixDialog.
unsafe fn print(id: u64, dialog: *mut c_void, title: &CString, path: &CString) -> Result<(), String> {
  let printer = gtk_print_unix_dialog_get_selected_printer(dialog);
  if printer.is_null() {
    return Err("NOT_FOUND: no printer was picked".into());
  }
  let settings: gtk::PrintSettings = from_glib_full(gtk_print_unix_dialog_get_settings(dialog));
  let mut parts = Vec::new();
  if settings.print_pages() == gtk::PrintPages::Ranges {
    //? GTK leaves a range to the app's own drawing, and of several it tells CUPS the first alone: each is a job.
    //? CUPS counts from 1.
    for range in settings.page_ranges() {
      let part = settings.copy().ok_or("INTERNAL: GTK did not copy the print settings")?;
      part.set("cups-page-ranges", Some(&format!("{}-{}", range.start() + 1, range.end() + 1)));
      parts.push(part);
    }
  }
  // "Pages" with an empty field is no range: the whole file is printed.
  if parts.is_empty() {
    parts.push(settings);
  }
  let page_setup = gtk_print_unix_dialog_get_page_setup(dialog);
  let mut jobs: Vec<glib::Object> = Vec::new();
  for part in &parts {
    let job: glib::Object = from_glib_full(gtk_print_job_new(title.as_ptr(), printer, part.to_glib_none().0, page_setup));
    let mut error = std::ptr::null_mut();
    if gtk_print_job_set_source_file(job.as_ptr() as *mut c_void, path.as_ptr(), &mut error) == 0 {
      let error: glib::Error = from_glib_full(error);
      return Err(format!("INTERNAL: {}", error.message()));
    }
    jobs.push(job);
  }
  let answer = Box::into_raw(Box::new(Jobs { id, left: jobs.len(), error: None }));
  for job in jobs {
    // GTK holds the job until it called job_done.
    gtk_print_job_send(job.as_ptr() as *mut c_void, job_done, answer as *mut c_void, None);
  }
  Ok(())
}
