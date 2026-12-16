'use strict';

// Works out which logged-in Supabase user is making each API request, so items and settings can be
// kept private to that user.
//
// The app sends the user's Supabase access token as "Authorization: Bearer <token>". We hand the token
// back to Supabase (GET /auth/v1/user), which says whether it is genuine and still valid, and who it
// belongs to. That works whichever way the Supabase project signs its tokens, and needs no secret here.
// Answers are remembered for a minute so a burst of requests doesn't ask Supabase every time.
//
// When SUPABASE_URL / SUPABASE_ANON_KEY aren't set, login is off: requests carry no user and only see
// data that belongs to nobody (the shared wishlist from before accounts existed).
const crypto = require('node:crypto');

const CACHE_MS = 60 * 1000;
const CACHE_LIMIT = 1000;

function supabaseVerifier(url, anonKey, fetchImpl = fetch) {
  const cache = new Map(); // sha256(token) -> { userId, until }
  return async function verify(token) {
    const key = crypto.createHash('sha256').update(token).digest('hex');
    const hit = cache.get(key);
    if (hit && hit.until > Date.now()) return hit.userId;
    const response = await fetchImpl(`${url.replace(/\/+$/, '')}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${token}` }
    });
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw new Error(`Supabase answered ${response.status}`);
    const user = await response.json();
    if (!user || typeof user.id !== 'string' || !user.id) return null;
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value);
    cache.set(key, { userId: user.id, until: Date.now() + CACHE_MS });
    return user.id;
  };
}

// Express middleware. Sets req.userId (a Supabase user id), or answers 401 when login is on and the
// request has no valid token. `verify` is null when login is off.
function requireUser(verify) {
  return async (req, res, next) => {
    if (!verify) { req.userId = null; return next(); }
    const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization || '');
    if (!match) return res.status(401).json({ error: 'Please log in.' });
    try {
      const userId = await verify(match[1]);
      if (!userId) return res.status(401).json({ error: 'Please log in again.' });
      req.userId = userId;
      next();
    } catch {
      console.error('Could not reach Supabase to check a login');
      res.status(503).json({ error: 'Could not check your login. Please try again.' });
    }
  };
}

function verifierFromEnv(env = process.env) {
  return env.SUPABASE_URL && env.SUPABASE_ANON_KEY ? supabaseVerifier(env.SUPABASE_URL, env.SUPABASE_ANON_KEY) : null;
}

// Items owned by this user, or (login off) items owned by nobody.
const ownerFilter = (userId) => (userId ? { userId } : { userId: { $exists: false } });

module.exports = { supabaseVerifier, requireUser, verifierFromEnv, ownerFilter };
