package com.akanjs.plugins.bluetoothbackground

/** What a kept device has to say. [lost]: how many older values were dropped before these. */
internal class KeptReport(val connected: Boolean, val values: List<KeptValue>, val lost: Int)

/** Where the reports go, and the clock. */
internal interface KeptReader {
    val now: Long

    /** Whether a page on the screen listens. */
    val isWatching: Boolean

    /** To that page. */
    fun show(report: KeptReport)

    /** To the handler of background.ts, which answers whether it took it. false: there is none. */
    fun give(report: KeptReport, answer: (Boolean) -> Unit): Boolean

    /** Calls [KeptReports.look] then, in place of an earlier time; null: nothing is due. */
    fun wake(ms: Long?)
}

/**
 * When what a device says goes on, and to whom: to the page on the screen at once, else to the handler, which gets a
 * burst as one report and a steady stream once a minute. What neither takes stays in [values]. The same as
 * ios/KeptReports.swift, over the same steps of test/vectors/reports.json (scripts/bluetooth-background-vectors.ts).
 */
internal class KeptReports(private val values: KeptValues, private val reader: KeptReader) {
    var connected = false
        private set
    /** The first and the last thing that happened since the last report. */
    private var first: Long? = null
    private var last = 0L
    private var gone = false
    private var failures = 0
    private var givenAt = -EVERY_MS
    /** How many reports in a row went less than a minute after the one before. */
    private var early = 0
    private var giving = false
    /** Somebody asked while a report was on its way, which is without the newest then. */
    private var again = false
    private var asked = emptyList<(Int) -> Unit>()

    val waiting: Int get() = values.count

    /** Those of an earlier start of the app. */
    fun begin() {
        if (values.count > 0) came()
    }

    fun heard(value: KeptValue) {
        if (reader.isWatching && !giving && values.count == 0 && values.lost == 0) return reader.show(KeptReport(connected, listOf(value), 0))
        values.add(value)
        gone = false
        came()
    }

    fun turned(connected: Boolean) {
        if (this.connected == connected) return
        this.connected = connected
        gone = !connected
        came()
    }

    private fun came() {
        first = first ?: reader.now
        last = reader.now
        if (reader.isWatching) tell() else look()
    }

    fun look() {
        if (giving) return
        val due = due() ?: return reader.wake(null)
        if (due <= reader.now) tell() else reader.wake(due - reader.now)
    }

    private fun due(): Long? {
        val first = first ?: return null
        if (failures > 0) return givenAt + (EVERY_MS shl minOf(failures - 1, 5))
        // A device that left has nothing to add; one at the edge of its reach comes and goes.
        if (gone) return maxOf(last, givenAt + minOf(QUIET_MS shl minOf(early, 3), EVERY_MS))
        val next = maxOf(first + GATHER_MS, givenAt + EVERY_MS)
        return if (early == 0) minOf(last + QUIET_MS, next) else next
    }

    /** For a page that comes: whether the device is there, and all that waited. */
    fun greet(then: ((Int) -> Unit)? = null) {
        first = first ?: reader.now
        tell(then)
    }

    /** All there is, now. [then]: how many values nobody took. */
    fun tell(then: ((Int) -> Unit)? = null) {
        if (then != null) asked = asked + then
        if (giving) {
            again = again || then != null
            return
        }
        val waits = first != null || values.count > 0
        if (waits && reader.isWatching) return show()
        rest()
        if (!waits) return over(0)
        early = if (reader.now - givenAt < EVERY_MS) early + 1 else 0
        givenAt = reader.now
        val report = report()
        giving = true
        val taker = reader.give(report) { taken -> given(taken, more = report.values.size == AT_ONCE) }
        if (taker) return
        giving = false
        values.refused()
        over(values.count)
    }

    private fun show() {
        do reader.show(report()) while (values.taken() && values.count > 0)
        failures = 0
        rest()
        over(0)
    }

    private fun rest() {
        first = null
        gone = false
        reader.wake(null)
    }

    private fun report(): KeptReport {
        val lost = values.lost
        return KeptReport(connected, values.give(AT_ONCE), lost)
    }

    private fun given(taken: Boolean, more: Boolean) {
        giving = false
        val cleared = taken && values.taken()
        if (taken) {
            failures = 0
        } else {
            values.refused()
            failures++
            first = first ?: reader.now
        }
        val asks = again
        again = false
        if (reader.isWatching || cleared && (more || asks)) return tell()
        over(if (taken) 0 else values.count)
        look()
    }

    private fun over(left: Int) {
        val waiting = asked
        asked = emptyList()
        for (then in waiting) then(left)
    }

    /** They signed out. */
    fun forget() {
        values.clear()
        connected = false
        failures = 0
        rest()
        over(0)
    }

    private companion object {
        const val AT_ONCE = 500
        const val GATHER_MS = 5_000L
        const val QUIET_MS = 10_000L
        const val EVERY_MS = 60_000L
    }
}
