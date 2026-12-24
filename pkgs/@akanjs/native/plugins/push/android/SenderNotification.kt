package com.akanjs.plugins.push

import android.app.ActivityManager
import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BitmapShader
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Shader
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.google.firebase.messaging.RemoteMessage
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * push.android.senderPhoto: a message naming its sender, shown with the sender's photo where the app's icon would be
 * and the icon on its corner, as messengers do. Firebase draws a notification message itself while the app is not in
 * front, the photo at most a thumbnail on the right, so [claim] turns such a message into a data message first.
 *
 * Android draws a notification this way only for a conversation: a messaging style with a long-lived shortcut.
 */
internal class SenderNotification private constructor(private val message: RemoteMessage) {
    private val extras = message.toIntent()
    private val name = extras.getStringExtra(NAME).orEmpty()
    private val room = extras.getStringExtra("conversationTitle")?.ifEmpty { null }
    private val shownBody = extras.getStringExtra("gcm.n.body").orEmpty()
    private val body = extras.getStringExtra("rawBody") ?: shownBody
    private val title = extras.getStringExtra("gcm.n.title")
    private val tag = extras.getStringExtra("gcm.n.tag")
    private val messageId = message.messageId.orEmpty()

    /** Downloads the photo, so not on the main thread. */
    fun show(context: Context) {
        val look = PushLook(context)
        val tap = look.openIntent(messageId, title, shownBody, message.data) ?: return
        val builder = NotificationCompat.Builder(context, look.channelFor(extras.getStringExtra("gcm.n.android_channel_id"), true))
            .setContentTitle(title)
            .setContentText(shownBody)
            .setSmallIcon(look.smallIcon)
            .setAutoCancel(true)
            .setContentIntent(look.pending(messageId, tap))
        look.color?.let(builder::setColor)
        photoOf(extras.getStringExtra(PHOTO).orEmpty())?.let { drawSender(context, builder, IconCompat.createWithBitmap(it), look) }
        try {
            context.getSystemService(NotificationManager::class.java)
                .notify(tag ?: "FCM-Notification:${SystemClock.uptimeMillis()}", 0, builder.build())
        } catch (e: SecurityException) { // POST_NOTIFICATIONS was taken back
            Log.w("AkanNative", "push: cannot show a notification", e)
        }
    }

    private fun drawSender(context: Context, builder: NotificationCompat.Builder, photo: IconCompat, look: PushLook) {
        val sender = Person.Builder().setName(name).setKey(extras.getStringExtra("senderId") ?: name).setIcon(photo).build()
        val reader = Person.Builder().setName(context.applicationInfo.loadLabel(context.packageManager)).build()
        val style = NotificationCompat.MessagingStyle(reader)
            .setConversationTitle(room)
            .setGroupConversation(room != null)
            .addMessage(body, System.currentTimeMillis(), sender)
        builder.setStyle(style).setCategory(NotificationCompat.CATEGORY_MESSAGE)
        // The launcher keeps a shortcut's intent, so it carries where to go and none of what was said.
        val open = look.openIntent(SHORTCUT, null, null, message.data - SPOKEN)?.setAction(Intent.ACTION_VIEW) ?: return
        val shortcut = ShortcutInfoCompat.Builder(context, SHORTCUT + (tag ?: extras.getStringExtra("senderId") ?: name))
            .setShortLabel(room ?: name)
            .setLongLived(true)
            .setPerson(sender)
            .setIcon(photo)
            .setIntent(open)
            .build()
        runCatching { ShortcutManagerCompat.pushDynamicShortcut(context, shortcut) }
            .onSuccess { builder.setShortcutId(shortcut.id) }
            .onFailure { Log.w("AkanNative", "push: no shortcut for the sender", it) }
    }

