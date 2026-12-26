package com.akanjs.plugins.shortcuts

import com.akanjs.plugins.account.AccountOwner
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeVoidReply

class ShortcutsPlugin(context: AkanNativePluginContext) : ShortcutsPluginSpec {
    private val shortcuts = PageShortcuts.of(context.app)

    init {
        AccountOwner.keeps(shortcuts)
    }

    override fun set(args: ShortcutsSetArgs, reply: AkanNativeVoidReply) {
        val refusal = refusalOf(args.shortcuts)
        if (refusal != null) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, refusal)
        shortcuts.set(args.shortcuts)
        reply.resolve()
    }

    private fun refusalOf(entries: List<ShortcutsShortcut>): String? {
        if (entries.any { it.id.isEmpty() } || entries.distinctBy { it.id }.size < entries.size) return "each shortcut needs an id of its own"
        entries.find { it.title.isBlank() }?.let { return "shortcut ${it.id} needs a title" }
        val elsewhere = entries.find { !APP_PATH.matches(it.url) } ?: return null
        return "the url of shortcut ${elsewhere.id} must be a page of the app, such as \"/chat/42\""
    }

    private companion object {
        val APP_PATH = Regex("""/(?![/\\])\S*""")
    }
}
