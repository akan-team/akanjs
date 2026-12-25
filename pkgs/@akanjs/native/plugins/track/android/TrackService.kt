package com.akanjs.plugins.track

import android.content.pm.ServiceInfo
import com.akanjs.runtime.AkanNativeOngoing
import com.akanjs.runtime.AkanNativeOngoingService

/**
 * Lets the phone tell its place while the app is not on the screen: "while in use" covers a service of this kind that
 * was started on it. Swiping the app away leaves it running, its notification says so.
 */
class TrackService : AkanNativeOngoingService() {
    override val ongoing get() = shown

    internal companion object {
        val shown = AkanNativeOngoing(
            TrackService::class.java,
            type = ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION,
            id = 0x74726b,
            channel = "akan-track",
            label = "Location",
            icon = android.R.drawable.ic_menu_mylocation,
        )
    }
}
