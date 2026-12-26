//! The jump list on Windows (shortcuts plugin), the tasks of the app's taskbar button and Start entry:
//!   shortcuts.set {items: [{"id","label"}], argument} → null   an empty list takes it away
//! Windows keeps the list while the app does not run, and starts the app with `argument` and the task's id after it,
//! which the plugin host reads (packages/desktop/src/shortcuts.ts). The ids hold no space and no quote (percent-encoded).
//!
//! The list belongs to the process's AppUserModelID, which has to be named when the process set one of its own
//! (notify.rs claim_app_id; ICustomDestinationList::SetAppID, Microsoft Learn). A task shows PKEY_Title, not a name.

use windows::core::{Interface, GUID, HSTRING, PCWSTR};
use windows::Win32::Foundation::PROPERTYKEY;
use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
use windows::Win32::System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Shell::Common::{IObjectArray, IObjectCollection};
use windows::Win32::UI::Shell::PropertiesSystem::IPropertyStore;
use windows::Win32::UI::Shell::{
  DestinationList, EnumerableObjectCollection, GetCurrentProcessExplicitAppUserModelID, ICustomDestinationList, IShellLinkW, ShellLink,
};

use crate::json::V;

/// PKEY_Title (propkey.h).
const TITLE: PROPERTYKEY = PROPERTYKEY { fmtid: GUID::from_u128(0xf29f85e0_4ff9_1068_ab91_08002b27b3d9), pid: 2 };

pub fn shell_op(op: &str, cmd: &V) -> Option<Result<String, String>> {
  (op == "shortcuts.set").then(|| set(cmd).map(|()| "null".into()))
}

fn set(cmd: &V) -> Result<(), String> {
  let Some(V::Arr(items)) = cmd.get("items") else { return Err("items must be an array".into()) };
  let text = |from: &V, key: &str| from.get(key).and_then(|v| v.as_str()).map(HSTRING::from).ok_or_else(|| format!("{key} is required"));
  let argument = text(cmd, "argument")?;
  let tasks = items
    .iter()
    .map(|item| Ok((HSTRING::from(format!("{argument}{}", text(item, "id")?)), text(item, "label")?)))
    .collect::<Result<Vec<_>, String>>()?;
  let exe = std::env::current_exe().map_err(|e| format!("INTERNAL: the app's path is unknown: {e}"))?;
  show(&HSTRING::from(exe.as_os_str()), &tasks).map_err(|e| format!("INTERNAL: the jump list: {} ({})", e.message(), e.code()))
}

fn show(exe: &HSTRING, tasks: &[(HSTRING, HSTRING)]) -> windows::core::Result<()> {
  let id = own_app_id();
  let id = id.as_ref().map_or(PCWSTR::null(), |id| PCWSTR(id.as_ptr()));
  // COM is initialized on this thread (tao's OleInitialize, wry's CoInitializeEx).
  unsafe {
    let list: ICustomDestinationList = CoCreateInstance(&DestinationList, None, CLSCTX_INPROC_SERVER)?;
    if tasks.is_empty() {
      return list.DeleteList(id);
    }
    if !id.is_null() {
      list.SetAppID(id)?;
    }
    let _: IObjectArray = list.BeginList(&mut 0)?;
    let links: IObjectCollection = CoCreateInstance(&EnumerableObjectCollection, None, CLSCTX_INPROC_SERVER)?;
    for (arguments, label) in tasks {
      links.AddObject(&link(exe, arguments, label)?)?;
    }
    list.AddUserTasks(&links)?;
    list.CommitList()
  }
}

unsafe fn link(exe: &HSTRING, arguments: &HSTRING, label: &HSTRING) -> windows::core::Result<IShellLinkW> {
  let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
  link.SetPath(exe)?;
  link.SetArguments(arguments)?;
  link.SetIconLocation(exe, 0)?;
  let store: IPropertyStore = link.cast()?;
  store.SetValue(&TITLE, &PROPVARIANT::from(label.to_string().as_str()))?;
  store.Commit()?;
  Ok(link)
}

fn own_app_id() -> Option<HSTRING> {
  unsafe {
    let id = GetCurrentProcessExplicitAppUserModelID().ok()?;
    let own = id.to_hstring();
    CoTaskMemFree(Some(id.0 as *const _));
    Some(own)
  }
}
