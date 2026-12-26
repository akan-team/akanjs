import Foundation
import Security

#if AKAN_NATIVE_BIOMETRIC
import LocalAuthentication

/// Guarded secrets: Keychain items the system hands out only after Face ID, Touch ID or the passcode, asked on every read.
/// - `.userPresence`, so a face or a finger added later opens them too. The items end with the passcode: the system
///   deletes them when it is turned off.
/// - A read asks in a context of its own and hands that context to the Keychain, which lets it pass or asks itself. The
///   Simulator's Keychain guards nothing and cannot evaluate an access control (LAError -1020), so there the first
///   question is all there is (measured on iOS 26.5).
/// - Compiled only into an app that lists the biometric plugin. That one brings NSFaceIDUsageDescription, which the
///   App Store asks of every app whose code names LAContext.
extension SecureStoragePlugin {
    private static let canAskForFaceID = Bundle.main.object(forInfoDictionaryKey: "NSFaceIDUsageDescription") != nil

    var unsupported: Set<String> { Self.canAskForFaceID ? [] : ["setLocked", "getLocked"] }

    func setLocked(_ args: SecureStorageSetLockedArgs, _ reply: AkanNativeReply<Void>) {
        guard Self.valid(args.key, reply) else { return }
        let query = Self.query(lockedService, args.key)
        let data = Data(args.value.utf8)
        queue.async {
            do {
                try Self.keep(query, data)
                reply.resolve()
            } catch {
                var reason: NSError?
                if !LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: &reason), reason?.code == LAError.passcodeNotSet.rawValue {
                    return reply.reject(.permissionDenied, "iOS keeps a guarded secret only on a device with a passcode")
                }
                Self.finish(reply) { throw error }
            }
        }
    }

    func getLocked(_ args: SecureStorageGetLockedArgs, _ reply: AkanNativeReply<SecureStorageGetLockedResult>) {
        guard Self.valid(args.key, reply) else { return }
        guard !args.reason.isEmpty else { return reply.reject(.invalidArgs, "reason must be a non-empty string") }
        guard prompt == nil else { return reply.reject(.cancelled, "another prompt is open") }
        let context = LAContext()
        context.localizedReason = args.reason
        prompt = context
        reply.onCancel { [weak self] in
            context.invalidate()
            if self?.prompt === context { self?.prompt = nil }
        }
        let query = Self.query(lockedService, args.key)
        let reason = args.reason
        let asked = UncheckedBox(context)
        let done: @Sendable () -> Void = { [weak self] in
            DispatchQueue.main.async {
                MainActor.assumeIsolated { if self?.prompt === asked.value { self?.prompt = nil } }
            }
        }
        queue.async {
            guard Self.exists(query) else {
                reply.resolve(SecureStorageGetLockedResult(value: nil))
                return done()
            }
            asked.value.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { success, error in
                if success { Self.open(query, asked.value, reply) } else { Self.refuse(error, reply) }
                done()
            }
        }
    }

    /// Asks nobody: a guarded item answers errSecInteractionNotAllowed, or its attributes.
    nonisolated private static func exists(_ query: [String: Any]) -> Bool {
        let silent = LAContext()
        silent.interactionNotAllowed = true
        let query = query.merging([kSecUseAuthenticationContext as String: silent]) { $1 }
        return SecItemCopyMatching(query as CFDictionary, nil) != errSecItemNotFound
    }

    /// An update would ask for the person first; a new item asks nobody.
    nonisolated private static func keep(_ query: [String: Any], _ data: Data) throws {
        guard let guarded = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .userPresence, nil) else {
            throw KeychainError(status: errSecParam)
        }
        let item = query.merging([kSecAttrAccessControl as String: guarded, kSecValueData as String: data]) { $1 }
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecDuplicateItem else { return try check(status) }
        try check(SecItemDelete(query as CFDictionary), allowNotFound: true)
        try check(SecItemAdd(item as CFDictionary, nil))
    }

    nonisolated private static func open(_ query: [String: Any], _ context: LAContext, _ reply: AkanNativeReply<SecureStorageGetLockedResult>) {
        let query = query.merging([
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
            kSecUseAuthenticationContext as String: context,
        ]) { $1 }
        var result: CFTypeRef?
        switch SecItemCopyMatching(query as CFDictionary, &result) {
        case errSecSuccess:
            guard let data = result as? Data, let value = String(data: data, encoding: .utf8) else {
                return reply.reject(.internalError, "the guarded secret does not hold UTF-8 text")
            }
            reply.resolve(SecureStorageGetLockedResult(value: value))
        case errSecItemNotFound: reply.resolve(SecureStorageGetLockedResult(value: nil))
        case errSecUserCanceled: reply.reject(.cancelled, "the prompt was cancelled")
        case errSecAuthFailed: reply.reject(.permissionDenied, "iOS could not confirm who is there")
        case errSecInteractionNotAllowed: reply.reject(.permissionDenied, "the Keychain can ask nobody now")
        case let status: finish(reply) { throw KeychainError(status: status) }
        }
    }

    nonisolated private static func refuse(_ error: (any Error)?, _ reply: AkanNativeReply<SecureStorageGetLockedResult>) {
        let message = error?.localizedDescription ?? "iOS could not confirm who is there"
        switch (error as? LAError)?.code {
        case .userCancel?, .systemCancel?, .appCancel?, .userFallback?, .notInteractive?: reply.reject(.cancelled, message)
        case .authenticationFailed?, .biometryLockout?, .biometryNotAvailable?, .biometryNotEnrolled?, .passcodeNotSet?:
            reply.reject(.permissionDenied, message)
        default: reply.reject(.internalError, message)
        }
    }
}
#else
extension SecureStoragePlugin {
    private static let missing = "guarded secrets need the biometric plugin in native.plugins"

    var unsupported: Set<String> { ["setLocked", "getLocked"] }
    func setLocked(_ args: SecureStorageSetLockedArgs, _ reply: AkanNativeReply<Void>) { reply.reject(.unsupported, Self.missing) }
    func getLocked(_ args: SecureStorageGetLockedArgs, _ reply: AkanNativeReply<SecureStorageGetLockedResult>) { reply.reject(.unsupported, Self.missing) }
}
#endif
