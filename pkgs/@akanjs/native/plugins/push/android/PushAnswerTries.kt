package com.akanjs.plugins.push

import java.util.concurrent.ConcurrentHashMap

/** One answer on its way to the app's server. [post] tells the server's status, 0 when it was not reached. */
internal class PushAnswerTries(private val waits: LongArray, private val post: () -> Int) {
    @Volatile var isStopped = false
        private set

    fun isTaken(): Boolean {
        for (wait in waits) {
            Thread.sleep(wait)
            if (isStopped) return false
            val status = post()
            if (status in 200..299) return true
            // Not reached, still at it, busy, or a server from before the answers beside a newer one.
            if (status !in COMES_BACK && status < 500) return false
        }
        return false
    }

    /** The answers under way. Android runs all jobs of a service in one object, and stops each by its number. */
    class Running {
        private val answers = ConcurrentHashMap<Int, PushAnswerTries>()

        fun begin(job: Int, tries: PushAnswerTries): PushAnswerTries = tries.also { answers[job] = it }

        fun stop(job: Int) {
            answers.remove(job)?.isStopped = true
        }

        /** False when it was stopped: Android begins it again. */
        fun end(job: Int, tries: PushAnswerTries): Boolean {
            answers.remove(job, tries)
            return !tries.isStopped
        }
    }

    private companion object {
        val COMES_BACK = setOf(0, 404, 408, 425, 429)
    }
}
