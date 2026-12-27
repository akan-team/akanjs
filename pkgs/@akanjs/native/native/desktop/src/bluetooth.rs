//! Bluetooth LE for the bluetooth plugin on macOS: the central of Core Bluetooth, as in ios/BluetoothSession.swift. Only the
//! radio is here. Whose page a device is, what is tried again and where a value is cut is plugins/bluetooth/src/desktop.ts.
//!   bluetooth.state   → {"authorization": CBManagerAuthorization, "state": CBManagerState or null}; asks nobody
//!   bluetooth.open    → the same; makes the central, and macOS asks the person who was never asked
//!   bluetooth.scan {services} → null; [] is every device, and a second one changes what the scan looks for
//!   bluetooth.still   → null
//!   bluetooth.knows {id} → whether `connect` can find the device
//!   bluetooth.forget  → null; the devices of the scans so far are let go
//!   bluetooth.connect {id} → null once it is connected, however long that takes. A connection it had ends first
//!   bluetooth.cancel {id} → null
//!   bluetooth.pair {id} → null once the device is paired. Here at once: macOS asks when a protected value is read
//!   bluetooth.discover {id} → {"name", "services": BluetoothService[]} of plugins/bluetooth/src/index.ts; ends the calls
//!                      that wait, which new services leave without an answer
//!   bluetooth.read {id, service, characteristic} → {"value"}
//!   bluetooth.room {id, response} → the longest value one write takes
//!   bluetooth.write {id, service, characteristic, value, response} → null once it is confirmed, or handed over
//!   bluetooth.notify {id, service, characteristic, on} → null once the device agreed
//! Events of type "bluetooth": {"event":"state","authorization","state"}, {"event":"found","id","name","rssi","services"},
//! {"event":"value","id","service","characteristic","value"}, {"event":"changed","id"} when the device has other services,
//! {"event":"scanError","code","message"} when the system ended the scan (Windows), and {"event":"lost","id","code",
//! "message"}, which comes before the answers of the calls it ends.
//! UUIDs cross whole and in lower case, values as base64.

use std::{
  cell::RefCell,
  collections::{HashMap, VecDeque},
};

use objc2::{
  define_class, msg_send,
  rc::Retained,
  runtime::{AnyClass, AnyObject, Bool, NSObject, NSObjectProtocol},
  AllocAnyThread,
};
use objc2_foundation::NSString;

use crate::{
  frameworks::class,
  json::{self, V},
};

#[cfg(test)]
use tests::system;

type Object = Retained<AnyObject>;

const FRAMEWORK: &str = "CoreBluetooth";
const USAGE: &str = "NSBluetoothAlwaysUsageDescription";
/// CBManagerStatePoweredOn.
const ON: isize = 5;
const WITH_RESPONSE: isize = 0;
const WITHOUT_RESPONSE: isize = 1;
/// CBATTError: insufficientAuthentication, -Authorization, -EncryptionKeySize and -Encryption.
const REFUSED: [isize; 4] = [5, 8, 12, 15];
const PROPERTIES: [(usize, &str); 5] = [(0x02, "read"), (0x08, "write"), (0x04, "writeWithoutResponse"), (0x10, "notify"), (0x20, "indicate")];
/// The framework's constants, whose symbols nothing here links.
const LOCAL_NAME: &str = "kCBAdvDataLocalName";
const SERVICE_UUIDS: &str = "kCBAdvDataServiceUUIDs";
const ALLOW_DUPLICATES: &str = "kCBScanOptionAllowDuplicates";
const SHOW_POWER_ALERT: &str = "kCBInitOptionShowPowerAlert";
const ATT_ERRORS: &str = "CBATTErrorDomain";

#[cfg(not(test))]
mod system {
  use super::*;
  pub(super) use crate::{frameworks::has_usage_text, push_event, reply};

  pub(super) fn authorization() -> Result<isize, String> {
    Ok(unsafe { msg_send![class(c"CBManager", FRAMEWORK)?, authorization] })
  }

  pub(super) fn central(delegate: &Delegate) -> Result<Object, String> {
    let made: objc2::rc::Allocated<AnyObject> = unsafe { msg_send![class(c"CBCentralManager", FRAMEWORK)?, alloc] };
    let queue: Option<&AnyObject> = None;
    let options = option(SHOW_POWER_ALERT, false)?;
    Ok(unsafe { msg_send![made, initWithDelegate: delegate, queue: queue, options: &*options] })
  }
}

