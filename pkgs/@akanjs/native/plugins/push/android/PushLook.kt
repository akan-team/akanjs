package com.akanjs.plugins.push

import android.app.ActivityManager
import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import com.akanjs.runtime.AkanNativeNotices

/** push.android from the app config (N13), as the build put it into the manifest's meta-data. */
internal class PushLook(private val app: Context) {
    private val manager = app.getSystemService(NotificationManager::class.java)

    @Suppress("DEPRECATION") // getApplicationInfo(String, ApplicationInfoFlags) is API 33+
    private val meta: Bundle = try {
        app.packageManager.getApplicationInfo(app.packageName, PackageManager.GET_META_DATA).metaData ?: Bundle()
    } catch (e: PackageManager.NameNotFoundException) {
        Bundle()
    }
    private val configuredChannel = meta.getString("com.google.firebase.messaging.default_notification_channel_id")
    private val channelId = configuredChannel ?: CHANNEL
    val smallIcon: Int = meta.getInt("com.google.firebase.messaging.default_notification_icon").takeIf { it != 0 }
        ?: app.applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_dialog_info
    val color: Int? = meta.getInt("com.google.firebase.messaging.default_notification_color").takeIf { it != 0 }?.let { runCatching { app.getColor(it) }.getOrNull() }
    val senderPhoto: Boolean = meta.getBoolean("com.akanjs.push.sender_photo")

    /**
     * The app's channel and one for each of its sounds, made at startup: Firebase posts background notifications into a
     * channel only when it exists (else into its own "Miscellaneous" one). Settings users changed stay.
     */
    fun createChannels() {
        val name = meta.getString("com.akanjs.push.channel_name")
        val importance = when (meta.getString("com.akanjs.push.channel_importance")) {
            "min" -> NotificationManager.IMPORTANCE_MIN
            "low" -> NotificationManager.IMPORTANCE_LOW
            "high" -> NotificationManager.IMPORTANCE_HIGH
            else -> NotificationManager.IMPORTANCE_DEFAULT
        }
        AkanNativeNotices.createSoundChannels(app, name ?: LABEL, importance)
        if (name == null) return
        val channel = NotificationChannel(channelId, name, importance)
        meta.getString("com.akanjs.push.channel_description")?.let { channel.description = it }
        manager.createNotificationChannel(channel) // renames an existing one; its importance stays the user's
    }

    /** The channel a message names, else the app's, made when it does not exist. One of a sound counts only while pushes sound. */
    fun channelFor(named: String?, sound: Boolean): String {
        val isSound = named != null && AkanNativeNotices.isSoundChannel(named)
        val channel = named?.takeIf { !isSound || (sound && manager.getNotificationChannel(it) != null) } ?: channelId
        if (manager.getNotificationChannel(channel) == null) {
            manager.createNotificationChannel(NotificationChannel(channel, LABEL, if (sound) NotificationManager.IMPORTANCE_DEFAULT else NotificationManager.IMPORTANCE_LOW))
        }
        return channel
    }

    /**
     * Where Firebase would put a message it shows itself: the channel the message names or the app's, whichever is there,
     * else its own. The app's is made first: after an update the first push may come before the app is opened, and Android
     * lets no app raise a channel that was once made with less importance.
     */
    fun channelAway(named: String?): String {
        createChannels()
        listOfNotNull(named, configuredChannel).firstOrNull { manager.getNotificationChannel(it) != null }?.let { return it }
        val label = app.resources.getIdentifier("${FIREBASE_CHANNEL}_label", "string", app.packageName)
        val name = if (label == 0) "Miscellaneous" else app.getString(label)
        manager.createNotificationChannel(NotificationChannel(FIREBASE_CHANNEL, name, NotificationManager.IMPORTANCE_DEFAULT))
        return FIREBASE_CHANNEL
    }

    /** What a tap opens: the app with the message in the intent's extras, which PushPlugin reads as an "action". */
    fun openIntent(messageId: String, title: String?, body: String?, data: Map<String, String>): Intent? =
        app.packageManager.getLaunchIntentForPackage(app.packageName)?.apply {
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            putExtra(MESSAGE_ID, messageId)
            for ((key, value) in data) putExtra(key, value)
            title?.let { putExtra(TITLE, it) }
            body?.let { putExtra(BODY, it) }
        }

    fun pending(messageId: String, tap: Intent): PendingIntent =
        PendingIntent.getActivity(app, messageId.hashCode(), tap, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    companion object {
        const val MESSAGE_ID = "google.message_id"
        /** What starts with it is the plugin's own beside the message's data. */
        const val OWN = "akan-native.push."
        const val TITLE = OWN + "title"
        const val BODY = OWN + "body"
        const val BUTTON = OWN + "button"
        const val TEXT = OWN + "text"
        /** The tag of the notification a button was pressed in: Android leaves that one in the tray. */
        const val SLOT = OWN + "slot"
        const val MARK = OWN + "mark"
        private const val CHANNEL = "akan_native_push"
        private const val LABEL = "Notifications"
        private const val FIREBASE_CHANNEL = "fcm_fallback_notification_channel"

        /** What Firebase asks before it shows a message itself. */
        fun inFront(context: Context): Boolean {
            if (context.getSystemService(KeyguardManager::class.java).isKeyguardLocked) return false
            val state = ActivityManager.RunningAppProcessInfo().also(ActivityManager::getMyMemoryState)
            return state.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
        }
    }
}
