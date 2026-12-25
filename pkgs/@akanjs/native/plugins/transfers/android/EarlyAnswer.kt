package com.akanjs.plugins.transfers

import android.net.Network
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import javax.net.SocketFactory
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLSocket

/**
 * A server that wants no upload (401, 413) answers after the headers and closes. HttpURLConnection reads nothing before
 * the last byte is written, so to it that is a broken connection. The same headers without a body bring the answer.
 */
internal class EarlyAnswer(private val target: URL, private val network: Network?) {
    /** The status of a refusal; null when the server waits for the body, or cannot be reached: then it was the network. */
    fun refusal(method: String, headers: List<Pair<String, String>>, length: Long): Int? = try {
        connected { socket ->
            val host = if (target.port < 0 || target.port == target.defaultPort) target.host else "${target.host}:${target.port}"
            val own = listOf("Host" to host, "Content-Length" to "$length", "Connection" to "close", "User-Agent" to System.getProperty("http.agent").orEmpty())
            val given = headers.mapTo(HashSet()) { it.first.lowercase() }
            val lines = headers + own.filter { it.first.lowercase() !in given }
            val request = "$method ${target.file.ifEmpty { "/" }} HTTP/1.1\r\n" + lines.joinToString("") { (name, value) -> "$name: $value\r\n" } + "\r\n"
            socket.getOutputStream().apply { write(request.toByteArray()) }.flush()
            val status = socket.getInputStream().bufferedReader().readLine()?.split(' ')?.getOrNull(1)?.toIntOrNull()
            status?.takeIf { it in 400..499 && it !in AGAIN }
        }
    } catch (e: IOException) {
        null
    }

    private fun <T> connected(work: (Socket) -> T): T = (network?.socketFactory ?: SocketFactory.getDefault()).createSocket().use { plain ->
        val port = if (target.port < 0) target.defaultPort else target.port
        plain.soTimeout = PATIENCE
        plain.connect(InetSocketAddress(network?.getByName(target.host) ?: InetAddress.getByName(target.host), port), PATIENCE)
        if (target.protocol != "https") return work(plain)
        val secure = HttpsURLConnection.getDefaultSSLSocketFactory().createSocket(plain, target.host, port, true) as SSLSocket
        secure.sslParameters = secure.sslParameters.apply { endpointIdentificationAlgorithm = "HTTPS" } // a bare socket checks no name
        secure.use(work)
    }

    companion object {
        /** Refusals that hold for the moment only. */
        val AGAIN = setOf(408, 425, 429)
        private const val PATIENCE = 5_000
    }
}
