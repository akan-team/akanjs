import AVFoundation
import UIKit
import Vision
import VisionKit

/// Barcodes: `read` finds them in a picture of the page with Vision, on a queue of its own and without the camera.
/// `scan` opens the system's scan screen (BarcodeScanScreen).
/// Arguments arrive decoded and checked by the generated BarcodePluginSpec (PL-10).
final class BarcodePlugin: BarcodePluginSpec {
    static let id = "barcode"
    private static let queue = DispatchQueue(label: "akan-native.barcode", qos: .userInitiated)

    private let context: AkanNativePluginContext

    init(context: AkanNativePluginContext) { self.context = context }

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

    func scan(_ args: BarcodeScanOptions, _ reply: AkanNativeReply<BarcodeScanResult>) {
        guard !args.formats.isEmpty else { return reply.reject(.invalidArgs, "formats must name at least one format") }
        guard DataScannerViewController.isSupported else {
            return reply.reject(.unsupported, "this device has no scan screen, which needs an A12 chip")
        }
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            open(args.formats, reply)
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .video) { [weak self] granted in
                DispatchQueue.main.async {
                    MainActor.assumeIsolated {
                        guard granted else { return reply.reject(.permissionDenied, "camera access was denied") }
                        self?.open(args.formats, reply)
                    }
                }
            }
        default:
            reply.reject(.permissionDenied, "camera access was denied")
        }
    }

    private func open(_ formats: [BarcodeFormat], _ reply: AkanNativeReply<BarcodeScanResult>) {
        guard !reply.isCancelled else { return }
        guard DataScannerViewController.isAvailable else {
            return reply.reject(.unsupported, "the camera is restricted on this device")
        }
        let screen = BarcodeScanScreen(symbologies: Self.symbologies(formats)) { found in
            switch found {
            case .success(let code): reply.resolve(BarcodeScanResult(code: code))
            case .failure(let error): reply.reject(.internalError, "the scan screen stopped: \(error.localizedDescription)")
            }
        } wanted: { code in
            guard let code = Self.code(code) else { return nil }
            // Asked for UPC-A alone, the scanner looks for every EAN-13.
            return formats.contains(code.format) || code.value.hasPrefix("0") ? code : nil
        }
        reply.onCancel { screen.close() }
        context.present(screen) { reply.reject(.internalError, "iOS did not open the scan screen") }
    }

    private nonisolated static func request(for formats: [BarcodeFormat]) -> VNDetectBarcodesRequest {
        let request = VNDetectBarcodesRequest()
        #if targetEnvironment(simulator)
            // Without a neural engine the newer revisions fail ("Could not create inference context"), and on the CPU
            // they find nothing.
            request.revision = 2
            request.usesCPUOnly = true
        #endif
        request.symbologies = symbologies(formats)
        return request
    }

    private nonisolated static func codes(_ found: [VNBarcodeObservation]) -> [BarcodeCode] {
        var codes: [BarcodeCode] = []
        for code in found {
            guard let next = self.code(code) else { continue }
            #if targetEnvironment(simulator)
                // Revision 2 finds a code of bars once for every line it looks along.
                if codes.contains(next) { continue }
            #endif
            codes.append(next)
        }
        return codes
    }

    private nonisolated static func code(_ found: VNBarcodeObservation) -> BarcodeCode? {
        guard let value = found.payloadStringValue, let format = format(of: found.symbology) else { return nil }
        return BarcodeCode(value: value, format: format)
    }

    private nonisolated static func symbologies(_ formats: [BarcodeFormat]) -> [VNBarcodeSymbology] {
        Array(Set(formats.flatMap(symbologies)))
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
