import UIKit
import Vision

/// Barcodes in a picture of the page, read by Vision on a queue of its own. It needs neither the camera nor a permission.
/// Arguments arrive decoded and checked by the generated BarcodePluginSpec (PL-10).
final class BarcodePlugin: BarcodePluginSpec {
    static let id = "barcode"
    private static let queue = DispatchQueue(label: "akan-native.barcode", qos: .userInitiated)

    init(context: AkanNativePluginContext) {}

    func read(_ args: BarcodeReadOptions, _ reply: AkanNativeReply<BarcodeReadResult>) {
        guard !args.formats.isEmpty else { return reply.reject(.invalidArgs, "formats must name at least one format") }
        Self.queue.async {
            guard !reply.call.isCancelled else { return }
            guard let picture = Data(base64Encoded: args.picture) else {
                return reply.reject(.invalidArgs, "picture is not valid base64")
            }
            let request = Self.request(for: args.formats)
            do {
                try VNImageRequestHandler(data: picture).perform([request])
            } catch {
                return reply.reject(.internalError, "Vision did not read the picture: \(error.localizedDescription)")
            }
            reply.resolve(BarcodeReadResult(codes: Self.codes(request.results ?? [])))
        }
    }

    private nonisolated static func request(for formats: [BarcodeFormat]) -> VNDetectBarcodesRequest {
        let request = VNDetectBarcodesRequest()
        #if targetEnvironment(simulator)
            // Without a neural engine the newer revisions fail ("Could not create inference context"), and on the CPU
            // they find nothing.
            request.revision = 2
            request.usesCPUOnly = true
        #endif
        request.symbologies = Array(Set(formats.flatMap(symbologies)))
        return request
    }

    private nonisolated static func codes(_ found: [VNBarcodeObservation]) -> [BarcodeCode] {
        var codes: [BarcodeCode] = []
        for code in found {
            guard let value = code.payloadStringValue, let format = format(of: code.symbology) else { continue }
            let next = BarcodeCode(value: value, format: format)
            #if targetEnvironment(simulator)
                // Revision 2 finds a code of bars once for every line it looks along.
                if codes.contains(next) { continue }
            #endif
            codes.append(next)
        }
        return codes
    }

    /// Vision has no UPC-A: it is an EAN-13 with a zero in front, and is given back as one.
    private nonisolated static func symbologies(_ format: BarcodeFormat) -> [VNBarcodeSymbology] {
        switch format {
        case .aztec: [.aztec]
        case .codabar: [.codabar]
        case .code39: [.code39]
        case .code93: [.code93]
        case .code128: [.code128]
        case .dataMatrix: [.dataMatrix]
        case .ean8: [.ean8]
        case .ean13, .upcA: [.ean13]
        case .itf: [.i2of5, .itf14]
        case .pdf417: [.pdf417]
        case .qrCode: [.qr]
        case .upcE: [.upce]
        }
    }

    private nonisolated static func format(of symbology: VNBarcodeSymbology) -> BarcodeFormat? {
        BarcodeFormat.allCases.first { symbologies($0).contains(symbology) }
    }
}
