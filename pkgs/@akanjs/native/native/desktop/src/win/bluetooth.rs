//! Bluetooth LE for the bluetooth plugin on Windows: WinRT's watcher, devices and GATT sessions. The ops, their answers and
//! the events are those of ../bluetooth.rs. Whose page a device is and what is tried again is plugins/bluetooth/src/desktop.ts.
//! What differs here:
//! - Nobody is asked, and a desktop app cannot be refused.
//! - A device's id is its address.
//! - Every device has a thread (link.rs), which waits for WinRT and takes the calls in their order. WinRT's events come on
//!   threads of its own.
//! - A connection lasts as long as a program holds the device. Dropping the thread's `Link` ends the app's part of it, and so
//!   does the end of the app.

mod link;

use std::collections::{HashMap, HashSet};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use windows::core::{Ref, Result as WinResult, GUID, HRESULT, HSTRING};
use windows::Devices::Bluetooth::Advertisement::{BluetoothLEAdvertisementReceivedEventArgs, BluetoothLEAdvertisementWatcher, BluetoothLEAdvertisementWatcherStoppedEventArgs, BluetoothLEScanningMode};
use windows::Devices::Bluetooth::{BluetoothAdapter, BluetoothAddressType, BluetoothError};
use windows::Devices::Radios::{Radio as WinRadio, RadioState};
use windows::Foundation::TypedEventHandler;

use crate::bluetooth_calls::{self as calls, Asked, Waiting, IS_OFF, LOST, NOBODY};
use crate::json;
use link::Step;

static RADIO: Mutex<Option<Radio>> = Mutex::new(None);

/// HRESULT_FROM_WIN32(ERROR_DEVICE_NOT_AVAILABLE): no watcher starts while Bluetooth is off.
const NOT_READY: HRESULT = HRESULT(0x8007_10DF_u32 as i32);

#[derive(Default)]
struct Radio {
  /// The adapter's radio, whose changes are heard, by the adapter's id.
  heard: Option<(HSTRING, WinRadio)>,
  told: Option<u8>,
  /// The services the plugin scans for, none for every device.
  scan: Option<Vec<String>>,
  /// Devices that announced one of them: not every packet of a device names its services.
  matched: HashSet<u64>,
  /// The watcher that runs, by its number.
  watcher: Option<u64>,
  /// The kind of address each device was heard with, which Windows wants to know to find it again.
  kinds: HashMap<u64, BluetoothAddressType>,
  devices: HashMap<String, Device>,
  waiting: Waiting,
  turn: u64,
  /// To the thread that has the watcher: Some starts the one with this number, None stops it.
  crew: Option<Sender<Option<u64>>>,
  /// The app's name, for the question of a pairing.
  app: String,
}

struct Device {
  /// Tells this connection from an earlier one of the same device, whose events may still come.
  turn: u64,
  /// Its end is the end of the device's thread.
  steps: Sender<Step>,
  linked: bool,
  /// Windows does not know the device, and it is looked for.
  sought: bool,
}

/// Nothing of WinRT is called under the lock, but for what only hands over: its events wait for the same lock.
fn radio() -> MutexGuard<'static, Option<Radio>> {
  RADIO.lock().unwrap_or_else(PoisonError::into_inner)
}

fn with_radio<T>(run: impl FnOnce(&mut Radio) -> T) -> T {
  run(radio().get_or_insert_with(Radio::default))
}

/// Runs over the device where it is still this connection.
fn with_turn<T>(id: &str, turn: u64, run: impl FnOnce(&mut Radio) -> T) -> Option<T> {
  with_radio(|radio| radio.devices.get(id).is_some_and(|device| device.turn == turn).then(|| run(radio)))
}

fn start_thread(run: impl FnOnce() + Send + 'static) -> Result<(), String> {
  std::thread::Builder::new().name("akan-native bluetooth".into()).spawn(run).map(|_| ()).map_err(|e| format!("INTERNAL: cannot start a thread: {e}"))
}

