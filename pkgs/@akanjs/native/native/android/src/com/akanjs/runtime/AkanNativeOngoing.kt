package com.akanjs.runtime

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder

/**
 * What a plugin goes on with while the app is not on the screen: a foreground service of its own, and the notification
 * that shows it. Main thread.
 *
 * @param type The service's type, the same as in the plugin's manifest.
 * @param label The notification channel's name in the phone's settings.
 */
class AkanNativeOngoing(
    private val service: Class<out AkanNativeOngoingService>,
    private val type: Int,
    private val id: Int,
    private val channel: String,
    private val label: String,
    private val icon: Int,
) {
    private val waiting = ArrayList<(Throwable?) -> Unit>()
    private var running: AkanNativeOngoingService? = null
    private var title = ""
    private var since = 0L
    private var over = true

    /** [then] is told once it is shown, or why it is not. Android refuses it when nothing of the app is on the screen. */
    fun start(context: Context, title: String, since: Long, then: (Throwable?) -> Unit) {
        this.title = title
        this.since = since
        over = false
        waiting.add(then)
        if (waiting.size > 1) return // it is on its way
        try {
            context.startForegroundService(Intent(context, service))
        } catch (e: IllegalStateException) {
            answer(e)
        }
    }

    fun stop() {
        over = true
        // Android ends the app when a service started for the foreground is stopped before it called startForeground.
        if (waiting.isNotEmpty()) return
        running?.let {
            it.stopForeground(Service.STOP_FOREGROUND_REMOVE)
            it.stopSelf()
        }
        running = null
    }

    internal fun started(next: AkanNativeOngoingService) {
        running = next
        val failure = runCatching {
            next.startForeground(id, notification(next), type)
            check(!over) { "it was stopped before it began" }
        }.exceptionOrNull()
        answer(failure)
        if (failure != null) stop()
    }

    internal fun gone(ended: AkanNativeOngoingService) {
        if (running === ended) running = null
    }

    private fun answer(failure: Throwable?) {
        val asked = waiting.toList()
        waiting.clear()
        for (then in asked) then(failure)
    }

    private fun notification(context: Context): Notification {
        context.getSystemService(NotificationManager::class.java)
            ?.createNotificationChannel(NotificationChannel(channel, label, NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        val builder = Notification.Builder(context, channel)
            .setSmallIcon(icon)
            .setContentTitle(title)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setUsesChronometer(true)
            .setShowWhen(true)
            .setWhen(since)
        context.packageManager.getLaunchIntentForPackage(context.packageName)
            ?.let { builder.setContentIntent(PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_IMMUTABLE)) }
        return builder.build()
    }
}

/** The service of an [AkanNativeOngoing]. A plugin has a subclass of its own for the manifest to name. */
abstract class AkanNativeOngoingService : Service() {
    protected abstract val ongoing: AkanNativeOngoing

    override fun onBind(intent: Intent?): IBinder? = null

    /** The system may not start it again by itself: that would be from the background. */
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        ongoing.started(this)
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        ongoing.gone(this)
        super.onDestroy()
    }
}
