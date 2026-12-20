package net.personascan.guard

import android.net.VpnService
import android.util.Base64
import org.json.JSONObject
import java.io.DataInputStream
import java.net.InetSocketAddress
import java.nio.ByteBuffer
import java.security.SecureRandom
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import kotlin.concurrent.thread

class GuardRelayClient(
  private val vpn: VpnService,
  private val deviceId: String,
  private val token: String,
) {
  @Volatile private var socket: SSLSocket? = null
  @Volatile private var input: DataInputStream? = null
  @Volatile
  var connected: Boolean = false
    private set
  private val writeLock = Any()
  private val flows = ConcurrentHashMap<Int, Flow>()
  private val random = SecureRandom()

  fun start(): Boolean {
    if (deviceId.isBlank() || token.isBlank()) return false
    return try {
      val raw = java.net.Socket()
      vpn.protect(raw)
      raw.connect(InetSocketAddress(HOST, 443), 8000)
      val ssl = (SSLSocketFactory.getDefault() as SSLSocketFactory).createSocket(raw, HOST, 443, true) as SSLSocket
      ssl.startHandshake()
      val keyBytes = ByteArray(16).also { random.nextBytes(it) }
      val key = Base64.encodeToString(keyBytes, Base64.NO_WRAP)
      val req =
        "GET /api/persona-guard/vpn/socket?deviceId=${deviceId}&token=${token} HTTP/1.1\r\n" +
          "Host: $HOST\r\n" +
          "Upgrade: websocket\r\n" +
          "Connection: Upgrade\r\n" +
          "Sec-WebSocket-Key: $key\r\n" +
          "Sec-WebSocket-Version: 13\r\n\r\n"
      ssl.outputStream.write(req.toByteArray())
      ssl.outputStream.flush()
      val handshake = readHttpHeaders(ssl)
      if (!handshake.contains("101")) {
        ssl.close()
        return false
      }
      socket = ssl
      input = DataInputStream(ssl.inputStream)
      connected = true
      thread(name = "guard-relay-read", isDaemon = true) { readLoop() }
      true
    } catch (_: Exception) {
      close()
      false
    }
  }

  fun open(id: Int, host: String, port: Int): Flow? {
    if (!connected) return null
    val flow = Flow(id)
    flows[id] = flow
    sendText(JSONObject().put("t", "open").put("id", id.toString()).put("host", host).put("port", port).toString())
    return if (flow.opened.await(8, TimeUnit.SECONDS) && flow.ok) flow else {
      flows.remove(id)
      null
    }
  }

  fun closeFlow(id: Int) {
    flows.remove(id)
    try {
      sendText(JSONObject().put("t", "close").put("id", id.toString()).toString())
    } catch (_: Exception) {
    }
  }

  fun close() {
    connected = false
    flows.values.forEach { it.finish() }
    flows.clear()
    try {
      socket?.close()
    } catch (_: Exception) {
    }
    socket = null
    input = null
  }

  private fun readLoop() {
    val stream = input ?: return
    try {
      while (connected) {
        val b1 = stream.readUnsignedByte()
        val b2 = stream.readUnsignedByte()
        val opcode = b1 and 0x0f
        var len = b2 and 0x7f
        if (len == 126) len = stream.readUnsignedShort()
        if (len == 127) {
          val high = stream.readInt()
          len = stream.readInt()
          if (high != 0) break
        }
        val payload = ByteArray(len)
        stream.readFully(payload)
        when (opcode) {
          1 -> handleText(String(payload))
          2 -> handleBinary(payload)
          8 -> break
          9 -> sendFrame(0x8a, payload)
        }
      }
    } catch (_: Exception) {
    } finally {
      close()
    }
  }

  private fun handleText(text: String) {
    val row = JSONObject(text)
    val id = row.optString("id").toIntOrNull() ?: return
    val flow = flows[id] ?: return
    when (row.optString("t")) {
      "ok" -> {
        flow.ok = true
        flow.opened.countDown()
      }
      "err" -> {
        flow.ok = false
        flow.opened.countDown()
        flow.finish()
      }
      "close" -> flow.finish()
    }
  }

  private fun handleBinary(payload: ByteArray) {
    if (payload.size < 5) return
    val id = ByteBuffer.wrap(payload, 0, 4).int
    flows[id]?.push(payload.copyOfRange(4, payload.size))
  }

  fun sendBinary(id: Int, payload: ByteArray) {
    val frame = ByteArray(4 + payload.size)
    ByteBuffer.wrap(frame).putInt(id)
    System.arraycopy(payload, 0, frame, 4, payload.size)
    sendFrame(0x82, frame)
  }

  private fun sendText(text: String) = sendFrame(0x81, text.toByteArray())

  private fun sendFrame(opcode: Int, payload: ByteArray) {
    val ssl = socket ?: return
    val mask = ByteArray(4).also { random.nextBytes(it) }
    val header = ArrayList<Byte>()
    header.add(opcode.toByte())
    when {
      payload.size < 126 -> header.add((0x80 or payload.size).toByte())
      else -> {
        header.add((0x80 or 126).toByte())
        header.add((payload.size shr 8).toByte())
        header.add((payload.size and 0xff).toByte())
      }
    }
    val masked = ByteArray(payload.size) { i -> (payload[i].toInt() xor mask[i % 4].toInt()).toByte() }
    synchronized(writeLock) {
      ssl.outputStream.write(header.toByteArray())
      ssl.outputStream.write(mask)
      ssl.outputStream.write(masked)
      ssl.outputStream.flush()
    }
  }

  private fun readHttpHeaders(ssl: SSLSocket): String {
    val out = StringBuilder()
    val input = ssl.inputStream
    while (true) {
      val b = input.read()
      if (b < 0) break
      out.append(b.toChar())
      if (out.endsWith("\r\n\r\n")) break
    }
    return out.toString()
  }

  class Flow(val id: Int) {
    val opened = CountDownLatch(1)
    @Volatile var ok = false
    private val lock = Object()
    private val queue = ArrayDeque<ByteArray>()
    @Volatile private var closed = false

    fun push(chunk: ByteArray) {
      synchronized(lock) {
        queue.addLast(chunk)
        lock.notifyAll()
      }
    }

    fun read(timeoutMs: Long = 20000): ByteArray? {
      synchronized(lock) {
        val started = System.currentTimeMillis()
        while (queue.isEmpty() && !closed) {
          val left = timeoutMs - (System.currentTimeMillis() - started)
          if (left <= 0) return ByteArray(0)
          lock.wait(left)
        }
        if (queue.isNotEmpty()) return queue.removeFirst()
        return null
      }
    }

    fun finish() {
      closed = true
      opened.countDown()
      synchronized(lock) { lock.notifyAll() }
    }
  }

  companion object {
    const val HOST = "secure.personascan.net"
  }
}
