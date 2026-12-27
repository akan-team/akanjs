//! Bluetooth LE for the bluetooth plugin on Linux: BlueZ on the system bus, through GDBus from gtk-rs. The ops, their
//! answers and the events are those of ../bluetooth.rs; whose page a device is and what is tried again is
//! plugins/bluetooth/src/desktop.ts. What differs here:
//! - Nobody is asked. `denied` is a system bus that refuses the app org.bluez, and no BlueZ or no adapter is a computer
//!   without Bluetooth.
//! - A device's id is its address. BlueZ forgets a device 30 seconds after the last scan that heard it, so `connect` looks
//!   for one it does not know.
//! - A connection belongs to the computer and outlives the app: `quit` ends what the app began. One that was there before
//!   the app asked, a mouse or another program's, is left alone.

mod objects;

use std::cell::RefCell;
use std::collections::{HashMap, HashSet, VecDeque};
use std::time::Duration;

use gtk::gio;
use gtk::glib::{self, ToVariant, Variant};

use crate::bluetooth_calls::{self as calls, Asked, Offer, Waiting, IS_OFF, LOST, NOBODY, NOT_PAIRED, OUT_OF_REACH};
use crate::json;
use objects::{Objects, ADAPTER, CHARACTERISTIC, DEVICE, SERVICE};

#[cfg(test)]
use tests::system;

const NAME: &str = "org.bluez";
const MANAGER: &str = "org.freedesktop.DBus.ObjectManager";
const PROPERTIES: &str = "org.freedesktop.DBus.Properties";
const BUS: &str = "org.freedesktop.DBus";
/// GDBus: no time limit. BlueZ has its own, and the plugin gives up by `cancel`.
const FOREVER: i32 = i32::MAX;
/// How long BlueZ may take over what needs no device.
const ANSWER_MS: i32 = if cfg!(test) { 1_500 } else { 10_000 };
/// BlueZ tells of new services object by object.
const SETTLE: Duration = Duration::from_millis(if cfg!(test) { 1_500 } else { 300 });
/// How long one `connect` looks for a device that BlueZ does not know, and how long a device may take to tell its services.
const LOOK: Duration = if cfg!(test) { SETTLE } else { calls::LOOK };
const SEARCH: Duration = if cfg!(test) { SETTLE } else { Duration::from_secs(30) };

#[cfg(not(test))]
mod system {
  pub(super) use crate::{push_event, reply};
  use gtk::{gio, glib};

  pub(super) fn bus() -> Result<gio::DBusConnection, glib::Error> {
    gio::bus_get_sync(gio::BusType::System, gio::Cancellable::NONE)
  }

  pub(super) fn has_radio() -> bool {
    std::path::Path::new("/sys/class/bluetooth").is_dir()
  }
}

thread_local! {
  /// Main thread: the ops, the answers and the signals of BlueZ all come there.
  static RADIO: RefCell<Option<Radio>> = const { RefCell::new(None) };
}

struct Radio {
  bus: gio::DBusConnection,
  objects: Objects,
  /// Whether BlueZ has told its objects: it runs, and answers this app.
  loaded: bool,
  loading: bool,
  denied: bool,
  /// The `open` and `state` calls that wait for them.
  asking: Vec<u64>,
  told: Option<u8>,
  adapter: Option<String>,
  /// The services the plugin scans for, none for every device.
  scan: Option<Vec<String>>,
  /// The `scan` calls that wait until BlueZ does.
  scans: Vec<u64>,
  /// The adapter that looks for devices for this app, and the services it looks for.
  discovery: Option<(String, Vec<String>)>,
  /// BlueZ is being told what to look for: it refuses a start while it still stops.
  turning: bool,
  devices: HashMap<String, Device>,
  /// Connections that BlueZ is ending: a new one would be the old one for as long.
  leaving: HashSet<String>,
  waiting: Waiting,
  turn: u64,
}

