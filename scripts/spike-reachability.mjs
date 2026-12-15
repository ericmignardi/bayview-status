// Phase 0 reachability spike: can this machine (Windows host or a Docker container)
// reach the Bayview lab network? Prints a Markdown table for docs/notes/phase-0.md.
//
// Usage: npm run spike           (from Windows)
//        npm run spike:docker    (same script inside a throwaway node:24-alpine container)
//        node scripts/spike-reachability.mjs [--targets <file>] [--json]
//
// Targets come from scripts/spike-targets.json if it exists (gitignored), otherwise
// from scripts/spike-targets.example.json. Plain Node, no dependencies, so it also runs
// in a bare container.
import { Resolver } from 'node:dns/promises';
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { join } from 'node:path';

const args = process.argv.slice(2);
const argValue = (flag) => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};

const dir = import.meta.dirname;
const targetsPath =
  argValue('--targets') ??
  [join(dir, 'spike-targets.json'), join(dir, 'spike-targets.example.json')].find((p) =>
    existsSync(p),
  );
const config = JSON.parse(readFileSync(targetsPath, 'utf8'));
const timeoutMs = config.timeoutMs ?? 5000;

const inDocker = existsSync('/.dockerenv');
const origin = inDocker
  ? 'Docker container (Linux, default bridge network)'
  : `host (${process.platform})`;

function checkTcp({ host, port }) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (ok, detail) => {
      socket.destroy();
      resolve({ ok, detail });
    };
    socket.setTimeout(timeoutMs, () => done(false, `timed out after ${timeoutMs} ms`));
    socket.once('connect', () => done(true, 'TCP connect OK'));
    socket.once('error', (err) => done(false, err.code ?? err.message));
  });
}

async function checkDns({ server, query, type }) {
  const resolver = new Resolver({ timeout: timeoutMs, tries: 1 });
  resolver.setServers([server]);
  try {
    const answers = await resolver.resolve(query, type ?? 'A');
    return { ok: true, detail: `${query} ${type ?? 'A'} → ${JSON.stringify(answers)}` };
  } catch (err) {
    // NXDOMAIN / no data still means the server answered, so the network path works.
    if (err.code === 'ENOTFOUND' || err.code === 'ENODATA') {
      return { ok: true, detail: `server answered (${err.code} for ${query})` };
    }
    return { ok: false, detail: err.code ?? err.message };
  }
}

function checkHttp({ url, insecure }) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const lib = u.protocol === 'https:' ? https : http;
    // insecure: the spike only tests reachability; the lab firewall uses a self-signed cert.
    const req = lib.request(
      u,
      { method: 'GET', timeout: timeoutMs, rejectUnauthorized: !insecure },
      (res) => {
        let detail = `HTTP ${res.statusCode}`;
        if (u.protocol === 'https:') {
          const cert = res.socket.getPeerCertificate?.();
          if (cert?.valid_to) detail += `, cert valid to ${cert.valid_to}`;
        }
        res.resume();
        resolve({ ok: true, detail });
      },
    );
    req.once('timeout', () => req.destroy(new Error(`timed out after ${timeoutMs} ms`)));
    req.once('error', (err) => resolve({ ok: false, detail: err.code ?? err.message }));
    req.end();
  });
}

const checkers = { tcp: checkTcp, dns: checkDns, http: checkHttp };

function describe(t) {
  if (t.kind === 'tcp') return `TCP ${t.host}:${t.port}`;
  if (t.kind === 'dns') return `DNS ${t.type ?? 'A'} via ${t.server}`;
  return `${t.url.startsWith('https') ? 'HTTPS' : 'HTTP'} ${t.url}`;
}

const results = await Promise.all(
  config.targets.map(async (t) => {
    const check = checkers[t.kind];
    if (!check) return { ...t, ok: false, latencyMs: 0, detail: `unknown kind "${t.kind}"` };
    const start = performance.now();
    const r = await check(t);
    return {
      label: t.label,
      check: describe(t),
      ...r,
      latencyMs: Math.round(performance.now() - start),
    };
  }),
);

if (args.includes('--json')) {
  console.log(JSON.stringify({ origin, at: new Date().toISOString(), results }, null, 2));
} else {
  console.log(`\n### Reachability from ${origin}, ${new Date().toISOString()}\n`);
  console.log('| Target | Check | Result | Latency | Detail |');
  console.log('|---|---|---|---|---|');
  for (const r of results) {
    console.log(
      `| ${r.label} | ${r.check} | ${r.ok ? '✅ reachable' : '❌ failed'} | ${r.latencyMs} ms | ${r.detail} |`,
    );
  }
  const okCount = results.filter((r) => r.ok).length;
  console.log(`\n${okCount}/${results.length} reachable.`);
}
