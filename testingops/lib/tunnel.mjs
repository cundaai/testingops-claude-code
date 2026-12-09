// [sahip 08.12, FEAT-0524, DEC-0117] `testingops tunnel`: IDE'den Local koşumun istemci tarafı.
//
// Koşumun bulut tarayıcısı geliştiricinin uygulamasını `http://localhost:<port>` olarak açar; RunningOps o koşumun loopback
// bağlantılarını bu istemcinin DIŞARIYA açtığı WebSocket "iş bağlantılarına" verir (sözleşme:
// doc/plans/2026-12-08-local-tunnel-runningops-contract.md §4; frp'nin poolCount modeli).
//
// Güvenlik kuralı burada, geliştiricinin makinesinde uygulanır: bağlanılan hedef YALNIZ 127.0.0.1 / ::1 ve kişinin bu koşum için
// paylaştığı portlardır. Sunucu yalnız port söyler (`open {port}`), host söyleyemez; port listede yoksa reddedilir. Bilet komut
// satırına yazılmaz (süreç listesinde görünürdü): stdin ya da TESTINGOPS_TUNNEL_TICKET.
//
// Bağımlılık yok: Node 18'de yerleşik WebSocket istemcisi yok, ve tarayıcı biçimli WebSocket başlık gönderemez. RFC 6455'in
// istemci tarafı (el sıkışma, maskeli çerçeve, ping/pong, kapanış) aşağıda kısa bir uygulamadır.
import { createHash, randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { connect as netConnect } from "node:net";
import { EventEmitter } from "node:events";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
export const TICKET_HEADER = "X-RunningOps-Tunnel-Ticket";
export const LOOPBACK_HOSTS = ["127.0.0.1", "::1"];
export const MAX_PORTS = 8;
const PING_EVERY_MS = 20_000;
const BACKOFF_MS = [1_000, 2_000, 5_000, 10_000];
/** Sunucunun "tünel bitti" kapanışları: yeniden bağlanılmaz. */
export const FINAL_CLOSE_CODES = new Map([[4000, "tunnel_closed"], [4001, "replaced"]]);
/** El sıkışmada bu durumlar kalıcıdır: bilet geçersiz, tünel yok ya da kapandı. */
const FATAL_HANDSHAKE = new Map([[401, "ticket_refused"], [403, "ticket_refused"], [404, "tunnel_not_found"], [410, "tunnel_closed"]]);

// ───────────── çerçeve (RFC 6455 §5) ─────────────

/** Bir çerçeve kodlar. İstemci çerçeveleri maskelidir (`mask`), sunucununkiler değil (sınamadaki sahte sunucu için). */
export function encodeFrame(opcode, payload = Buffer.alloc(0), { mask = true } = {}) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const len = data.length;
  const head = len < 126 ? 2 : len < 65536 ? 4 : 10;
  const out = Buffer.alloc(head + (mask ? 4 : 0) + len);
  out[0] = 0x80 | opcode;
  if (len < 126) out[1] = len;
  else if (len < 65536) { out[1] = 126; out.writeUInt16BE(len, 2); }
  else { out[1] = 127; out.writeBigUInt64BE(BigInt(len), 2); }
  if (mask) {
    out[1] |= 0x80;
    const key = randomBytes(4);
    key.copy(out, head);
    for (let i = 0; i < len; i++) out[head + 4 + i] = data[i] ^ key[i & 3];
  } else data.copy(out, head);
  return out;
}