struct Device {
  /// Tells this connection from an earlier one of the same device, whose answers and timers may still come.
  turn: u64,
  /// The `connect` that waits.
  opening: Option<u64>,
  /// None: BlueZ does not know the device yet, and it is looked for.
  path: Option<String>,
  linked: bool,
  /// It was connected before this app asked.
  guest: bool,
  /// The `pair` that waits.
  pairing: Option<u64>,
  /// The `discover` that waits.
  searching: Option<u64>,
  /// The services were told: a change of them is news.
  offered: bool,
  settling: bool,
  characteristics: HashMap<String, String>,
  /// By path, the call that asked for the values.
  notifying: HashMap<String, u64>,
  steps: VecDeque<Step>,
  /// BlueZ refuses a second read or write of a characteristic during the first, so they go one by one.
  running: Option<u64>,
}

struct Step {
  call: u64,
  path: String,
  method: &'static str,
  args: Option<Variant>,
}

fn with_radio<T>(run: impl FnOnce(&mut Radio) -> T) -> Option<T> {
  RADIO.with_borrow_mut(|radio| radio.as_mut().map(run))
}

/// Runs over the device where it is still this connection.
fn with_turn<T>(id: &str, turn: u64, run: impl FnOnce(&mut Radio) -> T) -> Option<T> {
  with_radio(|radio| radio.devices.get(id).is_some_and(|device| device.turn == turn).then(|| run(radio))).flatten()
}

fn after(time: Duration, run: impl FnOnce() + 'static) {
  glib::MainContext::ref_thread_default().spawn_local(async move {
    glib::timeout_future(time).await;
    run();
  });
}

/// The error's name on the bus, and its text.
fn error_of(error: &glib::Error) -> (String, String) {
  let message = error.message();
  let named = message.strip_prefix("GDBus.Error:").and_then(|rest| rest.split_once(": "));
  named.map_or_else(|| (String::new(), message.to_string()), |(name, text)| (name.to_string(), text.to_string()))
}

fn is_late(error: &glib::Error) -> bool {
  error.matches(gio::IOErrorEnum::TimedOut)
}

/// It is not installed, or the person has switched it off in systemd.
fn is_missing(name: &str) -> bool {
  let none = ["org.freedesktop.DBus.Error.ServiceUnknown", "org.freedesktop.DBus.Error.NameHasNoOwner"];
  none.contains(&name) || ["org.freedesktop.DBus.Error.Spawn.", "org.freedesktop.systemd1."].iter().any(|of| name.starts_with(of))
}

/// What a device's refusal is to the plugin, after bluez's src/gatt-client.c (create_gatt_dbus_error).
fn refusal(error: &glib::Error) -> String {
  let (name, text) = error_of(error);
  let code = match name.strip_prefix("org.bluez.Error.").unwrap_or(&name) {
    "NotAuthorized" | "org.freedesktop.DBus.Error.AccessDenied" => "PERMISSION_DENIED",
    "NotPermitted" if text.contains("paired") => "PERMISSION_DENIED",
    "NotPermitted" | "NotSupported" | "InvalidArguments" | "InvalidValueLength" | "InvalidOffset" | "ImproperlyConfigured" | "InProgress" => "INTERNAL",
    "Failed" if text.contains("ATT error") => "INTERNAL",
    _ => "NOT_FOUND",
  };
  format!("{code}: {text}")
}

fn answer(call: u64, result: Result<String, String>) {
  if with_radio(|radio| radio.waiting.take(call)) == Some(true) {
    system::reply(call, result);
  }
}

fn done() -> Result<String, String> {
  Ok("null".into())
}

