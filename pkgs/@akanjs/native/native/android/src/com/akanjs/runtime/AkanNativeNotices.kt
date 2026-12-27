package com.akanjs.runtime

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.service.notification.StatusBarNotification

/** What every plugin that shows notifications does the same way: groups, and the end of one whose button was pressed. */
object AkanNativeNotices {
    private const val GROUP = "akan.group."
    /** The tray keeps one for half a second after the answer whatever is posted. */
    private const val TRAY_MS = 1_000L

    fun groupKey(group: String): String = GROUP + group

    /** The line Android wants for a group beside its notifications. Posted after each of them. */
    fun summarize(context: Context, group: String, channel: String, icon: Int, color: Int?) {
        val key = groupKey(group)
        val summary = Notification.Builder(context, channel)
            .setSmallIcon(icon)
            .setGroup(key)
            .setGroupSummary(true)
            .setGroupAlertBehavior(Notification.GROUP_ALERT_CHILDREN)
            .setAutoCancel(true)
        color?.let(summary::setColor)
        context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
            summary.setContentIntent(PendingIntent.getActivity(context, key.hashCode(), it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
        }
        context.getSystemService(NotificationManager::class.java).notify(key, 0, summary.build())
    }

    fun cancel(context: Context, tag: String?, id: Int) = cancel(context) { it.tag == tag && it.id == id }

    /**
     * Takes these out of the tray, and a group's line with the last of its own, which only a person's own swipe does by
     * itself. All at once: Android goes on naming one for a moment after it was cancelled.
     */
    fun cancel(context: Context, goes: (StatusBarNotification) -> Boolean) {
        val manager = context.getSystemService(NotificationManager::class.java)
        val (gone, left) = manager.activeNotifications.partition(goes)
        for (one in gone) manager.cancel(one.tag, one.id)
        val lines = gone.mapNotNull { it.notification.group }.filter { it.startsWith(GROUP) }.toSet()
        for (line in lines) if (left.none { it.notification.group == line && it.tag != line }) manager.cancel(line, 0)
    }

    /** Android's tray goes on showing a notification that was answered with a text, though it is cancelled, until it is posted again. */
    fun end(context: Context, tag: String?, id: Int, isTyped: Boolean) {
        val manager = context.getSystemService(NotificationManager::class.java)
        fun shown() = manager.activeNotifications.find { it.tag == tag && it.id == id }?.notification
        val answered = if (isTyped) shown() else null
        if (answered == null) return cancel(context, tag, id)
        manager.notify(tag, id, Notification.Builder.recoverBuilder(context, answered).setOnlyAlertOnce(true).build())
        Handler(Looper.getMainLooper()).postDelayed({
            // A newer one that took its place has another time.
            if (shown()?.`when` == answered.`when`) cancel(context, tag, id)
        }, TRAY_MS)
    }
}
