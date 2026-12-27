package com.akanjs.plugins.bluetooth

import android.bluetooth.BluetoothDevice as Device
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic as Characteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.os.Build
import android.os.Handler
import android.util.Base64
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativeReply
import com.akanjs.runtime.AkanNativeVoidReply
import java.util.UUID

/** Whether the bluetooth-background plugin hears it too: the device has one switch for all connections of the phone. */
internal var isKept: (id: String, key: String) -> Boolean = { _, _ -> false }

/** One device on BluetoothGatt, driven by its link. Main thread only, the callbacks of the system included. */
internal class BluetoothSession(
    private val context: Context,
    private val device: Device,
    private val main: Handler,
    private val bond: Boolean,
    reconnect: Boolean,
    private val onConnection: (BluetoothConnectionEvent) -> Unit,
    private val onValues: (BluetoothValuesEvent) -> Unit,
    private val onEnd: () -> Unit,
) : BluetoothLinkDriver {
    private enum class Kind { MTU, SERVICES, NOTIFY, READ, WRITE }

    /** Whether the system took a request; NOTHING: there was nothing to ask the device for. */
    private enum class Asked { YES, NO, NOTHING }

    /** BluetoothGatt takes one request at a time and drops a second one, so each waits for the answer before it. */
    private class Step(val kind: Kind, val ask: (BluetoothGatt) -> Asked, val done: (status: Int, value: ByteArray) -> Unit)

    override val link = BluetoothLink(this, reconnect)
    private var gatt: BluetoothGatt? = null
    private var mtu = SMALLEST_MTU
    private var pairing = false
    private var services = emptyList<BluetoothService>()
    private val characteristics = HashMap<String, Characteristic>()
    private val replies = ArrayList<AkanNativeReply<BluetoothConnectResult>>()
    private val steps = ArrayDeque<Step>()
    private var running: Step? = null
    private val again = Runnable { link.waited() }
    private val late = Runnable(::timeIsUp)

    init {
        main.postDelayed(late, FIRST_CONNECTION_MS)
    }

    /** The person may still be typing the number the device shows. */
    private fun timeIsUp() {
        if (pairing) main.postDelayed(late, FIRST_CONNECTION_MS) else link.late()
    }

    // ------------------------------------------------------------ calls of the page

    /** Answers now, or once what is under way has connected the device. */
    fun connect(reply: AkanNativeReply<BluetoothConnectResult>) {
        if (link.connected) reply.resolve(result()) else replies.add(reply)
    }

    fun read(args: BluetoothCharacteristicAddress, reply: AkanNativeReply<BluetoothReadResult>) {
        val of = find(args.service, args.characteristic, reply) ?: return
        step(Kind.READ, { asked(it.readCharacteristic(of)) }) { status, value ->
            if (status == BluetoothGatt.GATT_SUCCESS) reply.resolve(BluetoothReadResult(value = base64(value))) else reply.reject(failure(status))
        }
    }

    fun write(args: BluetoothWriteArgs, reply: AkanNativeVoidReply) {
        val of = find(args.service, args.characteristic, reply) ?: return
        val bytes = try {
            Base64.decode(args.value, Base64.DEFAULT)
        } catch (_: IllegalArgumentException) {
            return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "value is not valid base64")
        }
        val confirmed = args.response ?: of.has(Characteristic.PROPERTY_WRITE)
        if (!of.has(if (confirmed) Characteristic.PROPERTY_WRITE else Characteristic.PROPERTY_WRITE_NO_RESPONSE)) {
            return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "${args.characteristic} takes no write with${if (confirmed) "" else "out"} a response")
        }
        val type = if (confirmed) Characteristic.WRITE_TYPE_DEFAULT else Characteristic.WRITE_TYPE_NO_RESPONSE
        val size = if (confirmed) BluetoothPieces.LONGEST else minOf(mtu - HEADER, BluetoothPieces.LONGEST)
        send(of, bytes, type, ArrayDeque(BluetoothPieces.cut(bytes.size, size)), reply, first = false)
    }

    /** Also without a response Android answers each piece, once it has room for the next. */
    private fun send(of: Characteristic, bytes: ByteArray, type: Int, cuts: ArrayDeque<Pair<Int, Int>>, reply: AkanNativeVoidReply, first: Boolean) {
        val (start, end) = cuts.removeFirst()
        step(Kind.WRITE, { put(it, of, bytes.copyOfRange(start, end), type) }, first) { status, _ ->
            when {
                status != BluetoothGatt.GATT_SUCCESS -> reply.reject(failure(status))
                cuts.isEmpty() || reply.isCancelled -> reply.resolve()
                else -> send(of, bytes, type, cuts, reply, first = true)
            }
        }
    }

    fun subscribe(args: BluetoothCharacteristicAddress, reply: AkanNativeVoidReply) {
        val of = find(args.service, args.characteristic, reply) ?: return
        if (!of.has(Characteristic.PROPERTY_NOTIFY or Characteristic.PROPERTY_INDICATE)) {
            return reply.reject(AkanNativeErrorCode.INVALID_ARGS, "${args.characteristic} sends no values by itself")
        }
        toggle(of, true) { status ->
            if (status != BluetoothGatt.GATT_SUCCESS) return@toggle reply.reject(failure(status))
            link.subscribed(key(args.service, args.characteristic))
            reply.resolve()
        }
    }

    fun unsubscribe(args: BluetoothCharacteristicAddress, reply: AkanNativeVoidReply) {
        val key = key(args.service, args.characteristic)
        link.unsubscribed(key)
        val of = characteristics[key]
        if (!link.connected || of == null) return reply.resolve()
        toggle(of, false) { reply.resolve() }
    }

    private fun result() = BluetoothConnectResult(name = device.name, services = services)

    private fun find(service: String, characteristic: String, reply: AkanNativeReply<*>): Characteristic? {
        if (!link.connected) {
            reply.reject(AkanNativeErrorCode.NOT_FOUND, "the device is not connected now", retryable = true)
            return null
        }
        val of = characteristics[key(service, characteristic)]
        if (of == null) reply.reject(AkanNativeErrorCode.NOT_FOUND, "the device has no $characteristic in $service")
        return of
    }

    private fun toggle(of: Characteristic, on: Boolean, done: (status: Int) -> Unit) {
        val value = when {
            !on -> BluetoothGattDescriptor.DISABLE_NOTIFICATION_VALUE
            of.has(Characteristic.PROPERTY_NOTIFY) -> BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            else -> BluetoothGattDescriptor.ENABLE_INDICATION_VALUE
        }
        step(Kind.NOTIFY, { gatt ->
            val switch = of.getDescriptor(SWITCH)
            when {
                !gatt.setCharacteristicNotification(of, on) -> Asked.NO
                switch == null || !on && isKept(device.address, key("${of.service.uuid}", "${of.uuid}")) -> Asked.NOTHING
                else -> put(gatt, switch, value)
            }
        }) { status, _ -> done(status) }
    }

    // ------------------------------------------------------------ one request at a time

    private fun step(kind: Kind, ask: (BluetoothGatt) -> Asked, first: Boolean = false, done: (status: Int, value: ByteArray) -> Unit) {
        val step = Step(kind, ask, done)
        if (first) steps.addFirst(step) else steps.addLast(step)
        next()
    }

    private fun next() {
        if (running != null) return
        val step = steps.removeFirstOrNull() ?: return
        running = step
        when (gatt?.let(step.ask) ?: Asked.NO) {
            Asked.YES -> return
            Asked.NO -> finish(step.kind, REFUSED)
            Asked.NOTHING -> finish(step.kind, BluetoothGatt.GATT_SUCCESS)
        }
    }

    private fun finish(kind: Kind, status: Int, value: ByteArray = NOTHING) {
        val step = running?.takeIf { it.kind == kind } ?: return
        running = null
        step.done(status, value)
        next()
    }

    /** What the device was asked and does not answer any more. */
    private fun drop() {
        val left = listOfNotNull(running) + steps
        running = null
        steps.clear()
        for (step in left) step.done(LOST, NOTHING)
    }

    private fun release() {
        gatt?.disconnect()
        gatt?.close()
        gatt = null
        mtu = SMALLEST_MTU
        pairing = false
    }

    // ------------------------------------------------------------ BluetoothLinkDriver

    override fun open(again: Boolean) {
        release()
        // autoConnect waits for the device as long as it takes, but is slow to find one that is near.
        gatt = device.connectGatt(context, again, callback, Device.TRANSPORT_LE, Device.PHY_LE_1M_MASK, main)
        if (gatt == null) link.lost(failure(REFUSED))
    }

    override fun prepare() {
        if (!bond || device.bondState == Device.BOND_BONDED) return search()
        pairing = true
        if (device.bondState != Device.BOND_BONDING && !device.createBond()) bondChanged(Device.BOND_NONE)
    }

    fun bondChanged(state: Int) {
        if (!pairing || state == Device.BOND_BONDING) return
        pairing = false
        if (state == Device.BOND_BONDED) search()
        else link.refused(BluetoothFailure(BluetoothFailure.Code.PERMISSION_DENIED, "the device was not paired"))
    }

    private fun search() {
        if (mtu == SMALLEST_MTU) step(Kind.MTU, { asked(it.requestMtu(LARGEST_MTU)) }) { _, _ -> }
        step(Kind.SERVICES, { asked(it.discoverServices()) }) { status, _ ->
            when (status) {
                LOST -> {}
                BluetoothGatt.GATT_SUCCESS -> found()
                else -> link.lost(failure(status))
            }
        }
    }

    private fun found() {
        characteristics.clear()
        services = gatt?.services.orEmpty().map { service ->
            for (of in service.characteristics) characteristics.putIfAbsent(key("${service.uuid}", "${of.uuid}"), of)
            BluetoothService(uuid = "${service.uuid}", characteristics = service.characteristics.map { of ->
                BluetoothCharacteristic(uuid = "${of.uuid}", properties = NAMES.filter { of.has(it.key) }.values.toList())
            })
        }
        link.prepared()
    }

    override fun notify(key: String) {
        val of = characteristics[key] ?: return link.notified()
        toggle(of, true) { status ->
            when (status) {
                LOST -> {}
                BluetoothGatt.GATT_SUCCESS -> link.notified()
                else -> link.lost(failure(status))
            }
        }
    }

    override fun waitFor(ms: Long) {
        main.postDelayed(again, ms)
    }

    override fun shut() {
        main.removeCallbacks(again)
        main.removeCallbacks(late)
        release()
        drop()
    }

    override fun answer(failure: BluetoothFailure?) {
        main.removeCallbacks(late)
        settle(failure)
        if (failure != null) onEnd()
    }

    override fun tell(state: BluetoothLinkState) {
        if (state != BluetoothLinkState.RECONNECTING) settle(if (state == BluetoothLinkState.CONNECTED) null else failure(LOST))
        if (state == BluetoothLinkState.DISCONNECTED) onEnd()
        val named = BluetoothConnectionEventState.entries.first { it.json == state.json }
        onConnection(BluetoothConnectionEvent(id = device.address, state = named, services = services))
    }

    private fun settle(failure: BluetoothFailure?) {
        val waiting = replies.toList()
        replies.clear()
        for (reply in waiting) if (failure == null) reply.resolve(result()) else reply.reject(failure)
    }

    // ------------------------------------------------------------ the system's news

    private val callback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(of: BluetoothGatt, status: Int, newState: Int) {
            if (of !== gatt) return
            if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) return link.opened()
            if (newState != BluetoothProfile.STATE_DISCONNECTED && status == BluetoothGatt.GATT_SUCCESS) return
            release()
            drop()
            link.lost(BluetoothFailure(BluetoothFailure.Code.NOT_FOUND, "the connection was lost (status $status)"))
        }

        override fun onMtuChanged(of: BluetoothGatt, size: Int, status: Int) {
            if (of !== gatt) return
            if (status == BluetoothGatt.GATT_SUCCESS) mtu = size
            finish(Kind.MTU, status)
        }

        override fun onServicesDiscovered(of: BluetoothGatt, status: Int) {
            if (of === gatt) finish(Kind.SERVICES, status)
        }

        override fun onServiceChanged(of: BluetoothGatt) {
            if (of !== gatt || !link.hasServices) return
            drop()
            link.changed()
        }

        override fun onDescriptorWrite(of: BluetoothGatt, descriptor: BluetoothGattDescriptor, status: Int) {
            if (of === gatt) finish(Kind.NOTIFY, status)
        }

        override fun onCharacteristicWrite(of: BluetoothGatt, characteristic: Characteristic, status: Int) {
            if (of === gatt) finish(Kind.WRITE, status)
        }

        override fun onCharacteristicRead(of: BluetoothGatt, characteristic: Characteristic, value: ByteArray, status: Int) {
            if (of === gatt) finish(Kind.READ, status, value)
        }

        override fun onCharacteristicChanged(of: BluetoothGatt, characteristic: Characteristic, value: ByteArray) {
            if (of === gatt) told(characteristic, value)
        }

        @Deprecated("what Android 12 and older call in place of the one with the value")
        @Suppress("DEPRECATION")
        override fun onCharacteristicRead(of: BluetoothGatt, characteristic: Characteristic, status: Int) {
            if (of === gatt) finish(Kind.READ, status, characteristic.value ?: NOTHING)
        }

        @Deprecated("what Android 12 and older call in place of the one with the value")
        @Suppress("DEPRECATION")
        override fun onCharacteristicChanged(of: BluetoothGatt, characteristic: Characteristic) {
            if (of === gatt) told(characteristic, characteristic.value ?: NOTHING)
        }
    }

    private fun told(of: Characteristic, value: ByteArray) = onValues(
        BluetoothValuesEvent(values = listOf(
            BluetoothValuesEventValuesItem(id = device.address, service = "${of.service.uuid}", characteristic = "${of.uuid}", value = base64(value)),
        )),
    )

    private fun put(gatt: BluetoothGatt, of: Characteristic, bytes: ByteArray, type: Int): Asked {
        if (Build.VERSION.SDK_INT >= 33) return asked(Api33.put(gatt, of, bytes, type))
        of.writeType = type
        @Suppress("DEPRECATION")
        of.value = bytes
        @Suppress("DEPRECATION")
        return asked(gatt.writeCharacteristic(of))
    }

    private fun put(gatt: BluetoothGatt, of: BluetoothGattDescriptor, bytes: ByteArray): Asked {
        if (Build.VERSION.SDK_INT >= 33) return asked(Api33.put(gatt, of, bytes))
        @Suppress("DEPRECATION")
        of.value = bytes
        @Suppress("DEPRECATION")
        return asked(gatt.writeDescriptor(of))
    }

    private object Api33 {
        fun put(gatt: BluetoothGatt, of: Characteristic, bytes: ByteArray, type: Int) = gatt.writeCharacteristic(of, bytes, type) == 0
        fun put(gatt: BluetoothGatt, of: BluetoothGattDescriptor, bytes: ByteArray) = gatt.writeDescriptor(of, bytes) == 0
    }

    private companion object {
        const val FIRST_CONNECTION_MS = 30_000L
        /** Every device takes 23 bytes at once; 517 holds the longest value. The header of a write is 3 of them. */
        const val SMALLEST_MTU = 23
        const val LARGEST_MTU = 517
        const val HEADER = 3
        /** Beside the GATT statuses, which are 0 and up. */
        const val LOST = -1
        const val REFUSED = -2
        /** BluetoothGatt.GATT_INSUFFICIENT_AUTHORIZATION, which has its name from API 33 on, and GATT_AUTH_FAIL of the stack. */
        const val UNAUTHORIZED = 8
        const val PAIRING_FAILED = 137
        /** Client Characteristic Configuration: where a device is told to send its values. */
        val SWITCH: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        val NOTHING = ByteArray(0)
        val NAMES = linkedMapOf(
            Characteristic.PROPERTY_READ to BluetoothCharacteristicProperty.READ,
            Characteristic.PROPERTY_WRITE to BluetoothCharacteristicProperty.WRITE,
            Characteristic.PROPERTY_WRITE_NO_RESPONSE to BluetoothCharacteristicProperty.WRITE_WITHOUT_RESPONSE,
            Characteristic.PROPERTY_NOTIFY to BluetoothCharacteristicProperty.NOTIFY,
            Characteristic.PROPERTY_INDICATE to BluetoothCharacteristicProperty.INDICATE,
        )

        fun asked(taken: Boolean) = if (taken) Asked.YES else Asked.NO

        fun key(service: String, characteristic: String) = "$service $characteristic"

        fun base64(value: ByteArray): String = Base64.encodeToString(value, Base64.NO_WRAP)

        fun Characteristic.has(any: Int) = properties and any != 0

        fun failure(status: Int) = when (status) {
            LOST -> BluetoothFailure(BluetoothFailure.Code.NOT_FOUND, "the connection was lost")
            REFUSED -> BluetoothFailure(BluetoothFailure.Code.FAILED, "Android did not take the request")
            BluetoothGatt.GATT_INSUFFICIENT_AUTHENTICATION, BluetoothGatt.GATT_INSUFFICIENT_ENCRYPTION, UNAUTHORIZED, PAIRING_FAILED ->
                BluetoothFailure(BluetoothFailure.Code.PERMISSION_DENIED, "the device wants to be paired first (status $status)")
            else -> BluetoothFailure(BluetoothFailure.Code.FAILED, "the device answered with status $status")
        }
    }
}

internal fun AkanNativeReply<*>.reject(failure: BluetoothFailure) =
    reject(failure.code.json, failure.message, retryable = failure.code == BluetoothFailure.Code.NOT_FOUND)