impl Radio {
  fn new(bus: gio::DBusConnection) -> Self {
    let hear = |sender: &str, (interface, member, of): (&str, &str, &'static str), arg: Option<&str>, heard: fn(&str, &Variant)| {
      let flags = gio::DBusSignalFlags::NONE;
      bus.signal_subscribe(Some(sender), Some(interface), Some(member), None, arg, flags, move |_, _, path, _, _, news| {
        // glib ends the program where a value is not of the type it is read as.
        if news.type_().as_str() == of {
          heard(path, news);
        }
      });
    };
    hear(BUS, (BUS, "NameOwnerChanged", "(sss)"), Some(NAME), owner_changed);
    hear(NAME, (MANAGER, "InterfacesAdded", "(oa{sa{sv}})"), None, added);
    hear(NAME, (MANAGER, "InterfacesRemoved", "(oas)"), None, removed);
    hear(NAME, (PROPERTIES, "PropertiesChanged", "(sa{sv}as)"), None, changed);
    Self {
      bus,
      objects: Objects::default(),
      loaded: false,
      loading: false,
      denied: false,
      asking: Vec::new(),
      told: None,
      adapter: None,
      scan: None,
      scans: Vec::new(),
      discovery: None,
      turning: false,
      devices: HashMap::new(),
      leaving: HashSet::new(),
      waiting: Waiting::default(),
      turn: 0,
    }
  }

  fn ask(&self, path: &str, interface: &str, method: &str, args: Option<&Variant>, done: impl FnOnce(Result<Variant, glib::Error>) + 'static) {
    let time = if interface == ADAPTER { ANSWER_MS } else { FOREVER };
    self.bus.call(Some(NAME), path, interface, method, args, None, gio::DBusCallFlags::NONE, time, gio::Cancellable::NONE, done);
  }

  fn load(&mut self) {
    if self.loading {
      return;
    }
    self.loading = true;
    let of = glib::VariantTy::new("(a{oa{sa{sv}}})").ok();
    // Without a radio systemd starts no BlueZ (the condition of its unit), and the bus would wait 25 seconds for it.
    let flags = if system::has_radio() { gio::DBusCallFlags::NONE } else { gio::DBusCallFlags::NO_AUTO_START };
    self.bus.call(Some(NAME), "/", MANAGER, "GetManagedObjects", None, of, flags, ANSWER_MS, gio::Cancellable::NONE, loaded);
  }

  fn state(&self) -> u8 {
    match &self.adapter {
      _ if self.denied => calls::DENIED,
      None => calls::UNSUPPORTED,
      Some(path) if self.objects.flag(path, ADAPTER, "Powered") => calls::ON,
      Some(_) => calls::OFF,
    }
  }

  fn while_on(&self) -> Result<&str, String> {
    match &self.adapter {
      Some(path) if self.state() == calls::ON => Ok(path),
      _ => Err(IS_OFF.into()),
    }
  }

  /// After news of the adapters.
  fn refresh(&mut self) {
    self.adapter = self.objects.adapter(self.adapter.as_deref());
    let state = self.state();
    if self.told != Some(state) {
      self.told = Some(state);
      system::push_event(&calls::state_event(state));
    }
    if state != calls::ON {
      self.discovery = None;
    }
    self.look();
  }

  // ───────────────────────── looking for devices ─────────────────────────

  /// None: nothing is looked for.
  fn wanted(&self) -> Option<(String, Vec<String>)> {
    let adapter = self.while_on().ok()?.to_string();
    if self.devices.iter().any(|(id, device)| device.path.is_none() && self.objects.device(&adapter, id).is_none()) {
      return Some((adapter, Vec::new()));
    }
    Some((adapter, self.scan.clone()?))
  }

  /// Brings BlueZ to look for what is wanted now.
  fn look(&mut self) {
    if self.turning {
      return;
    }
    let wanted = self.wanted();
    if wanted == self.discovery {
      for call in std::mem::take(&mut self.scans) {
        system::reply(call, if self.while_on().is_ok() { done() } else { Err(IS_OFF.into()) });
      }
      return;
    }
    self.turning = true;
    let before = std::mem::replace(&mut self.discovery, wanted);
    match (before, &self.discovery) {
      (Some((adapter, _)), Some((other, services))) if adapter == *other => {
        self.ask(&adapter, ADAPTER, "SetDiscoveryFilter", Some(&filter(services)), |_| turned());
      }
      (Some((adapter, _)), _) => {
        self.discovery = None;
        self.ask(&adapter, ADAPTER, "StopDiscovery", None, |_| turned());
      }
      (None, Some((adapter, services))) => {
        self.ask(adapter, ADAPTER, "SetDiscoveryFilter", Some(&filter(services)), |_| {});
        self.ask(adapter, ADAPTER, "StartDiscovery", None, started);
      }
      (None, None) => self.turning = false,
    }
  }

