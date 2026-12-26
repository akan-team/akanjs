package com.akanjs.plugins.mediasession

import android.app.Notification
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import android.util.Log

/**
 * The foreground service that keeps the page's sound going while the app is not on the screen: without one Android
 * freezes the process, and from Android 17 on mutes it. It holds nothing but the notification of [MediaPlayback].
 */
class MediaPlaybackService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val button = intent?.action
        if (button == null) MediaPlayback.started(this) else MediaPlayback.onButton?.invoke(button)
        return START_NOT_STICKY
    }

    /** Swiped out of Recents: the page and its sound go with the activity. */
    override fun onTaskRemoved(rootIntent: Intent?) = MediaPlayback.hide()

    override fun onDestroy() {
        MediaPlayback.gone(this)
        super.onDestroy()
    }
}

/** The service and its notification, for the plugin. Main thread only. */
internal object MediaPlayback {
    private const val TAG = "akan-native"
    private const val NOTIFICATION = 0x616b6d

    /** A press of a notification button (up to Android 12; later ones press the media session). */
    var onButton: ((String) -> Unit)? = null

    private var service: MediaPlaybackService? = null
    private var starting = false
    /** The one to show; the last one stays for [started], which has to show something even when it is over. */
    private var notification: Notification? = null
    private var over = true

    /** Throws IllegalStateException when Android refuses the service: nothing of the app is on the screen. */
    fun show(context: Context, next: Notification) {
        notification = next
        over = false
        // Not startForeground again: called in the background it would lose the right to make a sound (Android 17).
        if (service != null) return context.getSystemService(NotificationManager::class.java).notify(NOTIFICATION, next)
        if (starting) return
        context.startForegroundService(Intent(context, MediaPlaybackService::class.java))
        starting = true
    }

    fun hide() {
        over = true
        val running = service ?: return
        service = null
        running.stopForeground(Service.STOP_FOREGROUND_REMOVE)
        running.stopSelf()
    }

    /** Android ends the app when a service started for the foreground is stopped before it called startForeground. */
    fun started(next: MediaPlaybackService) {
        starting = false
        val shown = notification ?: return next.stopSelf()
        try {
            next.startForeground(NOTIFICATION, shown, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } catch (e: IllegalStateException) {
            Log.w(TAG, "Android refused the media playback service: the sound stops when the app leaves the screen", e)
            return next.stopSelf()
        }
        service = next
        if (over) hide()
    }

    fun gone(ended: MediaPlaybackService) {
        if (service === ended) service = null
    }
}
