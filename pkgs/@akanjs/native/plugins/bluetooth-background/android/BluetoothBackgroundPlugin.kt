package com.akanjs.plugins.bluetoothbackground

import android.app.Activity
import android.app.Application
import android.bluetooth.BluetoothAdapter
import android.os.Build
import android.os.Bundle
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply

/** The page's door to DeviceKeeper, which goes on without it. */
class BluetoothBackgroundPlugin(private val context: AkanNativePluginContext) : BluetoothBackgroundPluginSpec {
    private val events = BluetoothBackgroundEvents(context)
    private var listens = false
    private var visible = true // the shell creates plugins while the activity is being resumed

    private val lifecycle = object : Application.ActivityLifecycleCallbacks {
        override fun onActivityStarted(activity: Activity) {
            DeviceKeeper.resume()
            hear(true)
        }

        override fun onActivityStopped(activity: Activity) = hear(false)
        override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
        override fun onActivityResumed(activity: Activity) {}
        override fun onActivityPaused(activity: Activity) {}
        override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
        override fun onActivityDestroyed(activity: Activity) {}
    }

    init {
        if (context.hasWindow) {
            context.activity.registerActivityLifecycleCallbacks(lifecycle)
            DeviceKeeper.resume()
        }
    }

    override fun keep(args: BluetoothBackgroundKeepArgs, reply: AkanNativeVoidReply) {
        if (!context.hasWindow) return reply.reject(AkanNativeErrorCode.UNSUPPORTED, "a device is kept from the screen")
        if (DeviceKeeper.adapter == null) return reply.reject(AkanNativeErrorCode.UNSUPPORTED, "this device has no Bluetooth LE")
        if (!BluetoothAdapter.checkBluetoothAddress(args.id)) {
            return reply.reject(AkanNativeErrorCode.NOT_FOUND, "no device with this id was found on this phone")
        }
        context.requestPermissions(DeviceKeeper.permissions) {
            if (!DeviceKeeper.isAllowed) return@requestPermissions reply.reject(AkanNativeErrorCode.PERMISSION_DENIED, "Bluetooth was refused")
            // Without it the device is kept all the same, with no notification in the drawer.
            val notices = if (Build.VERSION.SDK_INT >= 33) arrayOf("android.permission.POST_NOTIFICATIONS") else emptyArray()
            context.requestPermissions(notices) {
                DeviceKeeper.keep(args.id, args.title, args.subscribe.map { "${it.service} ${it.characteristic}" }) { refused ->
                    if (refused == null) reply.resolve()
                    else reply.reject(AkanNativeErrorCode.INTERNAL, "the device is not kept: ${refused.message}")
                }
            }
        }
    }

    override fun release(args: BluetoothBackgroundReleaseArgs, reply: AkanNativeVoidReply) {
        DeviceKeeper.release(args.id)
        reply.resolve()
    }

    override fun list(reply: AkanNativeReply<BluetoothBackgroundListResult>) = reply.resolve(BluetoothBackgroundListResult(devices = DeviceKeeper.list()))

    // ------------------------------------------------------------ events

    private val told: (BluetoothBackgroundDeviceEvent) -> Unit = { events.device(it) }

    private fun hear(visible: Boolean) {
        this.visible = visible
        if (visible && listens) {
            DeviceKeeper.onDevice = told
            DeviceKeeper.greet()
        } else if (DeviceKeeper.onDevice === told) DeviceKeeper.onDevice = null
    }

    override fun startListening(event: String) {
        if (event != "device" || !context.hasWindow) return
        listens = true
        hear(visible)
    }

    override fun stopListening(event: String) {
        if (event != "device") return
        listens = false
        hear(visible)
    }

    override fun destroy() {
        listens = false
        hear(false)
        if (context.hasWindow) context.activity.unregisterActivityLifecycleCallbacks(lifecycle)
    }

    companion object {
        fun launched(app: Application) = DeviceKeeper.launched(app)
    }
}
