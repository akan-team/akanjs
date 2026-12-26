//! Core Bluetooth played by objects of this file. Nothing here makes a CBCentralManager: that asks the person.

use std::cell::{Cell, RefCell};

use objc2::{
  runtime::{AnyProtocol, Sel},
  sel, ClassType, DefinedClass, Message,
};

use super::*;

thread_local! {
  static SAID: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
  static AUTHORIZATION: Cell<isize> = const { Cell::new(3) };
  static USAGE_TEXT: Cell<bool> = const { Cell::new(true) };
  static CENTRAL: RefCell<Option<Retained<ScriptedCentral>>> = const { RefCell::new(None) };
}

pub(super) mod system {
  use super::*;

  pub fn authorization() -> Result<isize, String> {
    Ok(AUTHORIZATION.get())
  }

  pub fn central(_delegate: &Delegate) -> Result<Object, String> {
    let central = ScriptedCentral::alloc().set_ivars(CentralScript { state: Cell::new(ON), ..Default::default() });
    let central: Retained<ScriptedCentral> = unsafe { msg_send![super(central), init] };
    CENTRAL.set(Some(central.clone()));
    Ok(central.into_super().into_super().into())
  }

  pub fn has_usage_text(_key: &str) -> bool {
    USAGE_TEXT.get()
  }

