package com.akanjs.plugins.push

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput
import com.akanjs.runtime.AkanNativeNotices
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject

/**
 * A push this app draws. Firebase draws neither buttons nor a group, so a push with one comes as a data message with what to
 * show in [DRAWN], and only to an app whose token says it draws them (PushToken.draws). [whole] makes it the notification
 * message it would have been without them, and everything after it treats it as one.
 */
internal object DrawnNotification {
    private const val DRAWN = "akan.push"
    /** Firebase keeps keys starting with "gcm." out of the message's data. */
    private const val SET = "gcm.akan.buttons"
    private const val GROUP = "gcm.akan.group"
    private const val TICKET = "akan.ticket"
    private const val HELD_TICKET = "gcm.akan.ticket"
    /** What Firebase reads a notification message from. */
    private const val SHOW = "gcm.n.e"
    /** The tray keeps one for half a second after the answer whatever is posted. */
    private const val TRAY_MS = 1_000L
    private const val RETURNED = "/not-sent"
    private val SHOWN = mapOf(
        "title" to "gcm.n.title", "body" to "gcm.n.body", "tag" to "gcm.n.tag", "image" to "gcm.n.image",
        "channel" to "gcm.n.android_channel_id", "buttons" to SET, "group" to GROUP,
    )

    fun whole(message: RemoteMessage): RemoteMessage? {
        val drawn = message.data[DRAWN]?.let { runCatching { JSONObject(it) }.getOrNull() } ?: return null
        val extras = message.toIntent().extras ?: return null
        extras.remove(DRAWN)
        for ((key, name) in SHOWN) if (drawn.has(key)) extras.putString(name, drawn.getString(key))
        extras.putString(SHOW, "1")
        extras.getString(TICKET)?.let { extras.putString(HELD_TICKET, it) }
        extras.remove(TICKET)
        return RemoteMessage(extras)
    }

    private fun setOf(message: RemoteMessage): String? = message.toIntent().extras?.getString(SET)

    /** What lets this app answer the push without a page. */
    fun ticketOf(message: RemoteMessage): String? = message.toIntent().extras?.getString(HELD_TICKET)

    fun buttonsOf(context: Context, message: RemoteMessage): List<PushDrawnButton> = setOf(message)?.let { PushButtonSets.named(context, it) }.orEmpty()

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
        if (answered == null) return AkanNativeNotices.cancel(context, slot, 0)
        val messageId = answered.extras.getString(PushLook.MESSAGE_ID)
        manager.notify(slot, 0, Notification.Builder.recoverBuilder(context, answered).setOnlyAlertOnce(true).build())
        Handler(Looper.getMainLooper()).postDelayed({
            if (shown()?.extras?.getString(PushLook.MESSAGE_ID) == messageId) AkanNativeNotices.cancel(context, slot, 0)
        }, TRAY_MS)
    }

    /** An answer nobody took, with its buttons to press again. A newer push may hold the slot by now, so it takes one of its own. */
    fun giveBack(context: Context, message: RemoteMessage, slot: String, says: String) {
        val channel = PushLook(context).channelAway(message.notification?.channelId)
        draw(context, message, channel, null, if (slot.endsWith(RETURNED)) slot else slot + RETURNED, says)
    }

    fun draw(context: Context, message: RemoteMessage, channel: String, picture: Bitmap?, slot: String = slotOf(message), says: String? = null) {
        val shown = message.notification ?: return
        val look = PushLook(context)
        val messageId = message.messageId.orEmpty()
        val text = says ?: shown.body
        val tap = look.openIntent(messageId, shown.title, shown.body, message.data) ?: return
        val style = if (picture == null) NotificationCompat.BigTextStyle().bigText(text)
            else NotificationCompat.BigPictureStyle().bigPicture(picture).bigLargeIcon(null as Bitmap?)
        val builder = NotificationCompat.Builder(context, channel)
            .setContentTitle(shown.title)
            .setContentText(text)
            .setSmallIcon(look.smallIcon)
            .setLargeIcon(picture)
            .setStyle(style)
            .setAutoCancel(true)
            .setOnlyAlertOnce(picture != null)
            .addExtras(Bundle().apply { putString(PushLook.MESSAGE_ID, messageId) })
            .setContentIntent(look.pending(messageId, tap))
        look.color?.let(builder::setColor)
        addButtons(context, builder, message, look, slot)
        post(context, builder, message, channel, look, slot)
    }

    /** With the others of its group, if the push names one. */
    fun post(context: Context, builder: NotificationCompat.Builder, message: RemoteMessage, channel: String, look: PushLook, slot: String) {
        val group = message.toIntent().extras?.getString(GROUP)
        if (group != null) builder.setGroup(AkanNativeNotices.groupKey(group)).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
        try {
            context.getSystemService(NotificationManager::class.java).notify(slot, 0, builder.build())
            if (group != null) AkanNativeNotices.summarize(context, group, channel, look.smallIcon, look.color)
        } catch (e: SecurityException) { // POST_NOTIFICATIONS was taken back
            Log.w("AkanNative", "push: cannot show a notification", e)
        }
    }

    fun addButtons(context: Context, builder: NotificationCompat.Builder, message: RemoteMessage, look: PushLook, slot: String) {
        val isAnswering = ticketOf(message) != null && PushButtonSets.answers(context) != null
        for (button in buttonsOf(context, message)) {
            val answers = isAnswering && button.opens != true
            val pending = if (answers) PushAnswerReceiver.pending(context, message, button, slot)
                else openIntent(context, message, button, slot, look)?.let { PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or changes(button)) } ?: return
            val action = NotificationCompat.Action.Builder(0, button.title, pending).setAuthenticationRequired(answers && button.locked != true)
            if (button.input == true) action.addRemoteInput(RemoteInput.Builder(PushLook.TEXT).setLabel(button.title).build())
            builder.addAction(action.build())
        }
    }

    /** Android writes what was typed into the intent, so that one alone may be changed; it names this app's own class. */
    fun changes(button: PushDrawnButton): Int = when {
        button.input != true -> PendingIntent.FLAG_IMMUTABLE
        Build.VERSION.SDK_INT >= 31 -> PendingIntent.FLAG_MUTABLE
        else -> 0
    }

    /** What a button that opens the app starts it with. */
    fun openIntent(context: Context, message: RemoteMessage, button: PushDrawnButton, slot: String, look: PushLook = PushLook(context)): Intent? {
        val shown = message.notification ?: return null
        val messageId = message.messageId.orEmpty()
        val open = look.openIntent(messageId, shown.title, shown.body, message.data) ?: return null
        // After the message's data, which so replaces none of them.
        open.putExtra(PushLook.BUTTON, button.id).putExtra(PushLook.SLOT, slot).putExtra(PushLook.MARK, PushButtonSets.mark(context))
        open.identifier = "$messageId/$slot/${button.id}"
        return open
    }

    private fun slotOf(message: RemoteMessage): String = message.notification?.tag ?: "akan.push:${message.messageId}"
}
