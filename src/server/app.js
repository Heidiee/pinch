'use strict';

const path = require('node:path');
const express = require('express');
const { itemsRouter } = require('./routes/items');
const { settingsRouter } = require('./routes/settings');
const { requireUser, verifierFromEnv } = require('./auth');

// Only this folder is served to the browser, so server code and config never are.
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');

// `verifyUser` checks a Supabase login token; by default it is built from SUPABASE_URL / SUPABASE_ANON_KEY
// (null when those aren't set, which turns login off). Tests pass their own.
function createApp(itemsCollection, settingsCollection, { verifyUser = verifierFromEnv() } = {}) {
  const app = express();
  app.disable('x-powered-by');

  app.use('/api', express.json({ limit: '3mb', strict: false }));
  const user = requireUser(verifyUser);
  app.use('/api/items', user, itemsRouter(itemsCollection));
  app.use('/api/settings', user, settingsRouter(settingsCollection));
  // Supabase settings for the login screens. Both values are public by design (the anon key only allows
  // what Supabase's own rules allow), so they're safe to send to the browser. They live in .env / Vercel
  // so each environment can point at its own Supabase project. Missing values turn login off.
  app.get('/api/config', (req, res) => {
    res.json({ supabaseUrl: process.env.SUPABASE_URL || null, supabaseAnonKey: process.env.SUPABASE_ANON_KEY || null });
  });
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  app.use(express.static(PUBLIC_DIR, { dotfiles: 'ignore', redirect: false }));
  app.use((req, res) => res.status(404).json({ error: 'Not found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large' });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Invalid request' });
    console.error('Request failed');
    res.status(500).json({ error: 'Internal server error' });
  });
  return app;
}

module.exports = { createApp, PUBLIC_DIR };
