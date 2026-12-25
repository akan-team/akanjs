import Foundation

final class AccountPlugin: AccountPluginSpec {
    static let id = "account"

    init(context: AkanNativePluginContext) {}

    func set(_ args: AccountMark, _ reply: AkanNativeReply<Void>) {
        AccountOwner.set(args.account.flatMap { $0.isEmpty ? nil : $0 }, signedOut: args.signedOut ?? false)
        reply.resolve()
    }

    func left(_ reply: AkanNativeReply<AccountLeftResult>) {
        AccountOwner.left { reply.resolve(AccountLeftResult(left: $0.mapValues(Double.init))) }
    }
}
