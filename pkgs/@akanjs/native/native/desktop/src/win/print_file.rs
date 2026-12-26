//! What the print plugin sends to a Windows printer without the web view.
//!   print.openFile {path,title} → the system's print dialog, then the PDF; null when it is closed, printed or not
//!   print.sendFile {path,title,printer?,paper?,copies} → null when the spooler has the job
//!   print.raw      {path,title,printer?} → null when the spooler has the bytes, unchanged
//!
//! Windows has no printer that takes a PDF. Its own reader (Windows.Data.Pdf) draws each page as a picture, and GDI puts
//! that on the printer's sheet. Each job runs on a thread of its own: a page is waited for, and so is the dialog.

use std::ffi::c_void;

use tao::platform::windows::WindowExtWindows;
use windows::core::{w, HSTRING, PCWSTR, PWSTR};
use windows::Data::Pdf::{PdfDocument, PdfPageRenderOptions};
use windows::Graphics::Imaging::BitmapEncoder;
use windows::Storage::{StorageFile, Streams::{DataReader, InMemoryRandomAccessStream}};
use windows::Win32::Foundation::{GlobalFree, ERROR_CANCELLED, ERROR_INVALID_PRINTER_NAME, HWND};
use windows::Win32::Graphics::Gdi::{
  CreateDCW, DeleteDC, GetDeviceCaps, SetStretchBltMode, StretchDIBits, BITMAPINFO, COLORONCOLOR, DEVMODEW, DIB_RGB_COLORS, DM_COPIES, DM_ORIENTATION,
  DM_PAPERLENGTH, DM_PAPERSIZE, DM_PAPERWIDTH, HDC, HORZRES, LOGPIXELSX, LOGPIXELSY, SRCCOPY, VERTRES,
};
use windows::Win32::Graphics::Printing::{
  AbortPrinter, ClosePrinter, DocumentPropertiesW, EndDocPrinter, EndPagePrinter, OpenPrinterW, StartDocPrinterW, StartPagePrinter, WritePrinter, DOC_INFO_1W,
  PRINTER_HANDLE,
};
use windows::Win32::Storage::Xps::{AbortDoc, EndDoc, EndPage, StartDocW, StartPage, DOCINFOW};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT, COINIT_APARTMENTTHREADED, COINIT_MULTITHREADED};
use windows::Win32::UI::Controls::Dialogs::{
  PrintDlgExW, PD_NOCURRENTPAGE, PD_NOSELECTION, PD_PAGENUMS, PD_RESULT_PRINT, PD_RETURNDC, PD_USEDEVMODECOPIESANDCOLLATE, PRINTDLGEXW, PRINTPAGERANGE,
  START_PAGE_GENERAL,
};

use super::print::default_printer;
use crate::json::V;
use crate::print_args::{fit, no_printer, Job};

/// A page is drawn no finer than this: at 600 dots an inch the picture of an A4 page is 140 MB.
const MAX_DPI: f64 = 300.0;
/// DocumentProperties' modes, and the paper size that means "the width and the length I give".
const DM_OUT_BUFFER: u32 = 2;
const DM_IN_BUFFER: u32 = 8;
const DMPAPER_USER: i16 = 256;

pub fn run(id: u64, op: &str, cmd: &V, windows: &crate::Windows) -> Result<(), String> {
  let text = |key: &str| cmd.get(key).and_then(|v| v.as_str()).map(str::to_string);
  let path = text("path").ok_or("path must be a string")?;
  let title = HSTRING::from(text("title").unwrap_or_default());
  let job = Job::parse(cmd)?;
  let work: Box<dyn FnOnce() -> Result<(), String> + Send> = match op {
    "print.openFile" => {
      if crate::unattended() {
        return Err("NOT_ALLOWED: an app nobody attends (desktop.recovery \"reload\") opens no print dialog".into());
      }
      let wid = match crate::window_arg(cmd)? {
        Some(w) => w,
        None => windows.primary().ok_or("there is no window")?,
      };
      let window = &windows.map.get(&wid).ok_or_else(|| format!("no window {wid}"))?.window;
      if !window.is_visible() {
        window.set_visible(true);
      }
      let owner = window.hwnd(); // an isize: HWND is not Send
      Box::new(move || open(owner, &path, &title))
    }
    "print.sendFile" => Box::new(move || send(&job, &path, &title)),
    _ => Box::new(move || raw(&job, &path, &title)),
  };
  std::thread::Builder::new()
    .name("akan-native print".into())
    .spawn(move || crate::reply(id, in_apartment(COINIT_MULTITHREADED, work).map(|()| "null".into())))
    .map(drop)
    .map_err(|e| format!("INTERNAL: cannot start the print thread: {e}"))
}

