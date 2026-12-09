#!/usr/bin/env python3
"""LAN server for placeholder_texture.

Put this file in the same folder as index.html and run it on the host's computer:

    python lan_server.py

Everyone on the same network then opens the https:// address it prints.
LAN lobbies live only in this program's memory: nothing goes to Firebase, and
they disappear when you close it. Needs Python 3.8+, nothing to install.
"""
import asyncio
import base64
import hashlib
import json
import os
import random
import socket
import ssl
import struct
import sys
import time

HTTP_PORT = 8080    # for this computer (localhost); other computers get sent on to HTTPS
HTTPS_PORT = 8443   # for everyone else: browsers only allow the microphone on https
HERE = os.path.dirname(os.path.abspath(__file__))
GAME = os.path.join(HERE, "index.html")
CERT = os.path.join(HERE, "lan_cert.pem")
KEY = os.path.join(HERE, "lan_key.pem")
MAX_MESSAGE = 1 << 20      # biggest message a player may send (bytes)
MAX_BACKLOG = 4 << 20      # a player this far behind is dropped


# ---------------------------------------------------------------- the lobby data
# A small in-memory tree that behaves like the parts of Firebase the game uses.
tree = {}
clients = set()


def clean(value):
    """Like Firebase: nulls and empty objects do not exist."""
    if isinstance(value, dict):
        out = {k: clean(v) for k, v in value.items()}
        out = {k: v for k, v in out.items() if v is not None}
        return out or None
    if isinstance(value, list):
        return [clean(v) for v in value] or None
    return value


def split(path):
    return [p for p in str(path).split("/") if p]


def get(parts):
    node = tree
    for part in parts:
        if isinstance(node, list):
            node = dict((str(i), v) for i, v in enumerate(node))
        if not isinstance(node, dict) or part not in node:
            return None
        node = node[part]
    return None if node == {} else node


def put(parts, value):
    global tree
    value = clean(value)
    if not parts:
        tree = value if isinstance(value, dict) else {}
        return
    node, trail = tree, []
    for part in parts[:-1]:
        child = node.get(part)
        if isinstance(child, list):
            child = node[part] = dict((str(i), v) for i, v in enumerate(child))
        if not isinstance(child, dict):
            if value is None:
                return
            child = node[part] = {}
        trail.append((node, part))
        node = child
    if value is None:
        node.pop(parts[-1], None)
        for parent, part in reversed(trail):   # prune branches left empty
            if parent[part]:
                break
            del parent[part]
    else:
        node[parts[-1]] = value


def encode(value):
    return json.dumps(value, separators=(",", ":"), sort_keys=True)


def publish(changed):
    """Tell everyone who is watching something at, above or below `changed`."""
    for client in list(clients):
        for path, (parts, last) in list(client.subs.items()):
            n = min(len(parts), len(changed))
            if parts[:n] != changed[:n]:
                continue
            value = get(parts)
            text = encode(value)
            if text != last:
                client.subs[path] = (parts, text)
                client.send({"t": "v", "p": path, "v": value})


# ---------------------------------------------------------------- one player
def frame(opcode, data=b""):
    n = len(data)
    if n < 126:
        head = struct.pack("!BB", 0x80 | opcode, n)
    elif n < 65536:
        head = struct.pack("!BBH", 0x80 | opcode, 126, n)
    else:
        head = struct.pack("!BBQ", 0x80 | opcode, 127, n)
    return head + data


class Client:
    def __init__(self, writer):
        self.writer = writer
        self.subs = {}               # path -> (parts, last value sent)
        self.on_disconnect = set()   # paths to delete when this player goes

    def raw(self, data):
        if self.writer.is_closing():
            return
        if self.writer.transport.get_write_buffer_size() > MAX_BACKLOG:
            self.writer.transport.abort()
            return
        self.writer.write(data)

    def send(self, message):
        self.raw(frame(1, json.dumps(message, separators=(",", ":")).encode()))

    def handle(self, m):
        kind, path = m["t"], m.get("p", "")
        parts = split(path)
        reply = {"t": "r", "i": m.get("i")}
        if kind == "sub":
            value = get(parts)
            self.subs[path] = (parts, encode(value))
            self.send({"t": "v", "p": path, "v": value})
        elif kind == "unsub":
            self.subs.pop(path, None)
        elif kind == "get":
            reply["v"] = get(parts)
        elif kind == "set":
            put(parts, m.get("v"))
            publish(parts)
        elif kind == "update":
            for key, value in m["v"].items():
                put(parts + split(key), value)
            publish(parts)
        elif kind == "cas":          # transaction: write only if nobody else did first
            current = get(parts)
            if current == clean(m.get("old")):
                put(parts, m.get("v"))
                publish(parts)
                reply["done"] = True
            reply["v"] = get(parts)
        elif kind == "od":
            self.on_disconnect.add(path)
        self.send(reply)             # after publish(), so changes arrive first

    def gone(self):
        clients.discard(self)
        for path in self.on_disconnect:
            put(split(path), None)
            publish(split(path))


