package com.akanjs.plugins.track

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder

/**
 * Lets the phone tell its place while the app is not on the screen: "while in use" covers a service of this kind that
 * was started on it. Swiping the app away leaves it running, its notification says so.
 */
class TrackService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val recorder = TrackRecorder.of(this)
        val failure = runCatching {
            startForeground(NOTIFICATION, notification(recorder.title), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
            recorder.listen()
        }.exceptionOrNull()
        if (failure != null) stopSelf()
        started?.invoke(failure)
        started = null
        // The system may not start it again by itself: that would be from the background.
        return START_NOT_STICKY
    }

    private fun notification(title: String): Notification {
        getSystemService(NotificationManager::class.java)
            ?.createNotificationChannel(NotificationChannel(CHANNEL, "Location", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        val builder = Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle(title)
            .setCategory(Notification.CATEGORY_NAVIGATION)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setUsesChronometer(true)
            .setWhen(TrackRecorder.of(this).store.since ?: System.currentTimeMillis())
        packageManager.getLaunchIntentForPackage(packageName)?.let { builder.setContentIntent(PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)) }
        return builder.build()
    }

    companion object {
        private const val CHANNEL = "akan-track"
        private const val NOTIFICATION = 0x74726b

        /** Told once the service runs, or why it does not. */
        private var started: ((Throwable?) -> Unit)? = null

        fun start(context: Context, then: (Throwable?) -> Unit) {
            started = then
            try {
                context.startForegroundService(Intent(context, TrackService::class.java))
            } catch (e: IllegalStateException) { // nothing of the app is on the screen
                started = null
                then(e)
            }
        }

        fun stop(context: Context) = context.stopService(Intent(context, TrackService::class.java))
    }
}
