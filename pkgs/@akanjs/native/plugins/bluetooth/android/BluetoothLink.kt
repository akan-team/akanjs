package com.akanjs.plugins.bluetooth

internal data class BluetoothFailure(val code: Code, val message: String) {
    enum class Code(val json: String) {
        CANCELLED("CANCELLED"),
        FAILED("INTERNAL"),
        NOT_FOUND("NOT_FOUND"),
        PERMISSION_DENIED("PERMISSION_DENIED"),
    }

    companion object {
        val OFF = BluetoothFailure(Code.NOT_FOUND, "Bluetooth is off")
        val NO_ANSWER = BluetoothFailure(Code.NOT_FOUND, "the device did not answer")
        val CLOSED = BluetoothFailure(Code.CANCELLED, "disconnected before the device answered")
    }
}

internal enum class BluetoothLinkState(val json: String) {
    CONNECTED("connected"),
    RECONNECTING("reconnecting"),
    DISCONNECTED("disconnected"),
}

/** What a link asks of the radio. Each request ends with the call to the link named beside it, or with `lost`. */
internal interface BluetoothLinkDriver {
    val link: BluetoothLink

    /** `opened`. Lets go of an earlier attempt first. [again]: the device was connected before. */
    fun open(again: Boolean)

    /** `prepared`, once the services are known. */
    fun prepare()

    /** `notified`, also where the device has it no more: the new services tell the app. */
    fun notify(key: String)

    /** `waited`, unless [shut] comes first. */
    fun waitFor(ms: Long)

    /** Ends the connection and whatever still runs. */
    fun shut()

    /** The answer to the app's connect, once. What happens later goes to [tell]. */
    fun answer(failure: BluetoothFailure?)

    fun tell(state: BluetoothLinkState)
}

/**
 * The life of one connection, without a radio: the same machine as src/link.ts and ios/BluetoothLink.swift.
 * test/vectors/link.json runs over all three (scripts/bluetooth-vectors.ts).
 */
internal class BluetoothLink(private val driver: BluetoothLinkDriver, private var reconnects: Boolean) {
    private enum class Phase { NEW, OPENING, PREPARING, RESTORING, CONNECTED, WAITING, PARKED, CLOSED }

    private var phase = Phase.NEW
    private val wanted = LinkedHashSet<String>()
    private val missing = ArrayDeque<String>()
    private var failures = 0
    private var failure: BluetoothFailure? = null
    private var answered = false
    private var up = false
    private var radio = true

    val connected: Boolean get() = phase == Phase.CONNECTED

    /** Whether other services than before would be news. */
    val hasServices: Boolean get() = phase == Phase.RESTORING || phase == Phase.CONNECTED

    fun start() = open()

    /** In place of [start], for a device the app keeps: it is waited for as long as it takes. [radio]: Bluetooth is on. */
    fun resume(radio: Boolean) {
        answered = true
        this.radio = radio
        open()
    }

    /** A second connect of the same device that wants it to come back. */
    fun keep() {
        reconnects = true
    }

    fun subscribed(key: String) {
        wanted.add(key)
    }

    fun unsubscribed(key: String) {
        wanted.remove(key)
    }

    fun opened() {
        if (phase != Phase.OPENING) return
        phase = Phase.PREPARING
        driver.prepare()
    }

    fun prepared() {
        if (phase != Phase.PREPARING) return
        missing.clear()
        missing.addAll(wanted)
        restore()
    }

    fun notified() {
        if (phase != Phase.RESTORING) return
        missing.removeFirst()
        restore()
    }

    /** The device has other services than before, on the same connection. */
    fun changed() {
        if (!hasServices) return
        phase = Phase.PREPARING
        driver.prepare()
    }

    fun lost(failure: BluetoothFailure) {
        if (phase !in RUNNING) return
        if (answered && !reconnects) {
            refused(failure)
        } else if (up) {
            down()
            open()
        } else {
            this.failure = failure
            phase = Phase.WAITING
            driver.waitFor(minOf(FIRST_WAIT_MS shl minOf(failures++, 6), LONGEST_WAIT_MS))
        }
    }

    fun waited() {
        if (phase == Phase.WAITING) open()
    }

    /** The time for the first connection is over. */
    fun late() {
        if (!answered) refused(failure ?: BluetoothFailure.NO_ANSWER)
    }

    /** Ends for a reason that trying again does not change. */
    fun refused(failure: BluetoothFailure) {
        if (phase == Phase.CLOSED) return
        phase = Phase.CLOSED
        driver.shut()
        if (answered) driver.tell(BluetoothLinkState.DISCONNECTED) else answer(failure)
    }

    fun radio(on: Boolean) {
        if (radio == on || phase == Phase.CLOSED) return
        radio = on
        if (on) {
            if (phase == Phase.PARKED) open()
        } else if (!answered || !reconnects) {
            refused(BluetoothFailure.OFF)
        } else {
            if (up) down()
            phase = Phase.PARKED
            driver.shut()
        }
    }

    /** The app is done with the device, or its page left. */
    fun close() {
        if (phase == Phase.CLOSED) return
        phase = Phase.CLOSED
        driver.shut()
        if (!answered) answer(BluetoothFailure.CLOSED)
    }

    private fun open() {
        phase = if (radio) Phase.OPENING else Phase.PARKED
        if (radio) driver.open(answered)
    }

    private fun down() {
        up = false
        driver.tell(BluetoothLinkState.RECONNECTING)
    }

    private fun restore() {
        val next = missing.firstOrNull()
        if (next != null) {
            phase = Phase.RESTORING
            return driver.notify(next)
        }
        phase = Phase.CONNECTED
        failures = 0
        up = true
        if (answered) driver.tell(BluetoothLinkState.CONNECTED) else answer(null)
    }

    private fun answer(failure: BluetoothFailure?) {
        answered = true
        driver.answer(failure)
    }

    private companion object {
        const val FIRST_WAIT_MS = 500L
        const val LONGEST_WAIT_MS = 30_000L
        val RUNNING = setOf(Phase.OPENING, Phase.PREPARING, Phase.RESTORING, Phase.CONNECTED)
    }
}

internal object BluetoothPieces {
    /** The longest value a characteristic holds (Bluetooth Core, Vol 3 Part F 3.2.9): a longer one takes several writes. */
    const val LONGEST = 512

    /** Where a value is cut for each write. An empty value is one empty write. */
    fun cut(length: Int, size: Int): List<Pair<Int, Int>> =
        if (length == 0) listOf(0 to 0) else (0 until length step size).map { it to minOf(it + size, length) }
}
