//! Local notifications on Windows: toast notifications (Windows.UI.Notifications through
//! windows-rs) of an unpackaged app, registered as Microsoft documents it for apps without a
//! package ("Send a local app notification from other types of unpackaged apps"): an
//! AppUserModelID with DisplayName and IconUri under HKCU\Software\Classes\AppUserModelId\<AUMID>,
//! and SetCurrentProcessExplicitAppUserModelID. tauri's notification plugin shows toasts the same
//! way (notify-rust → CreateToastNotifierWithId and an XML template) but only with the app's
//! identifier when it is installed, else as PowerShell (tauri-plugins-workspace/plugins/
//! notification/src/desktop.rs); akan-native registers the app's own id instead.
//!   notify.status / notify.request → {"status": 2} while toasts are on for the app, 1 when the user
//!     or a policy turned them off (Settings > Notifications); there is nothing to ask for
//!   notify.add / notify.pending / notify.removePending → notify_schedule.rs, shown with Show
//!   notify.delivered → the app's toasts in Action Center (ToastNotificationHistory), from any run
//!   notify.removeDelivered {ids} → removed from Action Center
//! Argument `app` {id, name, activator, packaged?}: the AUMID, its display name and the COM class a click calls
//! (toast_activator.rs), also one that starts the app. An app from an .msix (`packaged`) has Windows' own AUMID and
//! no other, and its manifest gives the name, the icon and the class; any other app writes them for the user at its
//! first op, and its uninstaller removes them (packages/cli/src/platforms/windows-installer-script.ts).
//! A toast is tagged with the id (the same id replaces it), grouped as GROUP, and carries its
//! request JSON as the launch argument, so the history lists it like the macOS center does.
//! Events: "received" when one is shown while the app runs; "action" when it is clicked, whenever it was shown.
//! What comes due while the app is closed Windows shows itself (notify_keep.rs).

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use windows::core::{IInspectable, HRESULT, HSTRING, PCWSTR};
use windows::Data::Xml::Dom::XmlDocument;
use windows::Foundation::TypedEventHandler;
use windows::Win32::Foundation::{ERROR_NOT_FOUND, ERROR_SUCCESS, FILETIME, HANDLE, SYSTEMTIME};
use windows::Win32::Security::{GetTokenInformation, TokenElevationType, TokenElevationTypeFull, TOKEN_ELEVATION_TYPE};
use windows::Win32::System::Registry::{RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE, REG_OPTION_NON_VOLATILE, REG_SZ};
use windows::Win32::System::Time::{FileTimeToSystemTime, SystemTimeToFileTime, SystemTimeToTzSpecificLocalTime, TzSpecificLocalTimeToSystemTime};
use windows::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
use windows::UI::Notifications::{NotificationSetting, ToastNotification, ToastNotificationManager, ToastNotifier};

use super::notify_keep::{epoch_ms, ticks, KEEPER};
use super::registry;
use crate::json;
use crate::notify_schedule::{self as schedule, event, Item};

/// The toasts' group: other toasts of the app (none yet) are left alone.
pub const GROUP: &str = "akan-native.ln";

#[derive(Clone)]
pub struct App {
  /// The AppUserModelID: the app id. None in an .msix, where Windows knows the app by its package.
  pub id: Option<HSTRING>,
  /// The COM class hears the clicks. Else the shown toast does, while the app runs.
  has_activator: bool,
}

impl App {
  pub fn notifier(&self) -> windows::core::Result<ToastNotifier> {
    match &self.id {
      Some(id) => ToastNotificationManager::CreateToastNotifierWithId(id),
      None => ToastNotificationManager::CreateToastNotifier(),
    }
  }
}

static APP: Mutex<Option<App>> = Mutex::new(None);
/// The shown toasts: their Activated handlers live as long as the objects.
static TOASTS: Mutex<Vec<(String, ToastNotification)>> = Mutex::new(Vec::new());

pub fn failed(what: &str) -> impl Fn(windows::core::Error) -> String + '_ {
  move |e| format!("INTERNAL: {what} failed: {} ({})", e.message(), e.code())
}

