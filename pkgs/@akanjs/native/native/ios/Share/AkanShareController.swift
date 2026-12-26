import UIKit
import UserNotifications

/// The app's place in the share sheet: saves at once and says so. The system lets a share extension open no app, so
/// the person goes on in the app later, by a notification where the app may post one.
@objc(AkanShareController)
final class AkanShareController: UIViewController {
    private let texts = AkanShareTexts.own
    private let page = UIViewController()
    private let symbol = UIImageView()
    private let heading = UILabel()
    private let detail = UILabel()
    private let spinner = UIActivityIndicatorView(style: .large)
    private var intake: AkanShareIntake?

    override func viewDidLoad() {
        super.viewDidLoad()
        layOut()
        show(symbol: nil, texts.saving)
        page.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction { [weak self] _ in self?.cancel() })
        let items = (extensionContext?.inputItems ?? []).compactMap { $0 as? NSExtensionItem }
        Task { await save(items) }
    }

    private func save(_ items: [NSExtensionItem]) async {
        guard let inbox = IncomingInbox() else { return finish(symbol: "exclamationmark.circle", texts.failed) }
        let intake = AkanShareIntake(inbox: inbox, rules: .own)
        self.intake = intake
        do {
            switch try await intake.save(items) {
            case let .saved(left):
                tellTheApp()
                await notify()
                finish(symbol: "checkmark.circle", texts.saved, left.isEmpty ? texts.goOn : "\(texts.goOn)\n\n\(texts.left) \(left.formatted())")
                if left.isEmpty, !UIAccessibility.isVoiceOverRunning {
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

    private func tellTheApp() {
        guard let group = IncomingInbox.group() else { return }
        CFNotificationCenterPostNotification(CFNotificationCenterGetDarwinNotifyCenter(), CFNotificationName(IncomingInbox.arrived(group)), nil, nil, true)
    }

    /// Only where the person lets the app post notifications: asking for it is the app's own matter.
    private func notify() async {
        let center = UNUserNotificationCenter.current()
        guard await center.notificationSettings().authorizationStatus == .authorized else { return }
        let content = UNMutableNotificationContent()
        content.title = texts.saved
        content.body = texts.tap
        try? await center.add(UNNotificationRequest(identifier: IncomingInbox.notice + UUID().uuidString, content: content, trigger: nil))
    }

    private func cancel() {
        intake?.cancel()
        extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
    }

    private func close() { extensionContext?.completeRequest(returningItems: nil) }

    private func finish(symbol: String, _ heading: String, _ detail: String? = nil) {
        show(symbol: symbol, heading, detail)
        page.navigationItem.leftBarButtonItem = nil
        page.navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak self] _ in self?.close() })
        UIAccessibility.post(notification: .screenChanged, argument: self.heading)
    }

    private func show(symbol name: String?, _ text: String, _ more: String? = nil) {
        symbol.image = name.flatMap { UIImage(systemName: $0) }
        symbol.isHidden = name == nil
        if name == nil { spinner.startAnimating() } else { spinner.stopAnimating() }
        heading.text = text
        detail.text = more
        detail.isHidden = more == nil
    }

    private func layOut() {
        page.title = texts.app
        page.view.backgroundColor = .systemBackground
        symbol.preferredSymbolConfiguration = UIImage.SymbolConfiguration(textStyle: .largeTitle, scale: .large)
        for (label, style) in [(heading, UIFont.TextStyle.title2), (detail, .body)] {
            label.font = .preferredFont(forTextStyle: style)
            label.adjustsFontForContentSizeCategory = true
            label.numberOfLines = 0
            label.textAlignment = .center
        }
        detail.textColor = .secondaryLabel
        let stack = UIStackView(arrangedSubviews: [spinner, symbol, heading, detail])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        page.view.addSubview(stack)
        let margins = page.view.layoutMarginsGuide
        NSLayoutConstraint.activate([
            stack.centerYAnchor.constraint(equalTo: margins.centerYAnchor),
            stack.leadingAnchor.constraint(equalTo: margins.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: margins.trailingAnchor),
        ])
        let navigation = UINavigationController(rootViewController: page)
        addChild(navigation)
        navigation.view.frame = view.bounds
        navigation.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(navigation.view)
        navigation.didMove(toParent: self)
    }
}
