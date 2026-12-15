import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { notFound } from './errors.js';

/**
 * Serves the built web app (apps/web/dist) from the API, so Docker and `npm start` need
 * one port: `/` is the status page, `/admin` the staff app (kickoff decision 16).
 *
 * - Files that exist are served as they are. Vite's hashed files under /assets never
 *   change, so browsers may cache them for a year.
 * - Any other GET outside /api gets index.html, and React Router shows the page
 *   (e.g. a refresh on /admin/incidents/123).
 * - /api paths keep their JSON 404, so a typo in an API call never returns HTML.
 */
export async function webPlugin(app: FastifyInstance, opts: { root: string }): Promise<void> {
  await app.register(fastifyStatic, {
    root: opts.root,
    // Routes for the files present at startup only; the catch-all below handles the rest.
    wildcard: false,
    setHeaders: (res, filePath) => {
      const immutable = /[\\/]assets[\\/]/.test(filePath);
      void res.header(
        'cache-control',
        immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    },
  });

  app.get('/*', (request, reply) => {
    const path = request.url.split('?')[0] ?? '';
    if (path === '/api' || path.startsWith('/api/')) throw notFound();
    return reply.header('cache-control', 'no-cache').sendFile('index.html');
  });
}
