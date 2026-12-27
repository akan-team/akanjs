package com.akanjs.plugins.bluetoothbackground

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.akanjs.plugins.account.AccountKeeper
import com.akanjs.plugins.account.AccountOwner
import com.akanjs.plugins.bluetooth.isKept
import com.akanjs.runtime.AkanNativeBackground
import java.io.File
import java.io.IOException
import org.json.JSONArray

/**
 * The devices the app stays connected to while nobody looks at it, as long as DeviceService runs. The list and the values
 * are in a folder no backup takes: a device's address means nothing to another phone. Main thread.
 */
@SuppressLint("StaticFieldLeak") // the application's context
object DeviceKeeper : AccountKeeper {
    internal const val KIND = "device"
    private lateinit var app: Context
    private val main = Handler(Looper.getMainLooper())
    private val devices = ArrayList<KeptConnection>()
    private var isRunning = false
    /** The page on the screen, while it listens. */
    internal var onDevice: ((BluetoothBackgroundDeviceEvent) -> Unit)? = null

    private val folder get() = File(app.noBackupFilesDir, "akan-native-devices")
    private val list get() = File(folder, "devices.json")
    private val kept get() = devices.filterNot { it.isEnded }

    internal val adapter: BluetoothAdapter? get() = app.getSystemService(BluetoothManager::class.java)?.adapter
        ?.takeIf { app.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE) }

    /** Android 10 and 11 ask nobody before a connection. */
    internal val permissions = if (Build.VERSION.SDK_INT < 31) emptyArray() else arrayOf(Manifest.permission.BLUETOOTH_CONNECT)

    internal val isAllowed get() = permissions.all { app.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }

    private val radio = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val on = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.STATE_OFF) == BluetoothAdapter.STATE_ON
            for (device in devices.toList()) device.radio(on)
        }
    }

    internal fun launched(context: Context) {
        app = context
        AccountOwner.keeps(this)
        isKept = { id, key -> kept.any { it.id == id && key in it.subscribe } }
        read()
        main.post {
            for (device in devices) device.begin()
            resume()
        }
    }

    private fun read() {
        val saved = runCatching { JSONArray(list.readText()) }.getOrNull() ?: return
        for (index in 0 until saved.length()) {
            val json = saved.optJSONObject(index) ?: continue
            val device = KeptConnection(app, json.getString("id"), folder).apply { read(json) }
            if (!device.isEnded || device.waiting > 0) devices.add(device)
        }
    }

    internal fun save() {
        val next = File(folder, "devices.new")
        try {
            folder.mkdirs()
            next.writeText(JSONArray(devices.map { it.toJson() }).toString())
            next.renameTo(list)
        } catch (e: IOException) { // the disk is full
            Log.w("AkanNative", "bluetooth: the kept devices were not written", e)
        }
    }

    // ------------------------------------------------------------ the service

    /** Android refuses it to an app out of sight, the phone's start and the app's update aside: a page that comes tries again. */
    internal fun resume() {
        if (!isRunning && kept.isNotEmpty() && isAllowed) show {}
    }

    private fun show(then: (Throwable?) -> Unit) {
        val kept = kept
        DeviceService.shown.start(app, kept.map { it.title }.distinct().joinToString(), kept.minOf { it.since }) { refused ->
            if (refused != null && !isRunning) {
                Log.w("AkanNative", "bluetooth: devices are not kept now: ${refused.message}")
                return@start then(refused)
            }
            run()
            then(null)
        }
    }

    private fun run() {
        val adapter = adapter ?: return
        if (!isRunning) {
            isRunning = true
            // Exported: the Bluetooth app of the system sends it, not the system itself, and nobody else may.
            app.registerReceiver(radio, IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED), Context.RECEIVER_EXPORTED)
        }
        for (device in devices) device.open(adapter)
    }

    private fun stop() {
        DeviceService.shown.stop()
        if (isRunning) app.unregisterReceiver(radio)
        isRunning = false
    }

    // ------------------------------------------------------------ the page

    internal fun list() = kept.map { it.toKept() }

    internal fun keep(id: String, title: String, subscribe: List<String>, then: (Throwable?) -> Unit) {
        val device = devices.find { it.id == id } ?: KeptConnection(app, id, folder).also(devices::add)
        folder.mkdirs()
        device.keep(title, subscribe)
        save()
        show { refused ->
            if (refused != null) release(id)
            then(refused)
        }
    }

    internal fun release(id: String) {
        val device = kept.find { it.id == id } ?: return
        device.end { settled(device) }
        save()
        if (kept.isEmpty()) stop() else show {}
    }

    private fun settled(device: KeptConnection) {
        if (device.isEnded && device.waiting == 0 && devices.remove(device)) save()
    }

    internal fun greet() {
        for (device in devices.toList()) {
            if (device.isEnded && device.waiting == 0) settled(device) else device.greet { settled(device) }
        }
    }

    // ------------------------------------------------------------ the account

    override fun left(answer: (Map<String, Int>) -> Unit) {
        val asked = devices.toList()
        if (asked.isEmpty() || AkanNativeBackground.pageFor(KIND) == null) return answer(emptyMap())
        var open = asked.size
        var count = 0
        for (device in asked) device.tell { left ->
            count += left
            open -= 1
            if (open == 0) answer(mapOf(KIND to count))
        }
    }

    override fun forget() {
        val gone = devices.toList()
        devices.clear()
        for (device in gone) device.forget()
        folder.deleteRecursively()
        stop()
    }
}
