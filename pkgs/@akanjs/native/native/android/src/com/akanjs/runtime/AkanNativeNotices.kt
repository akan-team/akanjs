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

/** What every plugin that shows notifications does the same way: the app's own sounds, and groups. */
object AkanNativeNotices {
    private const val SOUNDS = "com.akanjs.sounds"
    private const val SOUND_CHANNEL = "akan.sound."
    private const val GROUP = "akan.group."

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

    /** Takes one out of the tray, and its group's line with the last of them, which only a person's own swipe does by itself. */
    fun cancel(context: Context, tag: String?, id: Int) {
        val manager = context.getSystemService(NotificationManager::class.java)
        val shown = manager.activeNotifications
        val key = shown.find { it.tag == tag && it.id == id }?.notification?.group
        manager.cancel(tag, id)
        if (key == null || !key.startsWith(GROUP)) return
        if (shown.none { it.notification.group == key && it.tag != key && !(it.tag == tag && it.id == id) }) manager.cancel(key, 0)
    }

    @Suppress("DEPRECATION") // getApplicationInfo(String, ApplicationInfoFlags) is API 33+
    private fun sounds(context: Context): List<String> =
        context.packageManager.getApplicationInfo(context.packageName, PackageManager.GET_META_DATA).metaData
            ?.getString(SOUNDS)?.split(",").orEmpty()
}