async def read_frame(reader):
    b0, b1 = await reader.readexactly(2)
    n = b1 & 0x7F
    if n == 126:
        n = struct.unpack("!H", await reader.readexactly(2))[0]
    elif n == 127:
        n = struct.unpack("!Q", await reader.readexactly(8))[0]
    if n > MAX_MESSAGE or not b1 & 0x80:
        raise ConnectionError("bad frame")
    mask = await reader.readexactly(4)
    data = await reader.readexactly(n)
    data = bytes(b ^ mask[i & 3] for i, b in enumerate(data))
    return bool(b0 & 0x80), b0 & 0x0F, data


async def keep_alive(client):
    while True:
        await asyncio.sleep(5)
        client.raw(frame(9))


async def websocket(reader, writer, headers):
    accept = base64.b64encode(hashlib.sha1(
        (headers.get("sec-websocket-key", "") + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()
    ).digest()).decode()
    writer.write((
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n"
        "Connection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n" % accept
    ).encode())
    client = Client(writer)
    clients.add(client)
    client.send({"t": "hello", "now": int(time.time() * 1000), "urls": addresses()})
    pinger = asyncio.ensure_future(keep_alive(client))
    buffer = b""
    try:
        while True:
            # a computer that vanished (asleep, wifi off) stops answering pings
            fin, opcode, data = await asyncio.wait_for(read_frame(reader), 20)
            if opcode == 8:
                break
            if opcode == 9:
                client.raw(frame(10, data))
                continue
            if opcode == 10:
                continue
            buffer += data
            if len(buffer) > MAX_MESSAGE:
                break
            if fin:
                client.handle(json.loads(buffer.decode()))
                buffer = b""
    finally:
        pinger.cancel()
        client.gone()


# ---------------------------------------------------------------- web server
def respond(writer, status, body=b"", extra=""):
    writer.write((
        "HTTP/1.1 %s\r\nContent-Length: %d\r\nConnection: close\r\nCache-Control: no-store\r\n%s\r\n"
        % (status, len(body), extra)
    ).encode() + body)


async def serve(reader, writer):
    try:
        sock = writer.get_extra_info("socket")
        sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        request = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), 15)
        lines = request.decode("latin-1").split("\r\n")
        path = lines[0].split(" ")[1].split("?")[0]
        headers = {}
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()
        secure = writer.get_extra_info("ssl_object") is not None
        local = writer.get_extra_info("peername")[0] in ("127.0.0.1", "::1")
        if not secure and not local:
            host = headers.get("host", "").rsplit(":", 1)[0] or addresses_raw()[0]
            respond(writer, "302 Found", extra="Location: https://%s:%d/\r\n" % (host, HTTPS_PORT))
        elif path == "/ws" and headers.get("upgrade", "").lower() == "websocket":
            await websocket(reader, writer, headers)
        elif path in ("/", "/index.html"):
            with open(GAME, "rb") as f:
                page = f.read()
            # tells the game it was opened from the LAN server
            page = page.replace(b"<head>", b"<head>\n<script>window.PT_LAN_SERVER=true;</script>", 1)
            respond(writer, "200 OK", page, "Content-Type: text/html; charset=utf-8\r\n")
        else:
            respond(writer, "404 Not Found")
        await writer.drain()
    except (asyncio.TimeoutError, asyncio.IncompleteReadError, asyncio.LimitOverrunError,
            ConnectionError, OSError, ValueError, KeyError, IndexError):
        pass
    finally:
        writer.close()


def addresses_raw():
    found = []
    try:   # the address used to reach the rest of the network (nothing is actually sent)
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        found.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        found += socket.gethostbyname_ex(socket.gethostname())[2]
    except OSError:
        pass
    found = [ip for i, ip in enumerate(found) if ip not in found[:i] and not ip.startswith("127.")]
    return found or ["localhost"]