fn in_apartment<T>(kind: COINIT, work: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
  let com = unsafe { CoInitializeEx(None, kind) };
  let result = work();
  if com.is_ok() {
    unsafe { CoUninitialize() };
  }
  result
}

fn failed(what: &str) -> impl Fn(windows::core::Error) -> String + '_ {
  move |e| format!("INTERNAL: {what}: {e}")
}

/// A printer's device context, freed with its last use.
struct Sheet(HDC);

impl Drop for Sheet {
  fn drop(&mut self) {
    let _ = unsafe { DeleteDC(self.0) };
  }
}

/// An open printer, closed with its last use.
struct Printer(PRINTER_HANDLE);

impl Drop for Printer {
  fn drop(&mut self) {
    let _ = unsafe { ClosePrinter(self.0) };
  }
}

fn printer(job: &Job) -> Result<(HSTRING, Printer), String> {
  let name = job.printer.clone().or_else(default_printer).ok_or_else(|| no_printer(None))?;
  let name = HSTRING::from(name);
  let mut handle = PRINTER_HANDLE::default();
  match unsafe { OpenPrinterW(&name, &mut handle, None) } {
    Ok(()) => Ok((name, Printer(handle))),
    Err(e) if e.code() == ERROR_INVALID_PRINTER_NAME.to_hresult() => Err(no_printer(job.printer.as_deref())),
    Err(e) => Err(format!("INTERNAL: Windows did not open the printer: {e}")),
  }
}

fn load(path: &str) -> Result<PdfDocument, String> {
  let read = || -> windows::core::Result<PdfDocument> {
    let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(path))?.join()?;
    PdfDocument::LoadFromFileAsync(&file)?.join()
  };
  read().map_err(|e| format!("INVALID_ARGS: Windows cannot read this PDF, or it asks for a password: {e}"))
}

fn open(owner: isize, path: &str, title: &HSTRING) -> Result<(), String> {
  let document = load(path)?;
  let count = document.PageCount().map_err(failed("Windows did not count the pages"))?;
  let asked = std::thread::spawn(move || in_apartment(COINIT_APARTMENTTHREADED, || ask(owner, count))).join();
  let Some((sheet, pages)) = asked.map_err(|_| "INTERNAL: the print dialog ended without an answer")?? else { return Ok(()) };
  let sheet = Sheet(HDC(sheet as *mut c_void));
  match draw(&sheet, &document, &pages, title) {
    //? A printer that writes a file asks for its name, and the person may close that dialog too.
    Err(e) if e.code() == ERROR_CANCELLED.to_hresult() => Ok(()),
    done => done.map_err(failed("Windows did not print this PDF")),
  }
}

/// The dialog, on a thread of its own apartment as it asks for: the printer's device context (an isize: HDC is not Send)
/// and the pages, or None when the person closed it.
fn ask(owner: isize, count: u32) -> Result<Option<(isize, Vec<u32>)>, String> {
  let mut ranges = [PRINTPAGERANGE::default(); 16];
  ranges[0] = PRINTPAGERANGE { nFromPage: 1, nToPage: count };
  let mut dialog = PRINTDLGEXW {
    lStructSize: std::mem::size_of::<PRINTDLGEXW>() as u32,
    hwndOwner: HWND(owner as *mut c_void),
    Flags: PD_RETURNDC | PD_NOSELECTION | PD_NOCURRENTPAGE | PD_USEDEVMODECOPIESANDCOLLATE,
    nPageRanges: 1,
    nMaxPageRanges: ranges.len() as u32,
    lpPageRanges: ranges.as_mut_ptr(),
    nMinPage: 1,
    nMaxPage: count,
    nCopies: 1,
    nStartPage: START_PAGE_GENERAL,
    ..Default::default()
  };
  unsafe { PrintDlgExW(&mut dialog) }.map_err(failed("Windows did not open the print dialog"))?;
  for memory in [dialog.hDevMode, dialog.hDevNames] {
    if !memory.is_invalid() {
      let _ = unsafe { GlobalFree(Some(memory)) };
    }
  }
  let sheet = Sheet(dialog.hDC);
  if dialog.dwResultAction != PD_RESULT_PRINT || dialog.hDC.is_invalid() {
    return Ok(None);
  }
  let picked = dialog.Flags.0 & PD_PAGENUMS.0 != 0;
  let pages = if picked { ranges[..dialog.nPageRanges as usize].iter().flat_map(|r| r.nFromPage - 1..r.nToPage).collect() } else { (0..count).collect() };
  let context = sheet.0 .0 as isize;
  std::mem::forget(sheet);
  Ok(Some((context, pages)))
}

