package com.akanjs.plugins.background

import android.content.Context
import android.content.pm.ApplicationInfo
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import com.akanjs.runtime.AkanNativeAssetServer
import com.akanjs.runtime.AkanNativeBridge
import com.akanjs.runtime.AkanNativePages
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeWindowlessHost
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/** `_akan/background.html` in a web view of its own: the same origin, storage and bridge as the app's page, no window. */
internal class BackgroundPage(app: Context, bundle: File?, private var ended: (() -> Unit)?) {
    private val webView = WebView(app)
    private val bridge: AkanNativeBridge

    init {
        val boot = AkanNativePages.asset(app, "akan-native/boot.json").trim()
        val dev = app.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
        val built = JSONObject(boot)
        val windowed = built.optJSONObject("windowed") ?: JSONObject()
        AkanNativePages.settings(webView)
        bridge = AkanNativePages.bridge(webView, boot, dev)
        bridge.windowed = windowed.keys().asSequence().associateWith { names(windowed.optJSONArray(it)) }
        val host = AkanNativeWindowlessHost(app, bridge)
        AkanNativePages.register(bridge, names(built.optJSONArray("windowless"))) { AkanNativePluginContext(it, app, null, webView, host) }
        val pageBoot = AkanNativePages.boot(boot, bridge)
        val server = AkanNativeAssetServer(app.assets, bridge) { AkanNativePages.initScript(app, pageBoot, bundle) }
        server.root = bundle
        if (dev) server.devServer = AkanNativeAssetServer.devServerOrNull(JSONObject(AkanNativePages.asset(app, "akan-native/shell.json")).optString("devServer").ifEmpty { null })
        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? = server.intercept(request)
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

            override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
                if (request.isForMainFrame) end()
            }

            /** false would end the app. */
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                end()
                return true
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(message: ConsoleMessage): Boolean {
                if (!bridge.consoleForwarded) Log.i("AkanNativeConsole", message.message().trimEnd('\n'))
                return true
            }
        }
        webView.loadUrl("${AkanNativeAssetServer.ORIGIN}/$PATH")
    }

    private fun end() {
        val ended = ended
        this.ended = null
        ended?.invoke()
    }

    fun close() {
        ended = null
        bridge.windowEnded(this)
        for (plugin in bridge.plugins()) runCatching { plugin.destroy() }
        webView.stopLoading()
        webView.destroy()
    }

    private fun names(list: JSONArray?): Set<String> = list?.let { (0 until it.length()).mapTo(HashSet(), it::optString) } ?: emptySet()

    private companion object {
        const val PATH = "_akan/background.html"
    }
}
