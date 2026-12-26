package com.akanjs.plugins.shortcuts

import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.drawable.Icon
import android.util.Log
import com.akanjs.plugins.account.AccountKeeper

/** The page's own shortcuts, beside those of res/xml and the push plugin's of the people who wrote. Main thread. */
class PageShortcuts private constructor(private val app: Context) : AccountKeeper {
    private val manager = app.getSystemService(ShortcutManager::class.java)

    private fun ownOf(list: List<ShortcutInfo>) = list.map { it.id }.filter { it.startsWith(PREFIX) }

    fun set(entries: List<ShortcutsShortcut>) {
        val shown = manager.dynamicShortcuts
        val own = ownOf(shown)
        val room = manager.maxShortcutCountPerActivity - manager.manifestShortcuts.size - (shown.size - own.size)
        val next = entries.take(room.coerceAtLeast(0)).mapIndexed(::infoOf)
        manager.removeDynamicShortcuts(own - next.map { it.id }.toSet())
        if (next.isNotEmpty() && !manager.addDynamicShortcuts(next)) Log.w("AkanNative", "shortcuts: the system took none, too many in a short time")
    }

    private fun infoOf(rank: Int, entry: ShortcutsShortcut): ShortcutInfo {
        val open = Intent(app, ShortcutActivity::class.java).setAction(Intent.ACTION_VIEW).putExtra(ShortcutActivity.PAGE, entry.url)
        val builder = ShortcutInfo.Builder(app, PREFIX + entry.id).setShortLabel(entry.title).setRank(rank).setIntent(open)
        app.applicationInfo.icon.takeIf { it != 0 }?.let { builder.setIcon(Icon.createWithResource(app, it)) }
        return builder.build()
    }

    override fun left(answer: (Map<String, Int>) -> Unit) = answer(emptyMap())

    /** One the person put on the home screen cannot be taken away: it turns gray and opens nothing. */
    override fun forget() {
        val names = ownOf(manager.dynamicShortcuts + manager.pinnedShortcuts).distinct()
        if (names.isNotEmpty()) manager.disableShortcuts(names)
    }

    companion object {
        private const val PREFIX = "page:"
        private var shared: PageShortcuts? = null

        fun of(app: Context) = shared ?: PageShortcuts(app).also { shared = it }
    }
}
