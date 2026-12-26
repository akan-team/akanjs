//! The print plugin on Windows: WebView2's own printing (ICoreWebView2_16, runtime 111 or newer) and the spooler's list.
//!   print.printers → {"printers":[{"name","isDefault"}]}
//!   print.open     → null: the page may open the dialog itself (plugins/print/src/index.ts)
//!   print.send     {printer?,paper?,copies} → null when the spooler has the job
//!   print.pdf      {path,paper?} → null when the file is written
//!   print.openFile, print.sendFile, print.raw → print_file.rs
//!
//! WebView2 names a job after the document's title, which the page sets for the job.

use webview2_com::{
  Microsoft::Web::WebView2::Win32::{
    ICoreWebView2Environment6, ICoreWebView2PrintSettings, ICoreWebView2PrintSettings2, ICoreWebView2_16, ICoreWebView2_7,
    COREWEBVIEW2_PRINT_MEDIA_SIZE_CUSTOM, COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE, COREWEBVIEW2_PRINT_STATUS_SUCCEEDED,
  },
  PrintCompletedHandler, PrintToPdfCompletedHandler,
};
use windows::core::{Interface, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Graphics::Printing::{EnumPrintersW, GetDefaultPrinterW, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_4W};
use wry::{WebView, WebViewExtWindows};

use crate::json::{self, V};
use crate::print_args::{no_printer, printers_answer, Job, MM_PER_INCH};

/// Handles `print.*`; false for any other op.
pub fn async_op(id: u64, json_text: &str, windows: &crate::Windows) -> bool {
  if !json_text.contains("\"print.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  let Some(op) = cmd.get("op").and_then(|v| v.as_str()).filter(|op| op.starts_with("print.")) else { return false };
  match op {
    //? A spooler that waits for a print server on the network would hold every window up.
    "print.printers" => {
      std::thread::spawn(move || crate::reply(id, printers().map(|list| printers_answer(&list))));
    }
    "print.open" if crate::unattended() => {
      crate::reply(id, Err("NOT_ALLOWED: an app nobody attends (desktop.recovery \"reload\") opens no print dialog".into()));
    }
    "print.open" => crate::reply(id, Ok("null".into())),
    "print.openFile" | "print.sendFile" | "print.raw" => {
      if let Err(e) = super::print_file::run(id, op, &cmd, windows) {
        crate::reply(id, Err(e));
      }
    }
    _ => {
      if let Err(e) = run(id, op, &cmd, windows) {
        crate::reply(id, Err(e));
      }
    }
  }
  true
}

fn printers() -> Result<Vec<(String, bool)>, String> {
  let default = default_printer();
  let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
  let (mut needed, mut count) = (0u32, 0u32);
  // The first call only answers the size. Level 4 is the names alone, from the registry.
  let _ = unsafe { EnumPrintersW(flags, PCWSTR::null(), 4, None, &mut needed, &mut count) };
  if needed == 0 {
    return Ok(Vec::new());
  }
  // u64s: PRINTER_INFO_4W starts with pointers.
  let mut buffer = vec![0u64; (needed as usize).div_ceil(8)];
  // Safety: the bytes of `buffer`, at least `needed` of them.
  let bytes = unsafe { std::slice::from_raw_parts_mut(buffer.as_mut_ptr() as *mut u8, buffer.len() * 8) };
  unsafe { EnumPrintersW(flags, PCWSTR::null(), 4, Some(bytes), &mut needed, &mut count) }.map_err(|e| format!("INTERNAL: cannot list the printers: {e}"))?;
  // Safety: Windows wrote `count` entries, whose names point into the same buffer.
  let entries = unsafe { std::slice::from_raw_parts(buffer.as_ptr() as *const PRINTER_INFO_4W, count as usize) };
  let names = entries.iter().filter_map(|p| unsafe { p.pPrinterName.to_string() }.ok());
  Ok(names.map(|name| (name.clone(), Some(&name) == default.as_ref())).collect())
}

pub fn default_printer() -> Option<String> {
  let mut length = 0u32;
  let _ = unsafe { GetDefaultPrinterW(None, &mut length) };
  let mut name = vec![0u16; length as usize];
  if length == 0 || !unsafe { GetDefaultPrinterW(Some(PWSTR(name.as_mut_ptr())), &mut length) }.as_bool() {
    return None;
  }
  Some(String::from_utf16_lossy(&name[..(length as usize).saturating_sub(1)]))
}

fn run(id: u64, op: &str, cmd: &V, windows: &crate::Windows) -> Result<(), String> {
  let job = Job::parse(cmd)?;
  let wid = match crate::window_arg(cmd)? {
    Some(w) => w,
    None => windows.primary().ok_or("there is no window")?,
  };
  let webview = &windows.map.get(&wid).ok_or_else(|| format!("no window {wid}"))?.webview;
  let failed = |e: windows::core::Error| format!("INTERNAL: WebView2 did not print: {e}");
  match op {
    "print.send" => {
      let core: ICoreWebView2_16 = webview.webview().cast().map_err(|_| too_old())?;
      let settings = settings(webview, &job)?;
      let printer = job.printer.clone();
      let done = PrintCompletedHandler::create(Box::new(move |result, status| {
        crate::reply(
          id,
          match (result, status) {
            (Ok(()), COREWEBVIEW2_PRINT_STATUS_SUCCEEDED) => Ok("null".into()),
            (_, COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE) => Err(no_printer(printer.as_deref())),
            (Err(e), _) => Err(format!("INTERNAL: WebView2 did not print: {e}")),
            _ => Err("INTERNAL: WebView2 did not print the page".into()),
          },
        );
        Ok(())
      }));
      unsafe { core.Print(&settings, &done) }.map_err(failed)
    }
    "print.pdf" => {
      let path = cmd.get("path").and_then(|v| v.as_str()).ok_or("path must be a string")?;
      let core: ICoreWebView2_7 = webview.webview().cast().map_err(|_| too_old())?;
      let settings = settings(webview, &job)?;
      let done = PrintToPdfCompletedHandler::create(Box::new(move |result, written| {
        crate::reply(
          id,
          match result {
            Ok(()) if written => Ok("null".into()),
            Ok(()) => Err("INTERNAL: WebView2 did not write the PDF".into()),
            Err(e) => Err(format!("INTERNAL: WebView2 did not write the PDF: {e}")),
          },
        );
        Ok(())
      }));
      unsafe { core.PrintToPdf(&HSTRING::from(path), &settings, &done) }.map_err(failed)
    }
    _ => Err(format!("unknown op {op}")),
  }
}

fn too_old() -> String {
  "UNSUPPORTED: this computer's WebView2 runtime is too old to print (111 or newer)".into()
}

fn settings(webview: &WebView, job: &Job) -> Result<ICoreWebView2PrintSettings, String> {
  let environment: ICoreWebView2Environment6 = webview.environment().cast().map_err(|_| too_old())?;
  let set = || -> windows::core::Result<ICoreWebView2PrintSettings> {
    let settings = unsafe { environment.CreatePrintSettings() }?;
    let more = settings.cast::<ICoreWebView2PrintSettings2>()?;
    unsafe {
      if let Some(paper) = &job.paper {
        let inches = |mm: f64| mm / MM_PER_INCH;
        //? A printer keeps its own paper size, whatever the page's size is, unless the media size is custom.
        more.SetMediaSize(COREWEBVIEW2_PRINT_MEDIA_SIZE_CUSTOM)?;
        settings.SetPageWidth(inches(paper.width))?;
        settings.SetPageHeight(inches(paper.height))?;
        settings.SetMarginTop(inches(paper.margin))?;
        settings.SetMarginBottom(inches(paper.margin))?;
        settings.SetMarginLeft(inches(paper.margin))?;
        settings.SetMarginRight(inches(paper.margin))?;
      }
      if let Some(printer) = &job.printer {
        more.SetPrinterName(&HSTRING::from(printer))?;
      }
      more.SetCopies(job.copies)?;
    }
    Ok(settings)
  };
  set().map_err(|e| format!("INVALID_ARGS: WebView2 refused the print settings: {e}"))
}