fn answer(call: u64, result: Result<String, String>) {
  if with_radio(|radio| radio.waiting.take(call)) {
    crate::reply(call, result);
  }
}

fn done() -> Result<String, String> {
  Ok("null".into())
}

/// The call answered with nothing: no such adapter or device. WinRT gives null for it, windows-rs an error without a code.
fn found<T>(result: WinResult<T>) -> WinResult<Option<T>> {
  match result {
    Ok(it) => Ok(Some(it)),
    Err(error) if error.code().is_ok() => Ok(None),
    Err(error) => Err(error),
  }
}

/// "C0:98:E5:49:00:01"
fn id_of(address: u64) -> String {
  let pairs: Vec<String> = address.to_be_bytes()[2..].iter().map(|byte| format!("{byte:02X}")).collect();
  pairs.join(":")
}

fn address_of(id: &str) -> Option<u64> {
  calls::is_address(id).then(|| u64::from_str_radix(&id.replace(':', ""), 16).ok()).flatten()
}

/// Whole and in lower case, as the plugin names it.
fn uuid_of(uuid: &GUID) -> String {
  format!("{uuid:?}").to_lowercase()
}

/// Windows names a device it has no name for "Bluetooth c0:98:e5:49:00:01".
fn own_name(name: &str) -> Option<&str> {
  let stand_in = name.strip_prefix("Bluetooth ").is_some_and(|rest| calls::is_address(&rest.to_uppercase()));
  (!name.is_empty() && !stand_in).then_some(name)
}

impl Radio {
  fn while_on(&self) -> Result<(), String> {
    if self.told == Some(calls::ON) { Ok(()) } else { Err(IS_OFF.into()) }
  }

  fn tell(&mut self, state: u8) {
    if self.told != Some(state) {
      self.told = Some(state);
      crate::push_event(&calls::state_event(state));
    }
    self.look();
  }

  /// Runs the watcher while a page or a `connect` looks for a device.
  fn look(&mut self) {
    let wanted = self.while_on().is_ok() && (self.scan.is_some() || self.devices.values().any(|device| device.sought));
    if wanted == self.watcher.is_some() {
      return;
    }
    self.turn += 1;
    self.watcher = wanted.then_some(self.turn);
    let crew = self.crew.get_or_insert_with(|| {
      let (crew, orders) = channel();
      let _ = start_thread(move || watch(&orders));
      crew
    });
    let _ = crew.send(self.watcher);
  }

