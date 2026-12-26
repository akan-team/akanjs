//! One device's thread: it connects, takes the calls in their order and waits for WinRT's answers, and lets go of the device
//! once its `Device` is gone.

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::sync::Arc;
use std::time::{Duration, Instant};

use windows::core::{Error, Ref, Result as WinResult, BOOL, GUID, HRESULT, HSTRING};
use windows::Devices::Bluetooth::GenericAttributeProfile::{
  GattCharacteristic, GattCharacteristicProperties, GattClientCharacteristicConfigurationDescriptorValue, GattCommunicationStatus, GattDeviceService, GattSession, GattSessionStatus,
  GattSessionStatusChangedEventArgs, GattValueChangedEventArgs, GattWriteOption,
};
use windows::Devices::Bluetooth::{BluetoothCacheMode, BluetoothLEDevice};
use windows::Devices::Enumeration::{DeviceInformation, DevicePairingKinds, DevicePairingProtectionLevel, DevicePairingRequestedEventArgs, DevicePairingResultStatus};
use windows::Foundation::{IReference, TypedEventHandler};
use windows::Security::Cryptography::CryptographicBuffer;
use windows::Storage::Streams::{DataWriter, IBuffer};
use windows::Win32::Foundation::{HWND, LPARAM, WPARAM};
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::WindowsAndMessaging::{
  EnumThreadWindows, IsWindowVisible, MessageBoxW, PostMessageW, IDOK, MB_ICONQUESTION, MB_OK, MB_OKCANCEL, MB_SETFOREGROUND, MB_TASKMODAL, MESSAGEBOX_STYLE, WM_CLOSE,
};

use super::{answer, done, found, own_name, uuid_of, with_radio, with_turn, NOT_READY};
use crate::bluetooth_calls::{self as calls, Asked, Offer, LOST, NOT_PAIRED, OUT_OF_REACH};

pub(super) enum Step {
  /// The device that was looked for is there.
  Heard,
  /// The session is up.
  Up,
  /// Windows says that the device's services are others.
  Services,
  Ask(Order),
}

/// A call of the plugin, on its way to the device's thread.
pub(super) struct Order {
  call: u64,
  op: String,
  key: String,
  value: String,
  response: bool,
  on: bool,
}

impl Order {
  pub(super) fn of(asked: &Asked) -> Self {
    let op = asked.op.trim_start_matches("bluetooth.").to_string();
    Self { call: asked.call, op, key: asked.key(), value: asked.text("value").into(), response: asked.flag("response"), on: asked.flag("on") }
  }
}

struct Characteristic {
  it: GattCharacteristic,
  /// The handler of its values, while the page listens.
  listening: Option<i64>,
}

struct Link {
  id: String,
  turn: u64,
  device: BluetoothLEDevice,
  session: GattSession,
  services: Vec<GattDeviceService>,
  characteristics: HashMap<String, Characteristic>,
  /// The services that `discover` told.
  told: Option<Identity>,
  /// The services that the last `changed` was for: told once, even if Windows goes on to keep others than it reads.
  renewed: Option<Identity>,
}

/// Services by UUID and handle, in order.
type Identity = Vec<(u128, u16)>;

impl Drop for Link {
  fn drop(&mut self) {
    // Windows keeps the connection for as long as one of them is open.
    self.let_services_go();
    let _ = self.session.Close();
    let _ = self.device.Close();
  }
}

/// The service every device has.
const GENERIC_ACCESS: GUID = GUID::from_u128(0x0000_1800_0000_1000_8000_0080_5f9b_34fb);
/// How long a device that does not answer is left alone.
const AGAIN: Duration = Duration::from_secs(1);
/// How long the person may think about a pairing: as long as BlueZ waits for the desktop.
const PATIENCE: Duration = Duration::from_secs(60);
/// What a call throws whose device goes meanwhile: RO_E_CLOSED, and of Win32 ERROR_DEVICE_NOT_AVAILABLE, ERROR_CANCELLED and
/// ERROR_DEVICE_NOT_CONNECTED.
const GONE: [HRESULT; 4] = [HRESULT(0x8000_0013_u32 as i32), NOT_READY, HRESULT(0x8007_04c7_u32 as i32), HRESULT(0x8007_048f_u32 as i32)];
const E_ACCESSDENIED: HRESULT = HRESULT(0x8007_0005_u32 as i32);
/// E_BLUETOOTH_ATT_…: the lowest byte is the error the device answered.
const ATT: i32 = 0x8065_0000_u32 as i32;

