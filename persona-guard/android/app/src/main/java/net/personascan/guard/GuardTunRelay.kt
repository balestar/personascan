package net.personascan.guard

import android.net.VpnService
import android.os.ParcelFileDescriptor
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.util.concurrent.ConcurrentHashMap
import kotlin.concurrent.thread

class GuardTunRelay(
  private val vpn: VpnService,
  private val tun: ParcelFileDescriptor,
  private val remote: GuardRelayClient? = null,
) {
  private val nextFlow = java.util.concurrent.atomic.AtomicInteger(1)
  @Volatile private var running = false
  private val input = FileInputStream(tun.fileDescriptor)
  private val output = FileOutputStream(tun.fileDescriptor)
  private val writeLock = Any()
  private val udp = ConcurrentHashMap<String, UdpSession>()
  private val tcp = ConcurrentHashMap<String, TcpSession>()

  fun start() {
    if (running) return
    running = true
    thread(name = "guard-tun-read", isDaemon = true) { readLoop() }
  }

  fun stop() {
    running = false
    udp.values.forEach { it.close() }
    tcp.values.forEach { it.close() }
    udp.clear()
    tcp.clear()
    try {
      input.close()
    } catch (_: Exception) {
    }
    try {
      output.close()
    } catch (_: Exception) {
    }
  }

  private fun readLoop() {
    val buf = ByteArray(32767)
    while (running) {
      val n =
        try {
          input.read(buf)
        } catch (_: Exception) {
          break
        }
      if (n <= 0) continue
      if ((buf[0].toInt() ushr 4) != 4) continue
      val ihl = (buf[0].toInt() and 0x0f) * 4
      if (n < ihl + 8) continue
      when (buf[9].toInt() and 0xff) {
        17 -> handleUdp(buf, n, ihl)
        6 -> handleTcp(buf, n, ihl)
      }
    }
  }

  private fun handleUdp(packet: ByteArray, length: Int, ihl: Int) {
    val srcPort = u16(packet, ihl)
    val dstPort = u16(packet, ihl + 2)
    val payloadOff = ihl + 8
    val payloadLen = (length - payloadOff).coerceAtLeast(0)
    val key = "${ip(packet, 12)}:$srcPort-${ip(packet, 16)}:$dstPort"
    val session =
      udp.getOrPut(key) {
        UdpSession(
          clientIp = packet.copyOfRange(12, 16),
          clientPort = srcPort,
          remoteIp = packet.copyOfRange(16, 20),
          remotePort = dstPort,
        ).also { it.open() }
      }
    if (payloadLen > 0) session.send(packet.copyOfRange(payloadOff, payloadOff + payloadLen))
  }

  private fun handleTcp(packet: ByteArray, length: Int, ihl: Int) {
    val srcPort = u16(packet, ihl)
    val dstPort = u16(packet, ihl + 2)
    val seq = u32(packet, ihl + 4)
    val flags = packet[ihl + 13].toInt() and 0xff
    val dataOff = ihl + ((packet[ihl + 12].toInt() ushr 4) and 0x0f) * 4
    val payloadLen = (length - dataOff).coerceAtLeast(0)
    val key = "${ip(packet, 12)}:$srcPort-${ip(packet, 16)}:$dstPort"
    val syn = flags and 0x02 != 0
    val ack = flags and 0x10 != 0
    val fin = flags and 0x01 != 0
    val rst = flags and 0x04 != 0
    if (rst) {
      tcp.remove(key)?.close()
      return
    }
    if (syn && !ack) {
      tcp.remove(key)?.close()
      val session =
        TcpSession(
          clientIp = packet.copyOfRange(12, 16),
          clientPort = srcPort,
          remoteIp = packet.copyOfRange(16, 20),
          remotePort = dstPort,
          clientNext = seq + 1,
        )
      tcp[key] = session
      session.connect()
      return
    }
    val session = tcp[key] ?: return
    if (payloadLen > 0) {
      session.writeRemote(packet.copyOfRange(dataOff, dataOff + payloadLen), seq)
    } else if (ack) {
      session.clientNext = maxOf(session.clientNext, seq)
    }
    if (fin) {
      session.clientNext = seq + payloadLen + 1
      session.sendFin()
      tcp.remove(key)
      session.close()
    }
  }

  private inner class UdpSession(
    val clientIp: ByteArray,
    val clientPort: Int,
    val remoteIp: ByteArray,
    val remotePort: Int,
  ) {
    private var socket: DatagramSocket? = null

    fun open() {
      thread(name = "guard-udp-$clientPort", isDaemon = true) {
        try {
          val sock = DatagramSocket()
          vpn.protect(sock)
          sock.soTimeout = 15000
          socket = sock
          val buf = ByteArray(32767)
          while (running) {
            val incoming = DatagramPacket(buf, buf.size)
            try {
              sock.receive(incoming)
            } catch (_: Exception) {
              break
            }
            writeTun(
              ipv4Packet(
                protocol = 17,
                src = remoteIp,
                dst = clientIp,
                payload = udpPayload(remotePort, clientPort, incoming.data.copyOf(incoming.length)),
              ),
            )
          }
        } catch (_: Exception) {
        } finally {
          close()
        }
      }
    }

    fun send(payload: ByteArray) {
      try {
        socket?.send(DatagramPacket(payload, payload.size, InetAddress.getByAddress(remoteIp), remotePort))
      } catch (_: Exception) {
      }
    }

    fun close() {
      try {
        socket?.close()
      } catch (_: Exception) {
      }
    }
  }

  private inner class TcpSession(
    val clientIp: ByteArray,
    val clientPort: Int,
    val remoteIp: ByteArray,
    val remotePort: Int,
    var clientNext: Long,
  ) {
    private var socket: Socket? = null
    private var relayFlow: GuardRelayClient.Flow? = null
    private var relayId = 0
    @Volatile private var serverSeq = (System.nanoTime() and 0x7fffffff)
    @Volatile private var closed = false

    fun connect() {
      thread(name = "guard-tcp-$clientPort", isDaemon = true) {
        try {
          val host = InetAddress.getByAddress(remoteIp).hostAddress ?: return@thread
          val relay = remote
          if (relay?.connected == true) {
            relayId = nextFlow.getAndIncrement()
            relayFlow = relay.open(relayId, host, remotePort)
          }
          if (relayFlow == null) {
            val sock = Socket()
            vpn.protect(sock)
            sock.connect(InetSocketAddress(InetAddress.getByAddress(remoteIp), remotePort), 8000)
            socket = sock
          }
          sendTcp(flags = 0x12, payload = ByteArray(0), seq = serverSeq, ack = clientNext)
          serverSeq += 1
          if (relayFlow != null) {
            while (running && !closed) {
              val chunk = relayFlow?.read() ?: break
              if (chunk.isEmpty()) continue
              sendTcp(flags = 0x18, payload = chunk, seq = serverSeq, ack = clientNext)
              serverSeq += chunk.size
            }
          } else {
            val buf = ByteArray(16 * 1024)
            val inputStream = socket?.getInputStream() ?: return@thread
            while (running && !closed) {
              val n = inputStream.read(buf)
              if (n < 0) break
              if (n == 0) continue
              sendTcp(flags = 0x18, payload = buf.copyOf(n), seq = serverSeq, ack = clientNext)
              serverSeq += n
            }
          }
          sendFin()
        } catch (_: Exception) {
          sendTcp(flags = 0x14, payload = ByteArray(0), seq = serverSeq, ack = clientNext)
        } finally {
          close()
        }
      }
    }

    fun writeRemote(payload: ByteArray, seq: Long) {
      try {
        if (relayFlow != null) remote?.sendBinary(relayId, payload)
        else {
          socket?.getOutputStream()?.write(payload)
          socket?.getOutputStream()?.flush()
        }
        clientNext = seq + payload.size
        sendTcp(flags = 0x10, payload = ByteArray(0), seq = serverSeq, ack = clientNext)
      } catch (_: Exception) {
      }
    }

    fun sendFin() {
      if (closed) return
      sendTcp(flags = 0x11, payload = ByteArray(0), seq = serverSeq, ack = clientNext)
      serverSeq += 1
    }

    fun close() {
      closed = true
      try {
        socket?.close()
      } catch (_: Exception) {
      }
      if (relayId != 0) remote?.closeFlow(relayId)
      relayFlow?.finish()
    }

    private fun sendTcp(flags: Int, payload: ByteArray, seq: Long, ack: Long) {
      writeTun(
        ipv4Packet(
          protocol = 6,
          src = remoteIp,
          dst = clientIp,
          payload = tcpPayload(remotePort, clientPort, seq, ack, flags, payload),
        ),
      )
    }
  }

  private fun writeTun(packet: ByteArray) {
    if (!running) return
    synchronized(writeLock) {
      try {
        output.write(packet)
      } catch (_: Exception) {
      }
    }
  }

  private fun udpPayload(srcPort: Int, dstPort: Int, data: ByteArray): ByteArray {
    val out = ByteArray(8 + data.size)
    put16(out, 0, srcPort)
    put16(out, 2, dstPort)
    put16(out, 4, out.size)
    System.arraycopy(data, 0, out, 8, data.size)
    return out
  }

  private fun tcpPayload(
    srcPort: Int,
    dstPort: Int,
    seq: Long,
    ack: Long,
    flags: Int,
    data: ByteArray,
  ): ByteArray {
    val out = ByteArray(20 + data.size)
    put16(out, 0, srcPort)
    put16(out, 2, dstPort)
    put32(out, 4, seq)
    put32(out, 8, ack)
    out[12] = (5 shl 4).toByte()
    out[13] = flags.toByte()
    put16(out, 14, 65535)
    System.arraycopy(data, 0, out, 20, data.size)
    return out
  }

  private fun ipv4Packet(protocol: Int, src: ByteArray, dst: ByteArray, payload: ByteArray): ByteArray {
    val packet = ByteArray(20 + payload.size)
    packet[0] = 0x45
    put16(packet, 2, packet.size)
    packet[8] = 64
    packet[9] = protocol.toByte()
    System.arraycopy(src, 0, packet, 12, 4)
    System.arraycopy(dst, 0, packet, 16, 4)
    System.arraycopy(payload, 0, packet, 20, payload.size)
    put16(packet, 10, checksum(packet, 0, 20))
    val pseudo =
      checksum(
        payload,
        0,
        payload.size,
        seed = pseudoSeed(src, dst, protocol, payload.size),
      )
    if (protocol == 6) put16(packet, 20 + 16, pseudo)
    if (protocol == 17) put16(packet, 20 + 6, if (pseudo == 0) 0xffff else pseudo)
    return packet
  }

  private fun pseudoSeed(src: ByteArray, dst: ByteArray, protocol: Int, length: Int): Long {
    var sum = 0L
    sum += u16(src, 0) + u16(src, 2)
    sum += u16(dst, 0) + u16(dst, 2)
    sum += protocol
    sum += length
    return sum
  }

  companion object {
    private fun ip(packet: ByteArray, offset: Int) =
      "${packet[offset].toInt() and 0xff}.${packet[offset + 1].toInt() and 0xff}.${packet[offset + 2].toInt() and 0xff}.${packet[offset + 3].toInt() and 0xff}"

    private fun u16(data: ByteArray, offset: Int) =
      ((data[offset].toInt() and 0xff) shl 8) or (data[offset + 1].toInt() and 0xff)

    private fun u32(data: ByteArray, offset: Int) =
      ((data[offset].toLong() and 0xff) shl 24) or
        ((data[offset + 1].toLong() and 0xff) shl 16) or
        ((data[offset + 2].toLong() and 0xff) shl 8) or
        (data[offset + 3].toLong() and 0xff)

    private fun put16(data: ByteArray, offset: Int, value: Int) {
      data[offset] = (value ushr 8).toByte()
      data[offset + 1] = value.toByte()
    }

    private fun put32(data: ByteArray, offset: Int, value: Long) {
      data[offset] = (value ushr 24).toByte()
      data[offset + 1] = (value ushr 16).toByte()
      data[offset + 2] = (value ushr 8).toByte()
      data[offset + 3] = value.toByte()
    }

    private fun checksum(data: ByteArray, offset: Int, length: Int, seed: Long = 0): Int {
      var sum = seed
      var i = offset
      val end = offset + length
      while (i + 1 < end) {
        sum += u16(data, i)
        i += 2
      }
      if (i < end) sum += (data[i].toInt() and 0xff) shl 8
      while (sum ushr 16 != 0L) sum = (sum and 0xffff) + (sum ushr 16)
      return sum.inv().toInt() and 0xffff
    }
  }
}