  fn tell_found(&self, path: &str) {
    let on_ours = self.adapter.as_deref().is_some_and(|adapter| path.starts_with(&format!("{adapter}/")));
    // Without a strength BlueZ remembers the device and does not hear it.
    if let (true, true, Some(rssi), Some(id)) = (self.scan.is_some(), on_ours, self.objects.rssi(path), self.objects.text(path, DEVICE, "Address")) {
      let name = self.objects.text(path, DEVICE, "Name");
      system::push_event(&calls::found_event(id, name, rssi, &self.objects.services_of(path)));
    }
  }

  // ───────────────────────── one connection ─────────────────────────

  fn device_at(&self, path: &str) -> Option<String> {
    let holds = |device: &Device| device.path.as_deref().is_some_and(|of| path == of || path.starts_with(&format!("{of}/")));
    self.devices.iter().find(|(_, device)| holds(device)).map(|(id, _)| id.clone())
  }

  fn connect(&mut self, call: u64, id: &str) -> Result<(), String> {
    self.while_on()?;
    if !calls::is_address(id) {
      return Err(NOBODY.into());
    }
    self.cancel(id);
    self.turn += 1;
    let device = Device {
      turn: self.turn,
      opening: Some(call),
      path: None,
      linked: false,
      guest: false,
      pairing: None,
      searching: None,
      offered: false,
      settling: false,
      characteristics: HashMap::new(),
      notifying: HashMap::new(),
      steps: VecDeque::new(),
      running: None,
    };
    self.waiting.begin(call, id);
    self.devices.insert(id.into(), device);
    self.begin(id);
    self.look();
    let (id, turn) = (id.to_string(), self.turn);
    after(LOOK, move || {
      with_turn(&id, turn, |radio| {
        if radio.devices.get(&id).is_some_and(|device| device.path.is_none()) {
          radio.end(&id, OUT_OF_REACH);
          radio.look();
        }
      });
    });
    Ok(())
  }

  /// Connects a device that waits for it, once BlueZ knows it and has ended the connection before.
  fn begin(&mut self, id: &str) {
    let Some(path) = self.adapter.as_ref().and_then(|adapter| self.objects.device(adapter, id)) else { return };
    if self.leaving.contains(&path) {
      return;
    }
    let guest = self.objects.flag(&path, DEVICE, "Connected");
    let Some(device) = self.devices.get_mut(id).filter(|device| device.path.is_none()) else { return };
    device.path = Some(path.clone());
    device.guest = guest;
    let (id, turn) = (id.to_string(), device.turn);
    self.ask(&path, DEVICE, "Connect", None, move |answer| connected(&id, turn, answer));
  }

  /// The connection is over for the app. The calls that wait hear `why`.
  fn end(&mut self, id: &str, why: &str) -> Option<Device> {
    let device = self.devices.remove(id)?;
    for call in self.waiting.end(id) {
      system::reply(call, Err(why.into()));
    }
    Some(device)
  }

  fn cancel(&mut self, id: &str) {
    let Some(device) = self.end(id, LOST) else { return };
    let (Some(path), true) = (&device.path, self.while_on().is_ok()) else { return };
    if device.guest {
      for characteristic in device.notifying.keys() {
        self.ask(characteristic, CHARACTERISTIC, "StopNotify", None, |_| {});
      }
      return;
    }
    self.leaving.insert(path.clone());
    let (id, left) = (id.to_string(), path.clone());
    self.ask(path, DEVICE, "Disconnect", None, move |answer| {
      with_radio(|radio| {
        radio.leaving.remove(&left);
        if answer.is_ok() {
          radio.objects.set(&left, DEVICE, "Connected", false.to_variant());
        }
        radio.begin(&id);
        radio.look();
      });
    });
  }

  fn lose(&mut self, id: &str) {
    if !self.devices.get(id).is_some_and(|device| device.linked) {
      return;
    }
    system::push_event(&calls::lost_event(id));
    self.end(id, LOST);
  }