fn send(job: &Job, path: &str, title: &HSTRING) -> Result<(), String> {
  let (name, printer) = printer(job)?;
  let document = load(path)?;
  let count = document.PageCount().map_err(failed("Windows did not count the pages"))?;
  let first = document.GetPage(0).and_then(|page| page.Size()).map_err(failed("Windows cannot read the first page"))?;
  let settings = settings(job, &name, &printer, first.Width > first.Height)?;
  let sheet = Sheet(unsafe { CreateDCW(PCWSTR::null(), &name, PCWSTR::null(), Some(settings.as_ptr() as *const DEVMODEW)) });
  if sheet.0.is_invalid() {
    return Err(format!("INTERNAL: Windows did not start a job for {name}: {}", windows::core::Error::from_thread()));
  }
  draw(&sheet, &document, &(0..count).collect::<Vec<_>>(), title).map_err(failed("Windows did not print this PDF"))
}

/// The printer's own settings with the job's paper and copies: a DEVMODEW and what its driver keeps behind it.
fn settings(job: &Job, name: &HSTRING, printer: &Printer, landscape: bool) -> Result<Vec<u64>, String> {
  let refused = || format!("INTERNAL: {name} does not tell its settings: {}", windows::core::Error::from_thread());
  let size = unsafe { DocumentPropertiesW(None, printer.0, name, None, None, 0) };
  if size <= 0 {
    return Err(refused());
  }
  // u64s: DEVMODEW holds numbers of 4 bytes.
  let mut buffer = vec![0u64; (size as usize).div_ceil(8)];
  let mode = buffer.as_mut_ptr() as *mut DEVMODEW;
  if unsafe { DocumentPropertiesW(None, printer.0, name, Some(mode), None, DM_OUT_BUFFER) } < 0 {
    return Err(refused());
  }
  // Safety: the driver filled the DEVMODEW at the start of `buffer`.
  unsafe {
    let page = &mut (*mode).Anonymous1.Anonymous1;
    page.dmCopies = job.copies as i16;
    page.dmOrientation = if landscape && job.paper.is_none() { 2 } else { 1 };
    (*mode).dmFields |= DM_COPIES | DM_ORIENTATION;
    if let Some(paper) = &job.paper {
      let tenths = |mm: f64| i16::try_from((mm * 10.0).round() as i64).map_err(|_| "INVALID_ARGS: Windows takes paper of up to 3276 millimetres");
      page.dmPaperSize = DMPAPER_USER;
      page.dmPaperWidth = tenths(paper.width)?;
      page.dmPaperLength = tenths(paper.height)?;
      (*mode).dmFields |= DM_PAPERSIZE | DM_PAPERWIDTH | DM_PAPERLENGTH;
    }
    if DocumentPropertiesW(None, printer.0, name, Some(mode), Some(mode), DM_IN_BUFFER | DM_OUT_BUFFER) < 0 {
      return Err(refused());
    }
  }
  Ok(buffer)
}

fn draw(sheet: &Sheet, document: &PdfDocument, pages: &[u32], title: &HSTRING) -> windows::core::Result<()> {
  let info = DOCINFOW { cbSize: std::mem::size_of::<DOCINFOW>() as i32, lpszDocName: PCWSTR(title.as_ptr()), ..Default::default() };
  if unsafe { StartDocW(sheet.0, &info) } <= 0 {
    return Err(windows::core::Error::from_thread());
  }
  for page in pages {
    if let Err(e) = draw_page(sheet, document, *page) {
      unsafe { AbortDoc(sheet.0) };
      return Err(e);
    }
  }
  if unsafe { EndDoc(sheet.0) } <= 0 {
    return Err(windows::core::Error::from_thread());
  }
  Ok(())
}

