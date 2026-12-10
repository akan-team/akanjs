package com.akanjs.plugins.widget

import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import org.json.JSONObject

//? Not exported, unlike the providers the launcher must reach: only the app's own PendingIntents get here, so the
//? kind, action and toggle path in the extras are the ones the renderer wrote.
class AkanWidgetTapReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val kind = intent.getStringExtra("kind") ?: return
        val action = intent.getStringExtra("action") ?: return
        intent.getStringExtra("toggle")?.takeIf { it.isNotEmpty() }?.let { AkanWidgetStore.flip(context, kind, it) }
        AkanWidgetStore.record(
            context,
            JSONObject().put("kind", kind).put("action", action).put("at", System.currentTimeMillis().toDouble()),
        )
        intent.getStringExtra("provider")?.let(ComponentName::unflattenFromString)
            ?.let { AkanWidgetProvider.refresh(context, kind, it) }
        WidgetPlugin.tapped()
    }
}
