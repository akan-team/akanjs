import Foundation
import Network
import dnssd

/// One search for a service type: NWBrowser finds the names, and a ServiceLookup per name the host, port and addresses,
/// which NWBrowser does not tell.
@MainActor
final class ServiceDiscovery {
    private let type: String
    private let onServices: ([LocalNetworkLocalService]) -> Void
    private let onError: (LocalNetworkErrorCode, String) -> Void
    private var browser: NWBrowser?
    private var lookups: [String: ServiceLookup] = [:]
    private var telling: DispatchWorkItem?
    private var told: [LocalNetworkLocalService] = []

    init(type: String, onServices: @escaping ([LocalNetworkLocalService]) -> Void,
         onError: @escaping (LocalNetworkErrorCode, String) -> Void)
    {
        (self.type, self.onServices, self.onError) = (type, onServices, onError)
    }

    func start() {
        guard browser == nil else { return }
        let browser = NWBrowser(for: .bonjourWithTXTRecord(type: type, domain: "local."), using: NWParameters())
        browser.stateUpdateHandler = { [weak self] state in MainActor.assumeIsolated { self?.changed(to: state) } }
        browser.browseResultsChangedHandler = { [weak self] results, _ in MainActor.assumeIsolated { self?.found(results) } }
        self.browser = browser
        browser.start(queue: .main)
        // The system tells what is there now, and not what left while the app was in the background.
        guard !told.isEmpty else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self, weak browser] in
            MainActor.assumeIsolated { if let self, let browser, self.browser === browser { self.tell() } }
        }
    }

    func stop() {
        browser?.cancel()
        browser = nil
        telling?.cancel()
        telling = nil
        for lookup in lookups.values { lookup.stop() }
        lookups = [:]
    }

    private func changed(to state: NWBrowser.State) {
        switch state {
        // It goes on by itself once the user allows it, in the question or in Settings.
        case let .waiting(error):
            if case .dns(DNSServiceErrorType(kDNSServiceErr_PolicyDenied)) = error {
                onError(.permissionDenied, "local network access was denied")
            }
        case let .failed(error):
            stop()
            onError(.internal, "looking for \(type) failed: \(error)")
        default: break
        }
    }

    private func found(_ results: Set<NWBrowser.Result>) {
        var gone = Set(lookups.keys)
        for result in results {
            guard case let .service(name, _, domain, _) = result.endpoint else { continue }
            gone.remove(name)
            let lookup = lookups[name] ?? ServiceLookup(name: name, type: type, domain: domain) { [weak self] in self?.tell() }
            if case let .bonjour(record) = result.metadata { lookup.txt = record.dictionary }
            if lookups[name] == nil {
                lookups[name] = lookup
                lookup.start()
            }
        }
        for name in gone { lookups.removeValue(forKey: name)?.stop() }
        tell()
    }

    /// Devices answer one packet after the other: the page gets one list for those of a tenth of a second.
    private func tell() {
        guard telling == nil else { return }
        let work = DispatchWorkItem { [weak self] in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.telling = nil
                self.told = self.lookups.values.compactMap(\.service).sorted { $0.name < $1.name }
                self.onServices(self.told)
            }
        }
        telling = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1, execute: work)
    }
}

/// Where a service is, kept up to date by the system's Bonjour service until `stop`.
@MainActor
final class ServiceLookup {
    private let name: String
    private let type: String
    private let domain: String
    private let onChange: () -> Void
    private var resolving: DNSServiceRef?
    private var asking: DNSServiceRef?
    private var host = ""
    private var port: UInt16 = 0
    private var addresses: [String] = []
    var txt: [String: String] = [:] { didSet { if txt != oldValue { onChange() } } }

    init(name: String, type: String, domain: String, onChange: @escaping () -> Void) {
        (self.name, self.type, self.domain, self.onChange) = (name, type, domain, onChange)
    }

    /// nil until an address is known.
    var service: LocalNetworkLocalService? {
        guard !addresses.isEmpty else { return nil }
        let named = host.hasSuffix(".") ? String(host.dropLast()) : host
        let sorted = addresses.filter { !$0.contains(":") } + addresses.filter { $0.contains(":") }
        return LocalNetworkLocalService(name: name, type: type, host: named, port: Double(port), addresses: sorted, txt: txt)
    }

    private var context: UnsafeMutableRawPointer { Unmanaged.passUnretained(self).toOpaque() }

    func start() {
        let resolved: DNSServiceResolveReply = { _, _, _, error, _, target, port, _, _, context in
            guard error == kDNSServiceErr_NoError, let target, let context else { return }
            let host = String(cString: target)
            let lookup = Unmanaged<ServiceLookup>.fromOpaque(context).takeUnretainedValue()
            MainActor.assumeIsolated { lookup.found(host: host, port: UInt16(bigEndian: port)) }
        }
        guard DNSServiceResolve(&resolving, 0, 0, name, type, domain, resolved, context) == kDNSServiceErr_NoError else { return }
        DNSServiceSetDispatchQueue(resolving, .main)
    }

    func stop() {
        if let resolving { DNSServiceRefDeallocate(resolving) }
        if let asking { DNSServiceRefDeallocate(asking) }
        (resolving, asking) = (nil, nil)
    }

    private func found(host: String, port: UInt16) {
        self.port = port
        if host != self.host {
            self.host = host
            addresses = []
            ask()
        }
        onChange()
    }

    private func ask() {
        if let asking { DNSServiceRefDeallocate(asking) }
        asking = nil
        let answered: DNSServiceGetAddrInfoReply = { _, flags, _, error, _, address, _, context in
            guard error == kDNSServiceErr_NoError, let address, let context else { return }
            var text = [CChar](repeating: 0, count: Int(NI_MAXHOST))
            guard getnameinfo(address, socklen_t(address.pointee.sa_len), &text, socklen_t(text.count), nil, 0, NI_NUMERICHOST) == 0 else { return }
            let numeric = String(decoding: text.prefix { $0 != 0 }.map(UInt8.init(bitPattern:)), as: UTF8.self)
            let here = flags & DNSServiceFlags(kDNSServiceFlagsAdd) != 0
            let lookup = Unmanaged<ServiceLookup>.fromOpaque(context).takeUnretainedValue()
            MainActor.assumeIsolated { lookup.changed(address: numeric, here: here) }
        }
        let both = DNSServiceProtocol(kDNSServiceProtocol_IPv4 | kDNSServiceProtocol_IPv6)
        guard DNSServiceGetAddrInfo(&asking, 0, 0, both, host, answered, context) == kDNSServiceErr_NoError else { return }
        DNSServiceSetDispatchQueue(asking, .main)
    }

    private func changed(address: String, here: Bool) {
        addresses.removeAll { $0 == address }
        if here { addresses.append(address) }
        onChange()
    }
}
