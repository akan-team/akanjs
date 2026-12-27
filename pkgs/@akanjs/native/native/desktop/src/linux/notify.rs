//! Local notifications on Linux: the desktop's notification server (org.freedesktop.Notifications,
//! Desktop Notifications Specification 1.2) on the session bus, through GDBus from gtk-rs (no
//! notify-rust or libnotify binding). tauri-plugins-workspace/plugins/notification goes through
//! notify-rust, which makes the same Notify call. The server only shows: it keeps no schedule
//! (notify_schedule.rs does) and cannot list what it shows, so the shown ones are remembered here
//! until the server reports them closed.
//!   notify.status / notify.request → {"status": 2} while a server answers: showing needs no
//!     permission and there is nothing to ask. UNSUPPORTED when the session has no server (not
//!     even a D-Bus activatable one) or no session bus.
//!   notify.add / notify.pending / notify.removePending → notify_schedule.rs
//!   notify.delivered → the shown ones, with the time they were shown
//!   notify.removeDelivered {ids} → CloseNotification
//! Argument `app` {id, name}: the name is the notification's app_name.
//! Events: "received" when one is shown, "action" when its body is clicked (the "default" action) or one of its buttons,
//! which a server draws that names "actions" among its capabilities. The specification has no field to type in.
//! A clicked notification is then closed, as on macOS and Windows: servers close it themselves
//! (spec: unless it is "resident"), but not all do (dunstctl action, checked), so the shell asks too.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, Once, OnceLock};

use gtk::gio;
use gtk::glib::{self, ToVariant, Variant, VariantTy};

use crate::json;
use crate::notify_buttons::{self as buttons, TAP};
use crate::notify_schedule::{self as schedule, Item};

const NAME: &str = "org.freedesktop.Notifications";
const PATH: &str = "/org/freedesktop/Notifications";
/// Per call, D-Bus activation of the server included.
const TIMEOUT_MS: i32 = 10_000;
/// Side of the image sent with each notification (the app icon, downscaled from icon.rgba).
const IMAGE_SIDE: u32 = 64;
/// The click on the body (spec: the action key of the default action).
const BODY: &str = "default";
/// Before a button's id, which may be "default" too.
const BUTTON: &str = "button.";

struct Shown {
  /// The server's id for it.
  server: u32,
  item: Item,
  date: f64,
}

static SHOWN: Mutex<Vec<Shown>> = Mutex::new(Vec::new());
static APP_NAME: Mutex<String> = Mutex::new(String::new());
static IMAGE: OnceLock<Option<Variant>> = OnceLock::new();
/// The folder of the shell's app folder, where the CLI puts the app's own sounds too.
static RESOURCES: OnceLock<Option<PathBuf>> = OnceLock::new();
static SUBSCRIBE: Once = Once::new();

fn bus() -> Result<gio::DBusConnection, String> {
  gio::bus_get_sync(gio::BusType::Session, None::<&gio::Cancellable>).map_err(|e| format!("UNSUPPORTED: no D-Bus session bus ({e})"))
}

/// The D-Bus error name of a failed call ("GDBus.Error:<name>: <message>").
fn remote_error(e: &glib::Error) -> Option<String> {
  let rest = e.message().strip_prefix("GDBus.Error:")?;
  Some(rest.split_once(':').map_or(rest, |(name, _)| name).to_string())
}

fn call(conn: &gio::DBusConnection, method: &str, args: Option<&Variant>, reply: &str) -> Result<Variant, glib::Error> {
  let reply = VariantTy::new(reply).expect("a D-Bus reply type");
  conn.call_sync(Some(NAME), PATH, NAME, method, args, Some(reply), gio::DBusCallFlags::NONE, TIMEOUT_MS, None::<&gio::Cancellable>)
}

