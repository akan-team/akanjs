import UIKit
import WebKit

/// AirPrint's sheet, and a PDF drawn by the same formatter: the web view lays the page out for paper, `@media print`
/// included. The page has left only the element on paper and waited for its pictures (src/job.ts), and it stays so until
/// the answer.
/// - printers, send, sendFile, sendRaw: refused in the manifest. iOS shows its progress over the app even for a printer picked before.
/// Arguments arrive decoded and checked by the generated PrintPluginSpec (PL-10).
final class PrintPlugin: PrintPluginSpec {
    static let id = "print"
    private static let pointsPerMm = 72 / 25.4
    private static let margin = 12.7
    /// Where CLDR's paper size is Letter.
    private static let letterRegions: Set<String> = [
        "BZ", "CA", "CL", "CO", "CR", "GT", "MX", "NI", "PA", "PH", "PR", "SV", "US", "VE",
    ]
    private enum SheetState { case none, open, closing }
    private let context: AkanNativePluginContext
    /// iOS has one print sheet for the whole app, and refuses the next also while this one is still closing.
    private var state = SheetState.none
    private var waiting: [() -> Void] = []

    init(context: AkanNativePluginContext) {
        self.context = context
    }

    func open(_ args: PrintOpenJob, _ reply: AkanNativeReply<Void>) {
        guard let webView = context.webView else { return reply.reject(.internalError, "there is no page to print") }
        show(args.title ?? webView.title, reply) { sheet in
            let formatter = webView.viewPrintFormatter()
            let margin = Self.margin * Self.pointsPerMm
            formatter.perPageContentInsets = UIEdgeInsets(top: margin, left: margin, bottom: margin, right: margin)
            sheet.printFormatter = formatter
        }
    }

    func openFile(_ args: PrintOpenFileJob, _ reply: AkanNativeReply<Void>) {
        guard let pdf = Data(base64Encoded: args.data), UIPrintInteractionController.canPrint(pdf) else {
            return reply.reject(.invalidArgs, "iOS cannot print this PDF")
        }
        show(args.title, reply) { $0.printingItem = pdf }
    }

    private func show(_ title: String?, _ reply: AkanNativeReply<Void>, _ fill: @escaping (UIPrintInteractionController) -> Void) {
        if state == .closing { return waiting.append { [weak self] in self?.show(title, reply, fill) } }
        guard !reply.call.isCancelled else { return }
        guard state == .none else { return reply.reject(.cancelled, "a print sheet is already open") }
        guard UIPrintInteractionController.isPrintingAvailable else {
            return reply.reject(.unsupported, "this device cannot print")
        }
        guard let window = context.webView?.window else {
            return reply.reject(.internalError, "there is no window to print from")
        }
        let info = UIPrintInfo.printInfo()
        info.jobName = title ?? ""
        let sheet = UIPrintInteractionController.shared
        sheet.printInfo = info
        fill(sheet)
        let ended: UIPrintInteractionController.CompletionHandler = { [weak self] sheet, _, error in
            // The shared controller would keep the PDF, or the page's formatter, until the next job.
            sheet.printingItem = nil
            sheet.printFormatter = nil
            self?.sheetEnded()
            if let error { return reply.reject(.internalError, "iOS did not print this: \(error.localizedDescription)") }
            reply.resolve()
        }
        let middle = CGRect(x: window.bounds.midX, y: window.bounds.midY, width: 0, height: 0)
        state = .open
        let shown = window.traitCollection.userInterfaceIdiom == .pad
            ? sheet.present(from: middle, in: window, animated: true, completionHandler: ended)
            : sheet.present(animated: true, completionHandler: ended)
        guard shown else {
            state = .none
            return reply.reject(.internalError, "iOS did not open the print sheet")
        }
        reply.onCancel { [weak self] in
            self?.state = .closing
            sheet.dismiss(animated: true)
        }
    }

    private func sheetEnded() {
        state = .none
        let next = waiting
        waiting = []
        for open in next { open() }
    }

    func toPdf(_ args: PrintPdfJob, _ reply: AkanNativeReply<PrintToPdfResult>) {
        guard let webView = context.webView else { return reply.reject(.internalError, "there is no page to print") }
        let paper = args.paper ?? Self.regionPaper
        let margin = paper.margin ?? 0
        guard (1...5000).contains(paper.width), (1...5000).contains(paper.height), margin >= 0,
              margin * 2 < min(paper.width, paper.height)
        else { return reply.reject(.invalidArgs, "paper must be millimetres from 1 to 5000, with room between the margins") }
        let sheet = CGRect(x: 0, y: 0, width: paper.width * Self.pointsPerMm, height: paper.height * Self.pointsPerMm)
        let pages = Pages(paper: sheet, margin: margin * Self.pointsPerMm)
        pages.addPrintFormatter(webView.viewPrintFormatter(), startingAtPageAt: 0)
        let count = pages.numberOfPages
        guard count > 0 else { return reply.reject(.internalError, "the page gave nothing to print") }
        let format = UIGraphicsPDFRendererFormat()
        if let title = args.title ?? webView.title { format.documentInfo = [kCGPDFContextTitle as String: title] }
        let file = context.temporaryFile("pdf")
        do {
            try UIGraphicsPDFRenderer(bounds: sheet, format: format).writePDF(to: file) { pdf in
                pages.prepare(forDrawingPages: NSRange(location: 0, length: count))
                for page in 0..<count {
                    pdf.beginPage()
                    pages.drawPage(at: page, in: sheet)
                }
            }
        } catch {
            return reply.reject(.internalError, "cannot write the PDF: \(error.localizedDescription)")
        }
        reply.call.resolve(["file": context.registerFile(file, mime: "application/pdf")])
    }

    private static var regionPaper: PrintPaper {
        let letter = letterRegions.contains(Locale.current.region?.identifier ?? "")
        return letter
            ? PrintPaper(width: 215.9, height: 279.4, margin: margin)
            : PrintPaper(width: 210, height: 297, margin: margin)
    }

    /// The two rectangles are read-only and come from a printer, which a PDF does not have.
    private final class Pages: UIPrintPageRenderer {
        private let paper: CGRect
        private let margin: CGFloat

        init(paper: CGRect, margin: CGFloat) {
            self.paper = paper
            self.margin = margin
        }

        override var paperRect: CGRect { paper }
        override var printableRect: CGRect { paper.insetBy(dx: margin, dy: margin) }
    }
}
