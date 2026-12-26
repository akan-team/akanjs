//! The picture of an external view on macOS, as Page.captureScreenshot answers it: a base64 PNG in `data`.

use std::cell::Cell;

use block2::RcBlock;
use objc2::{
  msg_send,
  rc::{autoreleasepool, Retained},
  runtime::{AnyClass, AnyObject, Bool},
};
use objc2_foundation::NSString;

/// NSBitmapImageFileTypePNG
const PNG: usize = 4;

fn png(image: &AnyObject) -> Option<String> {
  let tiff: Option<Retained<AnyObject>> = unsafe { msg_send![image, TIFFRepresentation] };
  let bitmap: Option<Retained<AnyObject>> = unsafe { msg_send![AnyClass::get(c"NSBitmapImageRep")?, imageRepWithData: &*tiff?] };
  let options: Retained<AnyObject> = unsafe { msg_send![AnyClass::get(c"NSDictionary")?, new] };
  let data: Option<Retained<AnyObject>> = unsafe { msg_send![&*bitmap?, representationUsingType: PNG, properties: &*options] };
  let text: Retained<NSString> = unsafe { msg_send![&*data?, base64EncodedStringWithOptions: 0usize] };
  Some(text.to_string())
}

/// `webview` is a WKWebView, painted as its page is now, hidden or covered as it may be.
pub fn capture(webview: &AnyObject, done: impl FnOnce(Result<String, String>) + 'static) {
  let Some(class) = AnyClass::get(c"WKSnapshotConfiguration") else {
    return done(Err("INTERNAL: WKSnapshotConfiguration is not available".into()));
  };
  let config: Retained<AnyObject> = unsafe { msg_send![class, new] };
  // The default waits for the next drawing on the screen, where a hidden view has none.
  let _: () = unsafe { msg_send![&*config, setAfterScreenUpdates: Bool::NO] };
  let done = Cell::new(Some(done));
  let handler = RcBlock::new(move |image: *mut AnyObject, error: *mut AnyObject| {
    let Some(done) = done.take() else { return };
    done(autoreleasepool(|_| match (unsafe { image.as_ref() }.and_then(png), unsafe { error.as_ref() }) {
      (Some(data), _) => Ok(format!(r#"{{"data":"{data}"}}"#)),
      (None, Some(error)) => {
        let why: Retained<NSString> = unsafe { msg_send![error, localizedDescription] };
        Err(format!("INTERNAL: capture: {why}"))
      }
      (None, None) => Err("INTERNAL: capture: the view answered no image".into()),
    }));
  });
  let _: () = unsafe { msg_send![webview, takeSnapshotWithConfiguration: &*config, completionHandler: &*handler] };
}