/// The errors of the Attribute Protocol that a pairing, or a right of the person, could remove.
fn att_error(code: u8) -> String {
  let kind = if matches!(code, 0x05 | 0x08 | 0x0c | 0x0f) { "PERMISSION_DENIED" } else { "INTERNAL" };
  format!("{kind}: the device answered with ATT error 0x{code:02x}")
}

fn message(error: &Error) -> String {
  let code = error.code();
  if GONE.contains(&code) {
    return LOST.into();
  }
  if code.0 & !0xff == ATT {
    return att_error(code.0 as u8);
  }
  let kind = if code == E_ACCESSDENIED { "PERMISSION_DENIED" } else { "INTERNAL" };
  format!("{kind}: {} ({code})", error.message())
}

fn refusal(status: GattCommunicationStatus, error: WinResult<IReference<u8>>) -> String {
  match status {
    GattCommunicationStatus::ProtocolError => att_error(error.and_then(|code| code.Value()).unwrap_or_default()),
    GattCommunicationStatus::AccessDenied => "PERMISSION_DENIED: Windows keeps this for itself".into(),
    _ => LOST.into(),
  }
}

fn properties_of(has: GattCharacteristicProperties) -> Vec<&'static str> {
  let all = [
    (GattCharacteristicProperties::Read, "read"),
    (GattCharacteristicProperties::Write, "write"),
    (GattCharacteristicProperties::WriteWithoutResponse, "writeWithoutResponse"),
    (GattCharacteristicProperties::Notify, "notify"),
    (GattCharacteristicProperties::Indicate, "indicate"),
  ];
  all.into_iter().filter(|(property, _)| has.contains(*property)).map(|(_, name)| name).collect()
}

fn text_of(buffer: &IBuffer) -> WinResult<String> {
  Ok(CryptographicBuffer::EncodeToBase64String(buffer)?.to_string_lossy())
}

fn bytes_of(text: &str) -> WinResult<IBuffer> {
  if text.is_empty() { DataWriter::new()?.DetachBuffer() } else { CryptographicBuffer::DecodeFromBase64String(&HSTRING::from(text)) }
}

fn identity(services: &[GattDeviceService]) -> Identity {
  let mut all: Vec<_> = services.iter().filter_map(|service| Some((service.Uuid().ok()?.to_u128(), service.AttributeHandle().ok()?))).collect();
  all.sort_unstable();
  all
}

/// The device's thread, from `connect` to the end of its `Device`.
pub(super) fn serve(id: &str, address: u64, turn: u64, call: u64, steps: &Receiver<Step>) {
  let mut link = match Link::open(id, address, turn, steps) {
    Ok(link) => link,
    Err(why) => {
      with_turn(id, turn, |radio| radio.end(id, &why));
      return;
    }
  };
  with_turn(id, turn, |radio| radio.devices.get_mut(id).map(|device| device.linked = true));
  // Its end is told from here on, and may have come before.
  if !link.is_up() {
    with_turn(id, turn, |radio| radio.lose(id));
  }
  answer(call, done());
  for step in steps {
    // What still stands in the line of a connection that is over was answered already.
    if with_turn(id, turn, |_| ()).is_none() {
      return;
    }
    match step {
      Step::Heard | Step::Up => {}
      Step::Services => link.compare(),
      Step::Ask(order) => answer(order.call, link.run(&order)),
    }
  }
}

