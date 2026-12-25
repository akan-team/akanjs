package com.akanjs.plugins.contactpicker

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ContentValues
import android.content.Intent
import android.content.res.Resources
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.provider.ContactsContract.CommonDataKinds.Email
import android.provider.ContactsContract.CommonDataKinds.Phone
import android.provider.ContactsContract.CommonDataKinds.StructuredName
import android.provider.ContactsContract.Contacts
import android.provider.ContactsContract.Data
import android.provider.ContactsContract.Intents.Insert
import android.provider.ContactsContract.RawContacts
import android.util.Log
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply

/**
 * The contacts app's own screens, which need no permission: what the user picks comes with read access to that alone.
 * - Android 17: ACTION_PICK_CONTACTS, whose session URI holds the rows of the requested kinds for every chosen person.
 * - Android 10 to 16: ACTION_PICK of a phone number or an email address. A picked contact would give access to its
 *   name but not to its numbers, so the list shows the numbers (or addresses) themselves and one row comes back.
 * - addContact: ACTION_INSERT. Android documents no result for it, so anything but RESULT_OK is "unknown".
 * Arguments arrive decoded and checked by the generated ContactPickerPluginSpec (PL-10).
 */
class ContactPickerPlugin(private val context: AkanNativePluginContext) : ContactPickerPluginSpec {
    private var busy = false

    override fun pickContacts(args: ContactPickerPickContactsOptions, reply: AkanNativeReply<ContactPickerPickContactsResult>) {
        val fields = args.fields
        if (fields.isEmpty()) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "fields must name at least one of name, phones, emails")
        val intent = if (Build.VERSION.SDK_INT >= 37) sessionPicker(fields, args.multiple ?: false) else rowPicker(fields)
        open("pickContacts", intent, reply) { code, data ->
            val uri = data?.data
            if (code != Activity.RESULT_OK || uri == null) return@open reply.resolve(ContactPickerPickContactsResult(contacts = emptyList()))
            Thread {
                try {
                    reply.resolve(ContactPickerPickContactsResult(contacts = read(uri, fields)))
                } catch (e: Exception) {
                    reply.reject(AkanNativeErrorCode.INTERNAL, "could not read the picked contacts: ${e.message}")
                }
            }.start()
        }
    }

    override fun addContact(args: ContactPickerNewContact, reply: AkanNativeReply<ContactPickerAddContactResult>) {
        val name = args.name.trim()
        if (name.isEmpty()) return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "name must be a non-empty string")
        val rows = args.phones.orEmpty().map { row(Phone.CONTENT_ITEM_TYPE, it) } + args.emails.orEmpty().map { row(Email.CONTENT_ITEM_TYPE, it) }
        val intent = Intent(Insert.ACTION).setType(RawContacts.CONTENT_TYPE)
            .putExtra(Insert.NAME, name)
            .putParcelableArrayListExtra(Insert.DATA, ArrayList(rows))
            .putExtra("finishActivityOnSaveCompleted", true)
        open("addContact", intent, reply) { code, _ ->
            val result = if (code == Activity.RESULT_OK) ContactPickerAddOutcome.SAVED else ContactPickerAddOutcome.UNKNOWN
            reply.resolve(ContactPickerAddContactResult(result = result))
        }
    }

    private fun <T> open(key: String, intent: Intent, reply: AkanNativeReply<T>, then: (Int, Intent?) -> Unit) {
        if (busy) return reply.reject(AkanNativeErrorCode.CANCELLED, "a contacts screen is already open")
        busy = true
        try {
            context.startActivityForResult(key, intent) { code, data ->
                busy = false
                then(code, data)
            }
        } catch (e: ActivityNotFoundException) {
            busy = false
            reply.reject(AkanNativeErrorCode.UNSUPPORTED, "no contacts app on this device")
        }
    }

    /** ContactsPickerSessionContract (API 37), by its values: the app compiles against API 36. */
    private fun sessionPicker(fields: List<ContactPickerContactField>, multiple: Boolean): Intent {
        val kinds = fields.distinct().mapNotNull { KINDS[it] }.ifEmpty { listOf(StructuredName.CONTENT_ITEM_TYPE) }
        return Intent("android.provider.action.PICK_CONTACTS")
            .putStringArrayListExtra("android.provider.extra.PICK_CONTACTS_REQUESTED_DATA_FIELDS", ArrayList(kinds))
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
            // Android 17.0 answers an app that targets 36 or less with "No apps can perform this action" without it.
            .putExtra("android.intent.extra.USE_SYSTEM_CONTACTS_PICKER", true)
    }

    private fun rowPicker(fields: List<ContactPickerContactField>): Intent = Intent(Intent.ACTION_PICK).setType(
        when (fields.firstOrNull { it != ContactPickerContactField.NAME }) {
            ContactPickerContactField.PHONES -> Phone.CONTENT_TYPE
            ContactPickerContactField.EMAILS -> Email.CONTENT_TYPE
            else -> Contacts.CONTENT_TYPE
        },
    )

    /** The rows of a session, one row of the Data table, or a contact, which has a name and nothing else to read. */
    private fun read(uri: Uri, fields: List<ContactPickerContactField>): List<ContactPickerPickedContact> {
        val people = linkedMapOf<String, ContactPickerPickedContact>()
        context.activity.contentResolver.query(uri, null, null, null, null)?.use { rows ->
            while (rows.moveToNext()) {
                val key = rows.text(Contacts.LOOKUP_KEY) ?: rows.position.toString()
                val name = if (ContactPickerContactField.NAME in fields) rows.text(Contacts.DISPLAY_NAME_PRIMARY) else null
                val person = people[key] ?: ContactPickerPickedContact(name = name, phones = emptyList(), emails = emptyList())
                val value = rows.text(Data.DATA1)
                val kind = rows.text(Data.MIMETYPE)
                people[key] = when {
                    value == null -> person
                    kind == Phone.CONTENT_ITEM_TYPE -> person.copy(phones = person.phones + ContactPickerPickedPhone(value, label(rows, Phone::getTypeLabel)))
                    kind == Email.CONTENT_ITEM_TYPE -> person.copy(emails = person.emails + ContactPickerPickedEmail(value, label(rows, Email::getTypeLabel)))
                    else -> person
                }
            }
        }
        return people.values.toList()
    }

    private fun label(row: Cursor, name: (Resources, Int, CharSequence?) -> CharSequence): String? {
        val custom = row.text(Data.DATA3)
        val type = row.text(Data.DATA2)?.toIntOrNull() ?: return custom
        return name(context.activity.resources, type, custom).toString().ifEmpty { null }
    }

    private fun Cursor.text(column: String): String? =
        getColumnIndex(column).takeIf { it >= 0 && !isNull(it) }?.let(::getString)?.ifEmpty { null }

    private fun row(kind: String, value: String) = ContentValues().apply {
        put(Data.MIMETYPE, kind)
        put(Data.DATA1, value)
    }

    override fun onRestoredActivityResult(key: String, resultCode: Int, data: Intent?) {
        // The process died while the contacts app was open; the page that asked is gone (plugins.md C6).
        Log.i("AkanNative", "contact-picker result after process restart dropped ($key, result=$resultCode)")
    }

    private companion object {
        val KINDS = mapOf(
            ContactPickerContactField.PHONES to Phone.CONTENT_ITEM_TYPE,
            ContactPickerContactField.EMAILS to Email.CONTENT_ITEM_TYPE,
        )
    }
}
