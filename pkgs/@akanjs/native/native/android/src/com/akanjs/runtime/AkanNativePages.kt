package com.akanjs.runtime

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.util.Log
import android.webkit.WebSettings
import android.webkit.WebView
import com.akanjs.generated.AkanNativeGeneratedPlugins
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/** What the app's page and its background page have in common. */
internal object AkanNativePages {
    private const val TAG = "AkanNative"
    // Must match @akanjs/native/core protocol.ts INIT_PREFIX / INIT_SUFFIX.
    private const val INIT_PREFIX = "window.__AKAN_NATIVE__=(function(o,b,e){for(var k in b)o[k]=b[k];o.env=e;return o})(window.__AKAN_NATIVE__||{},"
    private const val INIT_SUFFIX = ");\n"

    fun asset(context: Context, path: String): String = context.assets.open(path).bufferedReader().use { it.readText() }

    fun settings(webView: WebView) = webView.settings.run {
        javaScriptEnabled = true
        domStorageEnabled = true
        allowFileAccess = false
        allowContentAccess = false
        mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        setSupportMultipleWindows(false)
        javaScriptCanOpenWindowsAutomatically = false
    }

    fun bridge(webView: WebView, boot: String, dev: Boolean): AkanNativeBridge = AkanNativeBridge(webView).also {
        it.acl = AkanNativeAcl.load(boot)
        it.declarations = (runCatching { AkanNativeAcl.plain(JSONObject(boot)) }.getOrNull() as? Map<*, *>)?.get("plugins") as? Map<*, *> ?: emptyMap<String, Any?>()
        it.dev = dev
    }

    fun register(bridge: AkanNativeBridge, only: Set<String>? = null, context: (String) -> AkanNativePluginContext) {
        for ((id, create) in AkanNativeGeneratedPlugins.all) {
            if (only != null && id !in only) continue
            try {
                bridge.register(id, create(context(id)))
            } catch (e: Exception) {
                Log.e(TAG, "plugin $id failed to start", e)
            } catch (e: LinkageError) { // an API this Android lacks, reached without a version check
                Log.e(TAG, "plugin $id needs an API this Android version does not have", e)
            }
        }
    }

    /** boot.json for the page: without the plugins and methods this device or app cannot do, so `isSupported()` is false for them. */
    fun boot(boot: String, bridge: AkanNativeBridge): String {
        val plugins = AkanNativeGeneratedPlugins.all.associate { (id) -> id to bridge.plugin(id) }
        val missing = plugins.filterValues { it is AkanNativeUnsupportedPlugin }.keys
        val refused = plugins.mapValues { it.value?.unsupported.orEmpty() }.filterValues { it.isNotEmpty() }
        if (missing.isEmpty() && refused.isEmpty()) return boot
        val page = JSONObject(boot)
        val told = page.optJSONObject("plugins") ?: return boot
        for (id in missing) told.remove(id)
        for ((id, methods) in refused) {
            val decl = told.optJSONObject(id) ?: continue
            val declared = decl.optJSONArray("methods") ?: continue
            decl.put("methods", JSONArray((0 until declared.length()).map(declared::getString).filter { it !in methods }))
        }
        return page.toString()
    }

    /**
     * INIT_PREFIX + boot.json + "," + env + ");" (architecture §3.1). [bundle]: the downloaded web bundle being served,
     * which brings the env it was published with (UP-2). [overrides]: PUBLIC_* values of a dev build.
     */
    fun initScript(context: Context, boot: String, bundle: File?, overrides: String? = null): String {
        var env = bundle?.let { File(it, "env.runtime.json").takeIf(File::isFile)?.readText()?.trim() } ?: asset(context, "akan-native/env.runtime.json").trim()
        if (overrides != null) {
            try {
                val merged = JSONObject(env)
                val extra = JSONObject(overrides)
                for (key in extra.keys()) if (key.startsWith("PUBLIC_")) merged.put(key, extra.getString(key))
                env = merged.toString()
            } catch (e: Exception) {
                Log.w(TAG, "ignoring a bad env extra", e)
            }
        }
        // The shell's origin and engine: one value every origin comparison uses (`__AKAN_NATIVE__.origin`).
        val version = JSONObject.quote(WebView.getCurrentWebViewPackage()?.versionName ?: "")
        val engine = "window.__AKAN_NATIVE__.origin=\"${AkanNativeAssetServer.ORIGIN}\";window.__AKAN_NATIVE__.engine=\"android-webview\";window.__AKAN_NATIVE__.engineVersion=$version;\n"
        return INIT_PREFIX + AkanNativeBridge.jsSafe(boot) + "," + AkanNativeBridge.jsSafe(env) + INIT_SUFFIX + engine
    }
}

/** The background page's shell: files and events as anywhere, and nothing that takes a window. */
internal class AkanNativeWindowlessHost(private val app: Context, private val bridge: AkanNativeBridge) : AkanNativePluginContext.Host {
    override fun emit(plugin: String, event: String, data: Any?) = bridge.emit(plugin, event, data)
    override fun registerFile(file: File, mime: String): JSONObject = bridge.registerFile(file, mime)
    override fun file(id: String): Pair<File, String>? = bridge.file(id)
    override fun isReplay(intent: Intent): Boolean = true
    override fun insets(): AkanNativeInsets = AkanNativeInsets(0f, 0f, 0f, 0f, false, 0f)

    override fun permissionState(permission: String): String =
        if (app.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED) AkanNativePermission.GRANTED else AkanNativePermission.DENIED

    override fun captureTarget(name: String): Pair<File, Uri> = throw AkanNativeNoWindow("a capture")
    override fun startActivityForResult(plugin: String, key: String, intent: Intent, callback: (resultCode: Int, data: Intent?) -> Unit): Unit = throw AkanNativeNoWindow(plugin)
    override fun requestPermissions(permissions: Array<String>, callback: (granted: Map<String, Boolean>) -> Unit): Unit = throw AkanNativeNoWindow("a permission question")

    override fun onInsetsChanged(listener: (AkanNativeInsets) -> Unit) = Unit
    override fun setBackInterceptor(interceptor: (() -> Unit)?) = Unit
    override fun setBackEnabled(enabled: Boolean) = Unit
    override fun setBackProgressListener(listener: ((AkanNativeBackProgress) -> Unit)?) = Unit
    override fun setImeResize(resize: Boolean) = Unit
    override fun onKeyboardTransition(listener: (AkanNativeKeyboardTransition) -> Unit) = Unit
    override fun hideSplash(fadeOutMs: Long) = Unit
    override fun serveBundle(root: File?) = Unit
    override fun setThemeColor(color: Int?) = Unit
}