struct Radio {
  central: Object,
  /// The central and the devices keep it weakly.
  delegate: Retained<Delegate>,
  /// Core Bluetooth keeps no device it found: one that nobody holds is gone.
  seen: HashMap<String, Object>,
  devices: HashMap<String, Device>,
}

struct Device {
  peripheral: Object,
  /// The `connect` that waits.
  opening: Option<u64>,
  linked: bool,
  /// The `discover` that waits, and how many services still owe it their characteristics.
  searching: Option<(u64, usize)>,
  characteristics: HashMap<String, Object>,
  reads: Vec<(Object, u64)>,
  /// With a response, and without one, which wait for room.
  writes: VecDeque<u64>,
  unsent: VecDeque<(u64, Object, Object)>,
  toggles: Vec<(Object, u64)>,
}

thread_local! {
  static RADIO: RefCell<Option<Radio>> = const { RefCell::new(None) };
}

struct Failure {
  code: &'static str,
  message: String,
}

impl Failure {
  fn lost() -> Self {
    Self { code: "NOT_FOUND", message: "the connection was lost".into() }
  }

  fn of(error: Option<&AnyObject>, otherwise: &str) -> Self {
    let Some(error) = error else { return Self { code: "NOT_FOUND", message: otherwise.into() } };
    let (domain, code, message): (Retained<NSString>, isize, Retained<NSString>) =
      unsafe { (msg_send![error, domain], msg_send![error, code], msg_send![error, localizedDescription]) };
    let code = match (domain.to_string() == ATT_ERRORS, REFUSED.contains(&code)) {
      (true, true) => "PERMISSION_DENIED",
      (true, false) => "INTERNAL",
      (false, _) => "NOT_FOUND",
    };
    Self { code, message: message.to_string() }
  }

  fn text(&self) -> String {
    format!("{}: {}", self.code, self.message)
  }
}