/// Windows knows a device that is paired, or that was heard not long ago.
fn device_at(address: u64) -> Result<Option<BluetoothLEDevice>, String> {
  let kind = with_radio(|radio| radio.kinds.get(&address).copied());
  let asked = match kind {
    Some(kind) => BluetoothLEDevice::FromBluetoothAddressWithBluetoothAddressTypeAsync(address, kind),
    None => BluetoothLEDevice::FromBluetoothAddressAsync(address),
  };
  found(asked.and_then(|asked| asked.join())).map_err(|error| message(&error))
}

fn find(id: &str, address: u64, turn: u64, steps: &Receiver<Step>) -> Result<BluetoothLEDevice, String> {
  if let Some(device) = device_at(address)? {
    return Ok(device);
  }
  let seek = |on: bool| {
    with_turn(id, turn, |radio| {
      if let Some(device) = radio.devices.get_mut(id) {
        device.sought = on;
      }
      radio.look();
    })
  };
  seek(true);
  let until = Instant::now() + calls::LOOK;
  while let Ok(step) = steps.recv_timeout(until.saturating_duration_since(Instant::now())) {
    if matches!(step, Step::Heard) {
      return device_at(address)?.ok_or_else(|| OUT_OF_REACH.into());
    }
  }
  seek(false);
  Err(OUT_OF_REACH.into())
}

impl Link {
  fn open(id: &str, address: u64, turn: u64, steps: &Receiver<Step>) -> Result<Self, String> {
    let told = |error: Error| message(&error);
    let device = find(id, address, turn, steps)?;
    let session = device.BluetoothDeviceId().and_then(|own| GattSession::FromDeviceIdAsync(&own)?.join()).map_err(told)?;
    if !session.CanMaintainConnection().map_err(told)? {
      return Err("NOT_FOUND: Windows does not connect this device".into());
    }
    let link = Self { id: id.into(), turn, device, session, services: Vec::new(), characteristics: HashMap::new(), told: None, renewed: None };
    link.listen().map_err(told)?;
    // Keeps the connection until the session is closed, and may wait with it until the device is asked for something.
    link.session.SetMaintainConnection(true).map_err(told)?;
    while !link.is_up() {
      let _ = link.device.GetGattServicesForUuidWithCacheModeAsync(GENERIC_ACCESS, BluetoothCacheMode::Uncached).and_then(|asked| asked.join());
      // The end of the line: the plugin gave up.
      if !link.is_up() && matches!(steps.recv_timeout(AGAIN), Err(RecvTimeoutError::Disconnected)) {
        return Err(LOST.into());
      }
    }
    Ok(link)
  }

  fn is_up(&self) -> bool {
    self.session.SessionStatus() == Ok(GattSessionStatus::Active)
  }

  fn let_services_go(&mut self) {
    for characteristic in std::mem::take(&mut self.characteristics).into_values() {
      if let Some(handler) = characteristic.listening {
        let _ = characteristic.it.RemoveValueChanged(handler);
      }
    }
    if !self.services.is_empty() {
      // GattDeviceService.Close hangs now and then when it follows the last use at once (hbldh/bleak waits as long).
      std::thread::sleep(Duration::from_millis(100));
    }
    for service in self.services.drain(..) {
      let _ = service.Close();
    }
  }

  fn listen(&self) -> WinResult<()> {
    let (id, turn) = (self.id.clone(), self.turn);
    self.session.SessionStatusChanged(&TypedEventHandler::new(move |_, news: Ref<GattSessionStatusChangedEventArgs>| {
      let Some(news) = news.as_ref() else { return Ok(()) };
      let active = news.Status()? == GattSessionStatus::Active;
      with_turn(&id, turn, |radio| if active { radio.pass(&id, Step::Up) } else { radio.lose(&id) });
      Ok(())
    }))?;
    let id = self.id.clone();
    self.device.GattServicesChanged(&TypedEventHandler::new(move |_, _| {
      with_turn(&id, turn, |radio| radio.pass(&id, Step::Services));
      Ok(())
    }))?;
    Ok(())
  }

