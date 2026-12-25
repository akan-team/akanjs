package com.akanjs.plugins.background

import android.app.job.JobParameters
import android.app.job.JobService
import com.akanjs.runtime.AkanNativeBackgroundOutcome
import com.akanjs.runtime.AkanNativeBackgroundWork

/** Keeps the process awake for the background page while there is work posted to it (BackgroundRunner.post). */
class BackgroundJobService : JobService() {
    private val stopped = HashSet<Int>()
    /** By job: what the page has of it. */
    private val running = HashMap<Int, AkanNativeBackgroundWork>()

    override fun onStartJob(params: JobParameters): Boolean {
        stopped.remove(params.jobId)
        next(params)
        return true
    }

    /** The job ends by itself once every item is completed and none is left. */
    private fun next(params: JobParameters) {
        if (params.jobId in stopped) return
        // The system throws when it stopped the job a moment ago.
        val item = runCatching { params.dequeueWork() }.getOrNull() ?: return
        val work = BackgroundRunner.workOf(item.intent)
        if (work == null || !BackgroundRunner.handles(work.kind)) {
            work?.let(BackgroundRunner::keep)
            runCatching { params.completeWork(item) }
            return next(params)
        }
        running[params.jobId] = work
        BackgroundRunner.run(work) { outcome ->
            running.remove(params.jobId)
            if (outcome == AkanNativeBackgroundOutcome.FAILED) BackgroundRunner.keep(work)
            runCatching { params.completeWork(item) }
            next(params)
        }
    }

    /** true: what is still waiting comes with a later job. */
    override fun onStopJob(params: JobParameters): Boolean {
        stopped.add(params.jobId)
        running[params.jobId]?.let(BackgroundRunner::giveUp)
        return true
    }
}
