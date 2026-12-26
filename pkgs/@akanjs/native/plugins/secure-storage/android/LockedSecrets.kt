package com.akanjs.plugins.securestorage

import android.Manifest
import android.app.Activity
import android.app.KeyguardManager
import android.content.pm.PackageManager
import android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG
import android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import android.util.Base64
import android.util.Log
import com.akanjs.runtime.AkanNativeErrorCode
import com.akanjs.runtime.AkanNativePluginContext
import com.akanjs.runtime.AkanNativeReply
import java.io.File
import java.io.FileNotFoundException
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PublicKey
import java.security.UnrecoverableKeyException
import java.security.spec.MGF1ParameterSpec
import java.security.spec.X509EncodedKeySpec
import java.util.concurrent.Executor
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.OAEPParameterSpec
import javax.crypto.spec.PSource
import javax.crypto.spec.SecretKeySpec
import org.json.JSONException
import org.json.JSONObject

/**
 * Guarded secrets: each value has an AES-256-GCM key of its own, wrapped by an RSA key pair in AndroidKeyStore.
 * - An AES key that needs the person needs them for storing too. Here the public half stores and asks nobody; the
 *   private half opens one value per prompt (BiometricPrompt with a CryptoObject) and refuses without it.
 * - From API 30 on: before it, a key that asks on every use takes a biometric alone, never the screen lock.
 * - The key hangs on the screen lock, not on the enrolled fingers: a finger added later opens it too. With the
 *   screen lock gone the key is dead, and so is what it guarded: dropped, and read as null.
 * - The file lies in noBackupFilesDir, so neither a backup nor a device transfer takes it to a phone without the key.
 * - USE_BIOMETRIC comes with the biometric plugin; an app without it has no guarded secrets.
 * StrongBox is not requested, as for the plain values.
 */
internal class LockedSecrets(private val context: AkanNativePluginContext, private val worker: Executor) {
    private val file = AtomicFile(File(context.app.noBackupFilesDir, "$ALIAS.json"))
    private var prompt: CancellationSignal? = null // main thread only

    val unsupported: Set<String> =
        if (Build.VERSION.SDK_INT >= 30 && context.app.checkSelfPermission(Manifest.permission.USE_BIOMETRIC) == PackageManager.PERMISSION_GRANTED) emptySet()
        else setOf("setLocked", "getLocked")

    val deviceSecure: Boolean get() = context.app.getSystemService(KeyguardManager::class.java)?.isDeviceSecure == true

    /** Worker thread, like [remove]. */
    fun keep(name: String, value: String) {
        val public = if (opener() != null) keyStore().getCertificate(ALIAS).publicKey else generate()
        val data = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        val seal = Cipher.getInstance(AES).apply { init(Cipher.ENCRYPT_MODE, data) }
        seal.updateAAD(aad(name))
        val sealed = seal.iv + seal.doFinal(value.toByteArray(Charsets.UTF_8))
        // The keystore's own public key object carries the private half's limits: this copy is free of them.
        val free = KeyFactory.getInstance(public.algorithm).generatePublic(X509EncodedKeySpec(public.encoded))
        val wrapped = Cipher.getInstance(RSA).apply { init(Cipher.ENCRYPT_MODE, free, OAEP) }.doFinal(data.encoded)
        write(read().put(name, "$FORMAT:${encode(wrapped)}:${encode(sealed)}"))
    }

    /** One value, or with null all of them. */
    fun remove(name: String?) {
        if (name == null) return file.delete()
        val entries = read()
        if (entries.remove(name) != null) write(entries)
    }

    /** Main thread. Reads the activity first: a page without one is refused before anything else. */
    fun open(name: String, reason: String, reply: AkanNativeReply<SecureStorageGetLockedResult>) {
        val activity = context.activity
        if (prompt != null) return reply.reject(AkanNativeErrorCode.CANCELLED, "another prompt is open")
        val signal = CancellationSignal()
        prompt = signal
        reply.onCancel {
            end(signal)
            signal.cancel()
        }
        attempt(signal, reply) {
            val cipher = if (read().has(name)) opener() else null
            activity.mainExecutor.execute {
                if (cipher != null && !signal.isCanceled) return@execute ask(activity, name, reason, cipher, signal, reply)
                end(signal)
                reply.resolve(SecureStorageGetLockedResult(value = null))
            }
        }
    }

    fun close() {
        prompt?.cancel()
        prompt = null
    }

