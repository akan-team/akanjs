package com.akanjs.plugins.push

import android.content.Intent
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * FCM's entry point for this app (declared in the push plugin's manifest; the library's own service has
 * a lower priority). Firebase calls it on its own thread, also when no activity runs; the plugin gets
 * the token and the messages when it exists (PushPlugin.Router).
 */
class AkanNativeMessagingService : FirebaseMessagingService() {
    @Suppress("OVERRIDE_DEPRECATION")
    override fun onNewToken(token: String) = PushPlugin.Router.token(this, token)

    override fun handleIntent(intent: Intent) {
        // Firebase puts what it draws into a channel that is there, and after an update the app may not have been opened.
        PushLook(this).createChannels()
        SenderNotification.claim(this, intent)
        super.handleIntent(intent)
    }

    /** Data messages always; notification messages only while the app is in front (Firebase shows them otherwise). */
    override fun onMessageReceived(message: RemoteMessage) {
        val drawn = DrawnNotification.whole(message)
        if (drawn != null && !PushLook.inFront(this)) return DrawnNotification.show(this, drawn)
        SenderNotification.claimed(this, message)?.show(this) ?: PushPlugin.Router.message(this, drawn ?: message)
    }
}
