//! What BlueZ has told of its objects: https://git.kernel.org/pub/scm/bluetooth/bluez.git/tree/doc (org.bluez.*.rst).
//! A device is /org/bluez/hci0/dev_C0_98_E5_49_00_01, and what it offers lies below it:
//! …/service000a, …/service000a/char000b, the numbers being the handles in the device's own order.

use std::collections::{BTreeMap, HashMap};

use gtk::glib::{variant::ObjectPath, Variant};

pub const ADAPTER: &str = "org.bluez.Adapter1";
pub const DEVICE: &str = "org.bluez.Device1";
pub const SERVICE: &str = "org.bluez.GattService1";
pub const CHARACTERISTIC: &str = "org.bluez.GattCharacteristic1";

type Properties = HashMap<String, Variant>;

/// By path, then by interface.
#[derive(Default)]
pub struct Objects(BTreeMap<String, HashMap<String, Properties>>);

/// a{sv}
fn properties(all: &Variant) -> Properties {
  all.iter().filter_map(|entry| Some((entry.child_value(0).str()?.to_string(), entry.child_value(1).as_variant()?))).collect()
}

/// a{sa{sv}}
fn interfaces(all: &Variant) -> HashMap<String, Properties> {
  all.iter().filter_map(|entry| Some((entry.child_value(0).str()?.to_string(), properties(&entry.child_value(1))))).collect()
}

impl Objects {
  /// The answer of GetManagedObjects, (a{oa{sa{sv}}}).
  pub fn all(answer: &Variant) -> Self {
    let objects = answer.child_value(0);
    Self(objects.iter().filter_map(|entry| Some((entry.child_value(0).str()?.to_string(), interfaces(&entry.child_value(1))))).collect())
  }

  /// InterfacesAdded, (oa{sa{sv}}): the path, and the interfaces that came.
  pub fn add(&mut self, news: &Variant) -> Option<(String, Vec<String>)> {
    let path = news.child_value(0).str()?.to_string();
    let added = interfaces(&news.child_value(1));
    let names = added.keys().cloned().collect();
    self.0.entry(path.clone()).or_default().extend(added);
    Some((path, names))
  }

  /// InterfacesRemoved, (oas).
  pub fn remove(&mut self, news: &Variant) -> Option<(String, Vec<String>)> {
    let (path, names) = news.get::<(ObjectPath, Vec<String>)>()?;
    let path = path.as_str().to_string();
    if let Some(object) = self.0.get_mut(&path) {
      object.retain(|name, _| !names.contains(name));
      if object.is_empty() {
        self.0.remove(&path);
      }
    }
    Some((path, names))
  }

  /// PropertiesChanged, (sa{sv}as): the interface, and the properties that have a new value.
  pub fn change(&mut self, path: &str, news: &Variant) -> Option<(String, Vec<String>)> {
    let interface = news.child_value(0).str()?.to_string();
    let changed = properties(&news.child_value(1));
    let names = changed.keys().cloned().collect();
    let object = self.0.get_mut(path)?.get_mut(&interface)?;
    for gone in news.child_value(2).get::<Vec<String>>()? {
      object.remove(&gone);
    }
    object.extend(changed);
    Some((interface, names))
  }

  pub fn set(&mut self, path: &str, interface: &str, name: &str, value: Variant) {
    if let Some(object) = self.0.get_mut(path).and_then(|object| object.get_mut(interface)) {
      object.insert(name.into(), value);
    }
  }

  fn get(&self, path: &str, interface: &str, name: &str) -> Option<&Variant> {
    self.0.get(path)?.get(interface)?.get(name)
  }

  pub fn flag(&self, path: &str, interface: &str, name: &str) -> bool {
    self.get(path, interface, name).and_then(Variant::get::<bool>).unwrap_or(false)
  }

  pub fn text(&self, path: &str, interface: &str, name: &str) -> Option<&str> {
    self.get(path, interface, name)?.str()
  }

  fn list(&self, path: &str, interface: &str, name: &str) -> Vec<String> {
    self.get(path, interface, name).and_then(Variant::get::<Vec<String>>).unwrap_or_default()
  }

  fn has(&self, path: &str, interface: &str) -> bool {
    self.0.get(path).is_some_and(|object| object.contains_key(interface))
  }

  /// The adapter to use: one that is on, `now` before another, and only one that can look for devices.
  pub fn adapter(&self, now: Option<&str>) -> Option<String> {
    let usable = |path: &str| match self.get(path, ADAPTER, "Roles") {
      Some(_) => self.list(path, ADAPTER, "Roles").iter().any(|role| role == "central"),
      None => true,
    };
    let all: Vec<&String> = self.0.keys().filter(|path| self.has(path, ADAPTER) && usable(path)).collect();
    let on = |path: &&&String| self.flag(path, ADAPTER, "Powered");
    let current = || all.iter().find(|path| Some(path.as_str()) == now);
    current().filter(on).or_else(|| all.iter().find(on)).or_else(current).or_else(|| all.first()).map(|path| path.to_string())
  }

  /// The device with this address, as this adapter knows it.
  pub fn device(&self, adapter: &str, id: &str) -> Option<String> {
    self.below(adapter).find(|path| self.text(path, DEVICE, "Address") == Some(id)).map(str::to_string)
  }

  /// Paths below this one, in the order of their names.
  fn below<'a>(&'a self, path: &str) -> impl Iterator<Item = &'a str> {
    let start = format!("{path}/");
    self.0.range(start.clone()..).map(|(path, _)| path.as_str()).take_while(move |path| path.starts_with(&start))
  }

  pub fn services_below<'a>(&'a self, device: &str) -> impl Iterator<Item = &'a str> {
    self.below(device).filter(|path| self.has(path, SERVICE))
  }

  pub fn characteristics_below<'a>(&'a self, path: &str) -> impl Iterator<Item = &'a str> {
    self.below(path).filter(|path| self.has(path, CHARACTERISTIC))
  }

  pub fn uuid(&self, path: &str, interface: &str) -> String {
    self.text(path, interface, "UUID").unwrap_or_default().to_lowercase()
  }

  /// What a characteristic can, in the plugin's words. BlueZ names more: "encrypt-read" stands beside "read".
  pub fn properties(&self, path: &str) -> Vec<&'static str> {
    let flags = self.list(path, CHARACTERISTIC, "Flags");
    let names = [("read", "read"), ("write", "write"), ("write-without-response", "writeWithoutResponse"), ("notify", "notify"), ("indicate", "indicate")];
    names.into_iter().filter(|(flag, _)| flags.iter().any(|has| has == flag)).map(|(_, name)| name).collect()
  }

  /// The largest packet of the device's connection. BlueZ says it with each characteristic, from 5.62 on.
  pub fn mtu(&self, device: &str) -> Option<u16> {
    self.characteristics_below(device).find_map(|path| self.get(path, CHARACTERISTIC, "MTU")?.get::<u16>())
  }

  pub fn rssi(&self, device: &str) -> Option<i16> {
    self.get(device, DEVICE, "RSSI")?.get::<i16>()
  }

  pub fn services_of(&self, device: &str) -> Vec<String> {
    self.list(device, DEVICE, "UUIDs").iter().map(|uuid| uuid.to_lowercase()).collect()
  }

  pub fn bytes(&self, characteristic: &str) -> Option<&[u8]> {
    self.get(characteristic, CHARACTERISTIC, "Value")?.fixed_array::<u8>().ok()
  }
}