define_class!(
  // SAFETY: NSObject has no subclassing requirements; Delegate has no Drop.
  #[unsafe(super(NSObject))]
  #[name = "AkanNativeBluetoothDelegate"]
  struct Delegate;

  unsafe impl NSObjectProtocol for Delegate {}

  impl Delegate {
    #[unsafe(method(centralManagerDidUpdateState:))]
    fn state_changed(&self, central: &AnyObject) {
      if let Ok(now) = state_json(Some(central)) {
        system::push_event(&format!(r#"{{"type":"bluetooth","event":"state",{now}}}"#));
      }
    }

    #[unsafe(method(centralManager:didDiscoverPeripheral:advertisementData:RSSI:))]
    fn found(&self, _central: &AnyObject, peripheral: &AnyObject, says: &AnyObject, rssi: &AnyObject) {
      let id = id_of(peripheral);
      system::push_event(&found_json(&id, peripheral, says, rssi));
      with_radio(|radio| radio.seen.insert(id, retained(peripheral)));
    }

    #[unsafe(method(centralManager:didConnectPeripheral:))]
    fn connected(&self, _central: &AnyObject, peripheral: &AnyObject) {
      let opened = with_device(peripheral, |device| {
        let opened = device.opening.take();
        device.linked |= opened.is_some();
        opened
      });
      if let Some(id) = opened.flatten() {
        system::reply(id, Ok("null".into()));
      }
    }

    #[unsafe(method(centralManager:didFailToConnectPeripheral:error:))]
    fn refused(&self, _central: &AnyObject, peripheral: &AnyObject, error: Option<&AnyObject>) {
      if let Some(id) = with_device(peripheral, |device| device.opening.take()).flatten() {
        system::reply(id, Err(Failure::of(error, "the device refused the connection").text()));
      }
    }

    #[unsafe(method(centralManager:didDisconnectPeripheral:error:))]
    fn disconnected(&self, central: &AnyObject, peripheral: &AnyObject, error: Option<&AnyObject>) {
      //? The end of the connection before, which `connect` or `cancel` asked for: it may take the new request along.
      if with_device(peripheral, |device| device.opening.is_some()) == Some(true) {
        return request(central, peripheral);
      }
      let id = id_of(peripheral);
      let Some(mut device) = with_radio(|radio| radio.devices.remove(&id)).flatten() else { return };
      let Failure { code, message } = Failure::of(error, &Failure::lost().message);
      system::push_event(&format!(
        r#"{{"type":"bluetooth","event":"lost","id":{},"code":"{code}","message":{}}}"#,
        json::quote(&id),
        json::quote(&message)
      ));
      device.end();
    }

    #[unsafe(method(peripheral:didDiscoverServices:))]
    fn services_found(&self, peripheral: &AnyObject, error: Option<&AnyObject>) {
      if error.is_some() {
        return searched(peripheral, error);
      }
      let services = list(unsafe { msg_send![peripheral, services] });
      with_device(peripheral, |device| {
        if let Some((_, left)) = &mut device.searching {
          *left = services.len();
        }
      });
      let every: Option<&AnyObject> = None;
      for service in &services {
        let _: () = unsafe { msg_send![peripheral, discoverCharacteristics: every, forService: &**service] };
      }
      if services.is_empty() {
        searched(peripheral, None);
      }
    }

    #[unsafe(method(peripheral:didDiscoverCharacteristicsForService:error:))]
    fn characteristics_found(&self, peripheral: &AnyObject, _service: &AnyObject, error: Option<&AnyObject>) {
      let left = with_device(peripheral, |device| {
        let (_, left) = device.searching.as_mut()?;
        *left = left.saturating_sub(1);
        Some(*left)
      });
      if error.is_some() || left.flatten() == Some(0) {
        searched(peripheral, error);
      }
    }

    #[unsafe(method(peripheral:didModifyServices:))]
    fn services_changed(&self, peripheral: &AnyObject, _gone: &AnyObject) {
      if with_device(peripheral, |device| device.linked && device.searching.is_none()) == Some(true) {
        system::push_event(&format!(r#"{{"type":"bluetooth","event":"changed","id":{}}}"#, json::quote(&id_of(peripheral))));
      }
    }

    #[unsafe(method(peripheral:didUpdateValueForCharacteristic:error:))]
    fn value(&self, peripheral: &AnyObject, characteristic: &AnyObject, error: Option<&AnyObject>) {
      let value: Option<Object> = unsafe { msg_send![characteristic, value] };
      let value = value.map_or_else(String::new, |data| {
        let text: Retained<NSString> = unsafe { msg_send![&*data, base64EncodedStringWithOptions: 0_usize] };
        text.to_string()
      });
      let read = with_device(peripheral, |device| take(&mut device.reads, characteristic));
      if let Some(id) = read.flatten() {
        system::reply(id, if error.is_some() { Err(Failure::of(error, "").text()) } else { Ok(format!(r#"{{"value":"{value}"}}"#)) });
      }
      // Core Bluetooth tells a read and a sent value apart nowhere: with both under way each value goes to both.
      let service: Option<Object> = unsafe { msg_send![characteristic, service] };
      if let (None, true, Some(service)) = (error, is_notifying(characteristic), service) {
        system::push_event(&format!(
          r#"{{"type":"bluetooth","event":"value","id":{},"service":"{}","characteristic":"{}","value":"{value}"}}"#,
          json::quote(&id_of(peripheral)),
          uuid_of(&service),
          uuid_of(characteristic)
        ));
      }
    }

    #[unsafe(method(peripheral:didUpdateNotificationStateForCharacteristic:error:))]
    fn toggled(&self, peripheral: &AnyObject, characteristic: &AnyObject, error: Option<&AnyObject>) {
      let toggle = with_device(peripheral, |device| take(&mut device.toggles, characteristic));
      if let Some(id) = toggle.flatten() {
        answer_step(id, error);
      }
    }

    #[unsafe(method(peripheral:didWriteValueForCharacteristic:error:))]
    fn written(&self, peripheral: &AnyObject, _characteristic: &AnyObject, error: Option<&AnyObject>) {
      if let Some(id) = with_device(peripheral, |device| device.writes.pop_front()).flatten() {
        answer_step(id, error);
      }
    }

    #[unsafe(method(peripheralIsReadyToSendWriteWithoutResponse:))]
    fn has_room(&self, peripheral: &AnyObject) {
      with_device(peripheral, Device::send);
    }
  }
);

impl Device {
  /// What the device was asked and does not answer any more.
  fn end(&mut self) {
    let asked = [self.opening.take(), self.searching.take().map(|(id, _)| id)].into_iter().flatten();
    let calls = self.reads.drain(..).chain(self.toggles.drain(..)).map(|(_, id)| id);
    let writes = self.writes.drain(..).chain(self.unsent.drain(..).map(|(id, ..)| id));
    for id in asked.chain(calls).chain(writes) {
      system::reply(id, Err(Failure::lost().text()));
    }
  }

  fn send(&mut self) {
    while !self.unsent.is_empty() {
      let room: Bool = unsafe { msg_send![&*self.peripheral, canSendWriteWithoutResponse] };
      if !room.as_bool() {
        return;
      }
      if let Some((id, characteristic, value)) = self.unsent.pop_front() {
        write_value(&self.peripheral, &characteristic, &value, WITHOUT_RESPONSE);
        system::reply(id, Ok("null".into()));
      }
    }
  }
}

fn retained(object: &AnyObject) -> Object {
  // SAFETY: a live object that Core Bluetooth handed over; anyone may hold one.
  unsafe { Retained::retain(std::ptr::from_ref(object).cast_mut()) }.expect("a reference is never null")
}

fn with_radio<T>(run: impl FnOnce(&mut Radio) -> T) -> Option<T> {
  RADIO.with_borrow_mut(|radio| radio.as_mut().map(run))
}

fn with_device<T>(peripheral: &AnyObject, run: impl FnOnce(&mut Device) -> T) -> Option<T> {
  let id = id_of(peripheral);
  with_radio(|radio| radio.devices.get_mut(&id).map(run)).flatten()
}

/// The first call that waits for this characteristic.
fn take(calls: &mut Vec<(Object, u64)>, characteristic: &AnyObject) -> Option<u64> {
  let at = calls.iter().position(|(of, _)| std::ptr::eq(&**of, characteristic))?;
  Some(calls.remove(at).1)
}

fn answer_step(id: u64, error: Option<&AnyObject>) {
  system::reply(id, if error.is_some() { Err(Failure::of(error, "").text()) } else { Ok("null".into()) });
}

fn list(array: Option<Object>) -> Vec<Object> {
  let Some(array) = array else { return Vec::new() };
  let count: usize = unsafe { msg_send![&*array, count] };
  (0..count).map(|index| unsafe { msg_send![&*array, objectAtIndex: index] }).collect()
}

fn array(items: &[Object]) -> Result<Object, String> {
  let array: Object = unsafe { msg_send![AnyClass::get(c"NSMutableArray").ok_or("INTERNAL: no NSMutableArray")?, new] };
  for item in items {
    let _: () = unsafe { msg_send![&*array, addObject: &**item] };
  }
  Ok(array)
}

fn option(key: &str, value: bool) -> Result<Object, String> {
  let missing = "INTERNAL: Foundation is not available";
  let number: Object = unsafe { msg_send![AnyClass::get(c"NSNumber").ok_or(missing)?, numberWithBool: Bool::new(value)] };
  Ok(unsafe { msg_send![AnyClass::get(c"NSDictionary").ok_or(missing)?, dictionaryWithObject: &*number, forKey: &*NSString::from_str(key)] })
}

fn id_of(peripheral: &AnyObject) -> String {
  let id: Object = unsafe { msg_send![peripheral, identifier] };
  let id: Retained<NSString> = unsafe { msg_send![&*id, UUIDString] };
  id.to_string()
}

/// CBUUID says "180D" for a number the Bluetooth SIG gave out; the page gets every UUID whole.
fn full(uuid: &AnyObject) -> String {
  let text: Retained<NSString> = unsafe { msg_send![uuid, UUIDString] };
  let text = text.to_string().to_lowercase();
  if text.len() > 8 {
    text
  } else {
    format!("{text:0>8}-0000-1000-8000-00805f9b34fb")
  }
}

fn uuid_of(attribute: &AnyObject) -> String {
  let uuid: Object = unsafe { msg_send![attribute, UUID] };
  full(&uuid)
}

fn is_notifying(characteristic: &AnyObject) -> bool {
  let on: Bool = unsafe { msg_send![characteristic, isNotifying] };
  on.as_bool()
}

fn state_of(central: &AnyObject) -> isize {
  unsafe { msg_send![central, state] }
}

/// The two fields that say whether Bluetooth can be used.
fn state_json(central: Option<&AnyObject>) -> Result<String, String> {
  let state = central.map_or_else(|| "null".into(), |central| state_of(central).to_string());
  Ok(format!(r#""authorization":{},"state":{state}"#, system::authorization()?))
}

fn state() -> Result<String, String> {
  let central = with_radio(|radio| radio.central.clone());
  Ok(format!("{{{}}}", state_json(central.as_deref())?))
}

fn open() -> Result<String, String> {
  if RADIO.with_borrow(Option::is_none) {
    if !system::has_usage_text(USAGE) {
      return Err(format!("INTERNAL: Info.plist has no {USAGE}"));
    }
    let delegate: Retained<Delegate> = unsafe { msg_send![Delegate::alloc(), init] };
    let central = system::central(&delegate)?;
    RADIO.set(Some(Radio { central, delegate, seen: HashMap::new(), devices: HashMap::new() }));
  }
  state()
}

fn quoted_name(name: Option<Retained<NSString>>) -> String {
  name.map_or_else(|| "null".into(), |name| json::quote(&name.to_string()))
}

fn found_json(id: &str, peripheral: &AnyObject, says: &AnyObject, rssi: &AnyObject) -> String {
  let said = |key: &str| -> Option<Object> { unsafe { msg_send![says, objectForKey: &*NSString::from_str(key)] } };
  let name: Option<Retained<NSString>> = match said(LOCAL_NAME) {
    Some(name) => Some(unsafe { Retained::cast_unchecked(name) }),
    None => unsafe { msg_send![peripheral, name] },
  };
  let services: Vec<String> = list(said(SERVICE_UUIDS)).iter().map(|uuid| json::quote(&full(uuid))).collect();
  let rssi: isize = unsafe { msg_send![rssi, integerValue] };
  // 127: the strength is not known.
  let rssi = if rssi == 127 { "null".into() } else { rssi.to_string() };
  format!(
    r#"{{"type":"bluetooth","event":"found","id":{},"name":{},"rssi":{rssi},"services":[{}]}}"#,
    json::quote(id),
    quoted_name(name),
    services.join(",")
  )
}

/// The device as Core Bluetooth has it now: a reset of the system's Bluetooth makes every CBPeripheral of before invalid.
fn peripheral(radio: &Radio, id: &str) -> Option<Object> {
  let uuid: objc2::rc::Allocated<AnyObject> = unsafe { msg_send![AnyClass::get(c"NSUUID")?, alloc] };
  let uuid: Option<Object> = unsafe { msg_send![uuid, initWithUUIDString: &*NSString::from_str(id)] };
  let wanted = array(&[uuid?]).ok()?;
  let known = list(unsafe { msg_send![&*radio.central, retrievePeripheralsWithIdentifiers: &*wanted] });
  known.into_iter().find(|known| id_of(known) == id).or_else(|| radio.seen.get(id).cloned())
}

fn request(central: &AnyObject, peripheral: &AnyObject) {
  let options: Option<&AnyObject> = None;
  let _: () = unsafe { msg_send![central, connectPeripheral: peripheral, options: options] };
}

/// Without its central nothing was asked for, and while Bluetooth is off Core Bluetooth takes no call.
fn while_on<T>(run: impl FnOnce(&mut Radio) -> Result<T, String>) -> Result<T, String> {
  with_radio(|radio| if state_of(&radio.central) == ON { Some(run(radio)) } else { None })
    .flatten()
    .unwrap_or_else(|| Err("NOT_FOUND: Bluetooth is off".into()))
}

fn scan(services: &[String]) -> Result<String, String> {
  let uuids = class(c"CBUUID", FRAMEWORK)?;
  // The caller has checked them: UUIDWithString raises for a text that is no UUID.
  let services: Vec<Object> = services.iter().map(|uuid| unsafe { msg_send![uuids, UUIDWithString: &*NSString::from_str(uuid)] }).collect();
  let only = if services.is_empty() { None } else { Some(array(&services)?) };
  let options = option(ALLOW_DUPLICATES, true)?;
  while_on(|radio| {
    let _: () = unsafe { msg_send![&*radio.central, scanForPeripheralsWithServices: only.as_deref(), options: &*options] };
    Ok("null".into())
  })
}

fn still() -> String {
  with_radio(|radio| {
    if state_of(&radio.central) == ON {
      let _: () = unsafe { msg_send![&*radio.central, stopScan] };
    }
  });
  "null".into()
}

fn connect(call: u64, id: &str) -> Result<(), String> {
  while_on(|radio| {
    let peripheral = peripheral(radio, id).ok_or("NOT_FOUND: no device with this id was found on this computer")?;
    cancel(radio, id);
    let _: () = unsafe { msg_send![&*peripheral, setDelegate: &*radio.delegate] };
    request(&radio.central, &peripheral);
    let device = Device {
      peripheral,
      opening: Some(call),
      linked: false,
      searching: None,
      characteristics: HashMap::new(),
      reads: Vec::new(),
      writes: VecDeque::new(),
      unsent: VecDeque::new(),
      toggles: Vec::new(),
    };
    radio.devices.insert(id.into(), device);
    Ok(())
  })
}

fn cancel(radio: &mut Radio, id: &str) {
  let Some(mut device) = radio.devices.remove(id) else { return };
  let nobody: Option<&AnyObject> = None;
  let _: () = unsafe { msg_send![&*device.peripheral, setDelegate: nobody] };
  if (device.linked || device.opening.is_some()) && state_of(&radio.central) == ON {
    let _: () = unsafe { msg_send![&*radio.central, cancelPeripheralConnection: &*device.peripheral] };
  }
  device.end();
}

/// Runs over a device that is connected.
fn linked<T>(id: &str, run: impl FnOnce(&mut Device) -> Result<T, String>) -> Result<T, String> {
  with_radio(|radio| radio.devices.get_mut(id).filter(|device| device.linked).map(run))
    .flatten()
    .unwrap_or_else(|| Err(Failure::lost().text()))
}

fn discover(call: u64, id: &str) -> Result<(), String> {
  linked(id, |device| {
    device.end();
    device.searching = Some((call, 0));
    let every: Option<&AnyObject> = None;
    let _: () = unsafe { msg_send![&*device.peripheral, discoverServices: every] };
    Ok(())
  })
}

/// Answers the `discover` with what the device offers.
fn searched(peripheral: &AnyObject, error: Option<&AnyObject>) {
  let answer = with_device(peripheral, |device| {
    let (id, _) = device.searching.take()?;
    if error.is_some() {
      return Some((id, Err(Failure::of(error, "").text())));
    }
    device.characteristics.clear();
    let services = list(unsafe { msg_send![peripheral, services] });
    let services: Vec<String> = services.iter().map(|service| service_json(service, &mut device.characteristics)).collect();
    let name = quoted_name(unsafe { msg_send![peripheral, name] });
    Some((id, Ok(format!(r#"{{"name":{name},"services":[{}]}}"#, services.join(",")))))
  });
  if let Some((id, answer)) = answer.flatten() {
    system::reply(id, answer);
  }
}

fn service_json(service: &AnyObject, characteristics: &mut HashMap<String, Object>) -> String {
  let uuid = uuid_of(service);
  let all: Vec<String> = list(unsafe { msg_send![service, characteristics] })
    .into_iter()
    .map(|characteristic| {
      let (own, has): (String, usize) = (uuid_of(&characteristic), unsafe { msg_send![&*characteristic, properties] });
      let named: Vec<String> = PROPERTIES.iter().filter(|(bit, _)| has & bit != 0).map(|(_, name)| format!(r#""{name}""#)).collect();
      characteristics.entry(format!("{uuid} {own}")).or_insert(characteristic);
      format!(r#"{{"uuid":"{own}","properties":[{}]}}"#, named.join(","))
    })
    .collect();
  format!(r#"{{"uuid":"{uuid}","characteristics":[{}]}}"#, all.join(","))
}

fn characteristic(device: &Device, key: &str) -> Result<Object, String> {
  let missing = || match key.split_once(' ') {
    Some((service, characteristic)) => format!("NOT_FOUND: the device has no {characteristic} in {service}"),
    None => "INVALID_ARGS: no characteristic".into(),
  };
  device.characteristics.get(key).cloned().ok_or_else(missing)
}

fn read(call: u64, id: &str, key: &str) -> Result<(), String> {
  linked(id, |device| {
    let of = characteristic(device, key)?;
    let _: () = unsafe { msg_send![&*device.peripheral, readValueForCharacteristic: &*of] };
    device.reads.push((of, call));
    Ok(())
  })
}

fn room(id: &str, response: bool) -> Result<String, String> {
  linked(id, |device| {
    let kind = if response { WITH_RESPONSE } else { WITHOUT_RESPONSE };
    let longest: usize = unsafe { msg_send![&*device.peripheral, maximumWriteValueLengthForType: kind] };
    Ok(longest.to_string())
  })
}

fn write_value(peripheral: &AnyObject, characteristic: &AnyObject, value: &AnyObject, kind: isize) {
  let _: () = unsafe { msg_send![peripheral, writeValue: value, forCharacteristic: characteristic, type: kind] };
}

fn write(call: u64, id: &str, key: &str, value: &str, response: bool) -> Result<(), String> {
  let data: objc2::rc::Allocated<AnyObject> = unsafe { msg_send![AnyClass::get(c"NSData").ok_or("INTERNAL: no NSData")?, alloc] };
  let data: Option<Object> = unsafe { msg_send![data, initWithBase64EncodedString: &*NSString::from_str(value), options: 0_usize] };
  let data = data.ok_or("INVALID_ARGS: value is not valid base64")?;
  linked(id, |device| {
    let of = characteristic(device, key)?;
    if response {
      write_value(&device.peripheral, &of, &data, WITH_RESPONSE);
      device.writes.push_back(call);
    } else {
      device.unsent.push_back((call, of, data));
      device.send();
    }
    Ok(())
  })
}

/// None: the answer comes once the device agreed.
fn notify(call: u64, id: &str, key: &str, on: bool) -> Result<Option<String>, String> {
  linked(id, |device| {
    let of = characteristic(device, key)?;
    let changing = device.toggles.iter().any(|(other, _)| std::ptr::eq(&**other, &*of));
    if !changing && is_notifying(&of) == on {
      return Ok(Some("null".into()));
    }
    let _: () = unsafe { msg_send![&*device.peripheral, setNotifyValue: Bool::new(on), forCharacteristic: &*of] };
    device.toggles.push((of, call));
    Ok(None)
  })
}

/// Handles `bluetooth.*` ops; false for anything else. The answer goes through `crate::reply`.
pub fn shell_op(id: u64, json_text: &str) -> bool {
  if !json_text.contains("\"bluetooth.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  let text = |name: &str| cmd.get(name).and_then(V::as_str).unwrap_or_default();
  let flag = |name: &str| cmd.get(name).and_then(V::as_bool).unwrap_or(false);
  let device = text("id");
  let key = || format!("{} {}", text("service"), text("characteristic"));
  let now = |answer: Result<String, String>| answer.map(Some);
  let later = |begun: Result<(), String>| begun.map(|()| None);
  let answer = match text("op") {
    "bluetooth.state" => now(state()),
    "bluetooth.open" => now(open()),
    "bluetooth.scan" => {
      let services = cmd.get("services").and_then(V::as_array).unwrap_or_default();
      now(scan(&services.iter().filter_map(|uuid| uuid.as_str().map(str::to_string)).collect::<Vec<_>>()))
    }
    "bluetooth.still" => now(Ok(still())),
    "bluetooth.knows" => now(while_on(|radio| Ok(peripheral(radio, device).is_some())).or(Ok(false)).map(|known| known.to_string())),
    "bluetooth.forget" => {
      with_radio(|radio| radio.seen.clear());
      now(Ok("null".into()))
    }
    "bluetooth.connect" => later(connect(id, device)),
    "bluetooth.cancel" => {
      with_radio(|radio| cancel(radio, device));
      now(Ok("null".into()))
    }
    "bluetooth.pair" => now(Ok("null".into())),
    "bluetooth.discover" => later(discover(id, device)),
    "bluetooth.read" => later(read(id, device, &key())),
    "bluetooth.room" => now(room(device, flag("response"))),
    "bluetooth.write" => later(write(id, device, &key(), text("value"), flag("response"))),
    "bluetooth.notify" => notify(id, device, &key(), flag("on")),
    _ => return false,
  };
  match answer {
    Ok(Some(result)) => system::reply(id, Ok(result)),
    Ok(None) => {}
    Err(message) => system::reply(id, Err(message)),
  }
  true
}

#[cfg(test)]
mod tests;