    companion object {
        private const val NAME = "senderName"
        private const val PHOTO = "senderAvatarUrl"
        private const val SHORTCUT = "akan.push."
        private val SPOKEN = setOf(NAME, PHOTO, "subtitle", "rawBody", "conversationTitle")
        /** Firebase keeps keys starting with "gcm." out of the message's data. */
        private const val CLAIMED = "gcm.akan.sender"
        private const val WAIT_MS = 8_000
        private const val MAX_BYTES = 8 * 1024 * 1024
        private const val PHOTO_PX = 192

        /** Whether [show] can draw it: a sender with a photo, and no other picture, which Firebase shows large. */
        fun of(context: Context, message: RemoteMessage): SenderNotification? =
            if (drawable(message.toIntent()) && PushLook(context).senderPhoto) SenderNotification(message) else null

        private fun drawable(intent: Intent): Boolean {
            val photo = intent.getStringExtra(PHOTO) ?: return false
            val picture = intent.getStringExtra("gcm.n.image")
            return photo.startsWith("https://") && !intent.getStringExtra(NAME).isNullOrEmpty() &&
                !intent.getStringExtra("gcm.n.body").isNullOrEmpty() && (picture == null || picture == photo)
        }

        /** Before Firebase sees it: a notification message to show while the app is not in front becomes ours. */
        fun claim(context: Context, intent: Intent) {
            if (intent.getStringExtra("gcm.n.e") != "1" || !drawable(intent)) return
            if (!PushLook(context).senderPhoto || inFront(context)) return
            intent.removeExtra("gcm.n.e")
            intent.putExtra(CLAIMED, "1")
        }

        fun claimed(message: RemoteMessage): SenderNotification? =
            if (message.toIntent().hasExtra(CLAIMED)) SenderNotification(message) else null

        /** Signed out of pushes: the launcher no longer lists who wrote. */
        fun forget(context: Context) {
            val ids = ShortcutManagerCompat.getDynamicShortcuts(context).map { it.id }.filter { it.startsWith(SHORTCUT) }
            if (ids.isNotEmpty()) ShortcutManagerCompat.removeLongLivedShortcuts(context, ids)
        }

        /** What Firebase asks before it shows a message itself. */
        private fun inFront(context: Context): Boolean {
            if (context.getSystemService(KeyguardManager::class.java).isKeyguardLocked) return false
            val state = ActivityManager.RunningAppProcessInfo().also(ActivityManager::getMyMemoryState)
            return state.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
        }

        private fun photoOf(address: String): Bitmap? = runCatching {
            val connection = URL(address).openConnection() as HttpURLConnection
            connection.connectTimeout = WAIT_MS
            connection.readTimeout = WAIT_MS
            try {
                if (connection.responseCode != 200 || connection.contentLength > MAX_BYTES) return null
                connection.inputStream.use(::bounded)?.let(::circle)
            } finally {
                connection.disconnect()
            }
        }.getOrNull()

        private fun bounded(input: InputStream): ByteArray? {
            val out = ByteArrayOutputStream()
            val chunk = ByteArray(16 * 1024)
            while (true) {
                val read = input.read(chunk)
                if (read < 0) return out.toByteArray()
                out.write(chunk, 0, read)
                if (out.size() > MAX_BYTES) return null
            }
        }

        private fun circle(bytes: ByteArray): Bitmap? {
            val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, size)
            val shorter = minOf(size.outWidth, size.outHeight)
            if (shorter <= 0) return null
            val source = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = maxOf(1, shorter / PHOTO_PX) }) ?: return null
            val scale = PHOTO_PX.toFloat() / minOf(source.width, source.height)
            val centered = Matrix().apply {
                setScale(scale, scale)
                postTranslate((PHOTO_PX - source.width * scale) / 2, (PHOTO_PX - source.height * scale) / 2)
            }
            val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG).apply {
                shader = BitmapShader(source, Shader.TileMode.CLAMP, Shader.TileMode.CLAMP).apply { setLocalMatrix(centered) }
            }
            return Bitmap.createBitmap(PHOTO_PX, PHOTO_PX, Bitmap.Config.ARGB_8888).also { Canvas(it).drawCircle(PHOTO_PX / 2f, PHOTO_PX / 2f, PHOTO_PX / 2f, paint) }
        }
    }
}
