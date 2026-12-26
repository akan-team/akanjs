package com.akanjs.plugins.places

import android.annotation.SuppressLint
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.location.Criteria
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.akanjs.plugins.account.AccountKeeper
import com.akanjs.plugins.account.AccountOwner
import com.akanjs.plugins.background.BackgroundRunner
import com.akanjs.runtime.AkanNativeBackground
import com.akanjs.runtime.AkanNativeBackgroundWork
import java.util.concurrent.Executor
import org.json.JSONObject

/**
 * The places the app watches, as proximity alerts of the system: no Google library, and an alert for each. They are gone
 * after a restart of the phone or an update of the app, and do not come along to a new phone: they are set anew then.
 * Main thread.
 */
object PlaceCenter : AccountKeeper {
    private const val KIND = "place"
    private lateinit var app: Context
    /** The page on the screen, while it listens. */
    internal var onPlace: ((PlacesPlaceEvent) -> Unit)? = null

    internal class Watched(val place: PlacesPlace, val inside: Boolean)

    fun launched(context: Context) {
        app = context
        AccountOwner.keeps(this)
        Handler(Looper.getMainLooper()).post { if (PlacePermission.isAlways(app)) watchLost() }
    }

    private fun watchLost() {
        val lost = watched().filter { !isSet(it.place.id) }
        for (one in lost) watch(one.place)
        if (lost.any { it.inside }) lookAround()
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
            manager?.removeProximityAlert(alert(gone))
        }
        for (place in places) {
            // A new alert does not know that the phone is inside, and would not tell that it leaves.
            if (old[place.id]?.place == place) continue
            save(place, inside = false)
            watch(place)
        }
        watchLost()
    }

    /** Nothing: what no handler took of them waits with the hidden page. */
    override fun left(answer: (Map<String, Int>) -> Unit) = answer(emptyMap())

    override fun forget() = set(emptyList())

    private val manager get() = app.getSystemService(LocationManager::class.java)

    private fun isSet(id: String) = PendingIntent.getBroadcast(app, 0, intent(id), flags or PendingIntent.FLAG_NO_CREATE) != null

    /** Tells of the places the phone left while no alert was set: it was off, or is another phone now. */
    @SuppressLint("MissingPermission") // the caller looked
    private fun lookAround() {
        if (Build.VERSION.SDK_INT < 30) return
        val provider = manager?.getBestProvider(Criteria(), true) ?: return
        Api30.here(manager ?: return, provider, app.mainExecutor) { here ->
            for (one in watched()) {
                val center = Location(provider).apply { latitude = one.place.latitude; longitude = one.place.longitude }
                if (here.distanceTo(center) > one.place.radius + here.accuracy) crossed(one.place.id, entered = false)
            }
        }
    }

    @SuppressLint("MissingPermission") // the callers looked
    private fun watch(place: PlacesPlace) {
        val alert = alert(place.id)
        try {
            manager?.removeProximityAlert(alert) // a second circle does not take the place of the first
            manager?.addProximityAlert(place.latitude, place.longitude, place.radius.toFloat(), -1, alert)
        } catch (e: SecurityException) { // taken back in the settings
            alert.cancel()
            Log.w("AkanNative", "places: ${place.id} is not watched", e)
        }
    }

    private fun intent(id: String) = Intent(app, PlaceReceiver::class.java).setData(Uri.fromParts(KIND, id, null))

    /** The system writes into it which way it went. */
    private val flags = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0

    private fun alert(id: String) = PendingIntent.getBroadcast(app, 0, intent(id), flags or PendingIntent.FLAG_UPDATE_CURRENT)

    internal fun crossed(id: String, entered: Boolean) {
        val watched = watched().find { it.place.id == id } ?: return
        if (watched.inside == entered) return // an alert set anew tells again that the phone is there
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

    private object Api30 {
        @SuppressLint("MissingPermission") // the caller looked
        fun here(manager: LocationManager, provider: String, executor: Executor, done: (Location) -> Unit) =
            manager.getCurrentLocation(provider, null, executor) { here -> here?.let(done) }
    }
}

/** Of the alerts, and of the phone's start and the app's update, for which the start of the process is all it takes. */
class PlaceReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.data?.schemeSpecificPart ?: return
        if (intent.hasExtra(LocationManager.KEY_PROXIMITY_ENTERING)) PlaceCenter.crossed(id, intent.getBooleanExtra(LocationManager.KEY_PROXIMITY_ENTERING, false))
    }
}