  fn linked(&mut self, id: &str) -> Result<&mut Device, String> {
    self.devices.get_mut(id).filter(|device| device.linked).ok_or_else(|| LOST.into())
  }

  fn pair(&mut self, call: u64, id: &str) -> Result<Option<String>, String> {
    let path = self.linked(id)?.path.clone().unwrap_or_default();
    if self.objects.flag(&path, DEVICE, "Paired") {
      return Ok(Some("null".into()));
    }
    self.linked(id)?.pairing = Some(call);
    self.waiting.begin(call, id);
    self.ask(&path, DEVICE, "Pair", None, move |result| {
      let result = result.map(|_| "null".to_string()).or_else(|error| match error_of(&error).0.strip_prefix("org.bluez.Error.") {
        Some("AlreadyExists") => done(),
        Some(name) if name.starts_with("Authentication") => Err(NOT_PAIRED.into()),
        _ => Err(format!("NOT_FOUND: {}", error_of(&error).1)),
      });
      answer(call, result);
    });
    Ok(None)
  }

  fn discover(&mut self, call: u64, id: &str) -> Result<(), String> {
    let device = self.linked(id)?;
    // BlueZ was not asked for these; for the one that runs it was.
    for step in device.steps.drain(..) {
      device.notifying.retain(|_, asked| *asked != step.call);
    }
    device.running = None;
    device.searching = Some(call);
    let turn = device.turn;
    for before in self.waiting.end(id) {
      system::reply(before, Err(LOST.into()));
    }
    self.waiting.begin(call, id);
    self.tell_services(id);
    let id = id.to_string();
    after(SEARCH, move || {
      with_turn(&id, turn, |radio| {
        if let Some(device) = radio.devices.get_mut(&id).filter(|device| device.searching == Some(call)) {
          device.searching = None;
          if radio.waiting.take(call) {
            system::reply(call, Err("NOT_FOUND: the device did not tell its services".into()));
          }
        }
      });
    });
    Ok(())
  }

  /// Answers the `discover` once BlueZ has read what the device offers.
  fn tell_services(&mut self, id: &str) {
    let Some(device) = self.devices.get_mut(id) else { return };
    let path = device.path.clone().unwrap_or_default();
    if !self.objects.flag(&path, DEVICE, "ServicesResolved") {
      return;
    }
    let Some(call) = device.searching.take() else { return };
    let (objects, mut offer) = (&self.objects, Offer::default());
    device.offered = true;
    device.characteristics.clear();
    for service in objects.services_below(&path) {
      let uuid = objects.uuid(service, SERVICE);
      let mut own = Vec::new();
      for characteristic in objects.characteristics_below(service) {
        let of = objects.uuid(characteristic, CHARACTERISTIC);
        device.characteristics.entry(format!("{uuid} {of}")).or_insert_with(|| characteristic.into());
        own.push((of, objects.properties(characteristic)));
      }
      offer.service(&uuid, own);
    }
    if self.waiting.take(call) {
      system::reply(call, Ok(offer.json(objects.text(&path, DEVICE, "Name"))));
    }
  }

  /// The device has other services: one word for all of them, once they are there.
  fn settle(&mut self, path: &str) {
    let Some(id) = self.device_at(path) else { return };
    let Some(device) = self.devices.get_mut(&id).filter(|device| device.linked && device.offered && !device.settling) else { return };
    device.settling = true;
    let turn = device.turn;
    after(SETTLE, move || {
      with_turn(&id, turn, |radio| {
        let Some(device) = radio.devices.get_mut(&id) else { return };
        device.settling = false;
        if device.searching.is_none() {
          system::push_event(&calls::changed_event(&id));
        }
      });
    });
  }

  fn room(&mut self, id: &str, response: bool) -> Result<String, String> {
    let path = self.linked(id)?.path.clone().unwrap_or_default();
    Ok(calls::room(self.objects.mtu(&path), response))
  }

