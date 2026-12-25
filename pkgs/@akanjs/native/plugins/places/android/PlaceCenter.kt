package com.akanjs.plugins.places

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.akanjs.plugins.background.BackgroundRunner
import com.akanjs.runtime.AkanNativeBackground
import com.akanjs.runtime.AkanNativeBackgroundWork
import org.json.JSONObject

/**
 * The places the app watches, as proximity alerts of the system: no Google library, and an alert for each. They are gone
 * after a restart of the phone, so every start of the process sets them anew. Main thread.
 */
object PlaceCenter {
    private const val KIND = "place"
    private lateinit var app: Context
    /** The page on the screen, while it listens. */
    internal var onPlace: ((PlacesPlaceEvent) -> Unit)? = null

    internal class Watched(val place: PlacesPlace, val inside: Boolean)

    fun launched(context: Context) {
        app = context
        Handler(Looper.getMainLooper()).post { if (PlacePermission.isAlways(app)) watched().forEach { watch(it.place) } }
    }

    private val store get() = app.getSharedPreferences("akan-native.places", Context.MODE_PRIVATE)

    internal fun watched(): List<Watched> = store.all.mapNotNull { (id, text) ->
        val json = runCatching { JSONObject(text as String) }.getOrNull() ?: return@mapNotNull null
        Watched(PlacesPlace(id, json.getDouble("latitude"), json.getDouble("longitude"), json.getDouble("radius")), json.optBoolean("inside"))
    }

    private fun save(place: PlacesPlace, inside: Boolean) {
        val json = JSONObject().put("latitude", place.latitude).put("longitude", place.longitude).put("radius", place.radius).put("inside", inside)
        store.edit().putString(place.id, json.toString()).apply()
    }

    internal fun set(places: List<PlacesPlace>) {
        val old = watched().associateBy { it.place.id }
        for (gone in old.keys - places.map { it.id }.toSet()) {
            store.edit().remove(gone).apply()
            app.getSystemService(LocationManager::class.java)?.removeProximityAlert(alert(gone))
        }
        for (place in places) {
            val same = old[place.id]?.place == place
            if (!same) save(place, inside = false)
            watch(place)
        }
    }

    @SuppressLint("MissingPermission") // the callers looked
    private fun watch(place: PlacesPlace) {
        try {
            // Takes the place of the alert with the same intent.
            app.getSystemService(LocationManager::class.java)?.addProximityAlert(place.latitude, place.longitude, place.radius.toFloat(), -1, alert(place.id))
        } catch (e: SecurityException) { // taken back in the settings
            Log.w("AkanNative", "places: ${place.id} is not watched", e)
        }
    }

    private fun alert(id: String): PendingIntent {
        val intent = Intent(app, PlaceReceiver::class.java).setData(Uri.fromParts(KIND, id, null))
        // The system writes into it which way it went.
        val flags = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
        return PendingIntent.getBroadcast(app, 0, intent, flags or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    internal fun crossed(id: String, entered: Boolean) {
        val watched = watched().find { it.place.id == id } ?: return
        // An alert set anew tells again that the phone is there.
        if (watched.inside == entered) return
        save(watched.place, entered)
        tell(PlacesPlaceEvent(id, if (entered) PlacesPlaceEventKind.ENTER else PlacesPlaceEventKind.LEAVE, System.currentTimeMillis().toDouble(), null))
    }

    private fun tell(event: PlacesPlaceEvent) {
        onPlace?.let { return it(event) }
        val work = AkanNativeBackgroundWork(KIND, event.toAkanNative())
        val page = AkanNativeBackground.pageFor(KIND)
        if (page != null) page.post(work, network = false) else BackgroundRunner.keep(work)
    }

    /** What nothing could take, for the page that listens now. */
    internal fun takeKept(): List<PlacesPlaceEvent> = BackgroundRunner.takeKept(KIND).mapNotNull { json ->
        val kind = PlacesPlaceEventKind.entries.find { it.json == json.optString("event") } ?: return@mapNotNull null
        PlacesPlaceEvent(json.getString("id"), kind, json.getDouble("at"), true)
    }
}

/** Of the alerts, and of the phone's start and the app's update, for which the start of the process is all it takes. */
class PlaceReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.data?.schemeSpecificPart ?: return
        if (intent.hasExtra(LocationManager.KEY_PROXIMITY_ENTERING)) PlaceCenter.crossed(id, intent.getBooleanExtra(LocationManager.KEY_PROXIMITY_ENTERING, false))
    }
}
