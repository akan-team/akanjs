package com.akanjs.plugins.incoming

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.graphics.drawable.Icon
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.akanjs.plugins.account.AccountKeeper
import com.akanjs.plugins.account.AccountOwner
import java.io.File
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** [account]: whose target it was when the person picked it. */
internal class PickedTarget(val id: String, val account: String?)

/** Where a share can go straight to: dynamic shortcuts with the category of the manifest's share-target. Main thread. */
internal class ShareTargets private constructor(private val app: Context) : AccountKeeper {
    private val manager = app.getSystemService(ShortcutManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private val pictures = Executors.newCachedThreadPool { Thread(it, "akan-native-target-picture").apply { isDaemon = true } }
    private var latest = 0

    private fun ownOf(list: List<ShortcutInfo>) = list.filter { it.isEnabled }.map { it.id }.filter { it.startsWith(PREFIX) }

    /** [done] once they are offered, or a later call or a sign-out has overtaken this one. */
    fun set(entries: List<IncomingTarget>, fileOf: (String) -> File?, done: () -> Unit) {
        val call = ++latest
        val shown = manager.dynamicShortcuts
        val others = manager.manifestShortcuts.size + shown.size - ownOf(shown).size
        val room = manager.maxShortcutCountPerActivity - maxOf(others, KEPT_FOR_THE_MENU)
        val next = entries.take(room.coerceAtLeast(0))
        val files = next.map { entry -> entry.icon?.let(fileOf) }
        pictures.execute {
            val asked = next.mapIndexed { i, entry -> Callable { entry.icon?.let { TargetPicture.load(it, files[i]) } } }
            val icons = pictures.invokeAll(asked, PICTURES_WITHIN_S, TimeUnit.SECONDS).map { runCatching { it.get() }.getOrNull() }
            main.post {
                if (call == latest) offer(next, icons)
                done()
            }
        }
    }

    private fun offer(entries: List<IncomingTarget>, icons: List<Icon?>) {
        val next = entries.mapIndexed { rank, entry ->
            //? Not long-lived: the system would go on holding a person's name and picture after they are taken away. Nor
            //? excluded from the launcher's menu: Android 17 leaves such a one out of the share sheet too.
            shortcut(PREFIX + entry.id, entry.title, icons[rank]).setRank(AFTER_THE_PAGES + rank).setCategories(setOf(CATEGORY)).build()
        }
        retire(offered() - next.map { it.id }.toSet())
        if (next.isNotEmpty() && !manager.addDynamicShortcuts(next)) Log.w("AkanNative", "incoming: the system took no targets, too many in a short time")
    }

    private fun offered() = ownOf(manager.dynamicShortcuts + manager.pinnedShortcuts).distinct()

    /** One the person pinned in the sheet cannot be taken away: it loses its name, its picture and its place there. */
    private fun retire(ids: List<String>) {
        manager.removeDynamicShortcuts(ids)
        val pinned = manager.pinnedShortcuts.map { it.id }.filter { it in ids }
        if (pinned.isEmpty()) return
        val name = app.applicationInfo.loadLabel(app.packageManager).toString()
        manager.updateShortcuts(pinned.map { shortcut(it, name, null).setCategories(setOf(RETIRED)).build() })
        manager.disableShortcuts(pinned)
    }

    private fun shortcut(id: String, title: String, icon: Icon?): ShortcutInfo.Builder {
        val open = app.packageManager.getLaunchIntentForPackage(app.packageName) ?: Intent(Intent.ACTION_MAIN).setPackage(app.packageName)
        val own = app.applicationInfo.icon.takeIf { it != 0 }?.let { Icon.createWithResource(app, it) }
        val none = Icon.createWithBitmap(Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888))
        return ShortcutInfo.Builder(app, id).setShortLabel(title).setIcon(icon ?: own ?: none).setIntent(open)
    }

    /** The target [share] was sent to. Any app can write the extra, so only one that is offered counts. */
    fun picked(share: Intent): PickedTarget? {
        val id = share.getStringExtra(Intent.EXTRA_SHORTCUT_ID)?.takeIf { it in offered() } ?: return null
        manager.reportShortcutUsed(id)
        return PickedTarget(id.removePrefix(PREFIX), AccountOwner.of(app))
    }

    override fun left(answer: (Map<String, Int>) -> Unit) = answer(emptyMap())

    override fun forget() {
        latest += 1
        retire(offered())
    }

    companion object {
        private const val PREFIX = "share:"
        /** The builder writes the same one into the share-target (lib/android-shortcuts.ts). */
        private const val CATEGORY = "com.akanjs.incoming.TARGET"
        /** An update with no category keeps the one before. */
        private const val RETIRED = "com.akanjs.incoming.RETIRED"
        /** What a launcher's menu shows at most: room the page's own shortcuts find free. */
        private const val KEPT_FOR_THE_MENU = 4
        private const val AFTER_THE_PAGES = 100
        private const val PICTURES_WITHIN_S = 5L
        private var shared: ShareTargets? = null

        fun of(app: Context) = shared ?: ShareTargets(app).also { shared = it }
    }
}