def addresses():
    return ["https://%s:%d" % (ip, HTTPS_PORT) for ip in addresses_raw()]


# ---------------------------------------------------------------- certificate
# https needs a certificate. This makes a private one for this computer the first
# time you run the server (browsers warn about it once, because nobody signed it).
def make_certificate():
    rng = random.SystemRandom()

    def is_prime(n):
        for p in (2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47):
            if n % p == 0:
                return n == p
        d, r = n - 1, 0
        while d % 2 == 0:
            d, r = d // 2, r + 1
        for _ in range(40):
            x = pow(rng.randrange(2, n - 1), d, n)
            if x in (1, n - 1):
                continue
            for _ in range(r - 1):
                x = x * x % n
                if x == n - 1:
                    break
            else:
                return False
        return True

    def prime():
        while True:
            n = rng.getrandbits(1024) | (3 << 1022) | 1
            if (n - 1) % 65537 and is_prime(n):
                return n

    def der(tag, body):
        n = len(body)
        if n < 128:
            size = bytes([n])
        else:
            raw = n.to_bytes((n.bit_length() + 7) // 8, "big")
            size = bytes([0x80 | len(raw)]) + raw
        return bytes([tag]) + size + body

    def seq(*items):
        return der(0x30, b"".join(items))

    def num(n):
        return der(0x02, n.to_bytes(n.bit_length() // 8 + 1, "big"))

    def oid(hexed):
        return der(0x06, bytes.fromhex(hexed))

    def pem(label, data):
        text = base64.b64encode(data).decode()
        lines = [text[i:i + 64] for i in range(0, len(text), 64)]
        return "-----BEGIN %s-----\n%s\n-----END %s-----\n" % (label, "\n".join(lines), label)

    p, q = prime(), prime()
    n, e = p * q, 65537
    d = pow(e, -1, (p - 1) * (q - 1))
    sha_rsa = seq(oid("2a864886f70d01010b"), der(0x05, b""))
    name = seq(der(0x31, seq(oid("550403"), der(0x0C, b"placeholder_texture LAN"))))
    public = seq(seq(oid("2a864886f70d010101"), der(0x05, b"")),
                 der(0x03, b"\0" + seq(num(n), num(e))))
    san = seq(oid("551d11"), der(0x04, seq(der(0x82, b"localhost"))))
    body = seq(der(0xA0, num(2)), num(rng.getrandbits(63)), sha_rsa, name,
               seq(der(0x17, b"250101000000Z"), der(0x17, b"491231235959Z")),
               name, public, der(0xA3, seq(san)))
    digest = bytes.fromhex("3031300d060960864801650304020105000420") + hashlib.sha256(body).digest()
    padded = b"\x00\x01" + b"\xff" * (256 - len(digest) - 3) + b"\x00" + digest
    signature = pow(int.from_bytes(padded, "big"), d, n).to_bytes(256, "big")
    cert = seq(body, sha_rsa, der(0x03, b"\0" + signature))
    key = seq(num(0), num(n), num(e), num(d), num(p), num(q),
              num(d % (p - 1)), num(d % (q - 1)), num(pow(q, -1, p)))
    with open(CERT, "w") as f:
        f.write(pem("CERTIFICATE", cert))
    with open(KEY, "w") as f:
        f.write(pem("RSA PRIVATE KEY", key))


async def main():
    if not os.path.exists(GAME):
        raise SystemExit("put lan_server.py in the same folder as index.html")
    if not (os.path.exists(CERT) and os.path.exists(KEY)):
        print("first run: making a certificate (a few seconds)...")
        make_certificate()
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(CERT, KEY)
    await asyncio.start_server(serve, "0.0.0.0", HTTP_PORT)
    await asyncio.start_server(serve, "0.0.0.0", HTTPS_PORT, ssl=tls)
    print("\nLAN server is running. Keep this window open while you play.\n")
    print("Everyone on your network (you too) opens:")
    for url in addresses():
        print("    " + url)
    print("\nThe browser warns about the certificate the first time:")
    print("choose Advanced, then continue to the site.")
    print("Press Ctrl+C to stop.\n")
    while True:
        await asyncio.sleep(3600)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
    except (SystemExit, OSError) as error:
        print(error)
        if sys.stdin and sys.stdin.isatty():
            input("press enter to close")   # so a double-clicked window does not just vanish
