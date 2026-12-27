// WebKitGTK's page stands still for good when a video lets a stream go while the camera still sends pictures, and a page
// that loads again lets go of its videos in that way.
addEventListener("pagehide", () => {
  for (const { srcObject } of document.querySelectorAll("video"))
    for (const track of srcObject?.getTracks?.() ?? []) track.stop();
});
