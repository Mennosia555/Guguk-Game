package com.guguk.game

import android.util.Base64
import java.io.BufferedInputStream
import java.io.EOFException
import java.io.InputStream
import java.io.OutputStream
import java.net.*
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

/** Tiny WebSocket relay (no libraries). One host + one guest per room code. Same protocol as server.js. */
class LanServer {
    companion object {
        const val PORT = 47800
        const val DISCOVERY_PORT = 47801
        private const val GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
        private const val PEER_ON = "{\"t\":\"_peer\",\"on\":1}"
        private const val PEER_OFF = "{\"t\":\"_peer\",\"on\":0}"
    }

    @Volatile private var code = ""
    @Volatile private var roomName = "Player"
    @Volatile private var running = false
    private var tcp: ServerSocket? = null
    private var udp: DatagramSocket? = null
    private val lock = Any()
    private var host: Conn? = null
    private var guest: Conn? = null

    private class Conn(val sock: Socket) {
        private val out: OutputStream = sock.getOutputStream()
        fun sendFrame(op: Int, p: ByteArray) = synchronized(out) {
            try {
                val n = p.size
                out.write(0x80 or op)
                when {
                    n < 126 -> out.write(n)
                    n < 65536 -> { out.write(126); out.write(n shr 8); out.write(n and 255) }
                    else -> { out.write(127); for (i in 7 downTo 0) out.write(((n.toLong() shr (8 * i)) and 255).toInt()) }
                }
                out.write(p); out.flush()
            } catch (e: Exception) { close() }
        }
        fun text(s: String) = sendFrame(1, s.toByteArray(Charsets.UTF_8))
        fun close() { try { sock.close() } catch (_: Exception) {} }
    }

    @Synchronized
    fun start(roomCode: String, name: String = "Player"): Boolean {
        stop()
        code = roomCode
        roomName = name.ifBlank { "Player" }
        try {
            tcp = ServerSocket().apply { reuseAddress = true; bind(InetSocketAddress(PORT)) }
        } catch (e: Exception) { stop(); return false }
        running = true
        Thread { acceptLoop() }.apply { isDaemon = true }.start()
        // UDP discovery is optional: if it cannot start, the room still works (guests can type the host IP).
        try {
            udp = DatagramSocket(null).apply { reuseAddress = true; broadcast = true; bind(InetSocketAddress(DISCOVERY_PORT)) }
            Thread { discoveryLoop() }.apply { isDaemon = true }.start()
        } catch (e: Exception) { try { udp?.close() } catch (_: Exception) {}; udp = null }
        return true
    }

    @Synchronized
    fun stop() {
        running = false
        try { tcp?.close() } catch (_: Exception) {}
        try { udp?.close() } catch (_: Exception) {}
        synchronized(lock) { host?.close(); guest?.close(); host = null; guest = null }
        tcp = null; udp = null
    }

    private fun discoveryLoop() {
        val s = udp ?: return
        while (running && !s.isClosed) {
            try {
                val pkt = DatagramPacket(ByteArray(128), 128)
                s.receive(pkt)
                val q = String(pkt.data, 0, pkt.length)
                // "GUGUK?*" = list every room, "GUGUK?GUGUK-1234" = look for one room
                if (q == "GUGUK?*" || q == "GUGUK?$code") {
                    val full = if (synchronized(lock) { guest != null }) 1 else 0
                    val r = "GUGUK!$code:$PORT:${URLEncoder.encode(roomName, "UTF-8")}:$full".toByteArray()
                    s.send(DatagramPacket(r, r.size, pkt.address, pkt.port))
                }
            } catch (e: Exception) { if (!running || s.isClosed) return }
        }
    }

    private fun acceptLoop() {
        val t = tcp ?: return
        while (running && !t.isClosed) {
            try { val s = t.accept(); Thread { handle(s) }.apply { isDaemon = true }.start() }
            catch (e: Exception) { if (!running || t.isClosed) return }
        }
    }

    private fun readHeaders(ins: InputStream): List<String>? {
        val sb = StringBuilder()
        while (true) {
            val b = ins.read(); if (b < 0) return null
            sb.append(b.toChar())
            if (sb.endsWith("\r\n\r\n")) break
            if (sb.length > 8192) return null
        }
        return sb.toString().split("\r\n")
    }

