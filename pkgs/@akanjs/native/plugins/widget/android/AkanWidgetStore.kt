package com.akanjs.plugins.widget

import android.content.Context
import org.json.JSONObject

/** What the widget plugin stores per kind, under the keys the iOS App Group uses. */
object AkanWidgetStore {
    private const val FILE = "akan.widget"

    private fun prefs(context: Context) = context.applicationContext.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    fun put(context: Context, kind: String, part: String, value: JSONObject) {
        prefs(context).edit().putString("akan.widget.$kind.$part", value.toString()).apply()
    }

    fun template(context: Context, kind: String): JSONObject? =
        prefs(context).getString("akan.widget.$kind.template", null)?.let { runCatching { JSONObject(it) }.getOrNull() }

    fun data(context: Context, kind: String): AkanWidgetData =
        AkanWidgetData.parse(prefs(context).getString("akan.widget.$kind.data", null))
}