  fn step(&mut self, asked: &Asked, method: &'static str, args: Option<Variant>) -> Result<Option<String>, String> {
    let (id, key) = (asked.device(), asked.key());
    let device = self.linked(id)?;
    let path = device.characteristics.get(&key).cloned().ok_or_else(|| calls::no_characteristic(&key))?;
    match method {
      "StartNotify" if device.notifying.contains_key(&path) => return Ok(Some("null".into())),
      "StartNotify" => _ = device.notifying.insert(path.clone(), asked.call),
      "StopNotify" if device.notifying.remove(&path).is_none() => return Ok(Some("null".into())),
      _ => {}
    }
    device.steps.push_back(Step { call: asked.call, path, method, args });
    self.waiting.begin(asked.call, id);
    self.next_step(id);
    Ok(None)
  }

  fn next_step(&mut self, id: &str) {
    let Some(device) = self.devices.get_mut(id).filter(|device| device.running.is_none()) else { return };
    let Some(Step { call, path, method, args }) = device.steps.pop_front() else { return };
    device.running = Some(call);
    let (id, turn) = (id.to_string(), device.turn);
    self.ask(&path, CHARACTERISTIC, method, args.as_ref(), move |result| {
      let failed = result.is_err();
      answer(call, result.as_ref().map(|value| read_json(method, value)).map_err(refusal));
      with_turn(&id, turn, |radio| {
        let Some(device) = radio.devices.get_mut(&id) else { return };
        if failed {
          device.notifying.retain(|_, asked| *asked != call);
        }
        if device.running == Some(call) {
          device.running = None;
          radio.next_step(&id);
        }
      });
    });
  }

  fn tell_value(&self, path: &str) {
    let Some(id) = self.device_at(path) else { return };
    if !self.devices[&id].notifying.contains_key(path) {
      return;
    }
    let service = path.rsplit_once('/').map_or("", |(service, _)| service);
    let key = format!("{} {}", self.objects.uuid(service, SERVICE), self.objects.uuid(path, CHARACTERISTIC));
    system::push_event(&calls::value_event(&id, &key, &glib::base64_encode(self.objects.bytes(path).unwrap_or_default())));
  }

  fn run(&mut self, asked: &Asked) -> Result<Option<String>, String> {
    let (call, id) = (asked.call, asked.device());
    let null = || Ok(Some("null".to_string()));
    match asked.op {
      "bluetooth.scan" => {
        self.while_on()?;
        self.scan = Some(asked.services());
        self.scans.push(call);
        self.look();
        Ok(None)
      }
      "bluetooth.still" => {
        self.scan = None;
        self.look();
        null()
      }
      "bluetooth.knows" => Ok(Some((self.while_on().is_ok() && calls::is_address(id)).to_string())),
      "bluetooth.connect" => self.connect(call, id).map(|()| None),
      "bluetooth.cancel" => {
        self.cancel(id);
        self.look();
        null()
      }
      "bluetooth.pair" => self.pair(call, id),
      "bluetooth.discover" => self.discover(call, id).map(|()| None),
      "bluetooth.read" => self.step(asked, "ReadValue", Some(options([]))),
      "bluetooth.room" => self.room(id, asked.flag("response")).map(Some),
      "bluetooth.write" => {
        let kind = if asked.flag("response") { "request" } else { "command" };
        let value = Variant::array_from_fixed_array(glib::base64_decode(asked.text("value")).as_slice());
        self.step(asked, "WriteValue", Some(Variant::tuple_from_iter([value, options([("type", kind.to_variant())]).child_value(0)])))
      }
      "bluetooth.notify" => self.step(asked, if asked.flag("on") { "StartNotify" } else { "StopNotify" }, None),
      // BlueZ keeps the devices it found by itself.
      "bluetooth.forget" => null(),
      op => Err(format!("unknown op {op}")),
    }
  }
}

/// (a{sv})
fn options<const N: usize>(options: [(&str, Variant); N]) -> Variant {
  (HashMap::from(options),).to_variant()
}

/// DuplicateData: a device that is still there is heard again.
fn filter(services: &[String]) -> Variant {
  options([("Transport", "le".to_variant()), ("DuplicateData", true.to_variant()), ("UUIDs", services.to_variant())])
}

