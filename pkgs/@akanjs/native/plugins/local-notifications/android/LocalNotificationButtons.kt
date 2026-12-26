package com.akanjs.plugins.localnotifications

import android.app.Notification
import android.app.PendingIntent
import android.app.RemoteInput
import android.content.Context
import android.content.Intent
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

/** The buttons of a notification. Each opens the app like a tap, with its id beside the notification. */
internal object LocalNotificationButtons {
    data class Button(val id: String, val title: String, val hasInput: Boolean)

    /** On a button's intent: its id. */
    private const val EXTRA_BUTTON = "akan-native.ln.button"
    private const val TEXT = "akan-native.ln.text"
    private const val MOST = 3

    /** `buttons` as the page sends them or [json] wrote them, or null where they are none. */
    fun from(raw: JSONArray): List<Button>? {
        val buttons = (0 until raw.length()).mapNotNull { index ->
            val button = raw.optJSONObject(index)
            val id = (button?.opt("id") as? String)?.ifEmpty { null }
            val title = (button?.opt("title") as? String)?.ifEmpty { null }
            if (id == null || title == null) null else Button(id, title, button.optBoolean("input"))
        }
        return buttons.takeIf { it.size == raw.length() && it.size in 1..MOST }
    }

    fun json(buttons: List<Button>) = JSONArray(buttons.map { JSONObject().put("id", it.id).put("title", it.title).put("input", it.hasInput) })

    /** [tap]: what a tap on the notification starts the app with. */
    fun add(context: Context, builder: Notification.Builder, item: LocalNotifications.Item, tap: Intent) {
        for (button in item.buttons) {
            // Android compares two intents without their extras.
            val open = Intent(tap).putExtra(EXTRA_BUTTON, button.id).setIdentifier("akan.local/${item.id}/${button.id}")
            val pending = PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT or changes(button))
            val action = Notification.Action.Builder(null, button.title, pending)
            if (button.hasInput) action.addRemoteInput(RemoteInput.Builder(TEXT).setLabel(button.title).build())
            builder.addAction(action.build())
        }
    }

    /** Android writes what was typed into the intent, so that one alone may be changed; it names this app's own activity. */
    private fun changes(button: Button): Int = when {
        !button.hasInput -> PendingIntent.FLAG_IMMUTABLE
        Build.VERSION.SDK_INT >= 31 -> PendingIntent.FLAG_MUTABLE
        else -> 0
    }

    /** The button that started the app with [intent], or null for a tap on the notification. */
    fun pressed(intent: Intent): String? = intent.getStringExtra(EXTRA_BUTTON)

    fun typed(intent: Intent): String? = RemoteInput.getResultsFromIntent(intent)?.getCharSequence(TEXT)?.toString()
}