/// A REG_SZ value under HKCU, creating the key.
fn write_string(key: &str, value: &str, data: &str) -> Result<(), String> {
  let mut hkey = HKEY::default();
  let status = unsafe { RegCreateKeyExW(HKEY_CURRENT_USER, &HSTRING::from(key), None, PCWSTR::null(), REG_OPTION_NON_VOLATILE, KEY_SET_VALUE, None, &mut hkey, None) };
  if status != ERROR_SUCCESS {
    return Err(format!("INTERNAL: cannot create HKCU\\{key} ({})", status.0));
  }
  let bytes: Vec<u8> = data.encode_utf16().chain(std::iter::once(0)).flat_map(u16::to_le_bytes).collect();
  let status = unsafe { RegSetValueExW(hkey, &HSTRING::from(value), None, REG_SZ, Some(&bytes)) };
  unsafe {
    let _ = RegCloseKey(hkey);
  }
  if status == ERROR_SUCCESS {
    Ok(())
  } else {
    Err(format!("INTERNAL: cannot write HKCU\\{key}\\{value} ({})", status.0))
  }
}

/// The app, registered on first use: the AUMID's registry entry (Action Center shows its name and
/// icon) and the process's explicit AUMID.
fn app(cmd: &json::V, resources: Option<&Path>) -> Result<App, String> {
  let mut current = APP.lock().unwrap();
  if let Some(app) = current.as_ref() {
    return Ok(app.clone());
  }
  let field = |name: &str| cmd.get("app").and_then(|a| a.get(name)).and_then(|v| v.as_str()).filter(|s| !s.is_empty());
  if cmd.get("app").and_then(|a| a.get("packaged")).and_then(|p| p.as_bool()) == Some(true) {
    super::toast_activator::register(field("activator").ok_or("app.activator is required")?, clicked)?;
    let app = App { id: None, has_activator: true };
    *current = Some(app.clone());
    return Ok(app);
  }
  let (id, name) = (field("id").ok_or("app.id is required")?, field("name").ok_or("app.name is required")?);
  // AppUserModelID: at most 128 characters, no spaces (Application User Model IDs, Microsoft Learn).
  if id.chars().count() > 128 || id.contains(char::is_whitespace) {
    return Err(format!("INTERNAL: the app id {id} cannot be an AppUserModelID (at most 128 characters, no spaces)"));
  }
  let key = format!(r"Software\Classes\AppUserModelId\{id}");
  write_string(&key, "DisplayName", name)?;
  if let Some(icon) = resources.and_then(|r| icon_file(id, r)) {
    write_string(&key, "IconUri", &icon.to_string_lossy())?;
  }
  let aumid = HSTRING::from(id);
  unsafe { SetCurrentProcessExplicitAppUserModelID(&aumid) }.map_err(failed("SetCurrentProcessExplicitAppUserModelID"))?;
  let has_activator = field("activator").is_some_and(|class| {
    register_activator(&key, class).map_err(|e| log!("{e}: a click on a notification is heard only while the app runs")).is_ok()
  });
  let app = App { id: Some(aumid), has_activator };
  *current = Some(app.clone());
  Ok(app)
}

