//! BlueZ played by this file, on a bus of its own: a real dbus-daemon stands between it and the shell.

use std::cell::Cell;
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Instant;

use gtk::glib::variant::ObjectPath;

use super::*;

const HCI0: &str = "/org/bluez/hci0";
const STRAP: &str = "/org/bluez/hci0/dev_C0_98_E5_49_00_01";
const ID: &str = "C0:98:E5:49:00:01";
const MEASUREMENT: &str = "/org/bluez/hci0/dev_C0_98_E5_49_00_01/service000a/char000b";
const POINT: &str = "/org/bluez/hci0/dev_C0_98_E5_49_00_01/service000a/char000e";

type Interfaces = BTreeMap<&'static str, HashMap<&'static str, Variant>>;

#[derive(Default)]
struct Script {
  objects: BTreeMap<String, Interfaces>,
  asked: Vec<String>,
  refuses: HashMap<&'static str, (&'static str, &'static str)>,
  holds: HashSet<&'static str>,
  held: Vec<(String, gio::DBusMethodInvocation)>,
}

thread_local! {
  static SAID: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
  static BUS_OF_SHELL: RefCell<Option<gio::DBusConnection>> = const { RefCell::new(None) };
  static SCRIPT: RefCell<Script> = RefCell::default();
  static HAS_RADIO: Cell<bool> = const { Cell::new(true) };
}

pub(super) mod system {
  use super::*;

  pub fn bus() -> Result<gio::DBusConnection, glib::Error> {
    let bus = BUS_OF_SHELL.with_borrow(Clone::clone).ok_or_else(|| glib::Error::new(gio::IOErrorEnum::NotFound, "no system bus"))?;
    // As gio::bus_get_sync has it.
    bus.set_exit_on_close(true);
    Ok(bus)
  }

  pub fn bus_ends_the_app() -> bool {
    BUS_OF_SHELL.with_borrow(|bus| bus.as_ref().is_some_and(gio::DBusConnection::exits_on_close))
  }

  pub fn has_radio() -> bool {
    HAS_RADIO.get()
  }