    private fun ask(activity: Activity, name: String, reason: String, cipher: Cipher, signal: CancellationSignal, reply: AkanNativeReply<SecureStorageGetLockedResult>) {
        val builder = BiometricPrompt.Builder(activity).setTitle(reason)
        Api30.allow(builder)
        try {
            builder.build().authenticate(BiometricPrompt.CryptoObject(cipher), signal, activity.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    end(signal)
                    if (!signal.isCanceled) attempt(signal, reply) { reply.resolve(SecureStorageGetLockedResult(value = decrypt(name, cipher))) }
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    end(signal)
                    reply.reject(errorFor(errorCode), errString.toString())
                }
            })
        } catch (e: RuntimeException) {
            end(signal)
            reply.reject(AkanNativeErrorCode.INTERNAL, "secure-storage: $e")
        }
    }

    private fun end(signal: CancellationSignal) {
        if (prompt === signal) prompt = null
    }

    private fun attempt(signal: CancellationSignal, reply: AkanNativeReply<*>, block: () -> Unit) = worker.execute {
        try {
            block()
        } catch (e: Exception) { // GeneralSecurityException, ProviderException, IOException
            Log.e("AkanNative", "secure-storage: a guarded secret could not be opened", e)
            context.app.mainExecutor.execute { end(signal) }
            reply.reject(AkanNativeErrorCode.INTERNAL, "secure-storage: $e")
        }
    }

    /** The private key's next use, which waits for the person. null without a living key: what it guarded is dropped. */
    private fun opener(): Cipher? {
        val store = keyStore()
        val key = try {
            store.getKey(ALIAS, null)
        } catch (e: UnrecoverableKeyException) {
            if (e.cause != null) throw e // The keystore names a cause for anything but a dead key.
            null
        }
        if (key != null) {
            try {
                return Cipher.getInstance(RSA).apply { init(Cipher.DECRYPT_MODE, key, OAEP) }
            } catch (e: KeyPermanentlyInvalidatedException) {
                Log.w("AkanNative", "secure-storage: the screen lock was removed, dropping the guarded secrets")
            }
        }
        if (store.containsAlias(ALIAS)) store.deleteEntry(ALIAS)
        file.delete()
        return null
    }

    private fun generate(): PublicKey {
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_DECRYPT)
            .setKeySize(2048)
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_RSA_OAEP)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(false)
        Api30.askEveryTime(spec)
        val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, KEYSTORE)
        generator.initialize(spec.build())
        return generator.generateKeyPair().public
    }

    private fun decrypt(name: String, opener: Cipher): String? {
        val parts = read().optString(name).split(":")
        if (parts.size != 3 || parts[0] != FORMAT) return null
        val data = SecretKeySpec(opener.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), "AES")
        val sealed = Base64.decode(parts[2], Base64.NO_WRAP)
        return try {
            val cipher = Cipher.getInstance(AES)
            cipher.init(Cipher.DECRYPT_MODE, data, GCMParameterSpec(TAG_BITS, sealed, 0, IV_BYTES))
            cipher.updateAAD(aad(name))
            String(cipher.doFinal(sealed, IV_BYTES, sealed.size - IV_BYTES), Charsets.UTF_8)
        } catch (e: AEADBadTagException) {
            remove(name)
            null
        }
    }

    private fun read(): JSONObject = try {
        JSONObject(String(file.readFully(), Charsets.UTF_8))
    } catch (e: FileNotFoundException) {
        JSONObject()
    } catch (e: JSONException) {
        JSONObject()
    }

    private fun write(entries: JSONObject) {
        val out = file.startWrite()
        try {
            out.write(entries.toString().toByteArray(Charsets.UTF_8))
            file.finishWrite(out)
        } catch (e: Exception) {
            file.failWrite(out)
            throw e
        }
    }

    private fun errorFor(code: Int): String = when (code) {
        BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED, BiometricPrompt.BIOMETRIC_ERROR_CANCELED, BiometricPrompt.BIOMETRIC_ERROR_TIMEOUT ->
            AkanNativeErrorCode.CANCELLED
        BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT, BiometricPrompt.BIOMETRIC_ERROR_LOCKOUT_PERMANENT, BiometricPrompt.BIOMETRIC_ERROR_NO_BIOMETRICS,
        BiometricPrompt.BIOMETRIC_ERROR_NO_DEVICE_CREDENTIAL ->
            AkanNativeErrorCode.PERMISSION_DENIED
        else -> AkanNativeErrorCode.INTERNAL
    }

    private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    private fun encode(bytes: ByteArray): String = Base64.encodeToString(bytes, Base64.NO_WRAP)

    private fun aad(name: String): ByteArray = "$ALIAS\u0000$name".toByteArray(Charsets.UTF_8)

    private object Api30 {
        fun askEveryTime(spec: KeyGenParameterSpec.Builder) {
            spec.setUserAuthenticationParameters(0, KeyProperties.AUTH_BIOMETRIC_STRONG or KeyProperties.AUTH_DEVICE_CREDENTIAL)
        }

        fun allow(builder: BiometricPrompt.Builder) {
            builder.setAllowedAuthenticators(BIOMETRIC_STRONG or DEVICE_CREDENTIAL)
        }
    }

    private companion object {
        const val KEYSTORE = "AndroidKeyStore"
        const val ALIAS = "akan-native.secure-storage.locked"
        const val AES = "AES/GCM/NoPadding"
        const val RSA = "RSA/ECB/OAEPWithSHA-256AndMGF1Padding"
        const val FORMAT = "1"
        const val IV_BYTES = 12
        const val TAG_BITS = 128

        /** MGF1 with SHA-1 is the one mask every AndroidKeyStore takes; a key can name others from API 34 on. */
        val OAEP = OAEPParameterSpec("SHA-256", "MGF1", MGF1ParameterSpec.SHA1, PSource.PSpecified.DEFAULT)
    }
}
