package com.akanjs.plugins.track

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Bundle
import android.os.PowerManager
import android.os.SystemClock
import android.util.Log
import com.akanjs.plugins.account.AccountKeeper
import com.akanjs.plugins.account.AccountOwner
import com.akanjs.plugins.geolocation.Locations
import com.akanjs.runtime.AkanNativeBackground
import com.akanjs.runtime.AkanNativeBackgroundOutcome
import com.akanjs.runtime.AkanNativeBackgroundWork
import org.json.JSONArray
import org.json.JSONObject

/** Writes the way down while TrackService runs, and hands it to the background page. Main thread. */
internal class TrackRecorder private constructor(private val app: Context) : AccountKeeper {
    val store = TrackStore(app)
    var onPoint: ((TrackPoint) -> Unit)? = null
    private var listener: LocationListener? = null
    private var handedAt = 0L
    private var handing = false
    private var told = emptyList<() -> Unit>()

    val recording get() = listener != null

    /**
     * [since] is the last track's when it goes on. Throws SecurityException without the permission, IllegalStateException
     * without a provider.
     */
    @SuppressLint("MissingPermission")
    fun begin(meters: Double, since: Long) {
        silence()
        val lm = app.getSystemService(LocationManager::class.java) ?: error("no location service")
        val fine = app.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val provider = Locations.provider(lm, high = true, fine, enabledOnly = false) ?: error("no location provider")
        val next = object : LocationListener {
            override fun onLocationChanged(location: Location) = moved(location)
            override fun onProviderEnabled(provider: String) {}
            override fun onProviderDisabled(provider: String) {}
            @Deprecated("abstract before API 30, never called from 29 on")
            override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
        }
        if (since != store.since) store.begin(since)
        handedAt = SystemClock.elapsedRealtime()
        Locations.request(app, lm, provider, fine, meters.toFloat(), next)
        listener = next
    }

    private fun silence() {
        listener?.let { app.getSystemService(LocationManager::class.java)?.removeUpdates(it) }
        listener = null
    }

    fun end() {
        silence()
        handOver()
    }

    override fun left(answer: (Map<String, Int>) -> Unit) {
        if (AkanNativeBackground.pageFor(KIND) == null) return answer(emptyMap())
        handOver { answer(mapOf(KIND to store.points(store.handed, limit = Int.MAX_VALUE).size)) }
    }

    override fun forget() {
        silence()
        TrackService.shown.stop()
        store.clear()
    }

    private fun moved(location: Location) {
        val point = try {
            store.add(location)
        } catch (e: java.io.IOException) { // the disk is full
            Log.w("AkanNative", "track: a point was not written", e)
            return
        }
        onPoint?.invoke(point)
        if (SystemClock.elapsedRealtime() - handedAt >= HAND_EVERY) handOver()
    }

    /** What the page has not had yet. It stays in the file, so what fails goes with the next ones. [then]: all is taken, or one failed. */
    fun handOver(then: (() -> Unit)? = null) {
        if (then != null) told = told + then
        if (handing) return
        val page = AkanNativeBackground.pageFor(KIND) ?: return over()
        val from = store.handed
        val since = store.since
        val points = store.points(from, limit = AT_ONCE)
        if (points.isEmpty()) return over()
        handing = true
        handedAt = SystemClock.elapsedRealtime()
        // The service keeps the process, not the processor.
        val awake = app.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "akan:track").apply { acquire(60_000) }
        val data = JSONObject().put("points", JSONArray(points.map { it.toAkanNative() }))
        page.run(AkanNativeBackgroundWork(KIND, data)) { outcome ->
            handing = false
            if (awake.isHeld) awake.release()
            if (outcome == AkanNativeBackgroundOutcome.FAILED || store.since != since) return@run over()
            store.handed = from + points.size
            if (points.size == AT_ONCE || !recording || told.isNotEmpty()) handOver()
        }
    }

    private fun over() {
        val waiting = told
        told = emptyList()
        for (then in waiting) then()
    }

    companion object {
        const val DISTANCE = 10.0
        private const val KIND = "positions"
        private const val HAND_EVERY = 60_000L
        private const val AT_ONCE = 500

        @SuppressLint("StaticFieldLeak") // the application's context
        private var one: TrackRecorder? = null

        fun of(context: Context) = one ?: TrackRecorder(context.applicationContext).also {
            one = it
            AccountOwner.keeps(it)
        }
    }
}
