package com.akanjs.plugins.schedule

import android.app.job.JobParameters
import android.app.job.JobService
import com.akanjs.runtime.AkanNativeBackground
import com.akanjs.runtime.AkanNativeBackgroundWork
import org.json.JSONObject

/** One run of a `schedule` handler, which keeps the process awake for the background page. */
class ScheduleJobService : JobService() {
    private val running = HashMap<Int, AkanNativeBackgroundWork>()

    override fun onStartJob(params: JobParameters): Boolean {
        // The web bundle may have dropped the name since: the next start of the process takes the job back.
        val entry = ScheduleCenter.entries().find { it.name == params.extras.getString("name") } ?: return false
        val page = AkanNativeBackground.pageFor("schedule") ?: return false
        ScheduleCenter.ran(entry.name)
        val limit = if (entry.charging) 300_000L else 25_000L
        val work = AkanNativeBackgroundWork("schedule", JSONObject(), entry.name, limit)
        running[params.jobId] = work
        page.run(work) {
            running.remove(params.jobId)
            jobFinished(params, false)
        }
        return true
    }

    /** false: its next turn comes by itself. */
    override fun onStopJob(params: JobParameters): Boolean {
        running[params.jobId]?.let { AkanNativeBackground.page?.giveUp(it) }
        return false
    }
}
