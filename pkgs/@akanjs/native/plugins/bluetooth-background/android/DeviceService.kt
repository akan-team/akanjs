package com.akanjs.plugins.bluetoothbackground

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import com.akanjs.runtime.AkanNativeOngoing
import com.akanjs.runtime.AkanNativeOngoingService

/**
 * Holds the app while it is connected to a device or waits for one. Not the companion device manager: that tells of a
 * device from Android 12 on, asks the person a second time, and does not know an unpaired one that changes its address.
 */
class DeviceService : AkanNativeOngoingService() {
    override val ongoing get() = shown

    internal companion object {
        val shown = AkanNativeOngoing(
            DeviceService::class.java,
            type = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
            id = 0x626c65,
            channel = "akan-devices",
            label = "Bluetooth",
            icon = android.R.drawable.stat_sys_data_bluetooth,
        )
    }
}

/** Of the phone's start and the app's update, after which Android lets the app go on without a window. */
class DeviceReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = DeviceKeeper.resume()
}
