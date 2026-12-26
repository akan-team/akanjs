package com.akanjs.plugins.account

import android.content.Context

/** A plugin that keeps something on the phone for the person signed in. Main thread. */
interface AccountKeeper {
    /** How much, by the kind of its handler. */
    fun left(answer: (Map<String, Int>) -> Unit)

    /** They signed out, or somebody else signed in: delete it. */
    fun forget()
}

/** Whose the kept things are: the last person who signed in, also after their session ended by itself. */
object AccountOwner {
    private const val OWNER = "owner"
    private val keepers = ArrayList<AccountKeeper>()
    private val listeners = HashMap<String, (String?) -> Unit>()

    /** [last]: the hidden page, which ends what the others gave it. Deleted by then, they come with no more of it. */
    fun keeps(keeper: AccountKeeper, last: Boolean = false) {
        if (keeper !in keepers) keepers.add(if (last) keepers.size else 0, keeper)
    }

    /** Tells a plugin who is signed in, null when nobody is, each time the page does: the same person again, too. */
    fun hears(plugin: String, listener: (String?) -> Unit) {
        listeners[plugin] = listener
    }

    fun of(context: Context): String? = store(context).getString(OWNER, null)

    fun set(context: Context, account: String?, signedOut: Boolean) {
        val owner = of(context)
        val left = owner != null && (signedOut || account != null && account != owner)
        // The owner is written last: what an ended process or a full disk left of theirs is deleted at the next sign-in.
        val failures = if (left) keepers.toList().mapNotNull { runCatching(it::forget).exceptionOrNull() } else emptyList()
        failures.firstOrNull()?.let { throw it }
        if (account != null) store(context).edit().putString(OWNER, account).apply()
        else if (left) store(context).edit().remove(OWNER).apply()
        for (listener in listeners.values) listener(account)
    }

    fun left(answer: (Map<String, Int>) -> Unit) {
        val all = HashMap<String, Int>()
        var open = keepers.size
        if (open == 0) return answer(all)
        for (keeper in keepers.toList()) keeper.left { some ->
            for ((kind, count) in some) if (count > 0) all[kind] = count
            open -= 1
            if (open == 0) answer(all)
        }
    }

    private fun store(context: Context) = context.getSharedPreferences("akan-native.account", Context.MODE_PRIVATE)
}
