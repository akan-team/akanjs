package com.akanjs.runtime

import android.os.SystemClock

/**
 * What a system dialog answered after the system had ended the app (plugins.md C6), kept for the page that takes the
 * place of the one that asked. One result at a time, handed out once, for an hour, and only to the mark its call left:
 * the caller's name for the call and who was signed in (packages/core/src/restored.ts). Main thread, as plugin calls are.
 */
class AkanNativeRestored<T : Any>(private val now: () -> Long = SystemClock::elapsedRealtime) {
    private var mark: String? = null
    private var since = 0L
    private var ready = false
    private var value: T? = null
    private var asking: ((T?) -> Unit)? = null

    /** A result came for the call with [mark] and is being read; [arrived] follows. */
    fun expect(mark: String) {
        handOut(null)
        this.mark = mark
        since = now()
        ready = false
        value = null
    }

    /** null: it could not be read. */
    fun arrived(value: T?) {
        ready = true
        this.value = value
        if (asking != null) handOut(value)
    }

    /** Answers now, or once the result was read; null when nothing is kept for [mark]. */
    fun take(mark: String, answer: (T?) -> Unit) {
        if (mark != this.mark || now() - since > KEPT_MS) return answer(null)
        asking?.invoke(null)
        asking = answer
        if (ready) handOut(value)
    }

    private fun handOut(value: T?) {
        val waiting = asking ?: return
        asking = null
        mark = null
        this.value = null
        waiting(value)
    }

    private companion object {
        const val KEPT_MS = 3_600_000L
    }
}