/** Arabellekten tam çerçeveleri çözer; kalan yarım çerçeve `rest` olarak döner. */
export function decodeFrames(buffer) {
  const frames = [];
  let off = 0;
  while (buffer.length - off >= 2) {
    const b0 = buffer[off]; const b1 = buffer[off + 1];
    let len = b1 & 0x7f; let p = off + 2;
    if (len === 126) { if (buffer.length - p < 2) break; len = buffer.readUInt16BE(p); p += 2; }
    else if (len === 127) { if (buffer.length - p < 8) break; len = Number(buffer.readBigUInt64BE(p)); p += 8; }
    const masked = (b1 & 0x80) !== 0;
    let key = null;
    if (masked) { if (buffer.length - p < 4) break; key = buffer.subarray(p, p + 4); p += 4; }
    if (buffer.length - p < len) break;
    let payload = Buffer.from(buffer.subarray(p, p + len));
    if (key) for (let i = 0; i < payload.length; i++) payload[i] ^= key[i & 3];
    frames.push({ fin: (b0 & 0x80) !== 0, opcode: b0 & 0x0f, payload });
    off = p + len;
  }
  return { frames, rest: buffer.subarray(off) };
}

/** İnce WebSocket: `text`, `binary`, `close` olayları; `sendText`, `sendBinary`, `ping`, `close`. */
export class WsConnection extends EventEmitter {
  constructor(socket, head = Buffer.alloc(0)) {
    super();
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.fragments = null;
    this.closed = false;
    socket.on("data", (chunk) => this.#onData(chunk));
    socket.on("close", () => this.#finish(1006, "connection lost"));
    socket.on("error", () => this.#finish(1006, "connection error"));
    // El sıkışmayla aynı parçada gelen ilk çerçeve (sunucunun `hello`'su) çağıran dinleyicisini bağladıktan sonra işlenir.
    if (head.length) { socket.pause(); setImmediate(() => { this.#onData(head); socket.resume(); }); }
  }

  #onData(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const { frames, rest } = decodeFrames(this.buf);
    this.buf = Buffer.from(rest);
    for (const f of frames) this.#onFrame(f);
  }

  #onFrame({ fin, opcode, payload }) {
    if (opcode === 0x8) {
      const code = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;
      const reason = payload.length > 2 ? payload.subarray(2).toString("utf8") : "";
      if (!this.closed) this.socket.write(encodeFrame(0x8, payload.subarray(0, 2)));
      this.#finish(code, reason);
      this.socket.end();
      return;
    }
    if (opcode === 0x9) { this.socket.write(encodeFrame(0xa, payload)); return; }
    if (opcode === 0xa) return;
    if (opcode === 0x0) {
      if (!this.fragments) return;
      this.fragments.parts.push(payload);
      if (fin) { const { op, parts } = this.fragments; this.fragments = null; this.#deliver(op, Buffer.concat(parts)); }
      return;
    }
    if (!fin) { this.fragments = { op: opcode, parts: [payload] }; return; }
    this.#deliver(opcode, payload);
  }

  #deliver(opcode, payload) {
    if (opcode === 0x1) this.emit("text", payload.toString("utf8"));
    else if (opcode === 0x2) this.emit("binary", payload);
  }

  #finish(code, reason) {
    if (this.closed) return;
    this.closed = true;
    this.emit("close", code, reason);
  }

  /** Yazma arabelleği doluysa false (çağıran karşı tarafı duraklatır, `drain` bekler). */
  sendBinary(data) { return this.closed ? false : this.socket.write(encodeFrame(0x2, data)); }
  sendText(text) { return this.closed ? false : this.socket.write(encodeFrame(0x1, Buffer.from(text, "utf8"))); }
  ping() { if (!this.closed) this.socket.write(encodeFrame(0x9)); }
  close(code = 1000, reason = "") {
    if (this.closed) return;
    const body = Buffer.alloc(2 + Buffer.byteLength(reason));
    body.writeUInt16BE(code, 0); body.write(reason, 2);
    this.socket.write(encodeFrame(0x8, body));
    this.#finish(code, reason);
    this.socket.end();
  }
}

/** HTTP_PROXY/HTTPS_PROXY'den vekil adresi (kurum ağında dışarıya yalnız vekilden çıkılabilir); NO_PROXY'deki host'a vekil yok. */
export function proxyFor(target, env = process.env) {
  const u = new URL(target);
  const noProxy = String(env.NO_PROXY ?? env.no_proxy ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const host = u.hostname.toLowerCase();
  if (noProxy.some((n) => n === "*" || host === n.replace(/^\./, "") || host.endsWith(n.startsWith(".") ? n : `.${n}`))) return null;
  const raw = u.protocol === "wss:" ? (env.HTTPS_PROXY ?? env.https_proxy ?? env.HTTP_PROXY ?? env.http_proxy) : (env.HTTP_PROXY ?? env.http_proxy);
  return raw ? new URL(raw) : null;
}

/**
 * `wss://` (ya da yerel denemede `ws://`) adresine el sıkışır. Başarısızsa hata `status` taşır (401, 404, 410 …).
 * Vekil varsa önce HTTP CONNECT ile tünel açılır.
 */
export async function wsConnect(url, headers = {}, { timeoutMs = 15_000, env = process.env } = {}) {
  const u = new URL(url);
  if (u.protocol !== "wss:" && u.protocol !== "ws:") throw new Error(`not a WebSocket address: ${u.protocol}`);
  const secure = u.protocol === "wss:";
  const port = Number(u.port || (secure ? 443 : 80));
  const key = randomBytes(16).toString("base64");
  const proxy = proxyFor(url, env);
  if (proxy) {
    // Kurum vekili: önce CONNECT, sonra (wss ise) ham soketin üstüne TLS, sonra el sıkışma elle.
    const raw = await connectThroughProxy(proxy, u.hostname, port, timeoutMs);
    const socket = secure ? await new Promise((resolve, reject) => {
      import("node:tls").then(({ connect }) => {
        const t = connect({ socket: raw, servername: u.hostname });
        t.once("secureConnect", () => resolve(t));
        t.once("error", reject);
      }, reject);
    }) : raw;
    return handshakeOverSocket(socket, u, key, headers, timeoutMs);
  }
  return new Promise((resolve, reject) => {
    const req = (secure ? httpsRequest : httpRequest)({
      host: u.hostname, port, path: `${u.pathname}${u.search}`, method: "GET", timeout: timeoutMs,
      ...(secure ? { servername: u.hostname } : {}),
      headers: {
        Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": key,
        "User-Agent": "testingops-tunnel", ...headers,
      },
    });
    req.on("upgrade", (res, sock, head) => {
      const want = createHash("sha1").update(key + WS_GUID).digest("base64");
      if (res.headers["sec-websocket-accept"] !== want) { sock.destroy(); reject(Object.assign(new Error("bad WebSocket accept"), { status: 502 })); return; }
      sock.setTimeout(0);
      sock.setNoDelay(true);
      resolve(new WsConnection(sock, head));
    });
    req.on("response", (res) => { res.resume(); reject(Object.assign(new Error(`HTTP ${res.statusCode}`), { status: res.statusCode })); });
    req.on("timeout", () => req.destroy(new Error("connection timed out")));
    req.on("error", reject);
    req.end();
  });
}

function connectThroughProxy(proxy, host, port, timeoutMs) {
  return new Promise((resolve, reject) => {
    const auth = proxy.username ? { "Proxy-Authorization": `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64")}` } : {};
    const req = httpRequest({ host: proxy.hostname, port: Number(proxy.port || 80), method: "CONNECT", path: `${host}:${port}`, headers: { Host: `${host}:${port}`, ...auth }, timeout: timeoutMs });
    req.on("connect", (res, socket) => {
      if (res.statusCode !== 200) { socket.destroy(); reject(Object.assign(new Error(`proxy answered ${res.statusCode}`), { status: 502 })); return; }
      resolve(socket);
    });
    req.on("timeout", () => req.destroy(new Error("proxy timed out")));
    req.on("error", reject);
    req.end();
  });
}

/** Vekil üstünde TLS kurulduktan sonra el sıkışmayı elle yazar (https.request bu yolda kullanılamaz). */
function handshakeOverSocket(socket, u, key, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const lines = [
      `GET ${u.pathname}${u.search} HTTP/1.1`, `Host: ${u.host}`, "Connection: Upgrade", "Upgrade: websocket",
      "Sec-WebSocket-Version: 13", `Sec-WebSocket-Key: ${key}`, "User-Agent: testingops-tunnel",
      ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), "", "",
    ];
    let buf = Buffer.alloc(0);
    const timer = setTimeout(() => { socket.destroy(); reject(new Error("connection timed out")); }, timeoutMs);
    const onData = (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const end = buf.indexOf("\r\n\r\n");
      if (end < 0) return;
      socket.off("data", onData); clearTimeout(timer);
      const head = buf.subarray(0, end).toString("latin1").split("\r\n");
      const status = Number(head[0]?.split(" ")[1]);
      if (status !== 101) { socket.destroy(); reject(Object.assign(new Error(`HTTP ${status}`), { status })); return; }
      const accept = head.find((l) => /^sec-websocket-accept:/i.test(l))?.split(":")[1]?.trim();
      if (accept !== createHash("sha1").update(key + WS_GUID).digest("base64")) { socket.destroy(); reject(new Error("bad WebSocket accept")); return; }
      resolve(new WsConnection(socket, buf.subarray(end + 4)));
    };
    socket.on("data", onData);
    socket.write(lines.join("\r\n"));
  });
}

// ───────────── yerel hedef ─────────────

/** Paylaşılan port listesini okur: "8080,8081" ya da dizi. Geçersiz değer hata. */
export function parsePorts(raw) {
  const list = Array.isArray(raw) ? raw : String(raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const ports = [...new Set(list.map((p) => Number(p)))];
  if (ports.length === 0) throw new Error("--ports is required: the local ports the run may reach, e.g. --ports 8080,8081");
  for (const p of ports) if (!Number.isInteger(p) || p < 1 || p > 65535) throw new Error(`not a port number: ${p}`);
  if (ports.length > MAX_PORTS) throw new Error(`at most ${MAX_PORTS} ports may be shared`);
  return ports.sort((a, b) => a - b);
}

/** 127.0.0.1'e, olmazsa ::1'e bağlanır. Hiçbir zaman başka host'a değil. */
export function dialLoopback(port, { timeoutMs = 5_000 } = {}) {
  const attempt = (host) => new Promise((resolve, reject) => {
    const s = netConnect({ host, port });
    const timer = setTimeout(() => { s.destroy(); reject(new Error("timeout")); }, timeoutMs);
    s.once("connect", () => { clearTimeout(timer); s.setNoDelay(true); resolve(s); });
    s.once("error", (err) => { clearTimeout(timer); reject(err); });
  });
  return attempt(LOOPBACK_HOSTS[0]).catch(() => attempt(LOOPBACK_HOSTS[1]));
}

// ───────────── havuz ─────────────

/**
 * İş bağlantısı havuzu. `events` her olayı bildirir (IDE durum çubuğu ve kayıt için): connected, stream, refused, closed, error.
 * Bilet asla olaya ya da loga girmez.
 */
export class TunnelClient extends EventEmitter {
  constructor({ url, ticket, ports, connect = wsConnect, dial = dialLoopback, pingEveryMs = PING_EVERY_MS, backoffMs = BACKOFF_MS }) {
    super();
    if (!ticket) throw new Error("the tunnel ticket is missing (stdin or TESTINGOPS_TUNNEL_TICKET)");
    this.url = url; this.ticket = ticket; this.ports = new Set(parsePorts(ports));
    this.connect = connect; this.dial = dial; this.pingEveryMs = pingEveryMs; this.backoffMs = backoffMs;
    this.pool = 1; this.idle = new Set(); this.opening = 0; this.failures = 0;
    this.stopped = false; this.everConnected = false; this.streams = 0;
    this.done = new Promise((resolve) => { this.finish = resolve; });
  }

  start() { this.#fill(); return this.done; }

  stop(reason = "stopped") {
    if (this.stopped) return;
    this.stopped = true;
    for (const ws of this.idle) ws.close(1000, reason);
    this.idle.clear();
    clearInterval(this.pinger);
    this.emit("event", { event: "closed", reason });
    this.finish({ reason });
  }

  #fill() {
    if (this.stopped) return;
    while (this.idle.size + this.opening < this.pool) this.#openOne();
  }

  async #openOne() {
    this.opening++;
    let ws;
    try {
      ws = await this.connect(this.url, { [TICKET_HEADER]: this.ticket });
    } catch (err) {
      this.opening--;
      const fatal = FATAL_HANDSHAKE.get(err?.status);
      if (fatal) { this.emit("event", { event: "error", reason: fatal, status: err.status }); this.stop(fatal); return; }
      const wait = this.backoffMs[Math.min(this.failures++, this.backoffMs.length - 1)];
      this.emit("event", { event: "retry", reason: String(err?.message ?? err).slice(0, 160), inMs: wait });
      setTimeout(() => this.#fill(), wait).unref?.();
      return;
    }
    this.opening--;
    if (this.stopped) { ws.close(1000, "stopped"); return; }
    this.failures = 0;
    this.idle.add(ws);
    if (!this.pinger) this.pinger = setInterval(() => { for (const w of this.idle) w.ping(); }, this.pingEveryMs);
    this.pinger.unref?.();
    ws.on("text", (text) => this.#onControl(ws, text));
    ws.on("close", (code, reason) => {
      const wasIdle = this.idle.delete(ws);
      const final = FINAL_CLOSE_CODES.get(code);
      if (final) { this.stop(final); return; }
      if (wasIdle) this.#fill();
    });
  }

  async #onControl(ws, text) {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (msg?.type === "hello") {
      const pool = Number(msg.pool);
      if (Number.isInteger(pool) && pool >= 1 && pool <= 32) this.pool = pool;
      if (!this.everConnected) {
        this.everConnected = true;
        this.emit("event", { event: "connected", ports: [...this.ports], pool: this.pool, expiresAt: msg.expiresAt ?? null });
      }
      this.#fill();
      return;
    }
    if (msg?.type !== "open") return;
    // Bu bağlantı artık bir akıştır: havuzdan çıkar, yerine yenisi açılır.
    this.idle.delete(ws);
    this.#fill();
    const stream = String(msg.stream ?? "").slice(0, 80);
    const port = Number(msg.port);
    if (!this.ports.has(port)) {
      ws.sendText(JSON.stringify({ type: "refused", stream, reason: "port_not_shared" }));
      this.emit("event", { event: "refused", port: Number.isInteger(port) ? port : null, reason: "port_not_shared" });
      ws.close(1000, "port_not_shared");
      return;
    }
    let local;
    try { local = await this.dial(port); } catch {
      ws.sendText(JSON.stringify({ type: "refused", stream, reason: "connection_refused" }));
      this.emit("event", { event: "refused", port, reason: "connection_refused" });
      ws.close(1000, "connection_refused");
      return;
    }
    ws.sendText(JSON.stringify({ type: "ready", stream }));
    this.streams++;
    this.emit("event", { event: "stream", port });
    pipe(ws, local);
  }
}

/** Bir akış: WebSocket ikili çerçeveleri ↔ yerel TCP; geri basınçla. Biri kapanınca öteki de kapanır. */
export function pipe(ws, local) {
  ws.on("binary", (data) => { if (!local.write(data)) { ws.socket.pause(); local.once("drain", () => ws.socket.resume()); } });
  local.on("data", (data) => { if (!ws.sendBinary(data)) { local.pause(); ws.socket.once("drain", () => local.resume()); } });
  ws.on("close", () => local.destroy());
  local.on("close", () => ws.close(1000, "local closed"));
  local.on("error", () => ws.close(1000, "local error"));
}