/// Names the COM class a click calls, and the program Windows starts for it, in the user's registry.
fn register_activator(app_key: &str, class: &str) -> Result<(), String> {
  const VALUE: &str = "CustomActivator";
  let hear = || {
    if is_elevated() {
      return Err("the app was started as an administrator, where Windows finds no COM class of the user's".to_string());
    }
    let exe = std::env::current_exe().map_err(|e| format!("INTERNAL: no path of the app: {e}"))?;
    write_string(&format!(r"Software\Classes\CLSID\{{{class}}}\LocalServer32"), "", &format!(r#""{}" -ToastActivated"#, exe.display()))?;
    super::toast_activator::register(class, clicked)?;
    write_string(app_key, VALUE, &format!("{{{class}}}"))
  };
  hear().inspect_err(|_| {
    let _ = registry::delete_value(HKEY_CURRENT_USER, app_key, VALUE);
  })
}

/// At launch, before any window exists (lib.rs akan_native_run): the taskbar groups and pins the app by
/// its AppUserModelID from the start, not only after the first notification registered it.
pub fn claim_app_id(id: &str) {
  if id.chars().count() > 128 || id.contains(char::is_whitespace) {
    return log!("the app id {id} cannot be an AppUserModelID (at most 128 characters, no spaces)");
  }
  if let Err(e) = unsafe { SetCurrentProcessExplicitAppUserModelID(&HSTRING::from(id)) } {
    log!("SetCurrentProcessExplicitAppUserModelID: {}", e.message());
  }
}

/// Started with more rights than the desktop has, through a prompt for them.
fn is_elevated() -> bool {
  const THIS_PROCESS_TOKEN: HANDLE = HANDLE(-4isize as *mut core::ffi::c_void);
  let (mut kind, mut size) = (TOKEN_ELEVATION_TYPE::default(), 0u32);
  let read = unsafe { GetTokenInformation(THIS_PROCESS_TOKEN, TokenElevationType, Some((&raw mut kind).cast()), size_of::<TOKEN_ELEVATION_TYPE>() as u32, &mut size) };
  read.is_ok() && kind == TokenElevationTypeFull
}

pub fn registered() -> Result<App, String> {
  APP.lock().unwrap().clone().ok_or_else(|| "INTERNAL: the app is not registered for notifications".into())
}

// ───────────────────────── icon ─────────────────────────

/// IconUri wants an image file: the CLI's icon.rgba ([u32 width LE][u32 height LE][RGBA]) as a PNG
/// in %LOCALAPPDATA%\<id>, rewritten only when it changed.
fn icon_file(id: &str, resources: &Path) -> Option<PathBuf> {
  let bytes = std::fs::read(resources.join("icon.rgba")).ok()?;
  let (w, h) = (u32::from_le_bytes(bytes.get(0..4)?.try_into().ok()?), u32::from_le_bytes(bytes.get(4..8)?.try_into().ok()?));
  let rgba = bytes.get(8..)?;
  if w == 0 || h == 0 || rgba.len() != (w as usize) * (h as usize) * 4 {
    return None;
  }
  let dir = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join(id);
  let file = dir.join("notification-icon.png");
  let data = png(w, h, rgba);
  if std::fs::read(&file).ok().as_deref() != Some(&data[..]) {
    std::fs::create_dir_all(&dir).ok()?;
    std::fs::write(&file, &data).map_err(|e| log!("cannot write {}: {e}", file.display())).ok()?;
  }
  Some(file)
}

fn crc32(bytes: &[u8]) -> u32 {
  let mut crc = !0u32;
  for &b in bytes {
    crc ^= b as u32;
    for _ in 0..8 {
      crc = if crc & 1 != 0 { (crc >> 1) ^ 0xEDB8_8320 } else { crc >> 1 };
    }
  }
  !crc
}

fn adler32(bytes: &[u8]) -> u32 {
  let (mut a, mut b) = (1u32, 0u32);
  for &x in bytes {
    a = (a + x as u32) % 65521;
    b = (b + a) % 65521;
  }
  (b << 16) | a
}

/// An RGBA PNG with uncompressed ("stored") deflate blocks: valid without a zlib crate, and a
/// 256×256 icon is 256 KB.
fn png(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
  let mut raw = Vec::with_capacity((width as usize * 4 + 1) * height as usize);
  for row in rgba.chunks_exact(width as usize * 4) {
    raw.push(0); // filter: none
    raw.extend_from_slice(row);
  }
  let mut z = vec![0x78, 0x01];
  let blocks: Vec<&[u8]> = raw.chunks(65_535).collect();
  for (i, block) in blocks.iter().enumerate() {
    z.push((i + 1 == blocks.len()) as u8);
    z.extend_from_slice(&(block.len() as u16).to_le_bytes());
    z.extend_from_slice(&(!(block.len() as u16)).to_le_bytes());
    z.extend_from_slice(block);
  }
  z.extend_from_slice(&adler32(&raw).to_be_bytes());
  let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
  let mut chunk = |kind: &[u8; 4], data: &[u8]| {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend_from_slice(kind);
    out.extend_from_slice(data);
    let crc = crc32(&out[start..]);
    out.extend_from_slice(&crc.to_be_bytes());
  };
  let mut header = Vec::with_capacity(13);
  header.extend_from_slice(&width.to_be_bytes());
  header.extend_from_slice(&height.to_be_bytes());
  header.extend_from_slice(&[8, 6, 0, 0, 0]); // 8 bits, RGBA, deflate, no filter, no interlace
  chunk(b"IHDR", &header);
  chunk(b"IDAT", &z);
  chunk(b"IEND", &[]);
  out
}

// ───────────────────────── toasts ─────────────────────────

/// Text for XML: escaped, without the control characters XML 1.0 does not allow.
fn xml(text: &str) -> String {
  let mut out = String::with_capacity(text.len());
  for c in text.chars() {
    match c {
      '&' => out.push_str("&amp;"),
      '<' => out.push_str("&lt;"),
      '>' => out.push_str("&gt;"),
      '"' => out.push_str("&quot;"),
      '\'' => out.push_str("&apos;"),
      '\t' | '\n' | '\r' => out.push(c),
      c if (c as u32) < 0x20 => {}
      c => out.push(c),
    }
  }
  out
}

/// Whether a toast's `launch` text is a request of this plugin's.
fn ours(launch: &str) -> bool {
  json::parse(launch).is_ok_and(|v| v.get("ours").and_then(|o| o.as_bool()) == Some(true))
}

/// A click Windows brings through the app's COM class.
fn clicked(launch: &str) {
  if ours(launch) {
    crate::push_event(&event("action", launch));
  }
}

/// A notification's toast. A click brings `launch` back.
pub fn content(item: &Item, launch: &str) -> windows::core::Result<XmlDocument> {
  let body = if item.body.is_empty() { String::new() } else { format!("<text>{}</text>", xml(&item.body)) };
  let doc = XmlDocument::new()?;
  doc.LoadXml(&HSTRING::from(format!(r#"<toast launch="{}"><visual><binding template="ToastGeneric"><text>{}</text>{body}</binding></visual></toast>"#, xml(launch), xml(&item.title))))?;
  Ok(doc)
}

fn show(item: &Item) -> Result<(), String> {
  let app = registered()?;
  let action = event("action", &item.json(None));
  let toast = (|| -> windows::core::Result<ToastNotification> {
    let toast = ToastNotification::CreateToastNotification(&content(item, &item.json(Some(schedule::now_ms())))?)?;
    toast.SetTag(&HSTRING::from(item.id.as_str()))?;
    toast.SetGroup(&HSTRING::from(GROUP))?;
    // A click on the toast (or on it in Action Center) while the app runs; on a thread-pool thread. The COM class
    // must be the only one that hears it: the page would get the same click twice.
    if !app.has_activator {
      toast.Activated(&TypedEventHandler::<ToastNotification, IInspectable>::new(move |_, _| {
        crate::push_event(&action);
        Ok(())
      }))?;
    }
    app.notifier()?.Show(&toast)?;
    Ok(toast)
  })()
  .map_err(failed("showing the toast"))?;
  {
    let mut toasts = TOASTS.lock().unwrap();
    toasts.retain(|(id, _)| id != &item.id);
    toasts.push((item.id.clone(), toast));
  }
  crate::push_event(&event("received", &item.json(None)));
  Ok(())
}

fn status(app: &App) -> Result<String, String> {
  let enabled = match app.notifier().and_then(|n| n.Setting()) {
    Ok(setting) => setting == NotificationSetting::Enabled,
    // An unpackaged app has no entry in Settings > Notifications until its first toast, and Setting
    // fails with ERROR_NOT_FOUND until then (seen on Windows 11 26200). Nobody can have turned the
    // app off yet, so only the switch for all apps counts (0 when the user turned it off).
    Err(e) if e.code() == HRESULT::from_win32(ERROR_NOT_FOUND.0) => {
      registry::read_dword(HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\PushNotifications", "ToastEnabled").ok().flatten() != Some(0)
    }
    Err(e) => return Err(failed("reading the notification setting")(e)),
  };
  Ok(format!(r#"{{"status":{}}}"#, if enabled { 2 } else { 1 }))
}

/// The app's toasts in Action Center: the id and the request of each.
pub fn history(app: &App) -> Result<Vec<(String, String)>, String> {
  let list = ToastNotificationManager::History()
    .and_then(|history| match &app.id {
      Some(id) => history.GetHistoryWithId(id),
      None => history.GetHistory(),
    })
    .map_err(failed("reading Action Center"))?;
  let mut out = Vec::new();
  for i in 0..list.Size().map_err(failed("reading Action Center"))? {
    let Ok(toast) = list.GetAt(i) else { continue };
    if !toast.Group().is_ok_and(|g| g == GROUP) {
      continue;
    }
    let Ok(launch) = toast.Content().and_then(|c| c.DocumentElement()).and_then(|e| e.GetAttribute(&HSTRING::from("launch"))) else { continue };
    let launch = launch.to_string();
    if ours(&launch) {
      out.push((toast.Tag().map(|tag| tag.to_string()).unwrap_or_default(), launch));
    }
  }
  Ok(out)
}

fn delivered(app: &App) -> Result<String, String> {
  Ok(format!("[{}]", history(app)?.into_iter().map(|(_, launch)| launch).collect::<Vec<_>>().join(",")))
}

fn remove_delivered(app: &App, ids: &[String]) -> Result<String, String> {
  let history = ToastNotificationManager::History().map_err(failed("reading Action Center"))?;
  for id in ids {
    // Not there (dismissed meanwhile) is no error.
    let (tag, group) = (HSTRING::from(id.as_str()), HSTRING::from(GROUP));
    let _ = match &app.id {
      Some(app) => history.RemoveGroupedTagWithId(&tag, &group, app),
      None => history.RemoveGroupedTag(&tag, &group),
    };
  }
  TOASTS.lock().unwrap().retain(|(id, _)| !ids.contains(id));
  Ok("null".into())
}

type Convert = unsafe fn(&SYSTEMTIME, &mut SYSTEMTIME) -> windows::core::Result<()>;

/// `ms` (epoch) through a conversion between UTC and the local time of the zone Windows is in now, both ways of which
/// take a SYSTEMTIME. As it is when Windows refuses it.
fn converted(ms: f64, convert: Convert) -> f64 {
  let read = || -> windows::core::Result<f64> {
    let (mut from, mut to, mut ft) = (SYSTEMTIME::default(), SYSTEMTIME::default(), FILETIME::default());
    let ticks = ticks(ms);
    unsafe {
      FileTimeToSystemTime(&FILETIME { dwLowDateTime: ticks as u32, dwHighDateTime: (ticks >> 32) as u32 }, &mut from)?;
      convert(&from, &mut to)?;
      SystemTimeToFileTime(&to, &mut ft)?;
    }
    Ok(epoch_ms(((ft.dwHighDateTime as i64) << 32) | ft.dwLowDateTime as i64))
  };
  read().unwrap_or(ms)
}

fn clock_of(ms: f64) -> f64 {
  converted(ms, |utc, local| unsafe { SystemTimeToTzSpecificLocalTime(None, utc, local) })
}

fn at_clock(clock: f64) -> f64 {
  converted(clock, |local, utc| unsafe { TzSpecificLocalTimeToSystemTime(None, local, utc) })
}

fn run(op: &str, cmd: &json::V, resources: Option<&Path>) -> Result<String, String> {
  let app = app(cmd, resources)?;
  if let Some(result) = schedule::op(op, cmd) {
    return result;
  }
  match op {
    "notify.status" | "notify.request" => status(&app),
    "notify.delivered" => delivered(&app),
    "notify.removeDelivered" => remove_delivered(&app, &schedule::ids(cmd)?),
    _ => Err(format!("unknown op {op}")),
  }
}

/// notify.* ops, answered from a thread (WinRT from the implicit multithreaded apartment, which
/// windows-rs enters when a thread first activates a class). `app_dir`: the shell's app folder,
/// next to the CLI's icon.rgba.
pub fn async_op(id: u64, json_text: &str, app_dir: &Path) -> bool {
  if !json_text.contains("\"notify.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  let Some(op) = cmd.get("op").and_then(|v| v.as_str()).filter(|op| op.starts_with("notify.")).map(str::to_string) else { return false };
  schedule::start(schedule::Host { show, zone: schedule::Zone { clock_of, at_clock }, keeper: Some(KEEPER) });
  let resources = app_dir.parent().map(Path::to_path_buf);
  std::thread::spawn(move || crate::reply(id, run(&op, &cmd, resources.as_deref())));
  true
}
