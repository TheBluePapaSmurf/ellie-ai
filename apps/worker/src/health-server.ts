import { createServer, type Server } from 'node:http';

/** Tiny HTTP server for Cloud Run health checks. Reports 503 while shutting down. */
export function startHealthServer(port: number, isHealthy: () => boolean): Promise<Server> {
  const server = createServer((req, res) => {
    if (req.url === '/health/live' || req.url === '/health/ready') {
      const healthy = isHealthy();
      res.writeHead(healthy ? 200 : 503, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: healthy ? 'ok' : 'shutting_down' }));
      return;
    }
    res.writeHead(404).end();
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}
