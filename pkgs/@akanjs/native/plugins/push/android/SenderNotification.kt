package com.akanjs.plugins.push

import android.app.ActivityManager
import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.google.firebase.messaging.RemoteMessage

/**
 * push.android.senderPhoto: a message naming its sender, shown with the sender's photo where the app's icon would be
 * and the icon on its corner, as messengers do. Firebase draws a notification message itself while the app is not in
 * front, the photo at most a thumbnail on the right, so [claim] turns such a message into a data message first.
 *
 * Android draws a notification this way only for a conversation: a messaging style with a long-lived shortcut.
 */
internal class SenderNotification private constructor(
    private val message: RemoteMessage,
    private val shown: RemoteMessage.Notification,
    private val look: PushLook,
    private val channel: String,
) {
    private val data = message.data
    private val name = data[NAME].orEmpty()
    private val senderId = data["senderId"] ?: name
    private val room = data["conversationTitle"]?.ifEmpty { null }
    private val messageId = message.messageId.orEmpty()

    /** Downloads the photo, so not on the main thread. */
    fun show(context: Context) {
        val tap = look.openIntent(messageId, shown.title, shown.body, data) ?: return
        val builder = NotificationCompat.Builder(context, channel)
            .setContentTitle(shown.title)
            .setContentText(shown.body)
            .setSmallIcon(look.smallIcon)
            .setAutoCancel(!shown.sticky)
            .setLocalOnly(shown.localOnly)
            .setContentIntent(look.pending(messageId, tap))
        val color = shown.color?.let { runCatching { Color.parseColor(it) }.getOrNull() } ?: look.color
        color?.let(builder::setColor)
        shown.visibility?.let(builder::setVisibility)
        shown.notificationCount?.let(builder::setNumber)
        shown.eventTime?.let(builder::setWhen)
        val photo = SenderPhoto.load(data[PHOTO].orEmpty())
        if (photo == null) builder.setStyle(NotificationCompat.BigTextStyle().bigText(shown.body))
        else drawSender(context, builder, IconCompat.createWithBitmap(photo))
        try {
            context.getSystemService(NotificationManager::class.java)
                .notify(shown.tag ?: "FCM-Notification:${SystemClock.uptimeMillis()}", 0, builder.build())
        } catch (e: SecurityException) { // POST_NOTIFICATIONS was taken back
            Log.w("AkanNative", "push: cannot show a notification", e)
        }
    }

    private fun drawSender(context: Context, builder: NotificationCompat.Builder, photo: IconCompat) {
        val sender = Person.Builder().setName(name).setKey(senderId).setIcon(photo).build()
        val reader = Person.Builder().setName(context.applicationInfo.loadLabel(context.packageManager)).build()
        val style = NotificationCompat.MessagingStyle(reader)
            .setConversationTitle(room)
            .setGroupConversation(room != null)
            .addMessage(data["rawBody"] ?: shown.body, System.currentTimeMillis(), sender)
        builder.setStyle(style).setCategory(NotificationCompat.CATEGORY_MESSAGE)
        // The launcher keeps a shortcut's intent, so it carries where to go and none of what was said.
        val open = look.openIntent(SHORTCUT, null, null, data - SPOKEN)?.setAction(Intent.ACTION_VIEW) ?: return
        val shortcut = ShortcutInfoCompat.Builder(context, SHORTCUT + (shown.tag ?: senderId))
            .setShortLabel(room ?: name)
            .setLongLived(true)
            .setPerson(sender)
            .setIcon(photo)
            .setIntent(open)
            .build()
        val listed = runCatching { ShortcutManagerCompat.pushDynamicShortcut(context, shortcut) }
            .onFailure { Log.w("AkanNative", "push: no shortcut for the sender", it) }
        if (listed.getOrDefault(false)) builder.setShortcutId(shortcut.id)
    }

    companion object {
        private const val NAME = "senderName"
        private const val PHOTO = "senderAvatarUrl"
        private const val SHORTCUT = "akan.push."
        private val SPOKEN = setOf(NAME, PHOTO, "subtitle", "rawBody", "conversationTitle")
        /** Firebase's own keys. A version that asks another one shows the message itself, without the photo. */
        private const val SHOW = "gcm.n.e"
        private const val SHOW_OLD = "gcm.notification.e"
        private const val NO_UI = "gcm.n.noui"
        /** Firebase keeps keys starting with "gcm." out of the message's data. */
        private const val CLAIMED = "gcm.akan.sender"

        /** In front, when the page asked for a notification and the message has a sender to draw. */
        fun of(context: Context, message: RemoteMessage, sound: Boolean): SenderNotification? {
            if (!drawable(message)) return null
            val look = PushLook(context).takeIf { it.senderPhoto } ?: return null
            return message.notification?.let { SenderNotification(message, it, look, look.channelFor(it.channelId, sound)) }
        }

        /** A sender with a photo, and nothing only Firebase does: a large picture, an address or an action to open, a text in the phone's language. */
        private fun drawable(message: RemoteMessage): Boolean {
            val shown = message.notification ?: return false
            val photo = message.data[PHOTO] ?: return false
            val picture = shown.imageUrl?.toString()
            return photo.startsWith("https://") && !message.data[NAME].isNullOrEmpty() && !shown.body.isNullOrEmpty() &&
                (picture == null || picture == photo) && shown.link == null && shown.clickAction == null &&
                shown.titleLocalizationKey == null
        }

        /** Before Firebase sees it: a notification message to show while the app is not in front becomes ours. */
        fun claim(context: Context, intent: Intent) {
            val extras = intent.extras?.takeIf { it.containsKey(PHOTO) && !it.containsKey(NO_UI) } ?: return
            if (!drawable(RemoteMessage(extras)) || !PushLook(context).senderPhoto || inFront(context)) return
            intent.removeExtra(SHOW)
            intent.removeExtra(SHOW_OLD)
            intent.putExtra(CLAIMED, "1")
        }

        fun claimed(context: Context, message: RemoteMessage): SenderNotification? {
            val extras = message.toIntent().extras?.takeIf { it.containsKey(CLAIMED) } ?: return null
            extras.putString(SHOW, "1")
            val whole = RemoteMessage(extras)
            val look = PushLook(context)
            return whole.notification?.let { SenderNotification(whole, it, look, look.channelAway(it.channelId)) }
        }

        /** Signed out of pushes: no shortcut names who wrote, one only a notification keeps included. */
        fun forget(context: Context) {
            val kept = ShortcutManagerCompat.FLAG_MATCH_DYNAMIC or ShortcutManagerCompat.FLAG_MATCH_CACHED
            val ids = ShortcutManagerCompat.getShortcuts(context, kept).map { it.id }.filter { it.startsWith(SHORTCUT) }
            if (ids.isNotEmpty()) ShortcutManagerCompat.removeLongLivedShortcuts(context, ids)
        }

        /** What Firebase asks before it shows a message itself. */
        private fun inFront(context: Context): Boolean {
            if (context.getSystemService(KeyguardManager::class.java).isKeyguardLocked) return false
            val state = ActivityManager.RunningAppProcessInfo().also(ActivityManager::getMyMemoryState)
            return state.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
        }
    }
}
