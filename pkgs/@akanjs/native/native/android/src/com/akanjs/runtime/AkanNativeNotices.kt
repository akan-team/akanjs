package com.akanjs.runtime

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.ContentResolver
import android.content.Context
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.service.notification.StatusBarNotification

/** What every plugin that shows notifications does the same way: the app's own sounds, groups, and the end of one whose button was pressed. */
object AkanNativeNotices {
    private const val SOUNDS = "com.akanjs.sounds"
    private const val SOUND_CHANNEL = "akan.sound."
    private const val GROUP = "akan.group."
    /** The tray keeps one for half a second after the answer whatever is posted. */
    private const val TRAY_MS = 1_000L

    /**
     * A channel for each of the app's `sounds`, since Android plays a channel's sound and no other, named [label] with the
     * sound behind it. The channel of a sound the app has no more goes.
     */
    fun createSoundChannels(context: Context, label: String, importance: Int) {
        val manager = context.getSystemService(NotificationManager::class.java)
        val sounds = sounds(context)
        val ids = sounds.map(::soundChannel)
        for (old in manager.notificationChannels) if (isSoundChannel(old.id) && old.id !in ids) manager.deleteNotificationChannel(old.id)
        val use = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
        for (sound in sounds) {
            val channel = NotificationChannel(soundChannel(sound), "$label ($sound)", maxOf(importance, NotificationManager.IMPORTANCE_DEFAULT))
            // By name: a resource's number changes from build to build, and Android keeps the channel.
            channel.setSound(Uri.parse("${ContentResolver.SCHEME_ANDROID_RESOURCE}://${context.packageName}/raw/akan_sound_$sound"), use)
            manager.createNotificationChannel(channel) // one that is there keeps its sound and what the person set
        }
    }

    fun soundChannel(sound: String): String = SOUND_CHANNEL + sound

    fun hasSound(context: Context, sound: String): Boolean = sound in sounds(context)

    fun isSoundChannel(id: String): Boolean = id.startsWith(SOUND_CHANNEL)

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

    @Suppress("DEPRECATION") // getApplicationInfo(String, ApplicationInfoFlags) is API 33+
    private fun sounds(context: Context): List<String> =
        context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA).metaData
            ?.getString(SOUNDS)?.split(",").orEmpty()
}
