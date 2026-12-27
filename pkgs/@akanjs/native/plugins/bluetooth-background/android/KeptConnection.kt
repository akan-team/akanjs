package com.akanjs.plugins.bluetoothbackground

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import com.akanjs.plugins.bluetooth.BluetoothConnectionEvent
import com.akanjs.plugins.bluetooth.BluetoothConnectionEventState
import com.akanjs.plugins.bluetooth.BluetoothSession
import com.akanjs.plugins.bluetooth.BluetoothValuesEvent
import com.akanjs.runtime.AkanNativeBackground
import com.akanjs.runtime.AkanNativeBackgroundOutcome
import com.akanjs.runtime.AkanNativeBackgroundWork
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/** One device the app stays connected to, and what it has to say. Main thread. */
internal class KeptConnection(private val app: Context, val id: String, folder: File) : KeptReader {
    private var name: String? = null
    var title = ""
        private set
    var since = System.currentTimeMillis()
        private set
    /** What is asked of it, "service characteristic", and all that its waiting values may be of. */
    var subscribe = emptyList<String>()
        private set
    private var names = emptyList<String>()
    /** The app let go of it, and its last values wait. */
    var isEnded = false
        private set

    private val main = Handler(Looper.getMainLooper())
    private val reports = KeptReports(KeptValues(File(folder, "${id.replace(":", "")}.csv")), this)
    private val look = Runnable { reports.look() }
    // The service keeps the process, not the processor.
    private val awake = app.getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "akan:device").apply { setReferenceCounted(false) }
    private var device: BluetoothDevice? = null
    private var session: BluetoothSession? = null

    val waiting get() = reports.waiting

    fun toKept() = BluetoothBackgroundKeptDevice(id = id, name = name, title = title, connected = reports.connected)

    fun toJson(): JSONObject = JSONObject().put("id", id).put("name", name).put("title", title).put("since", since)
        .put("subscribe", JSONArray(subscribe)).put("names", JSONArray(names)).put("ended", isEnded)

    fun read(json: JSONObject) {
        name = json.optString("name").ifEmpty { null }
        title = json.optString("title")
        since = json.optLong("since", since)
        subscribe = strings(json.optJSONArray("subscribe"))
        names = strings(json.optJSONArray("names"))
        isEnded = json.optBoolean("ended")
    }

    private fun strings(list: JSONArray?) = (0 until (list?.length() ?: 0)).map { list!!.getString(it) }

    fun keep(title: String, subscribe: List<String>) {
        if (isEnded || subscribe.toSet() != this.subscribe.toSet()) shut()
        if (isEnded) since = System.currentTimeMillis()
        isEnded = false
        this.title = title
        this.subscribe = subscribe
        names = (if (waiting == 0) emptyList() else names).plus(subscribe).distinct()
    }

    /** Android waits for the device as long as it takes. */
    fun open(adapter: BluetoothAdapter) {
        if (session != null || isEnded) return
        val device = adapter.getRemoteDevice(id)
        val next = BluetoothSession(app, device, main, bond = false, reconnect = true, ::turned, ::heard) {}
        this.device = device
        session = next
        for (key in subscribe) next.link.subscribed(key)
        next.link.resume(adapter.isEnabled)
    }

    private fun shut() {
        session?.link?.close()
        session = null
    }

    fun radio(on: Boolean) {
        session?.link?.radio(on)
    }

    private fun turned(event: BluetoothConnectionEvent) {
        val connected = event.state == BluetoothConnectionEventState.CONNECTED
        val named = device?.name
        if (connected && named != null && named != name) {
            name = named
            DeviceKeeper.save()
        }
        reports.turned(connected)
    }

    private fun heard(event: BluetoothValuesEvent) {
        for (value in event.values) {
            val of = names.indexOf("${value.service} ${value.characteristic}")
            if (of >= 0) reports.heard(KeptValue(System.currentTimeMillis(), of, value.value))
        }
    }

    // ------------------------------------------------------------ what it has to say

    fun begin() = reports.begin()

    fun greet(then: (Int) -> Unit) = reports.greet(then)

    fun tell(then: (Int) -> Unit) = reports.tell(then)

    fun end(then: (Int) -> Unit) {
        isEnded = true
        shut()
        reports.turned(false)
        reports.tell(then)
    }

    fun forget() {
        isEnded = true
        shut()
        reports.forget()
    }

    override val now get() = SystemClock.elapsedRealtime()
    override val isWatching get() = DeviceKeeper.onDevice != null

    override fun show(report: KeptReport) {
        DeviceKeeper.onDevice?.invoke(event(report))
    }

    override fun give(report: KeptReport, answer: (Boolean) -> Unit): Boolean {
        val page = AkanNativeBackground.pageFor(DeviceKeeper.KIND) ?: return false
        awake.acquire(HANDLER_MS)
        page.run(AkanNativeBackgroundWork(DeviceKeeper.KIND, event(report).toAkanNative())) { outcome ->
            rest()
            answer(outcome != AkanNativeBackgroundOutcome.FAILED)
        }
        return true
    }

    override fun wake(ms: Long?) {
        main.removeCallbacks(look)
        if (ms == null) return rest()
        main.postDelayed(look, ms)
        // For the end of a burst. Between the values of a stream the phone sleeps, and the next one wakes it.
        if (ms <= SOON_MS) awake.acquire(ms + SOON_MS)
    }

    private fun rest() {
        if (awake.isHeld) awake.release()
    }

    private fun event(report: KeptReport) = BluetoothBackgroundDeviceEvent(
        id = id,
        name = name,
        connected = report.connected,
        values = report.values.mapNotNull { value ->
            val (service, characteristic) = names.getOrNull(value.of)?.split(" ") ?: return@mapNotNull null
            BluetoothBackgroundDeviceEventValuesItem(service, characteristic, value.value, value.at.toDouble())
        },
        lost = report.lost.toDouble(),
    )

    private companion object {
        const val SOON_MS = 5_000L
        const val HANDLER_MS = 60_000L
    }
}
