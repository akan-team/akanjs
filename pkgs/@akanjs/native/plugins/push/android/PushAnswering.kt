package com.akanjs.plugins.push

import android.app.KeyguardManager
import android.app.PendingIntent
import android.app.RemoteInput
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.util.Log
import com.google.firebase.messaging.RemoteMessage
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread
import org.json.JSONObject

/**
 * A button of a push that brought a ticket, pressed while no page is there to ask. Not exported, so only the app's own
 * notification reaches it. The post is a job of its own: Android gives a receiver seconds.
 */
class PushAnswerReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val message = RemoteMessage(intent.getBundleExtra(MESSAGE) ?: return)
        val slot = intent.getStringExtra(PushLook.SLOT) ?: return
        val id = intent.getStringExtra(PushLook.BUTTON) ?: return
        val button = ButtonNotification.buttonsOf(context, message).find { it.id == id } ?: return
        // From Android 12 on the system asks for the lock itself.
        val isLocked = Build.VERSION.SDK_INT < 31 && context.getSystemService(KeyguardManager::class.java).isDeviceLocked
        if (isLocked && button.locked != true) {
            ButtonNotification.openIntent(context, message, button, slot)?.let { context.startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            return
        }
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(PushLook.TEXT)?.toString()
        ButtonNotification.end(context, slot, isTyped = text != null)
        PushAnswerJob.schedule(context, message, button, slot, text)
    }

    internal companion object {
        private const val MESSAGE = "message"

        fun pending(context: Context, message: RemoteMessage, button: PushDrawnButton, slot: String): PendingIntent {
            val intent = Intent(context, PushAnswerReceiver::class.java)
                .putExtra(MESSAGE, message.toIntent().extras)
                .putExtra(PushLook.BUTTON, button.id)
                .putExtra(PushLook.SLOT, slot)
            intent.identifier = "${message.messageId}/$slot/${button.id}"
            return PendingIntent.getBroadcast(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or ButtonNotification.changes(button))
        }
    }
}

/** Tells the app's server, a few times over half a minute, and puts what it does not take back into the tray. The server carries an answer out once. */
class PushAnswerJob : JobService() {
    @Volatile private var isStopped = false

    override fun onStartJob(params: JobParameters): Boolean {
        val extras = params.transientExtras
        val message = RemoteMessage(extras.getBundle(MESSAGE) ?: return false)
        val place = PushButtonSets.answers(this) ?: return false
        val body = extras.getString(BODY) ?: return false
        thread(name = "akan-push-answer") {
            val isTaken = isTaken(place.url, body)
            if (isStopped) return@thread
            if (!isTaken) ButtonNotification.giveBack(this, message, extras.getString(SLOT).orEmpty(), "${place.notSent}: ${extras.getString(SAID)}")
            jobFinished(params, false)
        }
        return true
    }

    /** Android took the time or the network away: it starts the job again. */
    override fun onStopJob(params: JobParameters): Boolean {
        isStopped = true
        return true
    }

    private fun isTaken(url: String, body: String): Boolean {
        for (wait in WAITS_MS) {
            Thread.sleep(wait)
            if (isStopped) return false
            val status = runCatching { post(url, body) }.onFailure { Log.i("AkanNative", "push: an answer did not get through: ${it.message}") }.getOrDefault(0)
            if (status in 200..299) return true
            // Not reached, still at it, busy, or a server from before the answers beside a newer one.
            if (status !in COMES_BACK && status < 500) return false
        }
        return false
    }

    private fun post(url: String, body: String): Int {
        val connection = URL(url).openConnection() as HttpURLConnection
        return try {
            connection.requestMethod = "POST"
            // Another address would be handed the ticket, or answer in the server's place.
            connection.instanceFollowRedirects = false
            connection.connectTimeout = TRY_MS
            connection.readTimeout = TRY_MS
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            connection.outputStream.use { it.write(body.toByteArray()) }
            connection.responseCode
        } finally {
            connection.disconnect()
        }
    }

    private object Api31 {
        fun expedite(job: JobInfo.Builder): JobInfo = job.setExpedited(true).build()
    }

    internal companion object {
        private const val MESSAGE = "message"
        private const val BODY = "body"
        private const val SLOT = "slot"
        private const val SAID = "said"
        private const val JOBS = 0x60000000
        private const val TRY_MS = 6_000
        private val WAITS_MS = longArrayOf(0, 2_000, 4_000)
        private val COMES_BACK = setOf(0, 404, 408, 425, 429)

        fun schedule(context: Context, message: RemoteMessage, button: PushDrawnButton, slot: String, text: String?) {
            val body = JSONObject().put("ticket", ButtonNotification.ticketOf(message)).put("button", button.id).put("text", text)
            val scheduler = context.getSystemService(JobScheduler::class.java)
            fun builder() = JobInfo.Builder(JOBS or ("${message.messageId}/$slot".hashCode() and 0x0FFFFFFF), ComponentName(context, PushAnswerJob::class.java))
                .setTransientExtras(Bundle().apply {
                    putBundle(MESSAGE, message.toIntent().extras)
                    putString(BODY, body.toString())
                    putString(SLOT, slot)
                    putString(SAID, text ?: button.title)
                })
            // Without the network as a condition: a phone that has none says so soon, instead of an answer that hangs unseen.
            val isTaken = Build.VERSION.SDK_INT >= 31 && scheduler.schedule(Api31.expedite(builder())) == JobScheduler.RESULT_SUCCESS
            if (!isTaken) scheduler.schedule(builder().setOverrideDeadline(0).build())
        }
    }
}