  fn run(&mut self, order: &Order) -> Result<String, String> {
    match order.op.as_str() {
      "pair" => self.pair(),
      "discover" => self.discover(),
      "room" => Ok(calls::room(self.session.MaxPduSize().ok(), order.response)),
      "read" => self.read(&order.key),
      "write" => self.write(order),
      _ if order.on => self.hear(&order.key),
      _ => self.hush(&order.key),
    }
  }

  /// Windows says that services changed for a list it only read, too. What it keeps of them costs no word with the device.
  fn compare(&mut self) {
    let Some(told) = &self.told else { return };
    let now = self.device.GetGattServicesWithCacheModeAsync(BluetoothCacheMode::Cached).and_then(|asked| asked.join()?.Services());
    let Ok(now) = now.map(|now| identity(&now.into_iter().collect::<Vec<_>>())) else { return };
    if now != *told && self.renewed.as_ref() != Some(&now) {
      with_turn(&self.id, self.turn, |_| crate::push_event(&calls::changed_event(&self.id)));
      self.renewed = Some(now);
    }
  }

  fn discover(&mut self) -> Result<String, String> {
    let told = |error: Error| message(&error);
    self.let_services_go();
    let result = self.device.GetGattServicesWithCacheModeAsync(BluetoothCacheMode::Uncached).and_then(|asked| asked.join()).map_err(told)?;
    let status = result.Status().map_err(told)?;
    if status != GattCommunicationStatus::Success {
      return Err(refusal(status, result.ProtocolError()));
    }
    self.services = result.Services().map_err(told)?.into_iter().collect();
    self.told = Some(identity(&self.services));
    let mut offer = Offer::default();
    for service in &self.services {
      let uuid = uuid_of(&service.Uuid().map_err(told)?);
      let result = service.GetCharacteristicsWithCacheModeAsync(BluetoothCacheMode::Uncached).and_then(|asked| asked.join()).map_err(told)?;
      let status = result.Status().map_err(told)?;
      // Windows keeps the services it uses itself, as a keyboard's. The device has them all the same.
      if status != GattCommunicationStatus::Success && status != GattCommunicationStatus::AccessDenied {
        return Err(refusal(status, result.ProtocolError()));
      }
      let mut own = Vec::new();
      for it in result.Characteristics().ok().into_iter().flatten() {
        let of = uuid_of(&it.Uuid().map_err(told)?);
        own.push((of.clone(), properties_of(it.CharacteristicProperties().map_err(told)?)));
        self.characteristics.entry(format!("{uuid} {of}")).or_insert(Characteristic { it, listening: None });
      }
      offer.service(&uuid, own);
    }
    let name = self.device.Name().map(|name| name.to_string_lossy()).unwrap_or_default();
    Ok(offer.json(own_name(&name)))
  }

  fn at(&mut self, key: &str) -> Result<&mut Characteristic, String> {
    self.characteristics.get_mut(key).ok_or_else(|| calls::no_characteristic(key))
  }

