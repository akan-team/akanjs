package com.akanjs.plugins.places

import android.Manifest
import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.pm.PackageManager
import android.os.Bundle
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePermission
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply

internal object PlacePermission {
    val ON_SCREEN = arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
    val ALWAYS = arrayOf(Manifest.permission.ACCESS_BACKGROUND_LOCATION)

    fun has(context: Context, permission: String) = context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    fun isAlways(context: Context) = has(context, Manifest.permission.ACCESS_FINE_LOCATION) && has(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION)
}

/** The page's door to PlaceCenter, which watches without it. */
class PlacesPlugin(private val context: AkanNativePluginContext) : PlacesPluginSpec {
    private val app = context.app
    private val events = PlacesEvents(context)
    private var listens = false
    private var visible = true // the shell creates plugins while the activity is being resumed

    private val lifecycle = object : Application.ActivityLifecycleCallbacks {
        override fun onActivityStarted(activity: Activity) = hear(true)
        override fun onActivityStopped(activity: Activity) = hear(false)
        override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
        override fun onActivityResumed(activity: Activity) {}
        override fun onActivityPaused(activity: Activity) {}
        override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
        override fun onActivityDestroyed(activity: Activity) {}
    }

    init {
        if (context.hasWindow) context.activity.registerActivityLifecycleCallbacks(lifecycle)
    }

    private fun state(): PlacesPermission {
        val state = when {
            PlacePermission.isAlways(app) -> PlacesPermissionState.ALWAYS
            PlacePermission.has(app, Manifest.permission.ACCESS_FINE_LOCATION) -> PlacesPermissionState.WHILE_IN_USE
            PlacePermission.has(app, Manifest.permission.ACCESS_COARSE_LOCATION) -> PlacesPermissionState.DENIED
            context.hasWindow && context.permissionState(Manifest.permission.ACCESS_COARSE_LOCATION) == AkanNativePermission.DENIED -> PlacesPermissionState.DENIED
            else -> PlacesPermissionState.PROMPT
        }
        return PlacesPermission(location = state)
    }

    override fun checkPermission(reply: AkanNativeReply<PlacesPermission>) = reply.resolve(state())

    override fun requestPermission(reply: AkanNativeReply<PlacesPermission>) {
        val next = when (state().location) {
            PlacesPermissionState.ALWAYS -> return reply.resolve(state())
            PlacesPermissionState.WHILE_IN_USE -> PlacePermission.ALWAYS
            else -> PlacePermission.ON_SCREEN
        }
        context.requestPermissions(next) { reply.resolve(state()) }
    }

    override fun set(args: PlacesSetArgs, reply: AkanNativeVoidReply) {
        val wrong = problem(args.places)
        if (wrong != null) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, wrong)
        if (args.places.isNotEmpty() && !PlacePermission.isAlways(app)) {
            return reply.reject(AkanNativeErrorCode.PERMISSION_DENIED, "places need the location permission \"always\", and it is \"${state().location.json}\"")
        }
        PlaceCenter.set(args.places)
        reply.resolve()
    }

    private fun problem(places: List<PlacesPlace>): String? {
        if (places.size > MOST) return "a phone watches at most $MOST places"
        if (places.map { it.id }.toSet().size != places.size) return "two places have the same id"
        val wrong = places.find { it.id.isEmpty() || it.latitude !in -90.0..90.0 || it.longitude !in -180.0..180.0 || it.radius !in 100.0..100_000.0 } ?: return null
        return "the place \"${wrong.id}\" needs an id, a latitude, a longitude and a radius from 100 to 100000 meters"
    }

    override fun list(reply: AkanNativeReply<PlacesListResult>) = reply.resolve(PlacesListResult(places = PlaceCenter.watched().map { it.place }))

    // ------------------------------------------------------------ events

    private val told: (PlacesPlaceEvent) -> Unit = { events.place(it) }

    private fun hear(visible: Boolean) {
        this.visible = visible
        if (visible && listens) {
            PlaceCenter.onPlace = told
            for (event in PlaceCenter.takeKept()) told(event)
        } else if (PlaceCenter.onPlace === told) PlaceCenter.onPlace = null
    }

    override fun startListening(event: String) {
        if (event != "place" || !context.hasWindow) return
        listens = true
        hear(visible)
    }

    override fun stopListening(event: String) {
        if (event != "place") return
        listens = false
        hear(visible)
    }

    override fun destroy() {
        listens = false
        hear(false)
        if (context.hasWindow) context.activity.unregisterActivityLifecycleCallbacks(lifecycle)
    }

    private companion object {
        const val MOST = 20
    }
}
