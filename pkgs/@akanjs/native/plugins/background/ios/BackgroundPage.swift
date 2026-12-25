import WebKit

/// `_akan/background.html` in a web view of its own: the same origin, storage and bridge as the app's page, no window.
@MainActor
final class BackgroundPage: NSObject, WKNavigationDelegate {
    private static let path = "/_akan/background.html"
    private let bridge = AkanNativeBridge()
    private let webView: WKWebView
    private var ended: (() -> Void)?

    init(bundle: URL?, ended: @escaping () -> Void) {
        self.ended = ended
        let config = AkanNativeShellConfig.load()
        let configuration = WKWebViewConfiguration()
        let files = AkanNativeSchemeHandler(root: bundle ?? AkanNativeResources.url("app"), devServer: config.devServer) {
            Data(AkanNativeInitScript.text(bundle: bundle, dev: config.dev).utf8)
        }
        configuration.setURLSchemeHandler(files, forURLScheme: "app")
        configuration.userContentController.addScriptMessageHandler(AkanNativeScriptHandler(bridge), contentWorld: .page, name: "akanNative")
        // WebKit suspends a page that is in no window otherwise.
        if #available(iOS 17.0, *) { configuration.preferences.inactiveSchedulingPolicy = .none }
        webView = WKWebView(frame: .zero, configuration: configuration)
        if #available(iOS 16.4, *) { webView.isInspectable = config.devtools }
        super.init()
        webView.navigationDelegate = self
        bridge.webView = webView
        bridge.dev = config.dev
        let windowless = Set(AkanNativeResources.json("boot.json")["windowless"] as? [String] ?? [])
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

    private func end() {
        let ended = ended
        self.ended = nil
        ended?()
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.targetFrame?.isMainFrame == true && action.request.url?.path == Self.path ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void) {
        let found = (response.response as? HTTPURLResponse)?.statusCode == 200
        decisionHandler(found ? .allow : .cancel)
        if !found { end() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: any Error) { end() }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: any Error) { end() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { end() }
}
