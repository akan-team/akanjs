package com.akanjs.plugins.geolocation

import android.content.Context
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.location.LocationRequest
import android.os.Build
import android.os.Looper
import java.util.concurrent.Executor

/** What the geolocation plugin and the track share: which provider, how it is asked, and a fix as the page gets it. */
internal object Locations {
    /** Whether the provider exists. hasProvider is API 31; before it the fused provider is hidden. */
    fun has(lm: LocationManager, provider: String): Boolean = when {
        Build.VERSION.SDK_INT >= 31 -> Api31.hasProvider(lm, provider)
        provider == LocationManager.FUSED_PROVIDER -> false
        else -> provider in lm.allProviders
    }

    fun provider(lm: LocationManager, high: Boolean, fine: Boolean, enabledOnly: Boolean): String? {
        fun usable(p: String) = has(lm, p) && (!enabledOnly || lm.isProviderEnabled(p))
        return when {
            usable(LocationManager.FUSED_PROVIDER) -> LocationManager.FUSED_PROVIDER
            high && fine && usable(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
            usable(LocationManager.NETWORK_PROVIDER) -> LocationManager.NETWORK_PROVIDER
            fine && usable(LocationManager.GPS_PROVIDER) -> LocationManager.GPS_PROVIDER
            else -> null
        }
    }

    /** [meters] between two fixes at least. Throws SecurityException and IllegalArgumentException. */
    fun request(context: Context, lm: LocationManager, provider: String, high: Boolean, meters: Float, listener: LocationListener) {
        val interval = if (high) 1_000L else 5_000L
        when {
            Build.VERSION.SDK_INT >= 31 -> Api31.request(lm, provider, high, meters, context.mainExecutor, listener)
            Build.VERSION.SDK_INT >= 30 -> Api30.request(lm, provider, interval, meters, context.mainExecutor, listener)
            else -> lm.requestLocationUpdates(provider, interval, meters, listener, Looper.getMainLooper())
        }
    }

    /** Float → Double through its shortest decimal form: 3.9f stays 3.9, not 3.9000000953674316. */
    private fun num(value: Float): Double = value.toString().toDouble()

    fun position(l: Location) = GeolocationPosition(
        latitude = l.latitude,
        longitude = l.longitude,
        accuracy = num(l.accuracy),
        altitude = if (l.hasAltitude()) l.altitude else null, // WGS84 ellipsoid, as W3C
        altitudeAccuracy = if (l.hasVerticalAccuracy()) num(l.verticalAccuracyMeters) else null,
        heading = if (l.hasBearing() && l.hasSpeed() && l.speed > 0f) num(l.bearing) else null,
        speed = if (l.hasSpeed()) num(l.speed) else null,
        timestamp = l.time.toDouble(), // epoch ms: exact in a Double, and written without a fraction
    )

    private object Api30 {
        fun request(lm: LocationManager, provider: String, interval: Long, meters: Float, executor: Executor, listener: LocationListener) =
            lm.requestLocationUpdates(provider, interval, meters, executor, listener)
    }

    private object Api31 {
        fun hasProvider(lm: LocationManager, provider: String): Boolean = lm.hasProvider(provider)

        fun request(lm: LocationManager, provider: String, high: Boolean, meters: Float, executor: Executor, listener: LocationListener) {
            val request = LocationRequest.Builder(if (high) 1_000 else 5_000)
                .setQuality(if (high) LocationRequest.QUALITY_HIGH_ACCURACY else LocationRequest.QUALITY_BALANCED_POWER_ACCURACY)
                .setMinUpdateIntervalMillis(if (high) 500 else 2_000)
                .setMinUpdateDistanceMeters(meters)
                .build()
            lm.requestLocationUpdates(provider, request, executor, listener)
        }
    }
}