    private fun readFully(i: InputStream, b: ByteArray) {
        var o = 0
        while (o < b.size) { val n = i.read(b, o, b.size - o); if (n < 0) throw EOFException(); o += n }
    }

    private fun handle(s: Socket) {
        var conn: Conn? = null
        try {
            s.tcpNoDelay = true
            val ins = BufferedInputStream(s.getInputStream())
            val h = readHeaders(ins) ?: return
            val path = h[0].split(" ").getOrNull(1) ?: return
            val hdr = HashMap<String, String>()
            for (l in h.drop(1)) { val i = l.indexOf(':'); if (i > 0) hdr[l.substring(0, i).trim().lowercase()] = l.substring(i + 1).trim() }
            val key = hdr["sec-websocket-key"]
            if (key == null) { s.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\nGuguk LAN host".toByteArray()); return }
            val q = HashMap<String, String>()
            path.substringAfter('?', "").split('&').forEach { val kv = it.split('='); if (kv.size == 2) q[kv[0]] = kv[1] }
            val accept = Base64.encodeToString(MessageDigest.getInstance("SHA-1").digest((key + GUID).toByteArray()), Base64.NO_WRAP)
            s.getOutputStream().write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: $accept\r\n\r\n".toByteArray())
            val me0 = Conn(s)
            conn = me0
            val role = q["role"]; val c = q["code"]
            var err: String? = null
            synchronized(lock) {
                if (role == "host") {
                    if (!s.inetAddress.isLoopbackAddress || c != code || host != null) {
                        err = "Host rejected"
                    } else {
                        host = me0
                        // The room is discoverable as soon as the TCP server starts. A guest
                        // can therefore arrive just before this host WebSocket is registered.
                        // Complete the pairing now instead of leaving the guest rejected/stuck.
                        if (guest != null) {
                            host!!.text(PEER_ON)
                            guest!!.text(PEER_ON)
                        }
                    }
                } else if (role == "guest") {
                    if (c != code) err = "Room not found"
                    else if (guest != null) err = "Room is full"
                    else {
                        guest = me0
                        // If the host WebSocket is still connecting, hold the guest until it
                        // registers. The host branch above will notify both peers.
                        host?.let { it.text(PEER_ON); me0.text(PEER_ON) }
                    }
                } else err = "Bad request"
            }
            if (err != null) { me0.text("{\"t\":\"_err\",\"m\":\"$err\"}"); me0.close(); conn = null; return }
            loop@ while (true) {
                val b0 = ins.read(); if (b0 < 0) break
                val b1 = ins.read(); if (b1 < 0) break
                val op = b0 and 15
                var len = (b1 and 127).toLong()
                if (len == 126L) len = ((ins.read() shl 8) or ins.read()).toLong()
                else if (len == 127L) { var v = 0L; repeat(8) { v = (v shl 8) or ins.read().toLong() }; len = v }
                val mask = ByteArray(4)
                val masked = (b1 and 128) != 0
                if (masked) readFully(ins, mask)
                if (len > 1_000_000) break
                val p = ByteArray(len.toInt()); readFully(ins, p)
                if (masked) for (i in p.indices) p[i] = (p[i].toInt() xor mask[i and 3].toInt()).toByte()
                when (op) {
                    8 -> break@loop
                    9 -> me0.sendFrame(10, p)
                    1 -> { val other = synchronized(lock) { if (me0 === host) guest else host }; other?.text(String(p, Charsets.UTF_8)) }
                }
            }
        } catch (_: Exception) {
        } finally {
            val me = conn
            if (me != null) {
                synchronized(lock) {
                    if (me === host) { host = null; guest?.let { it.text(PEER_OFF); it.close() }; guest = null }
                    else if (me === guest) { guest = null; host?.text(PEER_OFF) }
                }
                me.close()
            } else try { s.close() } catch (_: Exception) {}
        }
    }
}

object LanUtil {
    fun localIp(): String? {
        var wifi: String? = null
        var ethernet: String? = null
        var fallback: String? = null
        try {
            for (ni in NetworkInterface.getNetworkInterfaces()) {
                if (!ni.isUp || ni.isLoopback) continue
                val n = ni.name.lowercase()
                // Avoid VPN/tunnel interfaces: their address is not reachable by another
                // device on the same Wi-Fi network.
                if (n.startsWith("tun") || n.startsWith("tap") || n.startsWith("ppp") ||
                    n.startsWith("dummy") || n.startsWith("lo")) continue
                for (a in ni.inetAddresses) {
                    if (a is Inet4Address && a.isSiteLocalAddress) {
                        val ip = a.hostAddress ?: continue
                        if (n.startsWith("wlan") || n.startsWith("wifi") || n.startsWith("ap")) {
                            wifi = ip
                            break
                        }
                        if (n.startsWith("eth") && ethernet == null) ethernet = ip
                        if (fallback == null) fallback = ip
                    }
                }
                if (wifi != null) break
            }
        } catch (_: Exception) {}
        return wifi ?: ethernet ?: fallback
    }

