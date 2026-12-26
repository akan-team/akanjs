package com.akanjs.plugins.account

import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply

class AccountPlugin(private val context: AkanNativePluginContext) : AccountPluginSpec {
    override fun set(args: AccountMark, reply: AkanNativeVoidReply) {
        AccountOwner.set(context.app, args.account?.ifEmpty { null }, args.signedOut == true)
        reply.resolve()
    }

    override fun left(reply: AkanNativeReply<AccountLeftResult>) = AccountOwner.left { reply.resolve(AccountLeftResult(it.mapValues { (_, count) -> count.toDouble() })) }
}
