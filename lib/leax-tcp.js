const net = require('net');
const { sumLow8 } = require('./leax-protocol');

class LeaxTcp {
  constructor(log, host, port, pollIntervalMs) {
    this.log = log;
    this.host = host;
    this.port = port;
    this.pollIntervalMs = pollIntervalMs;
    this.handlers = [];
    this.rxBuf = Buffer.alloc(0);
    this.queryFns = [];
    this.socket = null;
    this._timer = null;
    this._reconnectDelay = 2000;
  }

  onRx(fn) { this.handlers.push(fn); }
  setPanelQuery(fn) { this.queryFns.push(fn); }

  start() {
    this._connect();
  }

  _connect() {
    this.socket = new net.Socket();
    this.socket.setKeepAlive(false);
    this.socket.on('connect', () => {
      this.log.info(`[LEAX] 已连接到 ${this.host}:${this.port}`);
      if (this._timer) clearInterval(this._timer);
      this._timer = setInterval(() => {
        for (const q of this.queryFns) {
          const buf = q();
          if (buf) this.write(buf);
        }
      }, this.pollIntervalMs);
    });
    this.socket.on('data', (chunk) => this._onData(chunk));
    this.socket.on('error', (err) => {
      this.log.error('[LEAX] TCP 错误:', err.message);
    });
    this.socket.on('close', () => {
      this.log.warn('[LEAX] 连接已关闭，准备重连…');
      if (this._timer) { clearInterval(this._timer); this._timer = null; }
      setTimeout(() => this._connect(), this._reconnectDelay);
    });
    this.socket.connect(this.port, this.host);
  }

  stop() {
    if (this._timer) clearInterval(this._timer);
    try { this.socket && this.socket.destroy(); } catch {}
  }

  write(buf) {
    if (!this.socket || !this.socket.writable) return;
    this.socket.write(buf);
  }

  _onData(chunk) {
    this.rxBuf = Buffer.concat([this.rxBuf, chunk]);
    while (true) {
      const s = this.rxBuf.indexOf(0x55);
      if (s < 0) { this.rxBuf = Buffer.alloc(0); return; }
      if (s > 0) this.rxBuf = this.rxBuf.slice(s);
      if (this.rxBuf.length < 6) return;
      const len = (this.rxBuf[2] << 8) | this.rxBuf[3];
      const total = 1 + 1 + 2 + len + 1 + 1;
      if (this.rxBuf.length < total) return;
      const frame = this.rxBuf.slice(0, total);
      const chk = frame[total - 2];
      const calc = sumLow8(frame.slice(0, total - 2));
      if (chk !== calc || frame[total - 1] !== 0xAA) {
        this.log.warn('[LEAX] 校验失败/帧尾错误，丢弃一字节重试');
        this.rxBuf = this.rxBuf.slice(1);
        continue;
      }
      this.handlers.forEach(h => h(frame));
      this.rxBuf = this.rxBuf.slice(total);
    }
  }
}

module.exports = { LeaxTcp };