  fn fail_scan(&mut self, why: &str) {
    if self.scan.take().is_some() {
      let message = json::quote(&format!("Windows does not look for devices: {why}"));
      crate::push_event(&format!(r#"{{"type":"bluetooth","event":"scanError","code":"INTERNAL","message":{message}}}"#));
    }
  }

  /// Whether the page's scan wants the device that announces these services.
  fn wants(&mut self, address: u64, services: &[String]) -> bool {
    let Some(wanted) = &self.scan else { return false };
    if services.iter().any(|service| wanted.contains(service)) {
      self.matched.insert(address);
    }
    wanted.is_empty() || self.matched.contains(&address)
  }

  fn pass(&self, id: &str, step: Step) {
    if let Some(device) = self.devices.get(id) {
      let _ = device.steps.send(step);
    }
  }

  /// The connection is over for the app. The calls that wait hear `why`.
  fn end(&mut self, id: &str, why: &str) {
    if self.devices.remove(id).is_none() {
      return;
    }
    for call in self.waiting.end(id) {
      crate::reply(call, Err(why.into()));
    }
    self.look();
  }

  fn lose(&mut self, id: &str) {
    if self.devices.get(id).is_some_and(|device| device.linked) {
      crate::push_event(&calls::lost_event(id));
      self.end(id, LOST);
    }
  }

  fn connect(&mut self, call: u64, id: &str) -> Result<(), String> {
    self.while_on()?;
    let address = address_of(id).ok_or(NOBODY)?;
    self.end(id, LOST);
    self.turn += 1;
    let (steps, orders) = channel();
    let (own, turn) = (id.to_string(), self.turn);
    start_thread(move || link::serve(&own, address, turn, call, &orders))?;
    self.waiting.begin(call, id);
    self.devices.insert(id.into(), Device { turn, steps, linked: false, sought: false });
    Ok(())
  }

  fn step(&mut self, asked: &Asked) -> Result<(), String> {
    let device = self.devices.get(asked.device()).filter(|device| device.linked).ok_or(LOST)?;
    device.steps.send(Step::Ask(link::Order::of(asked))).map_err(|_| LOST)?;
    self.waiting.begin(asked.call, asked.device());
    Ok(())
  }

  /// None: answered later.
  fn run(&mut self, asked: &Asked) -> Result<Option<String>, String> {
    let (call, id) = (asked.call, asked.device());
    match asked.op {
      "bluetooth.scan" => {
        self.while_on()?;
        self.scan = Some(asked.services());
        self.matched.clear();
        self.look();
      }
      "bluetooth.still" => {
        self.scan = None;
        self.look();
      }
      "bluetooth.knows" => return Ok(Some((self.while_on().is_ok() && address_of(id).is_some()).to_string())),
      "bluetooth.connect" => return self.connect(call, id).map(|()| None),
      "bluetooth.cancel" => self.end(id, LOST),
      "bluetooth.forget" => self.kinds.clear(),
      "bluetooth.pair" | "bluetooth.discover" | "bluetooth.read" | "bluetooth.write" | "bluetooth.room" | "bluetooth.notify" => {
        return self.step(asked).map(|()| None);
      }
      op => return Err(format!("unknown op {op}")),
    }
    Ok(Some("null".into()))
  }
}

// ───────────────────────── the watcher ─────────────────────────

/// The thread of the watcher: the shell's main thread is no place for WinRT to wait or to call back.
fn watch(orders: &Receiver<Option<u64>>) {
  let mut running: Option<BluetoothLEAdvertisementWatcher> = None;
  for order in orders {
    if let Some(watcher) = running.take() {
      let _ = watcher.Stop();
    }
    let Some(run) = order else { continue };
    match watcher(run).and_then(|watcher| watcher.Start().map(|()| watcher)) {
      Ok(watcher) => running = Some(watcher),
      Err(error) if error.code() == NOT_READY => stopped(run, None),
      Err(error) => stopped(run, Some(&error.message())),
    }
  }
}

fn watcher(run: u64) -> WinResult<BluetoothLEAdvertisementWatcher> {
  let watcher = BluetoothLEAdvertisementWatcher::new()?;
  // Asks each device for its scan response, where many keep their name.
  watcher.SetScanningMode(BluetoothLEScanningMode::Active)?;
  watcher.Received(&TypedEventHandler::new(move |_, news: Ref<BluetoothLEAdvertisementReceivedEventArgs>| news.as_ref().map_or(Ok(()), |news| received(run, news))))?;
  watcher.Stopped(&TypedEventHandler::new(move |_, news: Ref<BluetoothLEAdvertisementWatcherStoppedEventArgs>| {
    let error = news.as_ref().and_then(|news| news.Error().ok()).unwrap_or(BluetoothError::Success);
    stopped(run, (error != BluetoothError::RadioNotAvailable).then_some(&format!("BluetoothError {}", error.0)));
    Ok(())
  }))?;
  Ok(watcher)
}

fn received(run: u64, news: &BluetoothLEAdvertisementReceivedEventArgs) -> WinResult<()> {
  let (address, announced) = (news.BluetoothAddress()?, news.Advertisement()?);
  let services: Vec<String> = announced.ServiceUuids()?.into_iter().map(|uuid| uuid_of(&uuid)).collect();
  let (name, rssi, kind) = (announced.LocalName()?.to_string_lossy(), news.RawSignalStrengthInDBm()?, news.BluetoothAddressType());
  with_radio(|radio| {
    if radio.watcher != Some(run) {
      return;
    }
    if let Ok(kind) = kind {
      radio.kinds.insert(address, kind);
    }
    let id = id_of(address);
    if radio.wants(address, &services) {
      crate::push_event(&calls::found_event(&id, own_name(&name), rssi, &services));
    }
    if let Some(device) = radio.devices.get_mut(&id).filter(|device| device.sought) {
      device.sought = false;
      let _ = device.steps.send(Step::Heard);
      radio.look();
    }
  });
  Ok(())
}

/// Windows ended the watcher: `why`, or because the radio is off or gone. One the shell stopped is not `run` any more.
fn stopped(run: u64, why: Option<&str>) {
  let ours = with_radio(|radio| {
    let ours = radio.watcher == Some(run);
    if ours {
      radio.watcher = None;
      if let Some(why) = why {
        radio.fail_scan(why);
      }
    }
    ours
  });
  if ours && why.is_none() {
    // A radio that is pulled out tells nobody. One that is still there gets its watcher again.
    let _ = start_thread(|| {
      std::thread::sleep(Duration::from_secs(1));
      refresh();
    });
  }
}

// ───────────────────────── the state ─────────────────────────

fn state_of(radio: &WinRadio) -> u8 {
  match radio.State() {
    Ok(RadioState::Off | RadioState::Disabled) => calls::OFF,
    _ => calls::ON,
  }
}

/// Asks Windows for the adapter each time: one may have been plugged in.
fn check() -> WinResult<u8> {
  let adapter = found(BluetoothAdapter::GetDefaultAsync().and_then(|asked| asked.join()))?;
  let Some(adapter) = adapter.filter(|adapter| adapter.IsLowEnergySupported().unwrap_or(false) && adapter.IsCentralRoleSupported().unwrap_or(false)) else {
    with_radio(|radio| radio.heard = None);
    return Ok(calls::UNSUPPORTED);
  };
  let id = adapter.DeviceId()?;
  if let Some(radio) = with_radio(|radio| radio.heard.as_ref().filter(|(now, _)| *now == id).map(|(_, radio)| radio.clone())) {
    return Ok(state_of(&radio));
  }
  // An x64 app on an ARM PC is not shown the radio, and works.
  let Some(radio) = found(adapter.GetRadioAsync().and_then(|asked| asked.join()))? else { return Ok(calls::ON) };
  let of = id.clone();
  radio.StateChanged(&TypedEventHandler::new(move |radio: Ref<WinRadio>, _| {
    if let Some(state) = radio.as_ref().map(state_of) {
      with_radio(|own| {
        if own.heard.as_ref().is_some_and(|(now, _)| *now == of) {
          own.tell(state);
        }
      });
    }
    Ok(())
  }))?;
  let state = state_of(&radio);
  with_radio(|own| own.heard = Some((id, radio)));
  Ok(state)
}

fn refresh() -> u8 {
  // A Windows without the Bluetooth classes, as Windows Server, has no Bluetooth either.
  let state = check().unwrap_or(calls::UNSUPPORTED);
  with_radio(|radio| radio.tell(state));
  state
}

/// `bluetooth.open` and `bluetooth.state`: nobody is asked here, so they are the same.
fn open(call: u64) {
  let started = start_thread(move || crate::reply(call, Ok(format!("{{{}}}", calls::state_json(refresh())))));
  if let Err(message) = started {
    crate::reply(call, Err(message));
  }
}

/// bluetooth.* ops, answered through `crate::reply`; false for other ops.
pub fn async_op(call: u64, json_text: &str, app: &str) -> bool {
  if !json_text.contains("\"bluetooth.") {
    return false;
  }
  let Ok(cmd) = json::parse(json_text) else { return false };
  let Some(asked) = Asked::read(call, &cmd) else { return false };
  if asked.op == "bluetooth.open" || asked.op == "bluetooth.state" {
    open(call);
    return true;
  }
  let result = with_radio(|radio| {
    if radio.app != app {
      radio.app = app.into();
    }
    radio.run(&asked)
  });
  match result {
    Ok(Some(result)) => crate::reply(call, Ok(result)),
    Ok(None) => {}
    Err(message) => crate::reply(call, Err(message)),
  }
  true
}

#[cfg(test)]
mod tests;
