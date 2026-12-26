package com.akanjs.plugins.push

import android.content.Context
import java.util.UUID
import org.json.JSONArray

/** The buttons of register({ buttons }), kept for a push that comes while no page is there to ask. */
internal object PushButtonSets {
    private const val BUTTONS = "buttons"
    private const val MARK = "mark"

    fun hold(context: Context, sets: List<PushDrawnSet>) =
        store(context).edit().putString(BUTTONS, JSONArray(sets.map { it.toAkanNative() }).toString()).apply()

    /** What the token says this app draws. */
    fun draws(context: Context): List<String> = held(context).map { "buttons:${it.name}" }.sorted()

    fun named(context: Context, name: String): List<PushDrawnButton> = held(context).find { it.name == name }?.buttons.orEmpty()

    /** What this app's buttons bring along when they are pressed, and nothing else on the phone knows. */
    @Synchronized
    fun mark(context: Context): String = store(context).getString(MARK, null)
        ?: UUID.randomUUID().toString().also { store(context).edit().putString(MARK, it).commit() }

    private fun held(context: Context): List<PushDrawnSet> = runCatching {
        val sets = JSONArray(store(context).getString(BUTTONS, null) ?: "[]")
        List(sets.length()) { PushDrawnSet.fromAkanNative(sets.get(it), "buttons[$it]") }
    }.getOrDefault(emptyList())

    private fun store(context: Context) = context.getSharedPreferences("akan-native.push", Context.MODE_PRIVATE)
}
