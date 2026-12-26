package com.akanjs.plugins.push

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.graphics.Bitmap
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject

/**
 * A push with buttons. Firebase draws none, so it comes as a data message with what to show in [DRAWN], and only to an
 * app whose token names those buttons (PushToken.draws). [whole] makes it the notification message it would have been
 * without them, and everything after it treats it as one.
 */
internal object ButtonNotification {
    private const val DRAWN = "akan.push"
    /** Firebase keeps keys starting with "gcm." out of the message's data. */
    private const val SET = "gcm.akan.buttons"
    /** What Firebase reads a notification message from. */
    private const val SHOW = "gcm.n.e"
    /** The tray keeps one for half a second after the answer whatever is posted. */
    private const val TRAY_MS = 1_000L
    private val SHOWN = mapOf("title" to "gcm.n.title", "body" to "gcm.n.body", "tag" to "gcm.n.tag", "image" to "gcm.n.image")

    fun whole(message: RemoteMessage): RemoteMessage? {
        val drawn = message.data[DRAWN]?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return null
        val extras = message.toIntent().extras ?: return null
        extras.remove(DRAWN)
        for ((key, name) in SHOWN) if (drawn.has(key)) extras.putString(name, drawn.getString(key))
        extras.putString(SHOW, "1")
        extras.putString(SET, drawn.optString("buttons"))
        return RemoteMessage(extras)
    }

    private fun setOf(message: RemoteMessage): String? = message.toIntent().extras?.getString(SET)

    fun isOne(message: RemoteMessage): Boolean = setOf(message) != null

    /** While the app is not in front. */
    fun show(context: Context, message: RemoteMessage) {
        val look = PushLook(context)
        SenderNotification.away(message, look)?.show(context) ?: show(context, message, look.channelAway(message.notification?.channelId))
    }

    /** The text at once, the picture when it is there. */
    fun show(context: Context, message: RemoteMessage, channel: String) {
        draw(context, message, channel, null)
        if (message.notification?.imageUrl != null) PushPictureJob.schedule(context, message, channel, slotOf(message))
    }

    /** Whether the tray still holds this very message: a newer one of the same tag takes its place, and a button or the person ends it. */
    fun isShown(context: Context, message: RemoteMessage): Boolean {
        val slot = slotOf(message)
        return context.getSystemService(NotificationManager::class.java).activeNotifications
            .any { it.tag == slot && it.notification.extras.getString(PushLook.MESSAGE_ID) == message.messageId }
    }

    /** Android's tray goes on showing a notification that was answered with a text, though it is cancelled, until it is posted again. */
    fun end(context: Context, slot: String, isTyped: Boolean) {
        val manager = context.getSystemService(NotificationManager::class.java)
        fun shown() = manager.activeNotifications.find { it.tag == slot && it.id == 0 }?.notification
        val answered = if (isTyped) shown() else null
        if (answered == null) return manager.cancel(slot, 0)
        val messageId = answered.extras.getString(PushLook.MESSAGE_ID)
        manager.notify(slot, 0, Notification.Builder.recoverBuilder(context, answered).setOnlyAlertOnce(true).build())
        Handler(Looper.getMainLooper()).postDelayed({
            if (shown()?.extras?.getString(PushLook.MESSAGE_ID) == messageId) manager.cancel(slot, 0)
        }, TRAY_MS)
    }

    fun draw(context: Context, message: RemoteMessage, channel: String, picture: Bitmap?) {
        val shown = message.notification ?: return
        val look = PushLook(context)
        val messageId = message.messageId.orEmpty()
        val slot = slotOf(message)
        val tap = look.openIntent(messageId, shown.title, shown.body, message.data) ?: return
        val style = if (picture == null) NotificationCompat.BigTextStyle().bigText(shown.body)
            else NotificationCompat.BigPictureStyle().bigPicture(picture).bigLargeIcon(null as Bitmap?)
        val builder = NotificationCompat.Builder(context, channel)
            .setContentTitle(shown.title)
            .setContentText(shown.body)
            .setSmallIcon(look.smallIcon)
            .setLargeIcon(picture)
            .setStyle(style)
            .setAutoCancel(true)
            .setOnlyAlertOnce(picture != null)
            .addExtras(Bundle().apply { putString(PushLook.MESSAGE_ID, messageId) })
            .setContentIntent(look.pending(messageId, tap))
        look.color?.let(builder::setColor)
        addButtons(context, builder, message, look, slot)
        try {
            context.getSystemService(NotificationManager::class.java).notify(slot, 0, builder.build())
        } catch (e: SecurityException) { // POST_NOTIFICATIONS was taken back
            Log.w("AkanNative", "push: cannot show a notification", e)
        }
    }

    fun addButtons(context: Context, builder: NotificationCompat.Builder, message: RemoteMessage, look: PushLook, slot: String) {
        val shown = message.notification ?: return
        val messageId = message.messageId.orEmpty()
        for (button in PushButtonSets.named(context, setOf(message) ?: return)) {
            val open = look.openIntent(messageId, shown.title, shown.body, message.data) ?: return
            // After the message's data, which so replaces none of them.
            open.putExtra(PushLook.BUTTON, button.id).putExtra(PushLook.SLOT, slot).putExtra(PushLook.MARK, PushButtonSets.mark(context))
            open.identifier = "$messageId/${button.id}"
            // Android writes what was typed into the intent, so that one alone may be changed; it names this app's activity.
            val changes = if (button.input == true && Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else if (button.input == true) 0 else PendingIntent.FLAG_IMMUTABLE
            val pending = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT or changes)
            val action = NotificationCompat.Action.Builder(0, button.title, pending)
            if (button.input == true) action.addRemoteInput(RemoteInput.Builder(PushLook.TEXT).setLabel(button.title).build())
            builder.addAction(action.build())
        }
    }

    private fun slotOf(message: RemoteMessage): String = message.notification?.tag ?: "akan.push:${message.messageId}"
}