    private fun broadcasts(): List<InetAddress> {
        val l = ArrayList<InetAddress>()
        try {
            for (ni in NetworkInterface.getNetworkInterfaces()) {
                if (!ni.isUp || ni.isLoopback) continue
                for (ia in ni.interfaceAddresses) ia.broadcast?.let { l.add(it) }
            }
            l.add(InetAddress.getByName("255.255.255.255"))
        } catch (_: Exception) {}
        return l
    }

    private fun parseReply(p: DatagramPacket): Triple<String, Int, JSONObject>? {
        return try {
            val r = String(p.data, 0, p.length)
            if (!r.startsWith("GUGUK!")) return null
            val f = r.substring(6).split(':')
            if (f.size < 2) return null
            val o = JSONObject()
            o.put("code", f[0]); o.put("ip", p.address.hostAddress); o.put("port", f[1].toInt())
            o.put("name", if (f.size > 2) URLDecoder.decode(f[2], "UTF-8") else "Player")
            o.put("full", if (f.size > 3 && f[3] == "1") 1 else 0)
            Triple(f[0], f[1].toInt(), o)
        } catch (_: Exception) { null }
    }

    /** Broadcasts "GUGUK?code" and waits for the host's reply. Returns ip to port or null. */
    fun discover(code: String, timeoutMs: Int = 5000): Pair<String, Int>? {
        try {
            DatagramSocket().use { s ->
                s.broadcast = true; s.soTimeout = 600
                val msg = "GUGUK?$code".toByteArray()
                val end = System.currentTimeMillis() + timeoutMs
                while (System.currentTimeMillis() < end) {
                    for (t in broadcasts()) try { s.send(DatagramPacket(msg, msg.size, t, LanServer.DISCOVERY_PORT)) } catch (_: Exception) {}
                    try {
                        val p = DatagramPacket(ByteArray(128), 128); s.receive(p)
                        val r = parseReply(p)
                        if (r != null && r.first == code) return Pair(p.address.hostAddress ?: continue, r.second)
                    } catch (_: SocketTimeoutException) {}
                }
            }
        } catch (_: Exception) {}
        return null
    }

    /** Broadcasts "GUGUK?*" and collects every room that answers. Returns a JSON array string. */
    fun discoverAll(timeoutMs: Int = 1600): String {
        val found = LinkedHashMap<String, JSONObject>()
        try {
            DatagramSocket().use { s ->
                s.broadcast = true; s.soTimeout = 350
                val msg = "GUGUK?*".toByteArray()
                val end = System.currentTimeMillis() + timeoutMs
                var lastSend = 0L
                while (System.currentTimeMillis() < end) {
                    if (System.currentTimeMillis() - lastSend > 500) {
                        lastSend = System.currentTimeMillis()
                        for (t in broadcasts()) try { s.send(DatagramPacket(msg, msg.size, t, LanServer.DISCOVERY_PORT)) } catch (_: Exception) {}
                    }
                    try {
                        val p = DatagramPacket(ByteArray(256), 256); s.receive(p)
                        val r = parseReply(p) ?: continue
                        found[p.address.hostAddress + ":" + r.second] = r.third
                    } catch (_: SocketTimeoutException) {}
                }
            }
        } catch (_: Exception) {}
        val arr = JSONArray(); found.values.forEach { arr.put(it) }
        return arr.toString()
    }
}