fn read_json(method: &str, value: &Variant) -> String {
  if method != "ReadValue" {
    return "null".into();
  }
  let (bytes,) = value.get::<(Vec<u8>,)>().unwrap_or_default();
  format!(r#"{{"value":"{}"}}"#, glib::base64_encode(&bytes))
}

// ───────────────────────── what BlueZ says ─────────────────────────

fn loaded(answer: Result<Variant, glib::Error>) {
  with_radio(|radio| {
    radio.loading = false;
    let late = answer.as_ref().err().is_some_and(is_late);
    let error = answer.as_ref().err().map(error_of);
    radio.loaded = answer.is_ok();
    radio.denied = error.as_ref().is_some_and(|(name, _)| name == "org.freedesktop.DBus.Error.AccessDenied");
    radio.objects = answer.map(|all| Objects::all(&all)).unwrap_or_default();
    let failed = error.filter(|(name, _)| !radio.denied && !late && !is_missing(name)).map(|(_, text)| format!("INTERNAL: BlueZ did not answer: {text}"));
    if failed.is_none() {
      radio.refresh();
    }
    let state = format!("{{{}}}", calls::state_json(radio.state()));
    for call in std::mem::take(&mut radio.asking) {
      system::reply(call, failed.clone().map_or_else(|| Ok(state.clone()), Err));
    }
  });
}

/// (sss): the name, who had it, and who has it now.
fn owner_changed(_path: &str, news: &Variant) {
  with_radio(|radio| {
    if news.child_value(2).str().is_some_and(|owner| !owner.is_empty()) {
      return radio.load();
    }
    radio.loaded = false;
    radio.objects = Objects::default();
    radio.leaving.clear();
    radio.refresh();
    for id in radio.devices.keys().cloned().collect::<Vec<_>>() {
      radio.end(&id, LOST);
    }
  });
}

fn added(_path: &str, news: &Variant) {
  with_radio(|radio| {
    let Some((path, interfaces)) = radio.objects.add(news) else { return };
    let has = |name: &str| interfaces.iter().any(|interface| interface == name);
    if has(ADAPTER) {
      radio.refresh();
    }
    if has(DEVICE) {
      radio.tell_found(&path);
      if let Some(id) = radio.objects.text(&path, DEVICE, "Address").map(str::to_string) {
        radio.begin(&id);
        radio.look();
      }
    }
    if has(SERVICE) || has(CHARACTERISTIC) {
      radio.settle(&path);
    }
  });
}

fn removed(_path: &str, news: &Variant) {
  with_radio(|radio| {
    let Some((path, interfaces)) = radio.objects.remove(news) else { return };
    let has = |name: &str| interfaces.iter().any(|interface| interface == name);
    if has(ADAPTER) {
      radio.refresh();
    }
    if has(DEVICE) {
      radio.leaving.remove(&path);
      if let Some(id) = radio.device_at(&path) {
        radio.lose(&id);
        // BlueZ leaves the Connect of a device it forgets without an answer.
        radio.end(&id, OUT_OF_REACH);
      }
      radio.look();
    }
    if has(SERVICE) || has(CHARACTERISTIC) {
      radio.settle(&path);
      if let Some(device) = radio.device_at(&path).and_then(|id| radio.devices.get_mut(&id)) {
        device.notifying.remove(&path);
      }
    }
  });
}

fn changed(path: &str, news: &Variant) {
  with_radio(|radio| {
    let Some((interface, names)) = radio.objects.change(path, news) else { return };
    let has = |name: &str| names.iter().any(|changed| changed == name);
    match interface.as_str() {
      ADAPTER if has("Powered") || has("Roles") => radio.refresh(),
      DEVICE => {
        if ["RSSI", "Name", "UUIDs", "ManufacturerData", "ServiceData"].iter().any(|name| has(name)) {
          radio.tell_found(path);
        }
        let Some(id) = radio.device_at(path) else { return };
        if has("Connected") && !radio.objects.flag(path, DEVICE, "Connected") {
          return radio.lose(&id);
        }
        // BlueZ 5.72 leaves Pair without an answer where it still reads the device's services as the pairing ends.
        if has("Paired") && radio.objects.flag(path, DEVICE, "Paired") {
          if let Some(call) = radio.devices.get_mut(&id).and_then(|device| device.pairing.take()).filter(|call| radio.waiting.take(*call)) {
            system::reply(call, done());
          }
        }
        if has("ServicesResolved") {
          radio.tell_services(&id);
        }
      }
      CHARACTERISTIC if has("Value") => radio.tell_value(path),
      _ => {}
    }
  });
}

fn started(answer: Result<Variant, glib::Error>) {
  // Of two programs that start at once BlueZ 5.72 answers only the last, and looks for both.
  let error = answer.err().filter(|error| !is_late(error)).map(|error| error_of(&error)).filter(|(name, _)| name != "org.bluez.Error.InProgress");
  let Some((_, text)) = error else { return turned() };
  with_radio(|radio| {
    // Not tried again by itself: the plugin tells the page, and a device that is looked for ends with its time.
    radio.turning = false;
    radio.discovery = None;
    let was_on = radio.while_on().is_ok();
    let why = format!("BlueZ does not look for devices: {text}");
    // A `scan` that was answered before goes on at another adapter, and nobody waits for that.
    if was_on && radio.scan.take().is_some() && radio.scans.is_empty() {
      system::push_event(&calls::scan_error_event(&why));
    }
    for call in std::mem::take(&mut radio.scans) {
      system::reply(call, Err(if was_on { format!("INTERNAL: {why}") } else { IS_OFF.into() }));
    }
  });
}

fn turned() {
  with_radio(|radio| {
    radio.turning = false;
    radio.look();
  });
}

fn connected(id: &str, turn: u64, answer: Result<Variant, glib::Error>) {
  with_turn(id, turn, |radio| {
    let error = answer.err().map(|error| error_of(&error)).filter(|(name, _)| name != "org.bluez.Error.AlreadyConnected");
    if let Some((_, text)) = error {
      radio.end(id, &format!("NOT_FOUND: {text}"));
      return;
    }
    let Some(device) = radio.devices.get_mut(id) else { return };
    device.linked = true;
    if let Some(call) = device.opening.take().filter(|call| radio.waiting.take(*call)) {
      system::reply(call, done());
    }
  });
}

// ───────────────────────── ops ─────────────────────────

/// `bluetooth.open` and `bluetooth.state`: nobody is asked here, so they are the same.
fn open(call: u64) {
  if RADIO.with_borrow(Option::is_none) {
    match system::bus() {
      Ok(bus) => {
        // GDBus ends the program with its bus otherwise.
        bus.set_exit_on_close(false);
        RADIO.set(Some(Radio::new(bus)));
      }
      Err(_) => return system::reply(call, Ok(format!("{{{}}}", calls::state_json(calls::UNSUPPORTED)))),
    }
  }
  with_radio(|radio| {
    if radio.loaded {
      return system::reply(call, Ok(format!("{{{}}}", calls::state_json(radio.state()))));
    }
    radio.asking.push(call);
    radio.load();
  });
}

/// bluetooth.* ops, answered through `crate::reply`; false for other ops. Main thread.
pub fn async_op(call: u64, json_text: &str) -> bool {
  if !json_text.contains("\"bluetooth.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  let Some(asked) = Asked::read(call, &cmd) else { return false };
  if asked.op == "bluetooth.open" || asked.op == "bluetooth.state" {
    open(call);
    return true;
  }
  match with_radio(|radio| radio.run(&asked)).unwrap_or_else(|| Err(IS_OFF.into())) {
    Ok(Some(result)) => system::reply(call, Ok(result)),
    Ok(None) => {}
    Err(message) => system::reply(call, Err(message)),
  }
  true
}

/// The app ends: BlueZ would keep its connections, and with them the devices from everybody else.
pub fn quit() {
  with_radio(|radio| {
    for id in radio.devices.keys().cloned().collect::<Vec<_>>() {
      radio.cancel(&id);
    }
    let _ = radio.bus.flush_sync(gio::Cancellable::NONE);
  });
}

#[cfg(test)]
mod tests;