  pub fn push_event(json: &str) {
    assert!(json::parse(json).is_ok(), "not JSON: {json}");
    SAID.with_borrow_mut(|said| said.push(json.replace(r#""type":"bluetooth","#, "")));
  }

  pub fn reply(call: u64, result: Result<String, String>) {
    assert!(result.as_ref().map_or(true, |json| json::parse(json).is_ok()), "not JSON: {result:?}");
    SAID.with_borrow_mut(|said| said.push(format!("{call} {}", result.unwrap_or_else(|message| message))));
  }
}

fn short(uuid: &str) -> &str {
  &uuid[4..8]
}

fn long(uuid: &str) -> String {
  format!("0000{uuid}-0000-1000-8000-00805f9b34fb")
}

fn config(denied: bool, services: &str) -> String {
  let deny = if denied { r#"<deny send_destination="org.bluez"/>"# } else { "" };
  format!(
    r#"<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN" "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig><type>session</type><listen>unix:tmpdir=/tmp</listen><auth>EXTERNAL</auth><servicedir>{services}</servicedir>
<policy context="default"><allow send_destination="*" eavesdrop="true"/><allow eavesdrop="true"/><allow own="*"/>{deny}</policy></busconfig>"#
  )
}

fn connection(address: &str) -> gio::DBusConnection {
  let flags = gio::DBusConnectionFlags::AUTHENTICATION_CLIENT | gio::DBusConnectionFlags::MESSAGE_BUS_CONNECTION;
  gio::DBusConnection::for_address_sync(address, flags, None::<&gio::DBusAuthObserver>, gio::Cancellable::NONE).unwrap()
}

struct Bus {
  daemon: Child,
  /// Its configuration, and the programs it may start.
  folder: std::path::PathBuf,
  context: glib::MainContext,
  bluez: gio::DBusConnection,
  owner: Option<gio::OwnerId>,
  calls: Cell<u64>,
}

impl Drop for Bus {
  fn drop(&mut self) {
    RADIO.set(None);
    BUS_OF_SHELL.set(None);
    SCRIPT.set(Script::default());
    HAS_RADIO.set(true);
    let _ = self.daemon.kill();
    let _ = self.daemon.wait();
    let _ = std::fs::remove_dir_all(&self.folder);
  }
}

/// Runs a test with a bus, and BlueZ on it where `runs`.
fn with_bus(denied: bool, runs: bool, test: impl FnOnce(&mut Bus)) {
  static NEXT: AtomicU32 = AtomicU32::new(0);
  let folder = std::env::temp_dir().join(format!("akan-native-bluez-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
  std::fs::create_dir(&folder).unwrap();
  std::fs::write(folder.join("bus.conf"), config(denied, &folder.display().to_string())).unwrap();
  let mut daemon = Command::new("dbus-daemon")
    .arg(format!("--config-file={}", folder.join("bus.conf").display()))
    .args(["--nofork", "--print-address=1"])
    .stdout(Stdio::piped())
    .stderr(Stdio::null())
    .spawn()
    .expect("these tests need dbus-daemon");
  let mut address = String::new();
  BufReader::new(daemon.stdout.take().unwrap()).read_line(&mut address).unwrap();
  let context = glib::MainContext::new();
  let own = context.clone();
  own
    .with_thread_default(move || {
      BUS_OF_SHELL.set(Some(connection(address.trim())));
      let mut bus = Bus { daemon, folder, context, bluez: connection(address.trim()), owner: None, calls: Cell::new(0) };
      if runs {
        bus.start();
      }
      test(&mut bus);
    })
    .unwrap();
}

/// A computer whose Bluetooth is on, and whose BlueZ knows the strap.
fn world(test: impl FnOnce(&mut Bus)) {
  with_bus(false, true, |bus| {
    bus.know(&strap());
    test(bus);
  });
}

fn adapter(powered: bool) -> Interfaces {
  BTreeMap::from([(ADAPTER, HashMap::from([("Powered", powered.to_variant()), ("Roles", vec!["central", "peripheral"].to_variant())]))])
}

fn strap() -> Vec<(String, Interfaces)> {
  let device = HashMap::from([
    ("Address", ID.to_variant()),
    ("Name", "Strap".to_variant()),
    ("Alias", "Strap".to_variant()),
    ("Connected", false.to_variant()),
    ("ServicesResolved", false.to_variant()),
    ("Paired", false.to_variant()),
    ("UUIDs", vec![long("180d")].to_variant()),
  ]);
  vec![(STRAP.into(), BTreeMap::from([(DEVICE, device)]))]
}

fn characteristic(path: &str, uuid: &str, flags: &[&str]) -> (String, Interfaces) {
  let has = HashMap::from([("UUID", long(uuid).to_variant()), ("Flags", flags.to_variant()), ("MTU", 185u16.to_variant())]);
  (path.into(), BTreeMap::from([(CHARACTERISTIC, has)]))
}

fn services() -> Vec<(String, Interfaces)> {
  let service = HashMap::from([("UUID", long("180d").to_variant())]);
  vec![
    (MEASUREMENT.rsplit_once('/').unwrap().0.into(), BTreeMap::from([(SERVICE, service)])),
    characteristic(MEASUREMENT, "2a37", &["notify", "encrypt-notify"]),
    characteristic(POINT, "2a39", &["read", "write", "write-without-response"]),
  ]
}

const XML: &str = r#"<node>
<interface name="org.freedesktop.DBus.ObjectManager"><method name="GetManagedObjects"><arg type="a{oa{sa{sv}}}" direction="out"/></method></interface>
<interface name="org.bluez.Adapter1"><method name="SetDiscoveryFilter"><arg type="a{sv}" direction="in"/></method><method name="StartDiscovery"/><method name="StopDiscovery"/></interface>
<interface name="org.bluez.Device1"><method name="Connect"/><method name="Disconnect"/><method name="Pair"/></interface>
<interface name="org.bluez.GattService1"/>
<interface name="org.bluez.GattCharacteristic1">
<method name="ReadValue"><arg type="a{sv}" direction="in"/><arg type="ay" direction="out"/></method>
<method name="WriteValue"><arg type="ay" direction="in"/><arg type="a{sv}" direction="in"/></method><method name="StartNotify"/><method name="StopNotify"/></interface>
</node>"#;

fn dictionary(interfaces: &Interfaces) -> Variant {
  interfaces.iter().map(|(name, all)| (name.to_string(), all.clone())).collect::<HashMap<_, _>>().to_variant()
}

/// What the scripted BlueZ was asked, as one word or a few.
fn words(method: &str, path: &str, args: &Variant) -> String {
  let end = path.rsplit('/').next().unwrap_or_default();
  let options = glib::VariantDict::new(args.iter().last().as_ref());
  match method {
    "SetDiscoveryFilter" => {
      let uuids = options.lookup::<Vec<String>>("UUIDs").unwrap().unwrap();
      assert_eq!(options.lookup::<String>("Transport").unwrap().unwrap(), "le");
      assert!(options.lookup::<bool>("DuplicateData").unwrap().unwrap());
      format!("filter [{}]", uuids.iter().map(|uuid| short(uuid)).collect::<Vec<_>>().join(","))
    }
    "WriteValue" => format!("write {end} {:?} {}", args.child_value(0).fixed_array::<u8>().unwrap(), options.lookup::<String>("type").unwrap().unwrap()),
    "ReadValue" | "StartNotify" | "StopNotify" => format!("{method} {end}"),
    _ => method.into(),
  }
}

fn respond(path: &str, method: &str, args: &Variant, invocation: gio::DBusMethodInvocation) {
  if method == "GetManagedObjects" {
    let all = SCRIPT.with_borrow(|script| {
      let entries = script.objects.iter().map(|(path, interfaces)| Variant::from_dict_entry(&ObjectPath::try_from(path.clone()).unwrap().to_variant(), &dictionary(interfaces)));
      Variant::array_from_iter_with_type(glib::VariantTy::new("{oa{sa{sv}}}").unwrap(), entries)
    });
    return invocation.return_value(Some(&Variant::tuple_from_iter([all])));
  }
  SCRIPT.with_borrow_mut(|script| {
    script.asked.push(words(method, path, args));
    if script.holds.contains(method) {
      return script.held.push((method.into(), invocation));
    }
    if let Some((name, text)) = script.refuses.get(method) {
      return invocation.return_dbus_error(name, text);
    }
    answer_well(method, invocation);
  });
}

fn answer_well(method: &str, invocation: gio::DBusMethodInvocation) {
  match method {
    "ReadValue" => invocation.return_value(Some(&Variant::tuple_from_iter([Variant::array_from_fixed_array(&[87u8])]))),
    _ => invocation.return_value(None),
  }
}

impl Bus {
  /// BlueZ comes onto the bus, with an adapter that is on.
  fn start(&mut self) {
    if SCRIPT.with_borrow(|script| script.objects.is_empty()) {
      SCRIPT.with_borrow_mut(|script| script.objects.insert(HCI0.into(), adapter(true)));
      self.export("/", MANAGER);
      self.export(HCI0, ADAPTER);
    }
    self.owner = Some(gio::bus_own_name_on_connection(&self.bluez, NAME, gio::BusNameOwnerFlags::NONE, |_, _| {}, |_, _| {}));
    self.rest();
  }

  fn export(&self, path: &str, interface: &str) {
    let interface = gio::DBusNodeInfo::for_xml(XML).unwrap().lookup_interface(interface).unwrap();
    let method = |_, _: &str, path: &str, _: &str, method: &str, args: Variant, invocation| respond(path, method, &args, invocation);
    self.bluez.register_object(path, &interface, method, |_, _, _, _, _| ().to_variant(), |_, _, _, _, _, _| false).unwrap();
  }

  /// BlueZ has new objects.
  fn know(&self, objects: &[(String, Interfaces)]) {
    for (path, interfaces) in objects {
      self.export(path, interfaces.keys().next().unwrap());
      SCRIPT.with_borrow_mut(|script| script.objects.insert(path.clone(), interfaces.clone()));
      let news = Variant::tuple_from_iter([ObjectPath::try_from(path.clone()).unwrap().to_variant(), dictionary(interfaces)]);
      self.bluez.emit_signal(None, "/", MANAGER, "InterfacesAdded", Some(&news)).unwrap();
    }
    self.rest();
  }

  fn drop_object(&self, path: &str) {
    let gone = SCRIPT.with_borrow_mut(|script| script.objects.remove(path)).unwrap();
    let names: Vec<String> = gone.keys().map(|name| name.to_string()).collect();
    self.bluez.emit_signal(None, "/", MANAGER, "InterfacesRemoved", Some(&(ObjectPath::try_from(path.to_string()).unwrap(), names).to_variant())).unwrap();
    self.rest();
  }

  fn set(&self, path: &str, interface: &'static str, properties: &[(&'static str, Variant)]) {
    SCRIPT.with_borrow_mut(|script| script.objects.get_mut(path).unwrap().get_mut(interface).unwrap().extend(properties.iter().cloned()));
    let news = (interface, properties.iter().cloned().collect::<HashMap<_, _>>(), Vec::<String>::new()).to_variant();
    self.bluez.emit_signal(None, path, PROPERTIES, "PropertiesChanged", Some(&news)).unwrap();
    self.rest();
  }

  fn sends(&self, path: &str, bytes: &[u8]) {
    self.set(path, CHARACTERISTIC, &[("Value", Variant::array_from_fixed_array(bytes))]);
  }

  /// Until nothing is under way any more. What a connection was sent before the bus answers it has arrived by then.
  fn rest(&self) {
    let shell = BUS_OF_SHELL.with_borrow(Clone::clone).unwrap();
    let mut quiet = 0;
    while quiet < 3 {
      for connection in [&shell, &self.bluez] {
        connection.call_sync(Some(BUS), "/org/freedesktop/DBus", BUS, "GetId", None, None, gio::DBusCallFlags::NONE, -1, gio::Cancellable::NONE).unwrap();
      }
      quiet += 1;
      while self.context.iteration(false) {
        quiet = 0;
      }
    }
  }

  /// Until one of the shell's timers has made it say something.
  fn waits(&self) -> Vec<String> {
    let start = Instant::now();
    while SAID.with_borrow(Vec::is_empty) && start.elapsed() < Duration::from_secs(20) {
      std::thread::sleep(Duration::from_millis(5));
      self.rest();
    }
    self.said()
  }

  /// Sends an op, and gives what the shell said by the time nothing comes any more.
  fn op(&self, op: &str, args: &str) -> Vec<String> {
    let call = self.calls.get() + 1;
    self.calls.set(call);
    let args = if args.is_empty() { String::new() } else { format!(",{args}") };
    assert!(async_op(call, &format!(r#"{{"op":"bluetooth.{op}"{args}}}"#)));
    self.rest();
    self.said()
  }

  /// An op on the strap; `of` names a characteristic of its service.
  fn strap(&self, op: &str, of: &str, more: &str) -> Vec<String> {
    let of = if of.is_empty() { String::new() } else { format!(r#","service":"{}","characteristic":"{}""#, long("180d"), long(of)) };
    self.op(op, &format!(r#""id":"{ID}"{of}{more}"#))
  }

  fn said(&self) -> Vec<String> {
    SAID.with_borrow_mut(std::mem::take)
  }

  fn asked(&self) -> Vec<String> {
    SCRIPT.with_borrow_mut(|script| std::mem::take(&mut script.asked))
  }

  fn holds(&self, method: &'static str) {
    SCRIPT.with_borrow_mut(|script| script.holds.insert(method));
  }

  /// Answers the oldest call that was held, and holds no other of its kind.
  fn lets_go(&self) {
    let (method, invocation) = SCRIPT.with_borrow_mut(|script| script.held.remove(0));
    SCRIPT.with_borrow_mut(|script| script.holds.remove(method.as_str()));
    answer_well(&method, invocation);
    self.rest();
  }

  /// The oldest call that was held fails, and no other of its kind is held.
  fn refuses_the_held(&self, name: &str, text: &str) {
    let (method, invocation) = SCRIPT.with_borrow_mut(|script| script.held.remove(0));
    SCRIPT.with_borrow_mut(|script| script.holds.remove(method.as_str()));
    invocation.return_dbus_error(name, text);
    self.rest();
  }

  fn refuses(&self, method: &'static str, name: &'static str, text: &'static str) {
    SCRIPT.with_borrow_mut(|script| script.refuses.insert(method, (name, text)));
  }

  /// Opened, connected and with its services read; what was said and asked for it is taken.
  fn connected(&self) {
    self.op("open", "");
    self.strap("connect", "", "");
    self.know(&services());
    self.set(STRAP, DEVICE, &[("Connected", true.to_variant()), ("ServicesResolved", true.to_variant())]);
    let offer = self.strap("discover", "", "");
    assert!(offer[0].contains(&long("2a37")), "{offer:?}");
    self.asked();
  }
}

fn last(said: Vec<String>) -> String {
  said.last().map(|line| line.split_once(' ').map_or(line.clone(), |(_, said)| said.into())).unwrap_or_default()
}

const STATE_ON: &str = r#"{"authorization":3,"state":5}"#;
const STATE_NONE: &str = r#"{"authorization":3,"state":2}"#;

#[test]
fn without_bluez_the_computer_has_no_bluetooth_until_it_comes() {
  with_bus(false, false, |bus| {
    assert_eq!(bus.op("open", ""), [r#"{"event":"state","authorization":3,"state":2}"#, &format!("1 {STATE_NONE}")]);
    assert_eq!(last(bus.op("scan", r#""services":[]"#)), IS_OFF);
    bus.start();
    assert_eq!(bus.said(), [r#"{"event":"state","authorization":3,"state":5}"#]);
    assert_eq!(last(bus.op("state", "")), STATE_ON);
  });
}

/// The bus waits 25 seconds for a BlueZ that systemd does not start.
#[test]
fn a_bluez_that_is_there_and_does_not_start_is_no_bluetooth() {
  with_bus(false, false, |bus| {
    std::fs::write(bus.folder.join("org.bluez.service"), "[D-BUS Service]\nName=org.bluez\nExec=/bin/sleep 30\n").unwrap();
    HAS_RADIO.set(false);
    assert_eq!(last(bus.op("open", "")), STATE_NONE);
    HAS_RADIO.set(true);
    assert_eq!(bus.op("state", ""), Vec::<String>::new());
    assert_eq!(last(bus.waits()), STATE_NONE);
  });
}

#[test]
fn a_bluez_that_systemd_does_not_have_or_may_not_start_is_missing() {
  for name in ["org.freedesktop.systemd1.NoSuchUnit", "org.freedesktop.systemd1.UnitMasked", "org.freedesktop.DBus.Error.Spawn.ExecFailed"] {
    assert!(is_missing(name));
  }
  assert!(!is_missing("org.freedesktop.DBus.Error.NoReply"));
}

#[test]
fn a_bus_that_refuses_the_app_bluez_is_a_refusal() {
  with_bus(true, true, |bus| {
    assert_eq!(bus.op("open", ""), [r#"{"event":"state","authorization":2,"state":3}"#, r#"1 {"authorization":2,"state":3}"#]);
  });
}

#[test]
fn a_computer_without_a_system_bus_has_no_bluetooth() {
  assert!(RADIO.with_borrow(Option::is_none));
  assert!(async_op(1, r#"{"op":"bluetooth.open"}"#));
  assert!(!async_op(2, r#"{"op":"notify.add","id":"bluetooth."}"#));
  assert_eq!(SAID.with_borrow_mut(std::mem::take), [format!("1 {STATE_NONE}")]);
}

#[test]
fn off_and_on_and_an_adapter_that_is_pulled_out() {
  world(|bus| {
    bus.op("open", "");
    assert!(!system::bus_ends_the_app());
    bus.set(HCI0, ADAPTER, &[("Powered", false.to_variant())]);
    assert_eq!(bus.said(), [r#"{"event":"state","authorization":3,"state":4}"#]);
    assert_eq!(last(bus.strap("connect", "", "")), IS_OFF);
    assert_eq!(last(bus.strap("knows", "", "")), "false");
    bus.know(&[("/org/bluez/hci1".into(), adapter(true))]);
    assert_eq!(bus.said(), [r#"{"event":"state","authorization":3,"state":5}"#]);
    bus.set(HCI0, ADAPTER, &[("Powered", true.to_variant())]);
    assert_eq!(bus.said(), Vec::<String>::new());
    assert_eq!(RADIO.with_borrow(|radio| radio.as_ref().unwrap().adapter.clone()).unwrap(), "/org/bluez/hci1");
    bus.drop_object("/org/bluez/hci1");
    assert_eq!(RADIO.with_borrow(|radio| radio.as_ref().unwrap().adapter.clone()).unwrap(), HCI0);
    bus.drop_object(HCI0);
    assert_eq!(bus.said(), [r#"{"event":"state","authorization":3,"state":2}"#]);
  });
}

#[test]
fn an_adapter_that_cannot_look_for_devices_is_none() {
  with_bus(false, true, |bus| {
    bus.set(HCI0, ADAPTER, &[("Roles", vec!["peripheral"].to_variant())]);
    assert_eq!(last(bus.op("open", "")), STATE_NONE);
  });
}

#[test]
fn a_scan_tells_what_is_heard_and_changes_what_it_looks_for() {
  world(|bus| {
    bus.op("open", "");
    assert_eq!(bus.op("scan", &format!(r#""services":["{}"]"#, long("180d"))), ["2 null"]);
    assert_eq!(bus.asked(), ["filter [180d]", "StartDiscovery"]);
    // Known from an earlier day, and not heard.
    bus.set(STRAP, DEVICE, &[("Name", "Strap 2".to_variant())]);
    assert_eq!(bus.said(), Vec::<String>::new());
    bus.set(STRAP, DEVICE, &[("RSSI", (-61i16).to_variant())]);
    assert_eq!(bus.said(), [format!(r#"{{"event":"found","id":"{ID}","name":"Strap 2","rssi":-61,"services":["{}"]}}"#, long("180d"))]);
    assert_eq!(bus.op("scan", r#""services":[]"#), ["3 null"]);
    assert_eq!(bus.asked(), ["filter []"]);
    assert_eq!(bus.op("scan", r#""services":[]"#), ["4 null"]);
    assert_eq!(bus.op("still", ""), ["5 null"]);
    assert_eq!(bus.asked(), ["StopDiscovery"]);
    bus.set(STRAP, DEVICE, &[("RSSI", (-62i16).to_variant())]);
    assert_eq!(bus.said(), Vec::<String>::new());
  });
}

#[test]
fn a_scan_that_starts_while_the_last_one_stops_waits_for_it() {
  world(|bus| {
    bus.op("open", "");
    bus.op("scan", r#""services":[]"#);
    bus.holds("StopDiscovery");
    bus.op("still", "");
    assert_eq!(bus.op("scan", r#""services":[]"#), Vec::<String>::new());
    assert_eq!(bus.asked(), ["filter []", "StartDiscovery", "StopDiscovery"]);
    bus.lets_go();
    assert_eq!(bus.said(), ["4 null"]);
    assert_eq!(bus.asked(), ["filter []", "StartDiscovery"]);
  });
}

#[test]
fn a_scan_goes_on_after_bluetooth_was_off() {
  world(|bus| {
    bus.op("open", "");
    bus.op("scan", r#""services":[]"#);
    bus.set(HCI0, ADAPTER, &[("Powered", false.to_variant())]);
    bus.asked();
    bus.set(HCI0, ADAPTER, &[("Powered", true.to_variant())]);
    assert_eq!(bus.asked(), ["filter []", "StartDiscovery"]);
  });
}

#[test]
fn a_scan_that_bluez_refuses_says_why_and_is_not_tried_again() {
  world(|bus| {
    bus.op("open", "");
    bus.refuses("StartDiscovery", "org.bluez.Error.Failed", "No discovery started");
    assert_eq!(last(bus.op("scan", r#""services":[]"#)), "INTERNAL: BlueZ does not look for devices: No discovery started");
    assert_eq!(bus.asked(), ["filter []", "StartDiscovery"]);
  });
}

/// BlueZ 5.72 answers only the last of two programs that start at once, and looks for both.
#[test]
fn a_start_without_an_answer_does_not_end_all_scans() {
  world(|bus| {
    bus.op("open", "");
    bus.holds("StartDiscovery");
    assert_eq!(bus.op("scan", &format!(r#""services":["{}"]"#, long("180d"))), Vec::<String>::new());
    assert_eq!(bus.waits(), ["2 null"]);
    assert_eq!(bus.op("scan", r#""services":[]"#), ["3 null"]);
    bus.op("still", "");
    assert_eq!(bus.asked(), ["filter [180d]", "StartDiscovery", "filter []", "StopDiscovery"]);
  });
}

#[test]
fn a_scan_that_another_adapter_refuses_is_told() {
  world(|bus| {
    bus.op("open", "");
    bus.op("scan", r#""services":[]"#);
    bus.know(&[("/org/bluez/hci1".into(), adapter(true))]);
    bus.refuses("StartDiscovery", "org.bluez.Error.Failed", "No discovery started");
    bus.set(HCI0, ADAPTER, &[("Powered", false.to_variant())]);
    assert_eq!(bus.said(), [r#"{"event":"scanError","code":"INTERNAL","message":"BlueZ does not look for devices: No discovery started"}"#]);
  });
}

#[test]
fn a_connection_from_its_services_to_its_values() {
  world(|bus| {
    bus.op("open", "");
    assert_eq!(bus.strap("knows", "", ""), ["2 true"]);
    assert_eq!(bus.strap("connect", "", ""), ["3 null"]);
    assert_eq!(bus.strap("discover", "", ""), Vec::<String>::new());
    bus.know(&services());
    bus.set(STRAP, DEVICE, &[("Connected", true.to_variant()), ("ServicesResolved", true.to_variant())]);
    let offer = format!(
      r#"4 {{"name":"Strap","services":[{{"uuid":"{}","characteristics":[{{"uuid":"{}","properties":["notify"]}},{{"uuid":"{}","properties":["read","write","writeWithoutResponse"]}}]}}]}}"#,
      long("180d"),
      long("2a37"),
      long("2a39")
    );
    assert_eq!(bus.said(), [offer]);
    assert_eq!(bus.strap("read", "2a39", ""), [r#"5 {"value":"Vw=="}"#]);
    assert_eq!(bus.strap("room", "", r#","response":false"#), ["6 182"]);
    assert_eq!(bus.strap("room", "", r#","response":true"#), ["7 512"]);
    assert_eq!(bus.strap("write", "2a39", r#","value":"AQ==","response":true"#), ["8 null"]);
    assert_eq!(bus.strap("write", "2a39", r#","value":"","response":false"#), ["9 null"]);
    bus.sends(MEASUREMENT, &[0, 70]);
    assert_eq!(bus.strap("notify", "2a37", r#","on":true"#), ["10 null"]);
    bus.sends(MEASUREMENT, &[0, 72]);
    let value = format!(r#"{{"event":"value","id":"{ID}","service":"{}","characteristic":"{}","value":"AEg="}}"#, long("180d"), long("2a37"));
    assert_eq!(bus.said(), [value]);
    assert_eq!(bus.strap("notify", "2a37", r#","on":true"#), ["11 null"]);
    assert_eq!(bus.strap("notify", "2a37", r#","on":false"#), ["12 null"]);
    bus.sends(MEASUREMENT, &[0, 73]);
    assert_eq!(bus.said(), Vec::<String>::new());
    assert_eq!(bus.asked(), ["Connect", "ReadValue char000e", "write char000e [1] request", "write char000e [] command", "StartNotify char000b", "StopNotify char000b"]);
    assert_eq!(last(bus.strap("read", "2a19", "")), format!("NOT_FOUND: the device has no {} in {}", long("2a19"), long("180d")));
  });
}

#[test]
fn a_device_bluez_does_not_know_is_looked_for() {
  with_bus(false, true, |bus| {
    bus.op("open", "");
    assert_eq!(last(bus.op("connect", r#""id":"strap""#)), NOBODY);
    assert_eq!(bus.strap("connect", "", ""), Vec::<String>::new());
    assert_eq!(bus.asked(), ["filter []", "StartDiscovery"]);
    bus.know(&strap());
    assert_eq!(bus.said(), ["3 null"]);
    assert_eq!(bus.asked(), ["Connect", "StopDiscovery"]);
  });
}

#[test]
fn a_device_that_does_not_come_is_given_up() {
  with_bus(false, true, |bus| {
    bus.op("open", "");
    bus.strap("connect", "", "");
    assert_eq!(bus.waits(), [format!("2 {OUT_OF_REACH}")]);
    assert_eq!(bus.asked(), ["filter []", "StartDiscovery", "StopDiscovery"]);
  });
}

#[test]
fn a_lost_device_is_told_before_the_calls_it_leaves() {
  world(|bus| {
    bus.connected();
    bus.holds("ReadValue");
    assert_eq!(bus.strap("read", "2a39", ""), Vec::<String>::new());
    assert_eq!(bus.strap("write", "2a39", r#","value":"AQ==","response":true"#), Vec::<String>::new());
    bus.set(STRAP, DEVICE, &[("Connected", false.to_variant()), ("ServicesResolved", false.to_variant())]);
    let lost = format!(r#"{{"event":"lost","id":"{ID}","code":"NOT_FOUND","message":"the connection was lost"}}"#);
    assert_eq!(bus.said(), [lost, format!("4 {LOST}"), format!("5 {LOST}")]);
    bus.lets_go();
    assert_eq!(bus.said(), Vec::<String>::new());
    assert_eq!(last(bus.strap("read", "2a39", "")), LOST);
    assert_eq!(bus.asked(), ["ReadValue char000e"]);
  });
}

#[test]
fn a_device_that_bluez_drops_is_lost() {
  world(|bus| {
    bus.connected();
    bus.drop_object(STRAP);
    assert_eq!(bus.said(), [format!(r#"{{"event":"lost","id":"{ID}","code":"NOT_FOUND","message":"the connection was lost"}}"#)]);
  });
}

/// The person removes the device in the settings: BlueZ frees its Connect without an answer.
#[test]
fn a_device_that_bluez_forgets_while_it_connects_is_out_of_reach() {
  world(|bus| {
    bus.op("open", "");
    bus.holds("Connect");
    bus.strap("connect", "", "");
    bus.drop_object(STRAP);
    assert_eq!(bus.said(), [format!("2 {OUT_OF_REACH}")]);
    assert_eq!(bus.asked(), ["Connect"]);
  });
}

#[test]
fn a_device_that_bluez_forgets_as_its_connection_ends_is_looked_for() {
  world(|bus| {
    bus.connected();
    bus.holds("Disconnect");
    bus.strap("cancel", "", "");
    bus.strap("connect", "", "");
    bus.drop_object(STRAP);
    assert_eq!(bus.asked(), ["Disconnect", "filter []", "StartDiscovery"]);
  });
}

#[test]
fn a_new_connection_waits_for_the_end_of_the_last() {
  world(|bus| {
    bus.connected();
    bus.holds("Disconnect");
    assert_eq!(bus.strap("cancel", "", ""), ["4 null"]);
    assert_eq!(bus.strap("connect", "", ""), Vec::<String>::new());
    assert_eq!(bus.asked(), ["Disconnect"]);
    bus.lets_go();
    assert_eq!(bus.said(), ["5 null"]);
    assert_eq!(bus.asked(), ["Connect"]);
    // BlueZ says the end of the last one late.
    bus.strap("cancel", "", "");
    bus.holds("Connect");
    bus.strap("connect", "", "");
    bus.set(STRAP, DEVICE, &[("Connected", false.to_variant())]);
    bus.lets_go();
    assert_eq!(bus.said(), ["7 null"]);
  });
}

#[test]
fn a_connection_of_somebody_else_is_left_alone() {
  world(|bus| {
    bus.set(STRAP, DEVICE, &[("Connected", true.to_variant())]);
    bus.connected();
    bus.strap("notify", "2a37", r#","on":true"#);
    bus.asked();
    bus.strap("cancel", "", "");
    assert_eq!(bus.asked(), ["StopNotify char000b"]);
  });
}

#[test]
fn a_connection_that_fails_or_is_given_up() {
  world(|bus| {
    bus.op("open", "");
    bus.refuses("Connect", "org.bluez.Error.Failed", "le-connection-abort-by-local");
    assert_eq!(last(bus.strap("connect", "", "")), "NOT_FOUND: le-connection-abort-by-local");
    bus.holds("Connect");
    bus.strap("connect", "", "");
    assert_eq!(bus.strap("cancel", "", ""), [format!("3 {LOST}"), "4 null".into()]);
    assert_eq!(bus.asked(), ["Connect", "Connect", "Disconnect"]);
    bus.lets_go();
    assert_eq!(bus.said(), Vec::<String>::new());
  });
}

#[test]
fn a_refusal_keeps_its_kind() {
  world(|bus| {
    bus.connected();
    let refusals = [
      ("org.bluez.Error.NotPermitted", "Not paired", "PERMISSION_DENIED"),
      ("org.bluez.Error.NotAuthorized", "Operation Not Authorized", "PERMISSION_DENIED"),
      ("org.bluez.Error.NotPermitted", "Read not permitted", "INTERNAL"),
      ("org.bluez.Error.Failed", "Operation failed with ATT error: 0x80", "INTERNAL"),
      ("org.bluez.Error.Failed", "Not connected", "NOT_FOUND"),
    ];
    for (name, text, code) in refusals {
      bus.refuses("ReadValue", name, text);
      assert_eq!(last(bus.strap("read", "2a39", "")), format!("{code}: {text}"));
    }
    bus.refuses("StartNotify", "org.bluez.Error.NotPermitted", "Not paired");
    assert_eq!(last(bus.strap("notify", "2a37", r#","on":true"#)), "PERMISSION_DENIED: Not paired");
    bus.sends(MEASUREMENT, &[0, 72]);
    assert_eq!(bus.said(), Vec::<String>::new());
  });
}

#[test]
fn one_request_at_a_time() {
  world(|bus| {
    bus.connected();
    bus.holds("ReadValue");
    bus.strap("read", "2a39", "");
    bus.strap("read", "2a39", "");
    assert_eq!(bus.asked(), ["ReadValue char000e"]);
    bus.lets_go();
    assert_eq!(bus.said(), [r#"4 {"value":"Vw=="}"#, r#"5 {"value":"Vw=="}"#]);
    assert_eq!(bus.asked(), ["ReadValue char000e"]);
  });
}

#[test]
fn other_services_are_told_once_and_end_what_waits() {
  world(|bus| {
    bus.connected();
    bus.strap("notify", "2a37", r#","on":true"#);
    bus.holds("ReadValue");
    bus.strap("read", "2a39", "");
    bus.drop_object(MEASUREMENT);
    bus.know(&[characteristic(MEASUREMENT.replace("char000b", "char0011").as_str(), "2a37", &["notify"])]);
    assert_eq!(bus.waits(), [format!(r#"{{"event":"changed","id":"{ID}"}}"#)]);
    let said = bus.strap("discover", "", "");
    assert_eq!(said[0], format!("5 {LOST}"));
    bus.asked();
    assert_eq!(last(bus.strap("notify", "2a37", r#","on":true"#)), "null");
    assert_eq!(bus.asked(), ["StartNotify char0011"]);
  });
}

#[test]
fn a_subscription_that_other_services_cut_off_is_asked_for_again() {
  world(|bus| {
    bus.connected();
    bus.holds("ReadValue");
    bus.strap("read", "2a39", "");
    bus.strap("notify", "2a37", r#","on":true"#);
    bus.drop_object(POINT);
    assert_eq!(bus.waits(), [format!(r#"{{"event":"changed","id":"{ID}"}}"#)]);
    assert_eq!(bus.strap("discover", "", "")[..2], [format!("4 {LOST}"), format!("5 {LOST}")]);
    bus.asked();
    assert_eq!(bus.strap("notify", "2a37", r#","on":true"#), ["7 null"]);
    assert_eq!(bus.asked(), ["StartNotify char000b"]);
  });
}

#[test]
fn a_subscription_outlives_the_failure_of_the_one_before() {
  world(|bus| {
    bus.connected();
    bus.holds("StartNotify");
    for on in ["true", "false", "true"] {
      bus.strap("notify", "2a37", &format!(r#","on":{on}"#));
    }
    bus.refuses_the_held("org.bluez.Error.Failed", "Operation failed with ATT error: 0x0e");
    assert_eq!(bus.said(), ["4 INTERNAL: Operation failed with ATT error: 0x0e", "5 null", "6 null"]);
    bus.sends(MEASUREMENT, &[0, 72]);
    assert_eq!(bus.said().len(), 1);
  });
}

#[test]
fn a_device_that_keeps_its_services_to_itself() {
  world(|bus| {
    bus.op("open", "");
    bus.strap("connect", "", "");
    bus.strap("discover", "", "");
    assert_eq!(last(bus.waits()), "NOT_FOUND: the device did not tell its services");
  });
}

#[test]
fn a_device_is_paired_once_and_a_refusal_is_one() {
  world(|bus| {
    bus.connected();
    bus.refuses("Pair", "org.bluez.Error.AuthenticationRejected", "Authentication Rejected");
    assert_eq!(last(bus.strap("pair", "", "")), NOT_PAIRED);
    bus.refuses("Pair", "org.bluez.Error.ConnectionAttemptFailed", "Page Timeout");
    assert_eq!(last(bus.strap("pair", "", "")), "NOT_FOUND: Page Timeout");
    bus.refuses("Pair", "org.bluez.Error.AlreadyExists", "Already Exists");
    assert_eq!(last(bus.strap("pair", "", "")), "null");
    bus.holds("Pair");
    bus.strap("pair", "", "");
    bus.set(STRAP, DEVICE, &[("Paired", true.to_variant())]);
    assert_eq!(last(bus.said()), "null");
    bus.lets_go();
    assert_eq!(bus.said(), Vec::<String>::new());
    assert_eq!(bus.asked(), ["Pair", "Pair", "Pair", "Pair"]);
    assert_eq!(last(bus.strap("pair", "", "")), "null");
    assert_eq!(bus.asked(), Vec::<String>::new());
  });
}

#[test]
fn a_bluez_that_ends_takes_its_connections_along() {
  world(|bus| {
    bus.connected();
    bus.holds("ReadValue");
    bus.strap("read", "2a39", "");
    gio::bus_unown_name(bus.owner.take().unwrap());
    bus.rest();
    assert_eq!(bus.said(), [r#"{"event":"state","authorization":3,"state":2}"#.to_string(), format!("4 {LOST}")]);
    bus.start();
    assert_eq!(bus.said(), [r#"{"event":"state","authorization":3,"state":5}"#]);
    assert_eq!(last(bus.strap("read", "2a39", "")), LOST);
  });
}

#[test]
fn the_app_ends_its_connections_when_it_quits() {
  world(|bus| {
    bus.connected();
    quit();
    bus.rest();
    assert_eq!(bus.asked(), ["Disconnect"]);
  });
}
