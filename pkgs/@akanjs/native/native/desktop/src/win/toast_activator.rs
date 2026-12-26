//! A toast's click: Windows asks for the COM class the app is registered with (`CustomActivator` in the user's
//! registry, notify.rs, or `windows.toastNotificationActivation` in the manifest of an .msix,
//! packages/cli/src/platforms/windows-msix.ts) and calls Activate with the text the clicked part of the toast carries.
//! While the app runs it is this process that answers; else Windows starts the app, which registers the class at launch
//! (the plugin's first notify.* op) and is then called.

use std::collections::HashMap;
use std::sync::mpsc;

use windows::core::{implement, ComObjectInner, IUnknown, Interface, Ref, BOOL, GUID, PCWSTR};
use windows::Win32::Foundation::{CLASS_E_NOAGGREGATION, E_POINTER};
use windows::Win32::System::Com::{CoInitializeEx, CoRegisterClassObject, IClassFactory, IClassFactory_Impl, CLSCTX_LOCAL_SERVER, COINIT_MULTITHREADED, REGCLS_MULTIPLEUSE};
use windows::Win32::UI::Notifications::{INotificationActivationCallback, INotificationActivationCallback_Impl, NOTIFICATION_USER_INPUT_DATA};

/// Called with the text of the clicked part of a toast and what stands in its fields by their names, on a thread of COM's.
type Clicked = fn(&str, &HashMap<String, String>);

#[implement(INotificationActivationCallback)]
struct Activator {
  clicked: Clicked,
}

impl INotificationActivationCallback_Impl for Activator_Impl {
  fn Activate(&self, _app: &PCWSTR, launch: &PCWSTR, data: *const NOTIFICATION_USER_INPUT_DATA, count: u32) -> windows::core::Result<()> {
    if launch.is_null() {
      return Ok(());
    }
    let fields = if data.is_null() { &[] } else { unsafe { std::slice::from_raw_parts(data, count as usize) } };
    let typed = fields.iter().filter(|field| !field.Key.is_null() && !field.Value.is_null());
    let typed = typed.map(|field| Ok((unsafe { field.Key.to_string() }?, unsafe { field.Value.to_string() }?))).collect::<windows::core::Result<_>>()?;
    (self.clicked)(&unsafe { launch.to_string() }?, &typed);
    Ok(())
  }
}

#[implement(IClassFactory)]
struct Factory {
  clicked: Clicked,
}

impl IClassFactory_Impl for Factory_Impl {
  fn CreateInstance(&self, outer: Ref<IUnknown>, iid: *const GUID, object: *mut *mut core::ffi::c_void) -> windows::core::Result<()> {
    if object.is_null() || iid.is_null() {
      return Err(E_POINTER.into());
    }
    if outer.is_some() {
      return Err(CLASS_E_NOAGGREGATION.into());
    }
    let activator: IUnknown = Activator { clicked: self.clicked }.into_object().into_interface();
    unsafe { activator.query(iid, object) }.ok()
  }

  fn LockServer(&self, _lock: BOOL) -> windows::core::Result<()> {
    Ok(())
  }
}

/// Registers the class `clsid` for as long as the process runs.
pub fn register(clsid: &str, clicked: Clicked) -> Result<(), String> {
  let class = GUID::try_from(clsid).map_err(|_| format!("INTERNAL: {clsid} is no COM class id"))?;
  let (done, answer) = mpsc::channel();
  let serve = move || {
    let registered = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.ok().and_then(|()| {
      let factory: IClassFactory = Factory { clicked }.into();
      unsafe { CoRegisterClassObject(&class, &factory, CLSCTX_LOCAL_SERVER, REGCLS_MULTIPLEUSE) }
    });
    let lasting = registered.is_ok();
    let _ = done.send(registered.map(|_| ()));
    // The class is gone with the apartment, which lives as long as a thread in it.
    while lasting {
      std::thread::park();
    }
  };
  std::thread::Builder::new().name("akan-native toast clicks".into()).spawn(serve).map_err(|e| format!("INTERNAL: no thread for notification clicks: {e}"))?;
  answer
    .recv()
    .map_err(|e| format!("INTERNAL: notification clicks: {e}"))?
    .map_err(|e| format!("INTERNAL: CoRegisterClassObject failed: {} ({})", e.message(), e.code()))
}
