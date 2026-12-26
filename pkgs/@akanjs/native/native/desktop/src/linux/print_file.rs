//! `print.openFile` {path,title,tag?} on Linux: GTK's print dialog, the one WebKitGTK opens for a page, then the PDF as it is
//! to the printer the person picked. null when the dialog is closed, printed or not. `sendFile` needs no dialog and goes
//! through `lp` (plugins/print/src/desktop.ts).
//!
//! GtkPrintJob is not in gtk-rs (GTK's unix-print part), but in the libgtk-3 linked here.

use std::ffi::{c_char, c_int, c_void, CString};

use gtk::{
  glib::{self, translate::*},
  prelude::*,
};
use tao::platform::unix::WindowExtUnix;

use super::print_dialog::{self, Picked};
use crate::dialog_args::TestAnswers;
use crate::json::V;

type JobDone = unsafe extern "C" fn(*mut c_void, *mut c_void, *const glib::ffi::GError);

extern "C" {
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
  let test = TestAnswers::get(windows.shell.devtools);
  let window_title = title.clone();
  let tag = cmd.get("tag").and_then(|v| v.as_str()).unwrap_or("");
  print_dialog::ask(id, tag, Some(&window_title), parent, print_dialog::GENERATE_PDF, test, move |picked| unsafe {
    print(id, picked, &title, &path)
  });
  Ok(())
}

/// Safety: `picked.printer` must be a GtkPrinter.
unsafe fn print(id: u64, picked: Picked, title: &CString, path: &CString) -> Result<(), String> {
  let Picked { printer, settings, page_setup } = picked;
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
  let mut jobs: Vec<glib::Object> = Vec::new();
  for part in &parts {
    let job: glib::Object = from_glib_full(gtk_print_job_new(title.as_ptr(), printer.as_ptr() as *mut c_void, part.to_glib_none().0, page_setup.to_glib_none().0));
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