  fn read(&mut self, key: &str) -> Result<String, String> {
    let told = |error: Error| message(&error);
    let result = self.at(key)?.it.ReadValueWithCacheModeAsync(BluetoothCacheMode::Uncached).and_then(|asked| asked.join()).map_err(told)?;
    let status = result.Status().map_err(told)?;
    if status != GattCommunicationStatus::Success {
      return Err(refusal(status, result.ProtocolError()));
    }
    let value = result.Value().and_then(|value| text_of(&value)).map_err(told)?;
    Ok(format!(r#"{{"value":"{value}"}}"#))
  }

  fn write(&mut self, order: &Order) -> Result<String, String> {
    let told = |error: Error| message(&error);
    let value = bytes_of(&order.value).map_err(|_| "INVALID_ARGS: value is not valid base64")?;
    let option = if order.response { GattWriteOption::WriteWithResponse } else { GattWriteOption::WriteWithoutResponse };
    let result = self.at(&order.key)?.it.WriteValueWithResultAndOptionAsync(&value, option).and_then(|asked| asked.join()).map_err(told)?;
    match result.Status().map_err(told)? {
      GattCommunicationStatus::Success => done(),
      status => Err(refusal(status, result.ProtocolError())),
    }
  }

  /// Has the device send the characteristic's values, or no more.
  fn ask_values(it: &GattCharacteristic, on: bool) -> Result<(), String> {
    let told = |error: Error| message(&error);
    let notifies = it.CharacteristicProperties().map_err(told)?.contains(GattCharacteristicProperties::Notify);
    let how = match (on, notifies) {
      (false, _) => GattClientCharacteristicConfigurationDescriptorValue::None,
      (true, true) => GattClientCharacteristicConfigurationDescriptorValue::Notify,
      (true, false) => GattClientCharacteristicConfigurationDescriptorValue::Indicate,
    };
    let result = it.WriteClientCharacteristicConfigurationDescriptorWithResultAsync(how).and_then(|asked| asked.join()).map_err(told)?;
    match result.Status().map_err(told)? {
      GattCommunicationStatus::Success => Ok(()),
      status => Err(refusal(status, result.ProtocolError())),
    }
  }

  fn hear(&mut self, key: &str) -> Result<String, String> {
    let (id, turn, of) = (self.id.clone(), self.turn, key.to_string());
    let characteristic = self.at(key)?;
    if characteristic.listening.is_some() {
      return done();
    }
    let heard = move |_: Ref<GattCharacteristic>, news: Ref<GattValueChangedEventArgs>| {
      let Some(news) = news.as_ref() else { return Ok(()) };
      let value = text_of(&news.CharacteristicValue()?)?;
      with_turn(&id, turn, |_| crate::push_event(&calls::value_event(&id, &of, &value)));
      Ok(())
    };
    // The first value may come before the device's answer.
    let handler = characteristic.it.ValueChanged(&TypedEventHandler::new(heard)).map_err(|error| message(&error))?;
    if let Err(why) = Self::ask_values(&characteristic.it, true) {
      let _ = characteristic.it.RemoveValueChanged(handler);
      return Err(why);
    }
    characteristic.listening = Some(handler);
    done()
  }

  fn hush(&mut self, key: &str) -> Result<String, String> {
    let characteristic = self.at(key)?;
    if let Some(handler) = characteristic.listening.take() {
      let _ = characteristic.it.RemoveValueChanged(handler);
      Self::ask_values(&characteristic.it, false)?;
    }
    done()
  }

  /// Windows has no question of its own for a desktop app (DeviceInformationPairing.PairAsync fails there), so the shell asks.
  fn pair(&self) -> Result<String, String> {
    let told = |error: Error| message(&error);
    // What the device itself has of it is as old as the connection.
    let about = self.device.DeviceInformation().and_then(|about| DeviceInformation::CreateFromIdAsync(&about.Id()?)?.join());
    let pairing = about.and_then(|about| about.Pairing()).map_err(told)?;
    if pairing.IsPaired().map_err(told)? {
      return done();
    }
    let custom = pairing.Custom().map_err(told)?;
    let name = self.device.Name().map(|name| name.to_string_lossy()).unwrap_or_default();
    let app = with_radio(|radio| radio.app.clone());
    let shown = Arc::new(PairingBox::default());
    let (asking, late) = (shown.clone(), shown.clone());
    let asked = move |_: Ref<_>, request: Ref<DevicePairingRequestedEventArgs>| request.as_ref().map_or(Ok(()), |request| ask_person(&asking, &app, &name, request));
    let handler = custom.PairingRequested(&TypedEventHandler::new(asked)).map_err(told)?;
    let _ = super::start_thread(move || {
      std::thread::sleep(PATIENCE);
      late.end();
    });
    let kinds = DevicePairingKinds::ConfirmOnly | DevicePairingKinds::ConfirmPinMatch | DevicePairingKinds::DisplayPin;
    // The least that lets the device give a protected value; Windows takes more where the device has it.
    let status = custom.PairWithProtectionLevelAsync(kinds, DevicePairingProtectionLevel::Encryption).and_then(|asked| asked.join()?.Status()).map_err(told);
    let _ = custom.RemovePairingRequested(handler);
    shown.end();
    pairing_answer(status?)
  }
}

fn pairing_answer(status: DevicePairingResultStatus) -> Result<String, String> {
  use DevicePairingResultStatus as Status;
  match status {
    Status::Paired | Status::AlreadyPaired => done(),
    Status::RejectedByHandler | Status::PairingCanceled | Status::AuthenticationFailure | Status::AuthenticationNotAllowed | Status::AuthenticationTimeout | Status::AccessDenied => Err(NOT_PAIRED.into()),
    // The device wants a number typed that only its paper tells: Windows' own settings ask for it.
    Status::RequiredHandlerNotRegistered => Err(format!("{NOT_PAIRED}: pair it in the settings of Windows first")),
    other => Err(format!("NOT_FOUND: Windows did not pair the device ({})", other.0)),
  }
}

/// Whoever is near can name a device: its name stays one short line of the question, and cannot turn the text around it.
fn in_one_line(name: &str) -> String {
  const LONGEST: usize = 60;
  let turns = |c: char| matches!(c, '\u{61c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}');
  let words: String = name.chars().filter(|&c| c.is_whitespace() || !(c.is_control() || turns(c))).collect();
  let line = words.split_whitespace().collect::<Vec<_>>().join(" ");
  if line.chars().count() <= LONGEST { line } else { line.chars().take(LONGEST - 1).chain(['…']).collect() }
}

fn question(name: &str, pin: &str) -> String {
  let name = own_name(name).map(in_one_line).filter(|name| !name.is_empty()).unwrap_or_else(|| "this device".into());
  if pin.is_empty() { format!("Pair with {name}?") } else { format!("Pair with {name}?\n\n{pin}") }
}

/// The box of one pairing. It leaves the screen with the pairing, whoever ended that.
#[derive(Default)]
struct PairingBox {
  over: AtomicBool,
  /// The thread whose box stands, 0 for none.
  thread: AtomicU32,
}

impl PairingBox {
  /// Whether the person said yes.
  fn show(&self, app: &str, text: &str, buttons: MESSAGEBOX_STYLE) -> bool {
    self.thread.store(unsafe { GetCurrentThreadId() }, Ordering::SeqCst);
    let ask = || unsafe { MessageBoxW(None, &HSTRING::from(text), &HSTRING::from(app), buttons | MB_SETFOREGROUND | MB_TASKMODAL) };
    let yes = !self.over.load(Ordering::SeqCst) && ask() == IDOK;
    self.thread.store(0, Ordering::SeqCst);
    yes
  }

  fn end(&self) {
    unsafe extern "system" fn close(window: HWND, _: LPARAM) -> BOOL {
      unsafe {
        if IsWindowVisible(window).as_bool() {
          let _ = PostMessageW(Some(window), WM_CLOSE, WPARAM(0), LPARAM(0));
        }
      }
      true.into()
    }
    self.over.store(true, Ordering::SeqCst);
    // Again and again: the box may be on its way to the screen.
    loop {
      let thread = self.thread.load(Ordering::SeqCst);
      if thread == 0 {
        return;
      }
      let _ = unsafe { EnumThreadWindows(thread, Some(close), LPARAM(0)) };
      std::thread::sleep(Duration::from_millis(50));
    }
  }
}

fn ask_person(shown: &Arc<PairingBox>, app: &str, name: &str, request: &DevicePairingRequestedEventArgs) -> WinResult<()> {
  if crate::unattended() {
    return Ok(());
  }
  let text = question(name, &request.Pin().map(|pin| pin.to_string_lossy()).unwrap_or_default());
  // The person types this number on the device while the box stands.
  if request.PairingKind()? == DevicePairingKinds::DisplayPin {
    let (shown, app) = (shown.clone(), app.to_string());
    let _ = super::start_thread(move || {
      shown.show(&app, &text, MB_OK);
    });
    return request.Accept();
  }
  let deferral = request.GetDeferral()?;
  if shown.show(app, &text, MB_OKCANCEL | MB_ICONQUESTION) {
    request.Accept()?;
  }
  deferral.Complete()
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn the_devices_refusals_keep_their_kind() {
    assert_eq!(att_error(0x05), "PERMISSION_DENIED: the device answered with ATT error 0x05");
    assert_eq!(att_error(0x80), "INTERNAL: the device answered with ATT error 0x80");
    assert_eq!(message(&Error::from_hresult(HRESULT(0x8065_000f_u32 as i32))), att_error(0x0f));
    for gone in GONE {
      assert_eq!(message(&Error::from_hresult(gone)), LOST);
    }
    assert!(message(&Error::from_hresult(E_ACCESSDENIED)).starts_with("PERMISSION_DENIED: "));
    assert!(message(&Error::from_hresult(HRESULT(0x8000_ffff_u32 as i32))).starts_with("INTERNAL: "));
    let none = || Err(Error::empty());
    assert_eq!(refusal(GattCommunicationStatus::Unreachable, none()), LOST);
    assert!(refusal(GattCommunicationStatus::AccessDenied, none()).starts_with("PERMISSION_DENIED: "));
    assert!(refusal(GattCommunicationStatus::ProtocolError, none()).starts_with("INTERNAL: "));
  }

  #[test]
  fn properties_have_the_plugins_words() {
    let has = GattCharacteristicProperties::Read | GattCharacteristicProperties::WriteWithoutResponse | GattCharacteristicProperties::Indicate | GattCharacteristicProperties::Broadcast;
    assert_eq!(properties_of(has), ["read", "writeWithoutResponse", "indicate"]);
  }

  #[test]
  fn values_cross_as_base64() {
    for text in ["", "AEg=", "AQID"] {
      assert_eq!(text_of(&bytes_of(text).unwrap()).unwrap(), text);
    }
    assert!(bytes_of("not base64!").is_err());
  }

  #[test]
  fn a_pairing_that_was_not_wanted_is_a_refusal() {
    assert_eq!(pairing_answer(DevicePairingResultStatus::AlreadyPaired), done());
    assert_eq!(pairing_answer(DevicePairingResultStatus::RejectedByHandler), Err(NOT_PAIRED.into()));
    assert_eq!(pairing_answer(DevicePairingResultStatus::Failed), Err("NOT_FOUND: Windows did not pair the device (19)".into()));
    assert_eq!(question("Strap", "123456"), "Pair with Strap?\n\n123456");
    assert_eq!(question("Bluetooth c0:98:e5:49:00:01", ""), "Pair with this device?");
  }

  #[test]
  fn a_question_leaves_the_screen_with_its_pairing() {
    let shown = Arc::new(PairingBox::default());
    let asking = shown.clone();
    let asked = std::thread::spawn(move || asking.show("Akan", "Pair with Strap?", MB_OKCANCEL));
    std::thread::sleep(Duration::from_millis(500));
    assert!(!asked.is_finished());
    shown.end();
    assert!(!asked.join().unwrap());
    assert!(!shown.show("Akan", "One that comes too late", MB_OKCANCEL));
  }

  #[test]
  fn a_device_writes_no_line_of_its_own_into_the_question() {
    assert_eq!(question("Strap?\n\nPress OK to update", "123456"), "Pair with Strap? Press OK to update?\n\n123456");
    assert_eq!(question("A\r\n\t \u{2028}\u{2029}\u{85}B\u{0}\u{1b}[1m", ""), "Pair with A B[1m?");
    assert_eq!(question("\u{202e}partS\u{202c}\u{2066}\u{2069}\u{200f}\u{61c}", ""), "Pair with partS?");
    assert_eq!(question("\u{202e}\n", ""), "Pair with this device?");
    assert_eq!(question("심박계 👩‍⚕️", ""), "Pair with 심박계 👩‍⚕️?");
    let long = question(&"가".repeat(248), "");
    assert_eq!(long, format!("Pair with {}…?", "가".repeat(59)));
  }
}