fn status() -> Result<String, String> {
  let conn = bus()?;
  match call(&conn, "GetServerInformation", None, "(ssss)") {
    Ok(_) => Ok(r#"{"status":2}"#.into()),
    Err(e) => match remote_error(&e).as_deref() {
      Some(name) if name == "org.freedesktop.DBus.Error.ServiceUnknown" || name == "org.freedesktop.DBus.Error.NameHasNoOwner" || name.starts_with("org.freedesktop.DBus.Error.Spawn.") => {
        Err(format!("UNSUPPORTED: this session has no notification server ({NAME}): {}", e.message()))
      }
      _ => Err(format!("INTERNAL: the notification server did not answer: {}", e.message())),
    },
  }
}

/// The app icon as the "image-data" hint (iiibiiay), from the CLI's icon.rgba next to the app
/// folder.
fn image(resources: &Path) -> Option<Variant> {
  let (side, rgba) = super::app_icon(resources, IMAGE_SIDE)?;
  let side = side as i32;
  Some(Variant::tuple_from_iter([
    side.to_variant(),
    side.to_variant(),
    (side * 4).to_variant(),
    true.to_variant(),
    8i32.to_variant(),
    4i32.to_variant(),
    Variant::array_from_fixed_array(&rgba),
  ]))
}

/// The picture of the notification, or the app's icon. A server that plays sounds takes the app's own one: of a file that is
/// not there it plays nothing at all.
fn hints(item: &Item, icon: Option<&Variant>, resources: Option<&Path>) -> HashMap<String, Variant> {
  let mut hints: HashMap<String, Variant> = HashMap::new();
  // "image-data" would come before "image-path" (spec), so there is one of them.
  if let Some(file) = &item.image {
    hints.insert("image-path".into(), file.to_variant());
  } else if let Some(icon) = icon {
    hints.insert("image-data".into(), icon.clone());
  }
  let sound = item.sound.as_ref().zip(resources).map(|(name, dir)| dir.join("sounds").join(format!("{name}.wav")));
  if let Some(file) = sound.filter(|file| file.is_file()) {
    hints.insert("sound-file".into(), file.to_string_lossy().to_variant());
  }
  hints
}

/// What the server can do: "actions" are buttons, "body-markup" is a body read as markup.
fn capabilities(conn: &gio::DBusConnection) -> Vec<String> {
  let answer = call(conn, "GetCapabilities", None, "(as)").ok().and_then(|v| v.get::<(Vec<String>,)>());
  answer.unwrap_or_default().0
}

/// The body as a server shows it letter by letter: one with "body-markup" reads tags and entities, and drops a tag it does
/// not know. The title is never markup.
/// https://specifications.freedesktop.org/notification-spec/latest/markup.html
fn body_text(body: &str, capabilities: &[String]) -> String {
  if !capabilities.iter().any(|c| c == "body-markup") {
    return body.to_string();
  }
  body.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn show(item: &Item) -> Result<(), String> {
  let conn = bus()?;
  let capabilities = capabilities(&conn);
  let body = body_text(&item.body, &capabilities);
  let hints = hints(item, IMAGE.get().and_then(Option::as_ref), RESOURCES.get().and_then(Option::as_deref));
  let app_name = APP_NAME.lock().unwrap().clone();
  let mut actions = vec![BODY.to_string(), "Open".to_string()];
  if !item.buttons.is_empty() && capabilities.iter().any(|c| c == "actions") {
    actions.extend(item.buttons.iter().flat_map(|b| [format!("{BUTTON}{}", b.id), b.title.clone()]));
  }
  // Held across the call, so a NotificationClosed for the new id cannot be handled before it is known.
  let mut shown = SHOWN.lock().unwrap();
  // The same id again replaces the one on screen, as a request with the same identifier does on macOS.
  let replaces = shown.iter().find(|s| s.item.id == item.id).map_or(0, |s| s.server);
  let args = (app_name, replaces, "", item.title.as_str(), body.as_str(), actions, hints, -1i32).to_variant();
  let reply = call(&conn, "Notify", Some(&args), "(u)").map_err(|e| format!("the notification server refused it: {}", e.message()))?;
  let (server,) = reply.get::<(u32,)>().ok_or("Notify answered no id")?;
  shown.retain(|s| s.item.id != item.id && s.server != server);
  shown.push(Shown { server, item: item.clone(), date: schedule::now_ms() });
  drop(shown);
  crate::push_event(&schedule::event("received", &item.json(None)));
  Ok(())
}

fn on_signal(member: &str, params: &Variant) {
  match member {
    "ActionInvoked" => {
      let Some((server, key)) = params.get::<(u32, String)>() else { return };
      let Some(action) = (if key == BODY { Some(TAP) } else { key.strip_prefix(BUTTON) }) else { return };
      let item = {
        let mut shown = SHOWN.lock().unwrap();
        let item = shown.iter().find(|s| s.server == server).map(|s| s.item.clone());
        shown.retain(|s| s.server != server);
        item
      };
      let Some(item) = item else { return };
      crate::push_event(&buttons::clicked(&item.json(None), action, None));
      // From the main loop, like this callback; nothing waits for the answer.
      if let Ok(conn) = bus() {
        let args = (server,).to_variant();
        conn.call(Some(NAME), PATH, NAME, "CloseNotification", Some(&args), None, gio::DBusCallFlags::NONE, TIMEOUT_MS, None::<&gio::Cancellable>, |_| {});
      }
    }
    "NotificationClosed" => {
      if let Some((server, _reason)) = params.get::<(u32, u32)>() {
        SHOWN.lock().unwrap().retain(|s| s.server != server);
      }
    }
    _ => {}
  }
}

/// GLib reads the system's zone again for every local DateTime, so another zone is seen at once.
fn clock_of(ms: f64) -> f64 {
  let local = glib::DateTime::from_unix_local((ms / 1000.0).floor() as i64);
  local.map_or(ms, |d| ms + d.utc_offset().as_milliseconds() as f64)
}

fn at_clock(clock: f64) -> f64 {
  let secs = (clock / 1000.0).floor();
  let local = glib::DateTime::from_unix_utc(secs as i64)
    .and_then(|d| glib::DateTime::from_local(d.year(), d.month(), d.day_of_month(), d.hour(), d.minute(), d.second() as f64));
  local.map_or(clock, |d| d.to_unix() as f64 * 1000.0 + (clock - secs * 1000.0))
}

fn run(op: &str, cmd: &json::V) -> Result<String, String> {
  if let Some(name) = cmd.get("app").and_then(|a| a.get("name")).and_then(|v| v.as_str()) {
    *APP_NAME.lock().unwrap() = name.to_string();
  }
  if let Some(result) = schedule::op(op, cmd) {
    return result;
  }
  match op {
    "notify.status" | "notify.request" => status(),
    "notify.delivered" => {
      let shown = SHOWN.lock().unwrap();
      Ok(format!("[{}]", shown.iter().map(|s| s.item.json(Some(s.date))).collect::<Vec<_>>().join(",")))
    }
    "notify.removeDelivered" => {
      let ids = schedule::ids(cmd)?;
      let servers: Vec<u32> = {
        let mut shown = SHOWN.lock().unwrap();
        let servers = shown.iter().filter(|s| ids.contains(&s.item.id)).map(|s| s.server).collect();
        shown.retain(|s| !ids.contains(&s.item.id));
        servers
      };
      if !servers.is_empty() {
        let conn = bus()?;
        for server in servers {
          // Already closed by the user or expired meanwhile: nothing to do.
          let _ = call(&conn, "CloseNotification", Some(&(server,).to_variant()), "()");
        }
      }
      Ok("null".into())
    }
    _ => Err(format!("unknown op {op}")),
  }
}

/// notify.* ops, answered from a thread (a D-Bus call can wait for the server to start).
/// `app_dir`: the shell's app folder, next to the CLI's icon.rgba.
pub fn async_op(id: u64, json_text: &str, app_dir: &Path) -> bool {
  if !json_text.contains("\"notify.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  let Some(op) = cmd.get("op").and_then(|v| v.as_str()).filter(|op| op.starts_with("notify.")) else { return false };
  IMAGE.get_or_init(|| app_dir.parent().and_then(image));
  RESOURCES.get_or_init(|| app_dir.parent().map(Path::to_path_buf));
  schedule::start(schedule::Host { show, zone: schedule::Zone { clock_of, at_clock }, keeper: None });
  // On the main thread: GDBus runs signal callbacks on the context of the thread that subscribed,
  // here the main loop (GTK's, which tao runs).
  if let Ok(conn) = bus() {
    SUBSCRIBE.call_once(|| {
      conn.signal_subscribe(Some(NAME), Some(NAME), None, Some(PATH), None, gio::DBusSignalFlags::NONE, |_, _, _, _, member, params| on_signal(member, params));
    });
  }
  let op = op.to_string();
  std::thread::spawn(move || crate::reply(id, run(&op, &cmd)));
  true
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn a_body_is_shown_letter_by_letter() {
    let markup = ["body".to_string(), "body-markup".to_string()];
    assert_eq!(body_text("List<String> & 1 < 2", &markup), "List&lt;String&gt; &amp; 1 &lt; 2");
    assert_eq!(body_text("List<String> & 1 < 2", &markup[..1]), "List<String> & 1 < 2");
  }

  #[test]
  fn a_picture_takes_the_icons_place_and_a_sound_is_named_by_its_file() {
    let resources = std::env::temp_dir().join(format!("akan-native-notify-{}", std::process::id()));
    std::fs::create_dir_all(resources.join("sounds")).unwrap();
    std::fs::write(resources.join("sounds/ding.wav"), "RIFF").unwrap();
    let icon = 1.to_variant();
    let of = |fields: &str| {
      let cmd = json::parse(&format!(r#"{{"items":[{{"id":7,"title":"T","at":1{fields}}}]}}"#)).unwrap();
      let hints = hints(&schedule::items(&cmd).unwrap()[0], Some(&icon), Some(&resources));
      let mut said: Vec<(String, Option<String>)> = hints.into_iter().map(|(name, value)| (name, value.get())).collect();
      said.sort();
      said
    };
    assert_eq!(of(""), [("image-data".to_string(), None)]);
    assert_eq!(of(r#","sound":"gone""#), [("image-data".to_string(), None)]);
    let sound = resources.join("sounds/ding.wav").to_string_lossy().into_owned();
    let picture = "file:///home/mina/a%20b/7-abc.png";
    assert_eq!(of(&format!(r#","image":"{picture}","sound":"ding""#)), [("image-path".to_string(), Some(picture.to_string())), ("sound-file".to_string(), Some(sound))]);
    std::fs::remove_dir_all(resources).unwrap();
  }
}
