import Contacts
import ContactsUI
import UIKit

/// The two screens of ContactsUI that need no contacts permission.
/// - CNContactPickerViewController runs outside the app and hands over the chosen contacts only.
/// - Its delegate decides the mode: the picker is a multi-selection one as soon as the delegate has the method that
///   takes a list, so each mode has a delegate class of its own.
/// Arguments arrive decoded and checked by the generated ContactPickerPluginSpec (PL-10).
final class ContactPickerPlugin: NSObject, ContactPickerPluginSpec {
    static let id = "contact-picker"
    private let context: AkanNativePluginContext
    /// The delegate of the screen that is open; UIKit holds delegates weakly.
    private var open: NSObject?

    init(context: AkanNativePluginContext) {
        self.context = context
    }

    func pickContacts(_ args: ContactPickerPickContactsOptions, _ reply: AkanNativeReply<ContactPickerPickContactsResult>) {
        guard open == nil else { return reply.reject(.cancelled, "a contacts screen is already open") }
        let fields = args.fields
        guard !fields.isEmpty else { return reply.reject(.invalidArgs, "fields must name at least one of name, phones, emails") }
        let finish: @MainActor ([CNContact]) -> Void = { [weak self] picked in
            self?.open = nil
            reply.resolve(ContactPickerPickContactsResult(contacts: picked.map { Self.contact($0, fields) }))
        }
        let picker = CNContactPickerViewController()
        let details = [(ContactPickerContactField.phones, CNContactPhoneNumbersKey), (.emails, CNContactEmailAddressesKey)]
            .filter { fields.contains($0.0) }.map(\.1)
        if !details.isEmpty {
            picker.displayedPropertyKeys = details
            picker.predicateForEnablingContact = NSPredicate(format: details.map { "\($0).@count > 0" }.joined(separator: " OR "))
        }
        let delegate: Pick & CNContactPickerDelegate = args.multiple ?? false ? PickMany(finish) : PickOne(finish)
        picker.delegate = delegate
        show(picker, delegate, reply, patience: 10)
    }

    func addContact(_ args: ContactPickerNewContact, _ reply: AkanNativeReply<ContactPickerAddContactResult>) {
        guard open == nil else { return reply.reject(.cancelled, "a contacts screen is already open") }
        let name = args.name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return reply.reject(.invalidArgs, "name must be a non-empty string") }
        let contact = CNMutableContact()
        let parts = PersonNameComponentsFormatter().personNameComponents(from: name)
        contact.givenName = parts?.givenName ?? (parts?.familyName == nil ? name : "")
        contact.middleName = parts?.middleName ?? ""
        contact.familyName = parts?.familyName ?? ""
        contact.namePrefix = parts?.namePrefix ?? ""
        contact.nameSuffix = parts?.nameSuffix ?? ""
        contact.phoneNumbers = (args.phones ?? []).map { CNLabeledValue(label: nil, value: CNPhoneNumber(stringValue: $0)) }
        contact.emailAddresses = (args.emails ?? []).map { CNLabeledValue(label: nil, value: $0 as NSString) }
        let delegate = AddForm { [weak self] saved in
            self?.open = nil
            reply.resolve(ContactPickerAddContactResult(result: saved ? .saved : .cancelled))
        }
        let form = CNContactViewController(forNewContact: contact)
        form.delegate = delegate
        let sheet = UINavigationController(rootViewController: form)
        sheet.presentationController?.delegate = delegate
        show(sheet, delegate, reply)
    }

    private func show<T>(_ controller: UIViewController, _ delegate: NSObject, _ reply: AkanNativeReply<T>, patience: TimeInterval = 0) {
        open = delegate
        context.present(controller, patience: patience) { [weak self] in
            guard let self, self.open === delegate else { return }
            self.open = nil
            reply.reject(.internalError, "nothing to present the contacts screen from")
        }
    }

    private static func contact(_ contact: CNContact, _ fields: [ContactPickerContactField]) -> ContactPickerPickedContact {
        let name = fields.contains(.name) ? CNContactFormatter.string(from: contact, style: .fullName) : nil
        return ContactPickerPickedContact(
            name: name?.isEmpty == false ? name : nil,
            phones: fields.contains(.phones) ? contact.phoneNumbers.map { ContactPickerPickedPhone(number: $0.value.stringValue, label: label($0)) } : [],
            emails: fields.contains(.emails) ? contact.emailAddresses.map { ContactPickerPickedEmail(address: $0.value as String, label: label($0)) } : []
        )
    }

    private static func label<T: NSCopying & NSSecureCoding>(_ value: CNLabeledValue<T>) -> String? {
        value.label.map { CNLabeledValue<T>.localizedString(forLabel: $0) }
    }

    @MainActor
    private class Pick: NSObject {
        fileprivate let finish: @MainActor ([CNContact]) -> Void

        init(_ finish: @escaping @MainActor ([CNContact]) -> Void) {
            self.finish = finish
        }
    }

    private final class PickOne: Pick, @preconcurrency CNContactPickerDelegate {
        func contactPicker(_ picker: CNContactPickerViewController, didSelect contact: CNContact) {
            finish([contact])
        }

        func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
            finish([])
        }
    }

    private final class PickMany: Pick, @preconcurrency CNContactPickerDelegate {
        func contactPicker(_ picker: CNContactPickerViewController, didSelect contacts: [CNContact]) {
            finish(contacts)
        }

        func contactPickerDidCancel(_ picker: CNContactPickerViewController) {
            finish([])
        }
    }

    @MainActor
    private final class AddForm: NSObject, @preconcurrency CNContactViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
        private let finish: @MainActor (Bool) -> Void

        init(_ finish: @escaping @MainActor (Bool) -> Void) {
            self.finish = finish
        }

        func contactViewController(_ form: CNContactViewController, didCompleteWith contact: CNContact?) {
            form.dismiss(animated: true)
            finish(contact != nil)
        }

        func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
            finish(false)
        }
    }
}
