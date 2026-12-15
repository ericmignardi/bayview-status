// `npm run target`: a tiny HTTP server for watching a monitor go UP → DOWN → UP.
// Start it and the "Test target (HTTP)" monitor turns UP after 2 checks; stop it with
// Ctrl+C and it turns DOWN after 2 failures. Listens on 127.0.0.1 only.
// Port: first argument, or 8089 (the port `npm run db:seed:checks` uses).
import { createServer } from 'node:http';

const port = Number(process.argv[2] ?? 8089);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Usage: npm run target -- [port]');
  process.exit(1);
}

const server = createServer((req, res) => {
  const time = new Date().toLocaleTimeString('en-CA', { timeZone: 'America/Toronto' });
  console.log(`${time}  ${req.method} ${req.url}`);
  res.setHeader('content-type', 'text/plain; charset=utf-8');
  res.end('Bayview test target OK\n');
});

server.on('error', (err) => {
  console.error(`Could not listen on 127.0.0.1:${port}: ${err.message}`);
  process.exit(1);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Test target listening on http://127.0.0.1:${port}/ (Ctrl+C to stop)`);
});

process.once('SIGINT', () => {
  console.log('Test target stopped.');
  server.closeAllConnections();
  server.close(() => process.exit(0));
});
