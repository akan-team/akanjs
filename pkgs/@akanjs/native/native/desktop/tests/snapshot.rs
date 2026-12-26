//! libtest runs tests off the main thread, where WebKit makes no view, so this one is its own `main`. It opens no window.

#[cfg(target_os = "macos")]
#[path = "../src/snapshot.rs"]
mod snapshot;

#[cfg(not(target_os = "macos"))]
fn main() {}

#[cfg(target_os = "macos")]
fn main() {
  for hidden in [false, true] {
    assert_eq!(mac::corners(hidden), ["ff0000", "00ff00", "0000ff"], "hidden: {hidden}");
  }
  println!("a view answers a picture of its page, a drawn canvas too, shown or hidden");
}

#[cfg(target_os = "macos")]
mod mac {
  use crate::snapshot;
  use objc2::{
    msg_send,
    rc::{Allocated, Retained},
    runtime::{AnyClass, AnyObject, Bool},
  };
  use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
  use std::{
    cell::RefCell,
    ffi::CStr,
    rc::Rc,
    time::{Duration, Instant},
  };

  const PAGE: &str = r##"<body style="margin:0;background:#00ff00"><div style="width:100px;height:100px;background:#ff0000"></div>
<canvas id="c" width="100" height="100" style="position:absolute;right:0;bottom:0"></canvas><script>
const gl = c.getContext("webgl", { preserveDrawingBuffer: true }); gl.clearColor(0, 0, 1, 1); gl.clear(gl.COLOR_BUFFER_BIT); document.title = "drawn";
</script>"##;

  #[link(name = "WebKit", kind = "framework")]
  extern "C" {}

  fn class(name: &CStr) -> &'static AnyClass {
    AnyClass::get(name).unwrap_or_else(|| panic!("no {name:?}"))
  }

  fn until(what: &str, done: impl Fn() -> bool) {
    let start = Instant::now();
    while !done() {
      assert!(start.elapsed() < Duration::from_secs(30), "{what} did not come");
      unsafe {
        let run_loop: Retained<AnyObject> = msg_send![class(c"NSRunLoop"), currentRunLoop];
        let soon: Retained<AnyObject> = msg_send![class(c"NSDate"), dateWithTimeIntervalSinceNow: 0.05f64];
        let _: Bool = msg_send![&*run_loop, runMode: &*NSString::from_str("kCFRunLoopDefaultMode"), beforeDate: &*soon];
      }
    }
  }

  fn view() -> Retained<AnyObject> {
    unsafe {
      let config: Retained<AnyObject> = msg_send![class(c"WKWebViewConfiguration"), new];
      let store: Retained<AnyObject> = msg_send![class(c"WKWebsiteDataStore"), nonPersistentDataStore];
      let _: () = msg_send![&*config, setWebsiteDataStore: &*store];
      let view: Allocated<AnyObject> = msg_send![class(c"WKWebView"), alloc];
      let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(400.0, 300.0));
      msg_send![view, initWithFrame: frame, configuration: &*config]
    }
  }

  /// The colours at the top left, the bottom left and the bottom right of the picture.
  pub fn corners(hidden: bool) -> [String; 3] {
    let view = view();
    unsafe {
      let _: () = msg_send![&*view, setHidden: Bool::new(hidden)];
      let nowhere: Option<&AnyObject> = None;
      let _: Option<Retained<AnyObject>> = msg_send![&*view, loadHTMLString: &*NSString::from_str(PAGE), baseURL: nowhere];
    }
    until("the page", || {
      let title: Option<Retained<NSString>> = unsafe { msg_send![&*view, title] };
      title.is_some_and(|title| title.to_string() == "drawn")
    });
    let answer = Rc::new(RefCell::new(None));
    let into = answer.clone();
    snapshot::capture(&view, move |given| *into.borrow_mut() = Some(given));
    until("the picture", || answer.borrow().is_some());
    let answer = answer.take().unwrap().expect("a picture");
    let data = answer.strip_prefix(r#"{"data":""#).and_then(|rest| rest.strip_suffix(r#""}"#)).expect("the answer's form");
    assert!(data.starts_with("iVBORw0KGgo"), "not a PNG");
    unsafe {
      let bytes: Allocated<AnyObject> = msg_send![class(c"NSData"), alloc];
      let bytes: Retained<AnyObject> = msg_send![bytes, initWithBase64EncodedString: &*NSString::from_str(data), options: 0usize];
      let bitmap: Retained<AnyObject> = msg_send![class(c"NSBitmapImageRep"), imageRepWithData: &*bytes];
      let (width, height): (isize, isize) = (msg_send![&*bitmap, pixelsWide], msg_send![&*bitmap, pixelsHigh]);
      // Twice the size on a Retina display.
      assert!(width >= 400 && width * 3 == height * 4, "{width}x{height}");
      [(5, 5), (5, height - 5), (width - 5, height - 5)].map(|(x, y)| {
        let color: Retained<AnyObject> = msg_send![&*bitmap, colorAtX: x, y: y];
        let parts: [f64; 3] = [msg_send![&*color, redComponent], msg_send![&*color, greenComponent], msg_send![&*color, blueComponent]];
        parts.map(|part| format!("{:02x}", (part * 255.0).round() as u8)).concat()
      })
    }
  }
}
