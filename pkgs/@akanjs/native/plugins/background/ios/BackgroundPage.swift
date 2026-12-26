import WebKit

/// `_akan/background.html` in a web view of its own: the same origin, storage and bridge as the app's page, no window.
@MainActor
final class BackgroundPage: NSObject, WKNavigationDelegate {
    private static let path = "/_akan/background.html"
    private let bridge = AkanNativeBridge()
    private let webView: WKWebView
    private var ended: ((String) -> Void)?

    init(bundle: URL?, ended: @escaping (String) -> Void) {
        self.ended = ended
        let config = AkanNativeShellConfig.load()
        let configuration = WKWebViewConfiguration()
        let files = AkanNativeSchemeHandler(root: bundle ?? AkanNativeResources.url("app"), devServer: config.devServer) { [bridge] in
            Data(AkanNativeInitScript.text(bridge, bundle: bundle, dev: config.dev).utf8)
        }
        configuration.setURLSchemeHandler(files, forURLScheme: "app")
        configuration.userContentController.addScriptMessageHandler(AkanNativeScriptHandler(bridge), contentWorld: .page, name: "akanNative")
        // Not slowed down while it runs. What keeps it running is the call in didFinish.
        if #available(iOS 17.0, *) { configuration.preferences.inactiveSchedulingPolicy = .none }
        webView = WKWebView(frame: .zero, configuration: configuration)
        if #available(iOS 16.4, *) { webView.isInspectable = config.devtools }
        super.init()
        webView.navigationDelegate = self
        bridge.webView = webView
        bridge.dev = config.dev
        let boot = AkanNativeResources.json("boot.json")
        let windowless = Set(boot["windowless"] as? [String] ?? [])
        bridge.windowed = boot["windowed"] as? [String: [String]] ?? [:]
        bridge.register(AkanNativeGeneratedPlugins.all.filter { windowless.contains($0.id) })
        webView.load(URLRequest(url: AkanNativeViewController.origin.appendingPathComponent(String(Self.path.dropFirst()))))
    }

    func close() {
        ended = nil
        bridge.windowEnded()
        webView.stopLoading()
        webView.navigationDelegate = nil
        webView.configuration.userContentController.removeAllScriptMessageHandlers()
    }

    private func end(_ why: String) {
        let ended = ended
        self.ended = nil
        ended?(why)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.targetFrame?.isMainFrame == true && action.request.url?.path == Self.path ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        // An answer of a custom scheme arrives as a plain URLResponse, without its status: a missing file is told by its type.
        let found = response.response.mimeType == "text/html"
        decisionHandler(found ? .allow : .cancel)
        if !found { end("its page is missing") }
    }

    /// WebKit lets a page in no window rest once it has loaded, whatever its scheduling policy says, and only a call into the
    /// page that waits for its answer keeps it running. The promise stays reachable, since the call ends with it.
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.callAsyncJavaScript("await new Promise((done) => { globalThis.rest = done })", in: nil, in: .defaultClient)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) { end("its page did not load: \(error.localizedDescription)") }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) { end("its page did not load: \(error.localizedDescription)") }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { end("the system ended its page") }
}
