package com.akanjs.plugins.localnetwork

/**
 * Before Android 14 an NsdManager looks up one service at a time, refuses another one meanwhile (FAILURE_ALREADY_ACTIVE),
 * and never answers for one that has left, so the searches of an app take turns and `renew` leaves a stuck one behind.
 * https://android.googlesource.com/platform/packages/modules/Connectivity/+/refs/tags/android-13.0.0_r1/service-t/src/com/android/server/NsdService.java
 */
internal class LookupQueue<S>(
    private val resolve: (service: S, answered: (S?) -> Unit) -> Unit,
    private val later: (ms: Long, block: () -> Unit) -> Unit,
    private val renew: () -> Unit,
) {
    private class Ask<S>(val owner: Any, val service: S, val found: (S) -> Unit)

    private val waiting = ArrayDeque<Ask<S>>()
    private var running: Ask<S>? = null

    fun add(owner: Any, service: S, found: (S) -> Unit) {
        waiting.addLast(Ask(owner, service, found))
        if (running == null) next()
    }

    fun remove(owner: Any, which: (S) -> Boolean) {
        waiting.removeAll { it.owner === owner && which(it.service) }
    }

    private fun next() {
        val ask = waiting.removeFirstOrNull()
        running = ask
        if (ask == null) return
        resolve(ask.service) { service ->
            if (service != null) ask.found(service)
            if (running === ask) next()
        }
        later(GIVE_UP_MS) {
            if (running === ask) {
                renew()
                next()
            }
        }
    }

    private companion object {
        const val GIVE_UP_MS = 5_000L
    }
}
