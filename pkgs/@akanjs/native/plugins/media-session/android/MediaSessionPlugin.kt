package com.akanjs.plugins.mediasession

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeVoidReply

/**
 * A MediaSession with the state of the page's `navigator.mediaSession` (src/pageSession.ts), its notification and the
 * service behind it ([MediaPlaybackService]).
 * - The web view itself takes the audio focus: it pauses for a call and plays on after it, and the page hears both.
 *   A pulled-out headphone it does not watch, so that one is a press of pause here.
 * - A media session's notification needs no POST_NOTIFICATIONS.
 * - A pause keeps the service for [IDLE_MS], as Media3 does: ended at once, Android would refuse to start it again
 *   when a call that took the sound is over.
 * - Android sleeps under a service too: from the end of a sound to the next one the processor is held for [GAP_MS], so
 *   that a song on a slow network still loads with the screen off.
 */
class MediaSessionPlugin(private val context: AkanNativePluginContext) : MediaSessionPluginSpec {
    private val activity = context.activity
    private val events = MediaSessionEvents(context)
    private val main = Handler(Looper.getMainLooper())
    private val notifications: NotificationManager? = activity.getSystemService(NotificationManager::class.java)
    private val artwork = MediaArtwork(main)

    private var session: MediaSession? = null
    private var noisy: BroadcastReceiver? = null
    private var state: MediaSessionState? = null
    private val idle = Runnable { end() }
    private val gap: PowerManager.WakeLock? =
        activity.getSystemService(PowerManager::class.java)
            ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "akan-native:media-gap")
            ?.apply { setReferenceCounted(false) }

    override fun update(args: MediaSessionState, reply: AkanNativeVoidReply) {
        if (!args.playing && session == null) return reply.resolve()
        if (sounds(args)) letSleep() else if (sounds(state)) gap?.acquire(GAP_MS)
        state = args
        val shown = session ?: open()
        artwork.load(args.artwork) { state?.let { now -> session?.let { runCatching { show(it, now) }.onFailure { end() } } } }
        main.removeCallbacks(idle)
        if (args.playing) watchHeadphones() else {
            forgetHeadphones()
            main.postDelayed(idle, IDLE_MS)
        }
        try {
            show(shown, args)
        } catch (e: IllegalStateException) {
            end()
            return reply.reject(AkanNativeErrorCode.INTERNAL, "Android starts no media playback service while the app is not on the screen: ${e.message}")
        }
        reply.resolve()
    }

    override fun stop(reply: AkanNativeVoidReply) {
        end()
        reply.resolve()
    }

    override fun documentEnded(document: String) = end()

    override fun destroy() {
        end()
        artwork.close()
    }

    private fun open(): MediaSession {
        val next = MediaSession(activity, "akan-native")
        next.setCallback(
            object : MediaSession.Callback() {
                override fun onPlay() = press(MediaSessionActionName.PLAY)
                override fun onPause() = press(MediaSessionActionName.PAUSE)
                override fun onStop() = press(MediaSessionActionName.STOP)
                override fun onSkipToNext() = press(MediaSessionActionName.NEXTTRACK)
                override fun onSkipToPrevious() = press(MediaSessionActionName.PREVIOUSTRACK)
                override fun onFastForward() = press(MediaSessionActionName.SEEKFORWARD)
                override fun onRewind() = press(MediaSessionActionName.SEEKBACKWARD)
                override fun onSeekTo(pos: Long) = press(MediaSessionActionName.SEEKTO, pos / 1000.0)
            },
            main,
        )
        next.setSessionActivity(openApp())
        next.isActive = true
        session = next
        MediaPlayback.onButton = { name -> MediaSessionActionName.from(name)?.let { press(it) } }
        notifications?.createNotificationChannel(
            NotificationChannel(CHANNEL, "Playback", NotificationManager.IMPORTANCE_LOW).apply { setShowBadge(false) },
        )
        return next
    }

    private fun press(action: MediaSessionActionName, seekTime: Double? = null) {
        events.action(MediaSessionAction(action, seekTime))
        if (action == MediaSessionActionName.STOP) end()
    }

    private fun end() {
        val ended = session ?: return
        main.removeCallbacks(idle)
        letSleep()
        forgetHeadphones()
        MediaPlayback.onButton = null
        MediaPlayback.hide()
        session = null
        state = null
        artwork.load(null) {}
        ended.release()
    }

    private fun sounds(state: MediaSessionState?) = state != null && state.playing && state.rate != 0.0

    private fun letSleep() {
        if (gap?.isHeld == true) gap.release()
    }

    private fun show(session: MediaSession, state: MediaSessionState) {
        val duration = state.duration?.let { (it * 1000).toLong() } ?: -1
        session.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, state.title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, state.artist)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, state.album)
                .putLong(MediaMetadata.METADATA_KEY_DURATION, duration)
                .apply { artwork.bitmap?.let { putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, it) } }
                .build(),
        )
        val buttons = state.actions.fold(0L) { sum, action -> sum or (BUTTONS[action] ?: 0L) }
        session.setPlaybackState(
            PlaybackState.Builder()
                .setActions(if (PLAY_PAUSE.all(state.actions::contains)) buttons or PlaybackState.ACTION_PLAY_PAUSE else buttons)
                .setState(
                    if (state.playing) PlaybackState.STATE_PLAYING else PlaybackState.STATE_PAUSED,
                    (state.position * 1000).toLong(),
                    state.rate.toFloat(),
                )
                .build(),
        )
        MediaPlayback.show(activity.applicationContext, notification(session, state, artwork.bitmap))
    }

    private fun notification(session: MediaSession, state: MediaSessionState, cover: Bitmap?): Notification {
        val builder = Notification.Builder(activity, CHANNEL)
            .setSmallIcon(smallIcon())
            .setContentTitle(state.title)
            .setContentText(state.artist.ifEmpty { state.album })
            .setLargeIcon(cover)
            .setContentIntent(openApp())
            .setDeleteIntent(button(MediaSessionActionName.STOP))
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setShowWhen(false)
            .setOngoing(state.playing)
        // Up to Android 12 the buttons are the notification's; later ones are drawn from the playback state.
        val shown = listOf(
            MediaSessionActionName.PREVIOUSTRACK,
            MediaSessionActionName.SEEKBACKWARD,
            if (state.playing) MediaSessionActionName.PAUSE else MediaSessionActionName.PLAY,
            MediaSessionActionName.SEEKFORWARD,
            MediaSessionActionName.NEXTTRACK,
        ).filter(state.actions::contains)
        for (action in shown) {
            val icon = Icon.createWithResource("android", ICONS.getValue(action))
            builder.addAction(Notification.Action.Builder(icon, action.json, button(action)).build())
        }
        val main = shown.indexOfFirst(PLAY_PAUSE::contains)
        return builder
            .setStyle(
                Notification.MediaStyle().setMediaSession(session.sessionToken)
                    .apply { if (main >= 0) setShowActionsInCompactView(main) },
            )
            .build()
    }

    /** The app's own notification icon (`push.android.smallIcon`), where it has one. */
    private fun smallIcon(): Int =
        runCatching {
            activity.packageManager.getApplicationInfo(activity.packageName, PackageManager.GET_META_DATA)
                .metaData?.getInt("com.google.firebase.messaging.default_notification_icon") ?: 0
        }.getOrDefault(0).takeIf { it != 0 } ?: android.R.drawable.ic_media_play

    private fun openApp(): PendingIntent =
        PendingIntent.getActivity(
            activity,
            0,
            Intent(activity, activity.javaClass).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE,
        )

    private fun button(action: MediaSessionActionName): PendingIntent =
        PendingIntent.getService(
            activity,
            0,
            Intent(activity, MediaPlaybackService::class.java).setAction(action.json),
            PendingIntent.FLAG_IMMUTABLE,
        )

    private fun watchHeadphones() {
        if (noisy != null) return
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(c: Context, intent: Intent) = press(MediaSessionActionName.PAUSE)
        }
        activity.registerReceiver(receiver, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), Context.RECEIVER_NOT_EXPORTED)
        noisy = receiver
    }

    private fun forgetHeadphones() {
        noisy?.let(activity::unregisterReceiver)
        noisy = null
    }

    private companion object {
        const val CHANNEL = "akan-native-playback"
        const val IDLE_MS = 10 * 60 * 1000L
        const val GAP_MS = 60 * 1000L
        val PLAY_PAUSE = listOf(MediaSessionActionName.PLAY, MediaSessionActionName.PAUSE)
        val BUTTONS = mapOf(
            MediaSessionActionName.PLAY to PlaybackState.ACTION_PLAY,
            MediaSessionActionName.PAUSE to PlaybackState.ACTION_PAUSE,
            MediaSessionActionName.STOP to PlaybackState.ACTION_STOP,
            MediaSessionActionName.PREVIOUSTRACK to PlaybackState.ACTION_SKIP_TO_PREVIOUS,
            MediaSessionActionName.NEXTTRACK to PlaybackState.ACTION_SKIP_TO_NEXT,
            MediaSessionActionName.SEEKBACKWARD to PlaybackState.ACTION_REWIND,
            MediaSessionActionName.SEEKFORWARD to PlaybackState.ACTION_FAST_FORWARD,
            MediaSessionActionName.SEEKTO to PlaybackState.ACTION_SEEK_TO,
        )
        val ICONS = mapOf(
            MediaSessionActionName.PLAY to android.R.drawable.ic_media_play,
            MediaSessionActionName.PAUSE to android.R.drawable.ic_media_pause,
            MediaSessionActionName.PREVIOUSTRACK to android.R.drawable.ic_media_previous,
            MediaSessionActionName.NEXTTRACK to android.R.drawable.ic_media_next,
            MediaSessionActionName.SEEKBACKWARD to android.R.drawable.ic_media_rew,
            MediaSessionActionName.SEEKFORWARD to android.R.drawable.ic_media_ff,
        )
    }
}
