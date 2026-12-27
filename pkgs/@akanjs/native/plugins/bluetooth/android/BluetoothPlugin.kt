package com.akanjs.plugins.bluetooth

import android.Manifest
import android.app.Activity
import android.app.Application
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice as Device
import android.bluetooth.BluetoothManager
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ParcelUuid
import android.os.SystemClock
import com.akanjs.runtime.AkanNativeCompat
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePermission
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply

/**
 * BluetoothLeScanner and BluetoothGatt. From Android 12 on the system asks for "Nearby devices"; before it a scan needs
 * the precise location, and a connection nothing:
 * https://developer.android.com/develop/connectivity/bluetooth/bt-permissions
 */
class BluetoothPlugin(private val context: AkanNativePluginContext) : BluetoothPluginSpec {
    private val activity = context.activity
    private val events = BluetoothEvents(context)
    private val main = Handler(Looper.getMainLooper())
    private val adapter: BluetoothAdapter? = activity.getSystemService(BluetoothManager::class.java)?.adapter
        ?.takeIf { activity.packageManager.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE) }
    private val seen = HashMap<String, Device>()
    private val finds = BluetoothFinds()
    private var scans = 0
    private var telling = false
    /** What the scan of the page looks for, also while the app is out of sight and the radio rests. */
    private var wanted: List<String>? = null
    private var scanning = false
    private var visible = true
    private var told: BluetoothState? = null

    private val scanner = object : BluetoothScanner {
        override fun startScan(services: List<String>) {
            wanted = services
            rest()
            if (visible) look()
        }

        override fun stopScan() {
            wanted = null
            rest()
            finds.clear()
        }
    }
    private val hub = BluetoothHub<BluetoothSession>(scanner)

    private val heard = object : ScanCallback() {
        override fun onScanResult(type: Int, result: ScanResult) {
            val record = result.scanRecord
            seen[result.device.address] = result.device
            finds.heard(
                result.device.address,
                name = record?.deviceName ?: result.device.name,
                rssi = result.rssi.toDouble(),
                services = record?.serviceUuids.orEmpty().map { "$it" },
                now = SystemClock.elapsedRealtime(),
            )
            tell()
        }

        override fun onScanFailed(code: Int) {
            if (code == SCAN_FAILED_ALREADY_STARTED) return
            hub.still()
            val why = if (code == TOO_OFTEN) "Android allows an app five scans in 30 seconds" else "Android ended the scan (error $code)"
            events.scanError(BluetoothScanErrorEvent(code = BluetoothErrorCode.INTERNAL, message = why))
        }
    }

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            when (intent.action) {
                BluetoothAdapter.ACTION_STATE_CHANGED -> {
                    hub.radio(intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.STATE_OFF) == BluetoothAdapter.STATE_ON)
                    tellState()
                }
                Device.ACTION_BOND_STATE_CHANGED -> {
                    val device = AkanNativeCompat.parcelableExtra(intent, Device.EXTRA_DEVICE, Device::class.java) ?: return
                    hub.session(device.address)?.bondChanged(intent.getIntExtra(Device.EXTRA_BOND_STATE, Device.BOND_NONE))
                }
            }
        }
    }

    private val lifecycle = object : Application.ActivityLifecycleCallbacks {
        override fun onActivityStarted(activity: Activity) {
            visible = true
            if (wanted != null && hub.on) look()
            tellState() // the person may come back from the system's settings
        }

        override fun onActivityStopped(activity: Activity) {
            visible = false
            rest()
        }

        override fun onActivityResumed(activity: Activity) {}
        override fun onActivityPaused(activity: Activity) {}
        override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
        override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
        override fun onActivityDestroyed(activity: Activity) {}
    }

    init {
        hub.radio(adapter?.isEnabled == true)
        if (adapter != null) {
            val filter = IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED).apply { addAction(Device.ACTION_BOND_STATE_CHANGED) }
            // Exported: the Bluetooth app of the system sends them, not the system itself, and nobody else may.
            activity.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
            activity.registerActivityLifecycleCallbacks(lifecycle)
        }
    }

    override fun destroy() {
        documentEnded("")
        if (adapter == null) return
        activity.unregisterReceiver(receiver)
        activity.unregisterActivityLifecycleCallbacks(lifecycle)
    }

    override fun documentEnded(document: String) {
        scans++
        hub.leave()
        seen.clear()
    }

    // ------------------------------------------------------------ state

    override fun getState(reply: AkanNativeReply<BluetoothGetStateResult>) = reply.resolve(BluetoothGetStateResult(state = state()))

    override fun startListening(event: String) {
        if (event == "state") told = state()
    }

    private fun state(): BluetoothState = when {
        adapter == null -> BluetoothState.UNSUPPORTED
        !granted() && PERMISSIONS.any { context.permissionState(it) == AkanNativePermission.DENIED } -> BluetoothState.DENIED
        !granted() -> BluetoothState.PROMPT
        adapter.isEnabled -> BluetoothState.ON
        else -> BluetoothState.OFF
    }

    private fun tellState() {
        val state = state()
        if (state == told) return
        told = state
        events.state(BluetoothStateEvent(state = state))
    }

    private fun granted() = PERMISSIONS.all { activity.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }

    /** Goes on once the person allowed it, unless the page has given up on the call by then. */
    private fun allowed(reply: AkanNativeReply<*>, needed: Boolean, go: (BluetoothAdapter) -> Unit) {
        val adapter = adapter ?: return reply.reject(AkanNativeErrorCode.UNSUPPORTED, "this device has no Bluetooth LE")
        if (!needed || granted()) return go(adapter)
        context.requestPermissions(PERMISSIONS) {
            tellState()
            if (!granted()) reply.reject(AkanNativeErrorCode.PERMISSION_DENIED, "Bluetooth was refused")
            else if (!reply.isCancelled) go(adapter)
        }
    }

    // ------------------------------------------------------------ scan

    override fun startScan(args: BluetoothStartScanArgs, reply: AkanNativeVoidReply) {
        val scan = ++scans
        allowed(reply, needed = true) {
            if (NEEDS_LOCATION && activity.getSystemService(LocationManager::class.java)?.isLocationEnabled == false) {
                return@allowed reply.reject(AkanNativeErrorCode.NOT_FOUND, "location is turned off, and Android 10 and 11 find no device without it")
            }
            if (scan == scans) hub.scan(args.services)
            reply.resolve()
        }
    }

    override fun stopScan(reply: AkanNativeVoidReply) {
        scans++
        hub.still()
        reply.resolve()
    }

    private fun look() {
        val scanner = adapter?.bluetoothLeScanner ?: return
        if (scanning) return
        val filters = wanted.orEmpty().map { ScanFilter.Builder().setServiceUuid(ParcelUuid.fromString(it)).build() }
        scanner.startScan(filters, ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), heard)
        scanning = true
        main.postDelayed(tick, TICK_MS)
    }

    private fun rest() {
        main.removeCallbacks(tick)
        if (scanning && adapter?.isEnabled == true) adapter.bluetoothLeScanner?.stopScan(heard)
        scanning = false
    }

    private val tick: Runnable = object : Runnable {
        override fun run() {
            if (finds.forget(SystemClock.elapsedRealtime())) tell()
            main.postDelayed(this, TICK_MS)
        }
    }

    /** Devices announce themselves many times a second: one list for those of a tenth of a second. */
    private fun tell() {
        if (telling) return
        telling = true
        main.postDelayed({
            telling = false
            if (wanted != null) events.devices(BluetoothDevicesEvent(devices = finds.list.map {
                BluetoothDevice(id = it.id, name = it.name, rssi = it.rssi, services = it.services.toList())
            }))
        }, LIST_MS)
    }

    // ------------------------------------------------------------ connections

    override fun connect(args: BluetoothConnectArgs, reply: AkanNativeReply<BluetoothConnectResult>) = allowed(reply, needed = !NEEDS_LOCATION) { adapter ->
        val existing = hub.session(args.id)
        if (existing != null) {
            if (args.reconnect) existing.link.keep()
            return@allowed existing.connect(reply)
        }
        if (!hub.on) return@allowed reply.reject(BluetoothFailure.OFF)
        if (!BluetoothAdapter.checkBluetoothAddress(args.id)) {
            return@allowed reply.reject(AkanNativeErrorCode.NOT_FOUND, "no device with this id was found on this phone")
        }
        val device = seen[args.id] ?: adapter.getRemoteDevice(args.id)
        val session = BluetoothSession(activity.applicationContext, device, main, args.bond, args.reconnect, events::connection, events::values) { hub.ended(args.id) }
        session.connect(reply)
        hub.open(args.id, session)
    }

    override fun disconnect(args: BluetoothDisconnectArgs, reply: AkanNativeVoidReply) {
        hub.disconnect(args.id)
        reply.resolve()
    }

    override fun read(args: BluetoothCharacteristicAddress, reply: AkanNativeReply<BluetoothReadResult>) {
        session(args.id, reply)?.read(args, reply)
    }

    override fun write(args: BluetoothWriteArgs, reply: AkanNativeVoidReply) {
        session(args.id, reply)?.write(args, reply)
    }

    override fun subscribe(args: BluetoothCharacteristicAddress, reply: AkanNativeVoidReply) {
        session(args.id, reply)?.subscribe(args, reply)
    }

    override fun unsubscribe(args: BluetoothCharacteristicAddress, reply: AkanNativeVoidReply) {
        val session = hub.session(args.id) ?: return reply.resolve()
        session.unsubscribe(args, reply)
    }

    private fun session(id: String, reply: AkanNativeReply<*>): BluetoothSession? {
        val session = hub.session(id)
        if (session == null) reply.reject(AkanNativeErrorCode.NOT_FOUND, "the device is not connected")
        return session
    }

    private companion object {
        val NEEDS_LOCATION = Build.VERSION.SDK_INT < 31
        val PERMISSIONS =
            if (NEEDS_LOCATION) arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
            else arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
        const val LIST_MS = 100L
        const val TICK_MS = 5_000L
        /** ScanCallback.SCAN_FAILED_SCANNING_TOO_FREQUENTLY, which has its name from API 33 on. */
        const val TOO_OFTEN = 6
    }
}
