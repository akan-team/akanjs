package com.akanjs.plugins.recording

import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import com.akanjs.runtime.AkanNativeOngoing
import com.akanjs.runtime.AkanNativeOngoingService

/** Keeps the microphone for the page while the app is not on the screen: without it Android hands the app silence. */
class RecordingService : AkanNativeOngoingService() {
    override val ongoing get() = shown

    /** Swiped out of Recents: the page and its recording go with the activity. */
    override fun onTaskRemoved(rootIntent: Intent?) = shown.stop()

    internal companion object {
        val shown = AkanNativeOngoing(
            RecordingService::class.java,
            type = if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else ServiceInfo.FOREGROUND_SERVICE_TYPE_MANIFEST,
            id = 0x726563,
            channel = "akan-recording",
            label = "Microphone",
            icon = android.R.drawable.ic_btn_speak_now,
        )
    }
}
