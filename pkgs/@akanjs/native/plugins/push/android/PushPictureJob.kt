package com.akanjs.plugins.push

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.os.Build
import android.os.Bundle
import android.util.Log
import com.google.firebase.messaging.RemoteMessage
import java.nio.ByteBuffer
import kotlin.concurrent.thread

/** Puts a push's picture into its notification. Firebase leaves its service only seconds, so a job of its own loads it. */
class PushPictureJob : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        val message = RemoteMessage(params.transientExtras.getBundle(MESSAGE) ?: return false)
        val channel = params.transientExtras.getString(CHANNEL) ?: return false
        thread(name = "akan-push-picture") {
            val picture = message.notification?.imageUrl?.toString()?.let(::load)
            if (picture != null && ButtonNotification.isShown(this, message)) ButtonNotification.draw(this, message, channel, picture)
            jobFinished(params, false)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean = false

    private fun load(address: String): Bitmap? = runCatching {
        val file = PhotoDownload.bytes(address, MAX_BYTES, WAIT_MS) ?: return null
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(ByteBuffer.wrap(file))) { decoder, info, _ ->
            val scale = minOf(1f, LONGEST_PX.toFloat() / maxOf(info.size.width, info.size.height))
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setTargetSize(maxOf(1, (info.size.width * scale).toInt()), maxOf(1, (info.size.height * scale).toInt()))
        }
    }.onFailure { Log.i("AkanNative", "push: shown without its picture: ${it.message}") }.getOrNull()

    private object Api31 {
        fun expedite(job: JobInfo.Builder): JobInfo = job.setExpedited(true).build()
    }

    internal companion object {
        private const val MESSAGE = "message"
        private const val CHANNEL = "channel"
        private const val JOBS = 0x50000000
        private const val WAIT_MS = 20_000
        private const val MAX_BYTES = 5 * 1024 * 1024
        private const val LONGEST_PX = 1_024

        fun schedule(context: Context, message: RemoteMessage, channel: String, slot: String) {
            val scheduler = context.getSystemService(JobScheduler::class.java)
            val builder = JobInfo.Builder(JOBS or (slot.hashCode() and 0x0FFFFFFF), ComponentName(context, PushPictureJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setTransientExtras(Bundle().apply {
                    putBundle(MESSAGE, message.toIntent().extras)
                    putString(CHANNEL, channel)
                })
            val job = builder.build()
            // Android lets an app hurry only so many jobs a day; past that the picture comes a little later.
            val isTaken = Build.VERSION.SDK_INT >= 31 && scheduler.schedule(Api31.expedite(builder)) == JobScheduler.RESULT_SUCCESS
            if (!isTaken) scheduler.schedule(job)
        }
    }
}