fn draw_page(sheet: &Sheet, document: &PdfDocument, index: u32) -> windows::core::Result<()> {
  let page = document.GetPage(index)?;
  let size = page.Size()?; // in 1/96 inch
  let caps = |index| f64::from(unsafe { GetDeviceCaps(Some(sheet.0), index) });
  let (dots_x, dots_y) = (caps(LOGPIXELSX), caps(LOGPIXELSY));
  let own = (f64::from(size.Width) / 96.0 * dots_x, f64::from(size.Height) / 96.0 * dots_y);
  let (x, y, width, height) = fit(own, (caps(HORZRES), caps(VERTRES)));
  let finest = |pixels: i32, dots: f64| ((f64::from(pixels) * (MAX_DPI / dots).min(1.0)).round() as u32).max(1);

  let options = PdfPageRenderOptions::new()?;
  options.SetDestinationWidth(finest(width, dots_x))?;
  options.SetDestinationHeight(finest(height, dots_y))?;
  options.SetIsIgnoringHighContrast(true)?;
  options.SetBitmapEncoderId(BitmapEncoder::BmpEncoderId()?)?;
  let stream = InMemoryRandomAccessStream::new()?;
  page.RenderWithOptionsToStreamAsync(&stream, &options)?.join()?;
  let length = stream.Size()? as u32;
  let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
  reader.LoadAsync(length)?.join()?;
  let mut picture = vec![0u8; length as usize];
  reader.ReadBytes(&mut picture)?;

  // A .bmp file: 14 bytes with the pixels' offset at 10, a BITMAPINFO, the pixels. GDI wants both parts aligned.
  let number = |at: usize| picture.get(at..at + 4).and_then(|b| b.try_into().ok()).map_or(0, u32::from_le_bytes);
  let (offset, across, down) = (number(10) as usize, number(18) as i32, number(22) as i32);
  if offset < 14 + 40 || offset > picture.len() {
    return Err(windows::core::Error::new(windows::Win32::Foundation::E_UNEXPECTED, "the page's picture is not a bitmap"));
  }
  let pixels = picture.split_off(offset);
  let header: Vec<u32> = picture[14..].chunks(4).map(|b| b.iter().rev().fold(0, |n, byte| n << 8 | u32::from(*byte))).collect();
  unsafe {
    if StartPage(sheet.0) <= 0 {
      return Err(windows::core::Error::from_thread());
    }
    SetStretchBltMode(sheet.0, COLORONCOLOR);
    let drawn = StretchDIBits(
      sheet.0,
      x,
      y,
      width,
      height,
      0,
      0,
      across,
      down.abs(),
      Some(pixels.as_ptr() as *const c_void),
      header.as_ptr() as *const BITMAPINFO,
      DIB_RGB_COLORS,
      SRCCOPY,
    );
    if drawn <= 0 || EndPage(sheet.0) <= 0 {
      return Err(windows::core::Error::from_thread());
    }
  }
  Ok(())
}

fn raw(job: &Job, path: &str, title: &HSTRING) -> Result<(), String> {
  let bytes = std::fs::read(path).map_err(|e| format!("INTERNAL: cannot read the job: {e}"))?;
  let (_, printer) = printer(job)?;
  let info = DOC_INFO_1W { pDocName: PWSTR(title.as_ptr() as *mut u16), pOutputFile: PWSTR::null(), pDatatype: PWSTR(w!("RAW").as_ptr() as *mut u16) };
  let write = || -> windows::core::Result<()> {
    if unsafe { StartDocPrinterW(printer.0, 1, &info) } == 0 {
      return Err(windows::core::Error::from_thread());
    }
    unsafe { StartPagePrinter(printer.0) }.ok()?;
    let mut sent = 0;
    while sent < bytes.len() {
      let (rest, mut written) = (&bytes[sent..], 0);
      unsafe { WritePrinter(printer.0, rest.as_ptr() as *const c_void, rest.len() as u32, &mut written) }.ok()?;
      if written == 0 {
        return Err(windows::core::Error::new(windows::Win32::Foundation::E_FAIL, "the spooler took no more bytes"));
      }
      sent += written as usize;
    }
    unsafe { EndPagePrinter(printer.0) }.ok()?;
    unsafe { EndDocPrinter(printer.0) }.ok()
  };
  write().map_err(|e| {
    //? Half a receipt must not come out.
    let _ = unsafe { AbortPrinter(printer.0) };
    format!("INTERNAL: Windows did not take the job: {e}")
  })
}
