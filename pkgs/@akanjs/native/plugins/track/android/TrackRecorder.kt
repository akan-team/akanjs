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
import com.akanjs.plugins.geolocation.Locations
import com.akanjs.runtime.AkanNativeBackground
import com.akanjs.runtime.AkanNativeBackgroundOutcome
import com.akanjs.runtime.AkanNativeBackgroundWork
import org.json.JSONArray
import org.json.JSONObject

/** Writes the way down while TrackService runs, and hands it to the background page. Main thread. */
internal class TrackRecorder private constructor(private val app: Context) {
    val store = TrackStore(app)
    var onPoint: ((TrackPoint) -> Unit)? = null
    var title = ""
        private set
    private var meters = 0f
    private var listener: LocationListener? = null
    private var handedAt = 0L
    private var handing = false

    val recording get() = listener != null

    fun begin(options: TrackStartArgs) {
        title = options.title
        meters = (options.distance ?: DISTANCE).toFloat()
        if (options.append != true || store.since == null) store.begin()
        handedAt = SystemClock.elapsedRealtime()
    }

    /** Throws SecurityException without the permission, IllegalStateException without a provider. */
    @SuppressLint("MissingPermission")
    fun listen() {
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
        Locations.request(app, lm, provider, fine, meters, next)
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

    /** What the page has not had yet. It stays in the file, so what fails goes with the next ones. */
    private fun handOver() {
        val page = AkanNativeBackground.pageFor("positions") ?: return
        val from = store.handed
        val points = if (handing) return else store.points(from, limit = AT_ONCE)
        if (points.isEmpty()) return
        handing = true
        handedAt = SystemClock.elapsedRealtime()
        // The service keeps the process, not the processor.
        val awake = app.getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "akan:track").apply { acquire(60_000) }
        val data = JSONObject().put("points", JSONArray(points.map { it.toAkanNative() }))
        page.run(AkanNativeBackgroundWork("positions", data)) { outcome ->
            handing = false
            if (awake.isHeld) awake.release()
            if (outcome == AkanNativeBackgroundOutcome.FAILED || store.handed != from) return@run
            store.handed = from + points.size
            if (points.size == AT_ONCE) handOver()
        }
    }

    companion object {
        const val DISTANCE = 10.0
        private const val HAND_EVERY = 60_000L
        private const val AT_ONCE = 500

        @SuppressLint("StaticFieldLeak") // the application's context
        private var one: TrackRecorder? = null

        fun of(context: Context) = one ?: TrackRecorder(context.applicationContext).also { one = it }
    }
}
