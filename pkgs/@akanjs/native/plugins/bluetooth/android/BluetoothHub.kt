package com.akanjs.plugins.bluetooth

internal interface BluetoothScanner {
    /** [services] empty: every device. A second start changes what the running scan looks for. */
    fun startScan(services: List<String>)

    fun stopScan()
}

/**
 * The scan and the connections of a page, without a radio: the same as ios/BluetoothHub.swift, over the same steps of
 * test/vectors/link.json.
 */
internal class BluetoothHub<Session : BluetoothLinkDriver>(private val scanner: BluetoothScanner) {
    var on = true
        private set
    private var scan: List<String>? = null
    private val sessions = LinkedHashMap<String, Session>()

    val isEmpty: Boolean get() = scan == null && sessions.isEmpty()

    fun scan(services: List<String>) {
        if (scan == services) return
        scan = services
        if (on) scanner.startScan(services)
    }

    fun still() {
        if (scan == null) return
        scan = null
        scanner.stopScan()
    }

    fun session(id: String): Session? = sessions[id]

    fun open(id: String, session: Session) {
        sessions[id] = session
        session.link.start()
    }

    /** A connection that ended by itself. */
    fun ended(id: String) {
        sessions.remove(id)
    }

    fun disconnect(id: String) {
        sessions.remove(id)?.link?.close()
    }

    fun radio(on: Boolean) {
        if (this.on == on) return
        this.on = on
        if (on) scan?.let(scanner::startScan)
        for (session in sessions.values.toList()) session.link.radio(on)
    }

    /** The page is gone, and what it scanned for and connected to with it. */
    fun leave() {
        still()
        val left = sessions.values.toList()
        sessions.clear()
        for (session in left) session.link.close()
    }
}

/** The devices a scan hears, the first found first. */
internal class BluetoothFinds {
    class Found(val id: String) {
        var name: String? = null
        var rssi: Double? = null
        val services = LinkedHashSet<String>()
        var heard = 0L
    }

    private val found = LinkedHashMap<String, Found>()

    val list: List<Found> get() = found.values.toList()

    /** One advertisement; name, strength and services may come in separate ones. */
    fun heard(id: String, name: String?, rssi: Double?, services: List<String>, now: Long) {
        val device = found.getOrPut(id) { Found(id) }
        device.name = name ?: device.name
        device.rssi = rssi ?: device.rssi
        device.services.addAll(services)
        device.heard = now
    }

    /** Whether one left the list. */
    fun forget(now: Long): Boolean = found.values.removeAll { now - it.heard > KEPT_MS }

    fun clear() = found.clear()

    private companion object {
        /** Devices announce themselves at least every 10.24 seconds, so one that is silent this long is gone. */
        const val KEPT_MS = 30_000L
    }
}
