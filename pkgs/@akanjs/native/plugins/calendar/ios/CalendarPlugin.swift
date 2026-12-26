import EventKit
import EventKitUI
import UIKit

/// EKEventEditViewController draws outside the app since iOS 17, so it needs no calendar access and no usage text.
/// Arguments arrive decoded and checked by the generated CalendarPluginSpec (PL-10).
final class CalendarPlugin: CalendarPluginSpec {
    static let id = "calendar"
    private let context: AkanNativePluginContext
    /// The delegate of the sheet that is open; UIKit holds delegates weakly.
    private var open: Sheet?

    init(context: AkanNativePluginContext) {
        self.context = context
    }

    func addEvent(_ args: CalendarNewEvent, _ reply: AkanNativeReply<CalendarAddEventResult>) {
        guard open == nil else { return reply.reject(.cancelled, "a calendar sheet is already open") }
        let title = args.title.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !title.isEmpty else { return reply.reject(.invalidArgs, "title must be a non-empty string") }
        guard args.end >= args.start else { return reply.reject(.invalidArgs, "end must not be before start") }
        let store = EKEventStore()
        let event = EKEvent(eventStore: store)
        event.title = title
        event.startDate = Date(timeIntervalSince1970: args.start / 1000)
        event.endDate = Date(timeIntervalSince1970: args.end / 1000)
        event.isAllDay = args.allDay ?? false
        event.location = args.location
        event.notes = args.notes
        if let minutes = args.alertMinutes {
            guard minutes >= 0 else { return reply.reject(.invalidArgs, "alertMinutes must be a whole number of minutes, 0 or more") }
            event.addAlarm(EKAlarm(relativeOffset: -minutes * 60))
        }
        let delegate = Sheet { [weak self] saved in
            self?.open = nil
            reply.resolve(CalendarAddEventResult(result: saved ? .saved : .cancelled))
        }
        let sheet = EKEventEditViewController()
        sheet.eventStore = store
        sheet.event = event
        sheet.editViewDelegate = delegate
        sheet.presentationController?.delegate = delegate
        open = delegate
        context.present(sheet) { [weak self] in
            self?.open = nil
            reply.reject(.internalError, "nothing to present the calendar sheet from")
        }
    }

    @MainActor
    private final class Sheet: NSObject, @preconcurrency EKEventEditViewDelegate, UIAdaptivePresentationControllerDelegate {
        private let finish: @MainActor (Bool) -> Void

        init(_ finish: @escaping @MainActor (Bool) -> Void) {
            self.finish = finish
        }

        func eventEditViewController(_ controller: EKEventEditViewController, didCompleteWith action: EKEventEditViewAction) {
            controller.dismiss(animated: true)
            finish(action == .saved)
        }

        func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
            finish(false)
        }
    }
}
