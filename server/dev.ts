import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { app, server } from './app.js';

// Long-running server for local development and container hosting. Vercel uses api/server.ts instead.
const PORT = Number(process.env.PORT || 3000);

if (process.env.NODE_ENV === 'production') {
  const distDir = path.resolve('dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }
} else {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`GadhVani server listening on http://localhost:${PORT}`);
});
