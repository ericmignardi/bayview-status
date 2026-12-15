// A tiny LDAP responder for tests. It speaks just enough BER to answer a simple bind,
// a search and an unbind, so the real ldapts client can run end to end without a
// directory server. Not a general LDAP implementation.
import { createServer as createNetServer, type Server, type Socket } from 'node:net';
import { createServer as createTlsServer } from 'node:tls';

export interface FakeLdapOptions {
  /** LDAP result code for binds (0 = success, 49 = invalid credentials). */
  bindResult?: number;
  bindDiagnostic?: string;
  /** Entries returned by a search, then searchResultDone with `searchResult`. */
  searchEntries?: number;
  searchResult?: number;
  /** Don't answer binds at all (for timeouts). */
  silent?: boolean;
  tls?: { cert: string; key: string };
}

function tlv(tag: number, body: Buffer): Buffer {
  const len = body.length;
  const header =
    len < 0x80
      ? Buffer.from([tag, len])
      : len < 0x100
        ? Buffer.from([tag, 0x81, len])
        : Buffer.from([tag, 0x82, len >> 8, len & 0xff]);
  return Buffer.concat([header, body]);
}

const str = (tag: number, s: string) => tlv(tag, Buffer.from(s, 'utf8'));

const ldapResult = (tag: number, code: number, diagnostic = '') =>
  tlv(tag, Buffer.concat([tlv(0x0a, Buffer.from([code])), str(0x04, ''), str(0x04, diagnostic)]));

const message = (id: Buffer, op: Buffer) => tlv(0x30, Buffer.concat([tlv(0x02, id), op]));

/** Reads one complete BER element's total size from the start of `buf`, or null if incomplete. */
function elementSize(buf: Buffer): number | null {
  if (buf.length < 2) return null;
  const first = buf.readUInt8(1);
  if (first < 0x80) return 2 + first;
  const n = first & 0x7f;
  if (buf.length < 2 + n) return null;
  let len = 0;
  for (let i = 0; i < n; i++) len = (len << 8) | buf.readUInt8(2 + i);
  return 2 + n + len;
}

function handle(socket: Socket, options: FakeLdapOptions) {
  let pending = Buffer.alloc(0);
  socket.on('error', () => undefined);
  socket.on('data', (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);
    for (let size = elementSize(pending); size !== null && pending.length >= size;) {
      const msg = pending.subarray(0, size);
      pending = pending.subarray(size);
      size = elementSize(pending);

      // SEQUENCE header, then INTEGER messageID, then the protocol op.
      const seqHeader = msg.readUInt8(1) < 0x80 ? 2 : 2 + (msg.readUInt8(1) & 0x7f);
      const idLen = msg.readUInt8(seqHeader + 1);
      const id = msg.subarray(seqHeader + 2, seqHeader + 2 + idLen);
      const op = msg.readUInt8(seqHeader + 2 + idLen);

      if (op === 0x60) {
        if (options.silent) continue;
        socket.write(
          message(id, ldapResult(0x61, options.bindResult ?? 0, options.bindDiagnostic ?? '')),
        );
      } else if (op === 0x63) {
        for (let i = 0; i < (options.searchEntries ?? 0); i++) {
          const entry = tlv(
            0x64,
            Buffer.concat([
              str(0x04, `CN=entry${i},DC=bayview,DC=local`),
              tlv(0x30, Buffer.alloc(0)),
            ]),
          );
          socket.write(message(id, entry));
        }
        socket.write(message(id, ldapResult(0x65, options.searchResult ?? 0)));
      } else if (op === 0x42) {
        socket.end();
      }
    }
  });
}

export function createFakeLdapServer(options: FakeLdapOptions = {}): Server {
  const onConnection = (socket: Socket) => handle(socket, options);
  return options.tls
    ? createTlsServer({ cert: options.tls.cert, key: options.tls.key }, onConnection)
    : createNetServer(onConnection);
}
