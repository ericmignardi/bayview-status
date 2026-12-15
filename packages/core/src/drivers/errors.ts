// Turns low-level network errors into short messages for staff, with the error code so the
// cause is searchable ("Connection refused (ECONNREFUSED)").

const FRIENDLY: Record<string, string> = {
  ECONNREFUSED: 'Connection refused',
  ECONNRESET: 'Connection reset',
  EHOSTUNREACH: 'Host unreachable',
  ENETUNREACH: 'Network unreachable',
  ENOTFOUND: 'Host or record not found',
  ENODATA: 'No records of that type',
  ETIMEDOUT: 'Connection timed out',
  ETIMEOUT: 'DNS query timed out',
  ESERVFAIL: 'DNS server failed to answer',
  EREFUSED: 'DNS server refused the query',
  EAI_AGAIN: 'Temporary DNS failure',
  ECANCELLED: 'DNS query cancelled',
  CERT_HAS_EXPIRED: 'TLS certificate has expired',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'TLS certificate is self-signed and not trusted',
  SELF_SIGNED_CERT_IN_CHAIN: 'TLS certificate chain is not trusted',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'TLS certificate is not trusted (unknown issuer)',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'TLS certificate is not trusted (unknown issuer)',
  ERR_TLS_CERT_ALTNAME_INVALID: 'TLS certificate name does not match the host',
  UND_ERR_CONNECT_TIMEOUT: 'Connection timed out',
  UND_ERR_HEADERS_TIMEOUT: 'Timed out waiting for response headers',
  UND_ERR_BODY_TIMEOUT: 'Timed out reading the response body',
  UND_ERR_SOCKET: 'Connection closed unexpectedly',
};

/** Unwraps AggregateError (multi-address connects) and `cause` chains to the root error. */
function rootError(err: unknown): unknown {
  let current = err;
  for (let depth = 0; depth < 5; depth++) {
    if (current instanceof AggregateError && current.errors.length > 0) {
      current = current.errors[0];
    } else if (current instanceof Error && current.cause instanceof Error && !hasCode(current)) {
      current = current.cause;
    } else {
      break;
    }
  }
  return current;
}

function hasCode(err: unknown): err is { code: string } {
  return typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string';
}

/** Returns the error code (e.g. ECONNREFUSED), if there is one. */
export function errorCode(err: unknown): string | undefined {
  const root = rootError(err);
  return hasCode(root) ? root.code : undefined;
}

export function describeError(err: unknown): string {
  const root = rootError(err);
  const code = hasCode(root) ? root.code : undefined;
  if (code && FRIENDLY[code]) return `${FRIENDLY[code]} (${code})`;
  const message = root instanceof Error ? root.message : String(root);
  const text = message.trim() || 'Unknown error';
  return code && !text.includes(code) ? `${text} (${code})` : text;
}
