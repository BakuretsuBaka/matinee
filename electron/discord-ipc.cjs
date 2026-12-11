// A minimal Discord Rich Presence client: talks to the running Discord app over its local socket (a Unix
// socket on macOS/Linux, a named pipe on Windows) and sets or clears the "activity" shown on your profile.
// Nothing leaves this computer from here; Discord itself publishes the activity.
//
// Frames are an int32 opcode, an int32 length and a JSON body. We say hello with our application id
// (opcode 0), wait for READY, then send SET_ACTIVITY commands (opcode 1).
const net = require('node:net');
const path = require('node:path');

const OP = { HANDSHAKE: 0, FRAME: 1, CLOSE: 2, PING: 3, PONG: 4 };

/** Where Discord might be listening: ten numbered sockets, in its usual folders (including Flatpak and Snap). */
function socketPaths(override = process.env.MATINEE_DISCORD_SOCKET) {
  if (override) return [override];
  const out = [];
  if (process.platform === 'win32') {
    for (let i = 0; i < 10; i++) out.push(`\\\\?\\pipe\\discord-ipc-${i}`);
    return out;
  }
  const base = process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || process.env.TMP || process.env.TEMP || '/tmp';
  const dirs = [base, path.join(base, 'app/com.discordapp.Discord'), path.join(base, 'snap.discord'), '/tmp'];
  for (const dir of [...new Set(dirs)]) for (let i = 0; i < 10; i++) out.push(path.join(dir, `discord-ipc-${i}`));
  return out;
}

const encode = (op, data) => {
  const body = Buffer.from(JSON.stringify(data));
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
};

class DiscordClient {
  /** @param {{ clientId: string, paths?: string[], onClose?: () => void }} opts */
  constructor({ clientId, paths, onClose }) {
    this.clientId = clientId;
    this.paths = paths;
    this.onClose = onClose;
    this.socket = undefined;
    this.ready = false;
    this.pending = new Map();
    this.nonce = 0;
  }

  get connected() {
    return !!this.socket && this.ready;
  }

  /** Connects to the first Discord that answers; rejects if none does. */
  async connect() {
    if (this.connected) return;
    let lastError = new Error('Discord isn’t running');
    for (const p of this.paths ?? socketPaths()) {
      try {
        await this.#open(p);
        return;
      } catch (e) {
        lastError = e;
      }
    }
    throw lastError;
  }

  #open(sockPath) {
    return new Promise((resolve, reject) => {
      const socket = net.createConnection(sockPath);
      let buf = Buffer.alloc(0);
      let settled = false;
      const fail = (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          socket.destroy();
          reject(err);
        }
      };
      const timer = setTimeout(() => fail(new Error('Discord didn’t answer')), 4000);
      socket.on('connect', () => socket.write(encode(OP.HANDSHAKE, { v: 1, client_id: this.clientId })));
      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk]);
        while (buf.length >= 8) {
          const op = buf.readInt32LE(0);
          const len = buf.readInt32LE(4);
          if (buf.length < 8 + len) break;
          let msg;
          try {
            msg = JSON.parse(buf.subarray(8, 8 + len).toString('utf8'));
          } catch {
            msg = {};
          }
          buf = buf.subarray(8 + len);
          if (op === OP.PING) socket.write(encode(OP.PONG, msg));
          else if (op === OP.CLOSE) fail(new Error(msg.message || 'Discord refused the connection'));
          else if (op === OP.FRAME) {
            if (msg.evt === 'READY' && !settled) {
              settled = true;
              clearTimeout(timer);
              this.socket = socket;
              this.ready = true;
              resolve();
            } else if (msg.nonce && this.pending.has(msg.nonce)) {
              const { resolve: ok, reject: bad, timer: t } = this.pending.get(msg.nonce);
              this.pending.delete(msg.nonce);
              clearTimeout(t);
              if (msg.evt === 'ERROR') bad(new Error(msg.data?.message || 'Discord rejected the activity'));
              else ok(msg);
            }
          }
        }
      });
      socket.on('error', fail);
      socket.on('close', () => {
        fail(new Error('Discord closed the connection'));
        if (this.socket === socket) {
          this.socket = undefined;
          this.ready = false;
          for (const { reject: bad, timer: t } of this.pending.values()) {
            clearTimeout(t);
            bad(new Error('Discord closed the connection'));
          }
          this.pending.clear();
          this.onClose?.();
        }
      });
    });
  }

  /** Shows `activity` on the profile, or clears it when it's null. */
  setActivity(activity) {
    if (!this.connected) return Promise.reject(new Error('Not connected to Discord'));
    const nonce = String(++this.nonce);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(nonce);
        reject(new Error('Discord didn’t answer'));
      }, 5000);
      this.pending.set(nonce, { resolve, reject, timer });
      this.socket.write(encode(OP.FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: activity ?? undefined }, nonce }));
    });
  }

  close() {
    this.ready = false;
    this.socket?.destroy();
    this.socket = undefined;
  }
}

module.exports = { DiscordClient, socketPaths };
