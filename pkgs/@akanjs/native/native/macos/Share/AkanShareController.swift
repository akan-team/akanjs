import AppKit

/// The Mac's screen of ../../ios/Share: it saves at once and says so. The app opens the page itself while it runs.
@objc(AkanShareController)
final class AkanShareController: NSViewController {
    private let texts = AkanShareTexts.own
    private let symbol = NSImageView()
    private let spinner = NSProgressIndicator()
    private let heading = NSTextField(wrappingLabelWithString: "")
    private let detail = NSTextField(wrappingLabelWithString: "")
    private let button = NSButton()
    private var intake: AkanShareIntake?

    override func loadView() {
        spinner.style = .spinning
        symbol.symbolConfiguration = NSImage.SymbolConfiguration(textStyle: .largeTitle, scale: .large)
        symbol.contentTintColor = .controlAccentColor
        heading.font = .preferredFont(forTextStyle: .title2)
        detail.textColor = .secondaryLabelColor
        for label in [heading, detail] {
            label.alignment = .center
            label.isSelectable = false
        }
        button.bezelStyle = .push
        button.target = self
        let stack = NSStackView(views: [spinner, symbol, heading, detail, button])
        stack.orientation = .vertical
        stack.spacing = 12
        stack.edgeInsets = NSEdgeInsets(top: 24, left: 24, bottom: 20, right: 24)
        stack.widthAnchor.constraint(equalToConstant: 340).isActive = true
        view = stack
        show(symbol: nil, texts.saving)
        button.title = texts.cancel
        button.keyEquivalent = "\u{1b}"
        button.action = #selector(cancel)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        let items = (extensionContext?.inputItems ?? []).compactMap { $0 as? NSExtensionItem }
        Task { await save(items) }
    }

    func save(_ items: [NSExtensionItem]) async {
        guard let inbox = IncomingInbox() else { return finish(symbol: "exclamationmark.circle", texts.failed) }
        let intake = AkanShareIntake(inbox: inbox, rules: .own, byAddress: true)
        self.intake = intake
        do {
            switch try await intake.save(items) {
            case let .saved(left):
                finish(symbol: "checkmark.circle", texts.saved, left.isEmpty ? texts.goOn : "\(texts.goOn)\n\n\(texts.left) \(left.formatted())")
                if left.isEmpty, !NSWorkspace.shared.isVoiceOverEnabled {
                    try? await Task.sleep(for: .seconds(1.8))
                    close()
                }
            case .nothingTaken: finish(symbol: "exclamationmark.circle", texts.notTaken)
            }
        } catch is CancellationError {
            return
        } catch {
            NSLog("[akan-native] share: %@", error.localizedDescription)
            finish(symbol: "exclamationmark.circle", texts.failed)
        }
    }

    @objc private func cancel() {
        intake?.cancel()
        extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
    }

    @objc private func close() { extensionContext?.completeRequest(returningItems: nil) }

    private func finish(symbol: String, _ heading: String, _ detail: String? = nil) {
        show(symbol: symbol, heading, detail)
        button.title = texts.done
        button.keyEquivalent = "\r"
        button.action = #selector(close)
        NSAccessibility.post(
            element: view,
            notification: .announcementRequested,
            userInfo: [.announcement: [heading, detail].compactMap { $0 }.joined(separator: "\n"), .priority: NSAccessibilityPriorityLevel.high.rawValue]
        )
    }

    private func show(symbol name: String?, _ text: String, _ more: String? = nil) {
        symbol.image = name.flatMap { NSImage(systemSymbolName: $0, accessibilityDescription: nil) }
        symbol.isHidden = name == nil
        spinner.isHidden = name != nil
        if name == nil { spinner.startAnimation(nil) } else { spinner.stopAnimation(nil) }
        heading.stringValue = text
        detail.stringValue = more ?? ""
        detail.isHidden = more == nil
    }
}
