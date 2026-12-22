// Крошечный клиент MQTT 3.1.1 поверх WebSocket: подключиться, подписаться на одну тему и слать в неё.
// Больше игре не нужно, поэтому обходимся без сторонней библиотеки.
const enc = new TextEncoder();

const str = (s: string) => {
  const b = enc.encode(s);
  return [b.length >> 8, b.length & 255, ...b];
};
function packet(head: number, ...parts: (number[] | Uint8Array)[]) {
  let n = parts.reduce((a, p) => a + p.length, 0);
  const size = n;
  const len: number[] = [];
  do {
    len.push((n % 128) | (n > 127 ? 128 : 0));
    n = Math.floor(n / 128);
  } while (n);
  const out = new Uint8Array(1 + len.length + size);
  out[0] = head;
  out.set(len, 1);
  let i = 1 + len.length;
  for (const p of parts) out.set(p, i), (i += p.length);
  return out;
}

export class Mqtt {
  open = false;
  private ws: WebSocket | null = null;
  private buf = new Uint8Array(0);
  private ping = 0;
  private retry = 0;
  private wait = 1500;
  private closed = false;

  constructor(private url: string, private topic: string, private onData: (b: Uint8Array) => void, private onOpen: () => void) {
    this.connect();
  }
  private connect() {
    if (this.closed) return;
    let ws: WebSocket;
    try {
      ws = this.ws = new WebSocket(this.url, "mqtt");
    } catch {
      return;
    }
    ws.binaryType = "arraybuffer";
    this.buf = new Uint8Array(0);
    ws.onopen = () => {
      const id = "g" + [...crypto.getRandomValues(new Uint8Array(10))].map((x) => (x % 36).toString(36)).join("");
      // чистая сессия, проверка связи раз в 60 секунд
      ws.send(packet(0x10, str("MQTT"), [4, 2, 0, 60], str(id)));
    };
    ws.onmessage = (e) => this.read(new Uint8Array(e.data as ArrayBuffer));
    ws.onclose = () => {
      this.open = false;
      clearInterval(this.ping);
      if (this.closed) return;
      this.retry = window.setTimeout(() => this.connect(), this.wait);
      this.wait = Math.min(30000, this.wait * 2);
    };
  }
  private read(b: Uint8Array) {
    const all = new Uint8Array(this.buf.length + b.length);
    all.set(this.buf);
    all.set(b, this.buf.length);
    let at = 0;
    while (at + 2 <= all.length) {
      let n = 0;
      let k = 1;
      let i = at + 1;
      let more = true;
      while (more && i < all.length && i < at + 5) {
        n += (all[i] & 127) * k;
        more = (all[i++] & 128) > 0;
        k *= 128;
      }
      if (more && i < at + 5) break; // длина пришла не целиком
      if (more || n > 65536) return this.ws?.close(); // так большие пакеты нам не шлют
      if (i + n > all.length) break;
      this.packet(all[at], all.subarray(i, i + n));
      at = i + n;
    }
    this.buf = all.slice(at);
  }
  private packet(head: number, b: Uint8Array) {
    const type = head >> 4;
    if (type === 2) {
      if (b[1] !== 0) return this.ws?.close();
      this.ws!.send(packet(0x82, [0, 1], str(this.topic), [0]));
      this.ping = window.setInterval(() => this.ws?.readyState === 1 && this.ws.send(new Uint8Array([0xc0, 0])), 30000);
    } else if (type === 9) {
      if (b[2] === 0x80) return this.ws?.close();
      this.open = true;
      this.wait = 1500;
      this.onOpen();
    } else if (type === 3) {
      const t = (b[0] << 8) | b[1];
      const qos = (head >> 1) & 3;
      this.onData(b.slice(2 + t + (qos ? 2 : 0)));
    }
  }
  publish(data: Uint8Array) {
    // при забитом канале лишнее пропускаем: свежая поза важнее старой
    if (this.open && this.ws?.readyState === 1 && this.ws.bufferedAmount < 65536) this.ws.send(packet(0x30, str(this.topic), data));
  }
  close() {
    this.closed = true;
    this.open = false;
    clearInterval(this.ping);
    clearTimeout(this.retry);
    this.ws?.close();
  }
}
