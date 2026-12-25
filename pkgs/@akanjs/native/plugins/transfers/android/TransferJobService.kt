package com.akanjs.plugins.transfers

import android.R
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobParameters
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.os.SystemClock

/** Runs one transfer for each job. A transfer the user asked for shows its notification as long as it runs. */
class TransferJobService : JobService() {
    override fun onStartJob(params: JobParameters): Boolean {
        val record = Transfers.open(this).underWay(params.extras.getString(Transfers.ID)) ?: return false
        if (record.state == TransfersTransferState.PAUSED) return false
        val asked = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE && Api34.asked(params)
        if (asked) Api34.show(this, params, record)
        var shown = SystemClock.elapsedRealtime()
        val work = TransferWork(applicationContext, record, params.network) {
            // The system drops a notification that changes more often than a few times a second.
            if (asked && SystemClock.elapsedRealtime() - shown > 1000) {
                shown = SystemClock.elapsedRealtime()
                Api34.show(this, params, record)
            }
        }
        Transfers.began(work)
        Thread({
            val again = work.run()
            Transfers.stopped(work)
            if (again) return@Thread jobFinished(params, true)
            Transfers.recover(applicationContext)
            Transfers.jobOver(record) { jobFinished(params, false) }
        }, "akan-native-transfer").start()
        return true
    }

    override fun onNetworkChanged(params: JobParameters) {
        Transfers.work(params.extras.getString(Transfers.ID))?.moveTo(params.network)
    }

    /** Whether the job comes back: the network went away, or its ten minutes are over. */
    override fun onStopJob(params: JobParameters): Boolean {
        val id = params.extras.getString(Transfers.ID)
        Transfers.work(id)?.stop()
        val record = Transfers.underWay(id) ?: return false
        if (record.state == TransfersTransferState.PAUSED) return false
        record.state = TransfersTransferState.WAITING
        record.save()
        return true
    }

    private object Api34 {
        fun asked(params: JobParameters) = params.isUserInitiatedJob

        fun show(service: TransferJobService, params: JobParameters, record: TransferRecord) =
            service.setNotification(params, record.jobId, service.notification(record), JOB_END_NOTIFICATION_POLICY_REMOVE)
    }

    private fun notification(record: TransferRecord): Notification {
        getSystemService(NotificationManager::class.java)
            ?.createNotificationChannel(NotificationChannel(CHANNEL, "Transfers", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) })
        val total = record.total ?: 0
        val cancel = Intent(this, TransferCancelReceiver::class.java).setData(Uri.fromParts("transfer", record.id, null))
        val builder = Notification.Builder(this, CHANNEL)
            .setSmallIcon(if (record.plan.kind == TransfersTransferKind.DOWNLOAD) R.drawable.stat_sys_download else R.drawable.stat_sys_upload)
            .setContentTitle(record.plan.title)
            .setProgress(1000, if (total > 0) (record.bytes * 1000 / total).toInt() else 0, total <= 0)
            .setCategory(Notification.CATEGORY_PROGRESS)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(
                Notification.Action.Builder(
                    Icon.createWithResource(this, R.drawable.ic_menu_close_clear_cancel),
                    getString(R.string.cancel),
                    PendingIntent.getBroadcast(this, 0, cancel, PendingIntent.FLAG_IMMUTABLE),
                ).build(),
            )
        packageManager.getLaunchIntentForPackage(packageName)?.let { builder.setContentIntent(PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE)) }
        return builder.build()
    }

    private companion object {
        const val CHANNEL = "akan-transfers"
    }
}

/** The notification's cancel button. */
class TransferCancelReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val transfers = Transfers.open(context)
        transfers.underWay(intent.data?.schemeSpecificPart)?.let { transfers.cancel(context, it) }
    }
}