  pub fn push_event(json: &str) {
    json::parse(json).unwrap_or_else(|_| panic!("not JSON: {json}"));
    SAID.with_borrow_mut(|said| said.push(json.replace(r#""type":"bluetooth","#, "")));
  }

  pub fn reply(id: u64, result: Result<String, String>) {
    if let Ok(json) = &result {
      json::parse(json).unwrap_or_else(|_| panic!("not JSON: {json}"));
    }
    SAID.with_borrow_mut(|said| said.push(format!("{id} {}", result.unwrap_or_else(|message| message))));
  }
}

#[derive(Default)]
struct CentralScript {
  state: Cell<isize>,
  known: RefCell<Vec<Object>>,
  asked: RefCell<Vec<String>>,
}

define_class!(
  // SAFETY: NSObject has no subclassing requirements; ScriptedCentral has no Drop.
  #[unsafe(super(NSObject))]
  #[name = "AkanNativeScriptedCentral"]
  #[ivars = CentralScript]
  struct ScriptedCentral;

  impl ScriptedCentral {
    #[unsafe(method(state))]
    fn state(&self) -> isize {
      self.ivars().state.get()
    }

    #[unsafe(method_id(retrievePeripheralsWithIdentifiers:))]
    fn retrieve(&self, ids: &AnyObject) -> Object {
      let ids: Vec<String> = list(Some(retained(ids))).iter().map(|id| text(unsafe { msg_send![&**id, UUIDString] })).collect();
      array(&self.ivars().known.borrow().iter().filter(|known| ids.contains(&id_of(known))).cloned().collect::<Vec<_>>()).unwrap()
    }

    #[unsafe(method(scanForPeripheralsWithServices:options:))]
    fn scan(&self, services: Option<&AnyObject>, options: &AnyObject) {
      let all: Option<Object> = unsafe { msg_send![options, objectForKey: &*NSString::from_str(ALLOW_DUPLICATES)] };
      let services: Vec<String> = list(services.map(retained)).iter().map(|uuid| full(uuid)[4..8].to_string()).collect();
      self.log(format!("scan [{}] {}", services.join(","), all.is_some()));
    }

    #[unsafe(method(stopScan))]
    fn stop(&self) {
      self.log("still".into());
    }

    #[unsafe(method(connectPeripheral:options:))]
    fn connect(&self, _peripheral: &AnyObject, _options: Option<&AnyObject>) {
      self.log("connect".into());
    }

    #[unsafe(method(cancelPeripheralConnection:))]
    fn cancel(&self, _peripheral: &AnyObject) {
      self.log("cancel".into());
    }
  }
);

impl ScriptedCentral {
  fn log(&self, asked: String) {
    self.ivars().asked.borrow_mut().push(asked);
  }
}

#[derive(Default)]
struct PeripheralScript {
  id: Option<Object>,
  services: RefCell<Vec<Object>>,
  room: Cell<usize>,
  asked: RefCell<Vec<String>>,
}

define_class!(
  // SAFETY: NSObject has no subclassing requirements; ScriptedPeripheral has no Drop.
  #[unsafe(super(NSObject))]
  #[name = "AkanNativeScriptedPeripheral"]
  #[ivars = PeripheralScript]
  struct ScriptedPeripheral;

  impl ScriptedPeripheral {
    #[unsafe(method_id(identifier))]
    fn identifier(&self) -> Object {
      self.ivars().id.clone().unwrap()
    }

    #[unsafe(method_id(name))]
    fn name(&self) -> Option<Retained<NSString>> {
      Some(NSString::from_str("Strap"))
    }

    #[unsafe(method_id(services))]
    fn services(&self) -> Option<Object> {
      array(&self.ivars().services.borrow()).ok()
    }

    #[unsafe(method(setDelegate:))]
    fn set_delegate(&self, delegate: Option<&AnyObject>) {
      self.log(if delegate.is_some() { "hears" } else { "deaf" });
    }

    #[unsafe(method(discoverServices:))]
    fn discover(&self, _only: Option<&AnyObject>) {
      self.log("services");
    }

    #[unsafe(method(discoverCharacteristics:forService:))]
    fn discover_in(&self, _only: Option<&AnyObject>, service: &AnyObject) {
      self.log(&format!("characteristics {}", &uuid_of(service)[4..8]));
    }

    #[unsafe(method(readValueForCharacteristic:))]
    fn read(&self, of: &AnyObject) {
      self.log(&format!("read {}", &uuid_of(of)[4..8]));
    }

    #[unsafe(method(writeValue:forCharacteristic:type:))]
    fn write(&self, value: &AnyObject, _of: &AnyObject, kind: isize) {
      let length: usize = unsafe { msg_send![value, length] };
      if kind == WITHOUT_RESPONSE {
        self.ivars().room.set(self.ivars().room.get() - 1);
      }
      self.log(&format!("write {length} {kind}"));
    }

    #[unsafe(method(setNotifyValue:forCharacteristic:))]
    fn notify(&self, on: Bool, of: &AnyObject) {
      self.log(&format!("notify {} {}", &uuid_of(of)[4..8], on.as_bool()));
    }

    #[unsafe(method(canSendWriteWithoutResponse))]
    fn has_room(&self) -> Bool {
      Bool::new(self.ivars().room.get() > 0)
    }

    #[unsafe(method(maximumWriteValueLengthForType:))]
    fn longest(&self, kind: isize) -> usize {
      if kind == WITH_RESPONSE { 512 } else { 182 }
    }
  }
);

impl ScriptedPeripheral {
  fn log(&self, asked: &str) {
    self.ivars().asked.borrow_mut().push(asked.into());
  }
}

struct AttributeScript {
  uuid: Object,
  characteristics: Vec<Object>,
  properties: usize,
  service: RefCell<Option<Object>>,
  notifying: Cell<bool>,
  value: RefCell<Option<Object>>,
}

define_class!(
  // SAFETY: NSObject has no subclassing requirements; ScriptedAttribute has no Drop.
  #[unsafe(super(NSObject))]
  #[name = "AkanNativeScriptedAttribute"]
  #[ivars = AttributeScript]
  struct ScriptedAttribute;

  /// A service or a characteristic.
  impl ScriptedAttribute {
    #[unsafe(method_id(UUID))]
    fn uuid(&self) -> Object {
      self.ivars().uuid.clone()
    }

    #[unsafe(method_id(characteristics))]
    fn characteristics(&self) -> Option<Object> {
      array(&self.ivars().characteristics).ok()
    }

    #[unsafe(method_id(service))]
    fn service(&self) -> Option<Object> {
      self.ivars().service.borrow().clone()
    }

    #[unsafe(method(properties))]
    fn properties(&self) -> usize {
      self.ivars().properties
    }

    #[unsafe(method(isNotifying))]
    fn is_notifying(&self) -> Bool {
      Bool::new(self.ivars().notifying.get())
    }

    #[unsafe(method_id(value))]
    fn value(&self) -> Option<Object> {
      self.ivars().value.borrow().clone()
    }
  }
);

const STRAP: &str = "3F2504E0-4F89-41D3-9A0C-0305E82C3301";
const RATE: &str = "0000180d-0000-1000-8000-00805f9b34fb";
const MEASUREMENT: &str = "00002a37-0000-1000-8000-00805f9b34fb";
const CONTROL: &str = "00002a39-0000-1000-8000-00805f9b34fb";

fn text(value: Retained<NSString>) -> String {
  value.to_string()
}

fn uuid(short: &str) -> Object {
  unsafe { msg_send![class(c"CBUUID", FRAMEWORK).unwrap(), UUIDWithString: &*NSString::from_str(short)] }
}

fn attribute(short: &str, properties: usize, characteristics: Vec<Object>) -> Retained<ScriptedAttribute> {
  let script = AttributeScript {
    uuid: uuid(short),
    characteristics,
    properties,
    service: RefCell::new(None),
    notifying: Cell::new(false),
    value: RefCell::new(None),
  };
  unsafe { msg_send![super(ScriptedAttribute::alloc().set_ivars(script)), init] }
}

fn plain<T: Message + ClassType<Super = NSObject> + 'static>(object: &Retained<T>) -> Object {
  object.clone().into_super().into_super().into()
}

fn error(domain: &str, code: isize) -> Object {
  let none: Option<&AnyObject> = None;
  unsafe { msg_send![AnyClass::get(c"NSError").unwrap(), errorWithDomain: &*NSString::from_str(domain), code: code, userInfo: none] }
}

/// A strap with a heart rate that it sends and a control point that it is written to.
struct World {
  delegate: Retained<Delegate>,
  central: Retained<ScriptedCentral>,
  strap: Retained<ScriptedPeripheral>,
  rate: Retained<ScriptedAttribute>,
  control: Retained<ScriptedAttribute>,
}

impl World {
  fn new() -> Self {
    open().unwrap();
    let central = CENTRAL.with_borrow(|central| central.clone().unwrap());
    let delegate = with_radio(|radio| radio.delegate.clone()).unwrap();
    let id: objc2::rc::Allocated<AnyObject> = unsafe { msg_send![AnyClass::get(c"NSUUID").unwrap(), alloc] };
    let id: Option<Object> = unsafe { msg_send![id, initWithUUIDString: &*NSString::from_str(STRAP)] };
    let (rate, control) = (attribute("2A37", 0x10, Vec::new()), attribute("2A39", 0x0c, Vec::new()));
    let service = plain(&attribute("180D", 0, vec![plain(&rate), plain(&control)]));
    for of in [&rate, &control] {
      of.ivars().service.replace(Some(service.clone()));
    }
    let script = PeripheralScript { id, services: RefCell::new(vec![service]), ..Default::default() };
    let strap: Retained<ScriptedPeripheral> = unsafe { msg_send![super(ScriptedPeripheral::alloc().set_ivars(script)), init] };
    central.ivars().known.borrow_mut().push(plain(&strap));
    Self { delegate, central, strap, rate, control }
  }

  fn connected() -> Self {
    let world = Self::new();
    assert_eq!(op(1, "connect", ""), Vec::<String>::new());
    world.tell(Tell::Connected);
    op(2, "discover", "");
    world.tell(Tell::Services);
    world.tell(Tell::Characteristics);
    said();
    world.asked();
    world
  }

  fn tell(&self, tell: Tell) -> Vec<String> {
    let (delegate, central, strap): (&AnyObject, &AnyObject, &AnyObject) = (&self.delegate, &self.central, &self.strap);
    let (rate, control): (&AnyObject, &AnyObject) = (&self.rate, &self.control);
    let fine: Option<&AnyObject> = None;
    let _: () = unsafe {
      match tell {
        Tell::State(state) => {
          self.central.ivars().state.set(state);
          msg_send![delegate, centralManagerDidUpdateState: central]
        }
        Tell::Found(says, rssi) => {
          let rssi: Object = msg_send![AnyClass::get(c"NSNumber").unwrap(), numberWithInteger: rssi];
          msg_send![delegate, centralManager: central, didDiscoverPeripheral: strap, advertisementData: &*says, RSSI: &*rssi]
        }
        Tell::Connected => msg_send![delegate, centralManager: central, didConnectPeripheral: strap],
        Tell::Refused => msg_send![delegate, centralManager: central, didFailToConnectPeripheral: strap, error: fine],
        Tell::Lost(error) => msg_send![delegate, centralManager: central, didDisconnectPeripheral: strap, error: error.as_deref()],
        Tell::Services => msg_send![delegate, peripheral: strap, didDiscoverServices: fine],
        Tell::Characteristics => {
          let service = self.strap.ivars().services.borrow()[0].clone();
          msg_send![delegate, peripheral: strap, didDiscoverCharacteristicsForService: &*service, error: fine]
        }
        Tell::Changed => msg_send![delegate, peripheral: strap, didModifyServices: &*array(&[]).unwrap()],
        Tell::Value(bytes) => {
          let data: Object = msg_send![AnyClass::get(c"NSData").unwrap(), dataWithBytes: bytes.as_ptr().cast::<std::ffi::c_void>(), length: bytes.len()];
          self.rate.ivars().value.replace(Some(data));
          msg_send![delegate, peripheral: strap, didUpdateValueForCharacteristic: rate, error: fine]
        }
        Tell::Unread(error) => msg_send![delegate, peripheral: strap, didUpdateValueForCharacteristic: rate, error: &*error],
        Tell::Notifies(on) => {
          self.rate.ivars().notifying.set(on);
          msg_send![delegate, peripheral: strap, didUpdateNotificationStateForCharacteristic: rate, error: fine]
        }
        Tell::Written(error) => msg_send![delegate, peripheral: strap, didWriteValueForCharacteristic: control, error: error.as_deref()],
        Tell::Room(writes) => {
          self.strap.ivars().room.set(writes);
          msg_send![delegate, peripheralIsReadyToSendWriteWithoutResponse: strap]
        }
      }
    };
    said()
  }

  /// What Core Bluetooth was asked since the last time, the central first.
  fn asked(&self) -> Vec<String> {
    [self.central.ivars().asked.take(), self.strap.ivars().asked.take()].concat()
  }
}

enum Tell {
  State(isize),
  Found(Object, isize),
  Connected,
  Refused,
  Lost(Option<Object>),
  Services,
  Characteristics,
  Changed,
  Value(&'static [u8]),
  Unread(Object),
  Notifies(bool),
  Written(Option<Object>),
  Room(usize),
}

fn said() -> Vec<String> {
  SAID.take()
}

/// Calls an op for the strap; `more` holds further fields as JSON.
fn op(id: u64, name: &str, more: &str) -> Vec<String> {
  assert!(shell_op(id, &format!(r#"{{"id":"{STRAP}"{more},"op":"bluetooth.{name}"}}"#)));
  said()
}

fn at(characteristic: &str, more: &str) -> String {
  format!(r#","service":"{RATE}","characteristic":"{characteristic}"{more}"#)
}

fn advertisement(name: Option<&str>, services: &[&str]) -> Object {
  let says: Object = unsafe { msg_send![AnyClass::get(c"NSMutableDictionary").unwrap(), new] };
  if let Some(name) = name {
    let _: () = unsafe { msg_send![&*says, setObject: &*NSString::from_str(name), forKey: &*NSString::from_str(LOCAL_NAME)] };
  }
  if !services.is_empty() {
    let list = array(&services.iter().map(|short| uuid(short)).collect::<Vec<_>>()).unwrap();
    let _: () = unsafe { msg_send![&*says, setObject: &*list, forKey: &*NSString::from_str(SERVICE_UUIDS)] };
  }
  says
}

#[test]
fn the_state_asks_nobody_and_opening_needs_the_usage_text() {
  AUTHORIZATION.set(0);
  USAGE_TEXT.set(false);
  assert_eq!(op(1, "state", ""), [r#"1 {"authorization":0,"state":null}"#]);
  assert_eq!(op(2, "open", ""), ["2 INTERNAL: Info.plist has no NSBluetoothAlwaysUsageDescription"]);
  assert_eq!(op(3, "scan", r#","services":[]"#), ["3 NOT_FOUND: Bluetooth is off"]);
  assert_eq!(op(4, "still", ""), ["4 null"]);
  assert!(CENTRAL.with_borrow(Option::is_none), "a central asks the person as soon as it is made");
  USAGE_TEXT.set(true);
  assert_eq!(op(5, "open", ""), [r#"5 {"authorization":0,"state":5}"#]);
  assert!(CENTRAL.with_borrow(Option::is_some));
}

#[test]
fn news_of_the_state_carries_the_permission() {
  let world = World::new();
  AUTHORIZATION.set(2);
  assert_eq!(world.tell(Tell::State(3)), [r#"{"event":"state","authorization":2,"state":3}"#]);
}

#[test]
fn a_scan_hears_every_advertisement_and_tells_what_it_says() {
  let world = World::new();
  op(1, "scan", &format!(r#","services":["{RATE}"]"#));
  op(2, "scan", r#","services":[]"#);
  op(3, "still", "");
  assert_eq!(world.asked(), ["scan [180d] true", "scan [] true", "still"]);
  assert_eq!(
    world.tell(Tell::Found(advertisement(Some("Left"), &["180D", "6E400001-B5A3-F393-E0A9-E50E24DCCA9E"]), -60)),
    [format!(r#"{{"event":"found","id":"{STRAP}","name":"Left","rssi":-60,"services":["{RATE}","6e400001-b5a3-f393-e0a9-e50e24dcca9e"]}}"#)]
  );
  assert_eq!(
    world.tell(Tell::Found(advertisement(None, &[]), 127)),
    [format!(r#"{{"event":"found","id":"{STRAP}","name":"Strap","rssi":null,"services":[]}}"#)],
    "127 is no strength, and the name is the one the system kept"
  );
}

#[test]
fn a_device_is_found_among_those_heard_and_those_the_system_knows() {
  let world = World::new();
  assert_eq!(op(1, "knows", ""), ["1 true"]);
  world.central.ivars().known.borrow_mut().clear();
  assert_eq!(op(2, "knows", ""), ["2 false"]);
  world.tell(Tell::Found(advertisement(None, &[]), -60));
  assert_eq!(op(3, "knows", ""), ["3 true"]);
  op(4, "forget", "");
  assert_eq!(op(5, "knows", ""), ["5 false"]);
  assert_eq!(op(6, "connect", ""), ["6 NOT_FOUND: no device with this id was found on this computer"]);
}

#[test]
fn a_connection_from_the_first_call_to_the_last() {
  let world = World::new();
  assert_eq!(op(1, "connect", ""), Vec::<String>::new());
  assert_eq!(world.asked(), ["connect", "hears"]);
  assert_eq!(op(2, "discover", ""), ["2 NOT_FOUND: the connection was lost"], "not connected yet");
  assert_eq!(world.tell(Tell::Connected), ["1 null"]);
  assert_eq!(op(3, "discover", ""), Vec::<String>::new());
  assert_eq!(world.tell(Tell::Services), Vec::<String>::new());
  assert_eq!(world.asked(), ["services", "characteristics 180d"]);
  assert_eq!(
    world.tell(Tell::Characteristics),
    [format!(
      r#"3 {{"name":"Strap","services":[{{"uuid":"{RATE}","characteristics":[{{"uuid":"{MEASUREMENT}","properties":["notify"]}},{{"uuid":"{CONTROL}","properties":["write","writeWithoutResponse"]}}]}}]}}"#
    )]
  );
  assert_eq!(op(4, "cancel", ""), ["4 null"]);
  assert_eq!(world.asked(), ["cancel", "deaf"]);
  assert_eq!(world.tell(Tell::Lost(None)), Vec::<String>::new(), "nobody waits for this end");
  op(5, "cancel", "");
  assert_eq!(world.asked(), Vec::<String>::new());
}

#[test]
fn a_new_connection_survives_the_end_of_the_one_before() {
  let world = World::connected();
  op(3, "connect", "");
  assert_eq!(world.asked(), ["cancel", "connect", "deaf", "hears"]);
  assert_eq!(world.tell(Tell::Lost(None)), Vec::<String>::new());
  assert_eq!(world.asked(), ["connect"], "the end may take the new request along, so it is asked again");
  assert_eq!(world.tell(Tell::Connected), ["3 null"]);
  assert_eq!(world.tell(Tell::Connected), Vec::<String>::new());
}

#[test]
fn a_refused_connection_leaves_nothing_to_cancel() {
  let world = World::new();
  op(1, "connect", "");
  assert_eq!(world.tell(Tell::Refused), ["1 NOT_FOUND: the device refused the connection"]);
  world.asked();
  op(2, "cancel", "");
  assert_eq!(world.asked(), ["deaf"]);
}

#[test]
fn a_lost_connection_is_told_before_the_calls_it_ends() {
  let world = World::connected();
  op(3, "read", &at(MEASUREMENT, ""));
  op(4, "write", &at(CONTROL, r#","value":"AQ==","response":true"#));
  op(5, "write", &at(CONTROL, r#","value":"AQ==","response":false"#));
  op(6, "notify", &at(MEASUREMENT, r#","on":true"#));
  let lost = world.tell(Tell::Lost(Some(error("CBErrorDomain", 6))));
  assert!(lost[0].starts_with(&format!(r#"{{"event":"lost","id":"{STRAP}","code":"NOT_FOUND""#)), "{lost:?}");
  let mut ended = lost[1..].to_vec();
  ended.sort();
  assert_eq!(ended, ["3", "4", "5", "6"].map(|id| format!("{id} NOT_FOUND: the connection was lost")));
  assert_eq!(op(7, "read", &at(MEASUREMENT, "")), ["7 NOT_FOUND: the connection was lost"]);
}

#[test]
fn a_read_and_the_values_the_device_sends() {
  let world = World::connected();
  op(3, "read", &at(MEASUREMENT, ""));
  assert_eq!(world.tell(Tell::Value(&[61])), [r#"3 {"value":"PQ=="}"#]);
  assert_eq!(world.tell(Tell::Value(&[62])), Vec::<String>::new(), "neither asked for nor subscribed to");
  world.tell(Tell::Notifies(true));
  let value = format!(r#"{{"event":"value","id":"{STRAP}","service":"{RATE}","characteristic":"{MEASUREMENT}","value":"Pw=="}}"#);
  assert_eq!(world.tell(Tell::Value(&[63])), std::slice::from_ref(&value));
  op(4, "read", &at(MEASUREMENT, ""));
  assert_eq!(world.tell(Tell::Value(&[63])), [r#"4 {"value":"Pw=="}"#.to_string(), value]);
}

#[test]
fn an_error_of_the_device_keeps_its_kind() {
  let world = World::connected();
  for (code, wanted) in [(5, "PERMISSION_DENIED"), (15, "PERMISSION_DENIED"), (2, "INTERNAL")] {
    op(3, "read", &at(MEASUREMENT, ""));
    let refused = world.tell(Tell::Unread(error(ATT_ERRORS, code)));
    assert!(refused[0].starts_with(&format!("3 {wanted}: ")), "{refused:?}");
  }
  op(4, "write", &at(CONTROL, r#","value":"AQ==","response":true"#));
  assert!(world.tell(Tell::Written(Some(error("CBErrorDomain", 7))))[0].starts_with("4 NOT_FOUND: "));
}

#[test]
fn a_write_waits_for_the_answer_or_for_room() {
  let world = World::connected();
  assert_eq!([op(3, "room", r#","response":true"#), op(4, "room", r#","response":false"#)], [["3 512"], ["4 182"]]);
  assert_eq!(op(5, "write", &at(CONTROL, r#","value":"AQID","response":true"#)), Vec::<String>::new());
  assert_eq!(world.tell(Tell::Written(None)), ["5 null"]);
  for id in [6, 7, 8] {
    assert_eq!(op(id, "write", &at(CONTROL, r#","value":"","response":false"#)), Vec::<String>::new());
  }
  assert_eq!(world.asked(), ["write 3 0"]);
  assert_eq!(world.tell(Tell::Room(2)), ["6 null", "7 null"]);
  assert_eq!(world.tell(Tell::Room(1)), ["8 null"]);
  assert_eq!(world.asked(), ["write 0 1"; 3]);
  assert_eq!(op(9, "write", &at(CONTROL, r#","value":"%","response":true"#)), ["9 INVALID_ARGS: value is not valid base64"]);
  assert_eq!(op(10, "read", &at(RATE, "")), [format!("10 NOT_FOUND: the device has no {RATE} in {RATE}")]);
}

#[test]
fn a_subscription_is_changed_once_and_in_order() {
  let world = World::connected();
  let (on, off) = (at(MEASUREMENT, r#","on":true"#), at(MEASUREMENT, r#","on":false"#));
  assert_eq!(op(3, "notify", &off), ["3 null"], "it was off");
  op(4, "notify", &on);
  op(5, "notify", &off);
  assert_eq!(world.asked(), ["notify 2a37 true", "notify 2a37 false"]);
  assert_eq!(world.tell(Tell::Notifies(true)), ["4 null"]);
  assert_eq!(world.tell(Tell::Notifies(false)), ["5 null"]);
}

#[test]
fn new_services_end_the_calls_and_are_read_again() {
  let world = World::connected();
  op(3, "read", &at(MEASUREMENT, ""));
  assert_eq!(world.tell(Tell::Changed), [format!(r#"{{"event":"changed","id":"{STRAP}"}}"#)]);
  assert_eq!(op(4, "discover", ""), ["3 NOT_FOUND: the connection was lost"]);
  assert_eq!(world.tell(Tell::Changed), Vec::<String>::new(), "they are being read");
  world.strap.ivars().services.borrow_mut().clear();
  assert_eq!(world.tell(Tell::Services), [r#"4 {"name":"Strap","services":[]}"#]);
}

#[test]
fn while_bluetooth_is_off_nothing_is_asked_of_it() {
  let world = World::connected();
  world.tell(Tell::State(4));
  assert_eq!(op(3, "connect", ""), ["3 NOT_FOUND: Bluetooth is off"]);
  op(4, "still", "");
  op(5, "cancel", "");
  assert_eq!(world.asked(), ["deaf"]);
}

#[test]
fn other_ops_are_left_to_others() {
  assert!(!shell_op(1, r#"{"op":"window.show"}"#));
  assert!(!shell_op(1, r#"{"title":"bluetooth.","op":"window.setTitle"}"#));
  assert!(!shell_op(1, r#"{"op":"bluetooth.unknown"}"#));
  assert!(said().is_empty());
}

/// What the scripted objects cannot tell: that the calls are the framework's own.
#[test]
fn the_calls_have_the_types_of_the_framework() {
  type Id<'a> = &'a AnyObject;
  type Maybe<'a> = Option<&'a AnyObject>;
  let of = |name| class(name, FRAMEWORK).unwrap();
  of(c"CBManager").metaclass().verify_sel::<(), isize>(sel!(authorization)).unwrap();
  let central = of(c"CBCentralManager");
  central.verify_sel::<(), isize>(sel!(state)).unwrap();
  central.verify_sel::<(Id, Maybe, Maybe), *mut AnyObject>(sel!(initWithDelegate:queue:options:)).unwrap();
  central.verify_sel::<(Id,), *mut AnyObject>(sel!(retrievePeripheralsWithIdentifiers:)).unwrap();
  central.verify_sel::<(Maybe, Maybe), ()>(sel!(scanForPeripheralsWithServices:options:)).unwrap();
  central.verify_sel::<(), ()>(sel!(stopScan)).unwrap();
  central.verify_sel::<(Id, Maybe), ()>(sel!(connectPeripheral:options:)).unwrap();
  central.verify_sel::<(Id,), ()>(sel!(cancelPeripheralConnection:)).unwrap();
  let peripheral = of(c"CBPeripheral");
  for read in [sel!(identifier), sel!(name), sel!(services)] {
    peripheral.verify_sel::<(), *mut AnyObject>(read).unwrap();
  }
  for call in [sel!(setDelegate:), sel!(discoverServices:), sel!(readValueForCharacteristic:)] {
    peripheral.verify_sel::<(Maybe,), ()>(call).unwrap();
  }
  peripheral.verify_sel::<(Maybe, Id), ()>(sel!(discoverCharacteristics:forService:)).unwrap();
  peripheral.verify_sel::<(Id, Id, isize), ()>(sel!(writeValue:forCharacteristic:type:)).unwrap();
  peripheral.verify_sel::<(Bool, Id), ()>(sel!(setNotifyValue:forCharacteristic:)).unwrap();
  peripheral.verify_sel::<(), Bool>(sel!(canSendWriteWithoutResponse)).unwrap();
  peripheral.verify_sel::<(isize,), usize>(sel!(maximumWriteValueLengthForType:)).unwrap();
  let characteristic = of(c"CBCharacteristic");
  for read in [sel!(UUID), sel!(value), sel!(service)] {
    characteristic.verify_sel::<(), *mut AnyObject>(read).unwrap();
  }
  characteristic.verify_sel::<(), usize>(sel!(properties)).unwrap();
  characteristic.verify_sel::<(), Bool>(sel!(isNotifying)).unwrap();
  of(c"CBService").verify_sel::<(), *mut AnyObject>(sel!(characteristics)).unwrap();
  of(c"CBUUID").verify_sel::<(), *mut AnyObject>(sel!(UUIDString)).unwrap();
}

/// The delegate's calls against the framework's protocols: a wrong name would never be called.
#[test]
fn the_delegate_has_the_calls_of_the_framework() {
  of_protocol(c"CBCentralManagerDelegate", &[
    sel!(centralManagerDidUpdateState:),
    sel!(centralManager:didDiscoverPeripheral:advertisementData:RSSI:),
    sel!(centralManager:didConnectPeripheral:),
    sel!(centralManager:didFailToConnectPeripheral:error:),
    sel!(centralManager:didDisconnectPeripheral:error:),
  ]);
  of_protocol(c"CBPeripheralDelegate", &[
    sel!(peripheral:didDiscoverServices:),
    sel!(peripheral:didDiscoverCharacteristicsForService:error:),
    sel!(peripheral:didModifyServices:),
    sel!(peripheral:didUpdateValueForCharacteristic:error:),
    sel!(peripheral:didUpdateNotificationStateForCharacteristic:error:),
    sel!(peripheral:didWriteValueForCharacteristic:error:),
    sel!(peripheralIsReadyToSendWriteWithoutResponse:),
  ]);
}

fn of_protocol(name: &std::ffi::CStr, calls: &[Sel]) {
  class(c"CBCentralManager", FRAMEWORK).unwrap();
  let protocol = AnyProtocol::get(name).unwrap();
  for call in calls {
    // SAFETY: a live protocol and a selector.
    let named = |required| unsafe { objc2::ffi::protocol_getMethodDescription(protocol, *call, Bool::new(required), Bool::YES) };
    assert!([true, false].map(named).iter().any(|method| method.name.is_some()), "{call:?}");
    assert!(Delegate::class().instance_method(*call).is_some(), "{call:?}");
  }
}

#[test]
fn the_names_are_the_framework_s_constants() {
  class(c"CBCentralManager", FRAMEWORK).unwrap();
  let path = NSString::from_str("/System/Library/Frameworks/CoreBluetooth.framework");
  let bundle: Object = unsafe { msg_send![AnyClass::get(c"NSBundle").unwrap(), bundleWithPath: &*path] };
  let file: Retained<NSString> = unsafe { msg_send![&*bundle, executablePath] };
  let file = std::ffi::CString::new(file.to_string()).unwrap();
  for (symbol, wanted) in [
    (c"CBAdvertisementDataLocalNameKey", LOCAL_NAME),
    (c"CBAdvertisementDataServiceUUIDsKey", SERVICE_UUIDS),
    (c"CBCentralManagerScanOptionAllowDuplicatesKey", ALLOW_DUPLICATES),
    (c"CBCentralManagerOptionShowPowerAlertKey", SHOW_POWER_ALERT),
    (c"CBATTErrorDomain", ATT_ERRORS),
  ] {
    // SAFETY: each symbol is an `NSString * const` of the loaded framework.
    let name = unsafe {
      let at = dlsym(dlopen(file.as_ptr(), 1), symbol.as_ptr()).cast::<*const NSString>();
      assert!(!at.is_null(), "{symbol:?}");
      (**at).to_string()
    };
    assert_eq!(name, wanted, "{symbol:?}");
  }
}

extern "C" {
  fn dlopen(path: *const std::ffi::c_char, mode: i32) -> *mut std::ffi::c_void;
  fn dlsym(library: *mut std::ffi::c_void, symbol: *const std::ffi::c_char) -> *mut std::ffi::c_void;
}
