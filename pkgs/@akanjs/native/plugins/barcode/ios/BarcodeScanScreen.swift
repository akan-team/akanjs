import UIKit
import Vision
import VisionKit

/// The system's scan screen with a button to close it, which DataScannerViewController does not have. It answers once:
/// with the first code that is `wanted`, with nil once it is closed, or with why the camera stopped.
final class BarcodeScanScreen: UIViewController, DataScannerViewControllerDelegate {
    private let scanner: DataScannerViewController
    private let answer: (Result<BarcodeCode?, Error>) -> Void
    private let wanted: (VNBarcodeObservation) -> BarcodeCode?
    private var isDone = false

    init(symbologies: [VNBarcodeSymbology], answer: @escaping (Result<BarcodeCode?, Error>) -> Void,
         wanted: @escaping (VNBarcodeObservation) -> BarcodeCode?)
    {
        scanner = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: symbologies)], isHighFrameRateTrackingEnabled: false,
            isHighlightingEnabled: true)
        self.answer = answer
        self.wanted = wanted
        super.init(nibName: nil, bundle: nil)
        // .fullScreen would suspend the page (AkanNativePresent).
        modalPresentationStyle = .overFullScreen
        modalPresentationCapturesStatusBarAppearance = true
        overrideUserInterfaceStyle = .dark
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    /// What the page locked itself to (the screen-orientation plugin) holds for what lies over it.
    override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
        presentingViewController?.supportedInterfaceOrientations ?? super.supportedInterfaceOrientations
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        scanner.delegate = self
        addChild(scanner)
        scanner.view.frame = view.bounds
        scanner.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(scanner.view)
        scanner.didMove(toParent: self)

        // UIButton's own .close is a bare white cross on iOS 26, unseen over white paper.
        var look = UIButton.Configuration.filled()
        look.image = UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 15, weight: .bold))
        look.baseBackgroundColor = .black.withAlphaComponent(0.55)
        look.baseForegroundColor = .white
        look.cornerStyle = .capsule
        let button = UIButton(configuration: look, primaryAction: UIAction { [weak self] _ in self?.close() })
        button.accessibilityLabel = AkanNativePresent.uikit("Close")
        button.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(button)
        let area = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            button.topAnchor.constraint(equalTo: area.topAnchor, constant: 8),
            button.trailingAnchor.constraint(equalTo: area.trailingAnchor, constant: -12),
            button.widthAnchor.constraint(equalToConstant: 44),
            button.heightAnchor.constraint(equalToConstant: 44),
        ])
        NotificationCenter.default.addObserver(
            self, selector: #selector(start), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if isDone { dismiss(animated: true) } else { start() }
    }

    override func accessibilityPerformEscape() -> Bool {
        close()
        return true
    }

    func close() { finish(.success(nil)) }

    /// Also after the background, where the system has taken the camera away.
    @objc private func start() {
        guard !isDone, viewIfLoaded?.window != nil, !scanner.isScanning else { return }
        do { try scanner.startScanning() } catch { finish(.failure(error)) }
    }

    private func finish(_ found: Result<BarcodeCode?, Error>) {
        guard !isDone else { return }
        isDone = true
        scanner.stopScanning()
        answer(found)
        // On its way in it cannot be dismissed yet: viewDidAppear does it.
        if presentingViewController != nil, !isBeingPresented { dismiss(animated: true) }
    }

    private func look(at items: [RecognizedItem]) {
        for case .barcode(let item) in items {
            if let code = wanted(item.observation) { return finish(.success(code)) }
        }
    }

    func dataScanner(_: DataScannerViewController, didAdd items: [RecognizedItem], allItems _: [RecognizedItem]) {
        look(at: items)
    }

    func dataScanner(_: DataScannerViewController, didUpdate items: [RecognizedItem], allItems _: [RecognizedItem]) {
        look(at: items)
    }

    func dataScanner(
        _: DataScannerViewController, becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable
    ) {
        finish(.failure(error))
    }
}
