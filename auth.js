import crypto from 'node:crypto';

const getSecret = () => process.env.JWT_SECRET || 'krikbuzz-dev-secret-change-in-prod';

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str) {
  let base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (base64.length % 4) base64 += '=';
  return Buffer.from(base64, 'base64').toString('utf8');
}

export function signToken(user, expiresInSec = 60 * 60 * 24 * 7) {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncode(
    JSON.stringify({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      iat: now,
      exp: now + expiresInSec
    })
  );
  const data = `${header}.${payload}`;
  const sig = crypto
    .createHmac('sha256', getSecret())
    .update(data)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${data}.${sig}`;
}

export function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const data = `${header}.${payload}`;
  const expectedSig = crypto
    .createHmac('sha256', getSecret())
    .update(data)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(sigBuf, expectedBuf)) return null;

  try {
    const decoded = JSON.parse(base64UrlDecode(payload));
    if (decoded.exp && decoded.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return decoded;
  } catch {
    return null;
  }
}

export function extractBearer(req) {
  const auth = req.headers?.authorization || '';
  if (!auth.startsWith('Bearer ')) return null;
  return auth.slice(7).trim();
}

export function requireAuth(db) {
  return (req, res, next) => {
    const token = extractBearer(req);
    const decoded = verifyToken(token);
    if (!decoded) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const user = db
      .prepare('SELECT id, email, name, role FROM users WHERE id = ?')
      .get(decoded.sub);
    if (!user) {
      return res.status(401).json({ error: 'Invalid user' });
    }
    req.user = user;
    next();
  };
}

export function optionalAuth(db) {
  return (req, _res, next) => {
    const token = extractBearer(req);
    const decoded = verifyToken(token);
    if (decoded) {
      const user = db
        .prepare('SELECT id, email, name, role FROM users WHERE id = ?')
        .get(decoded.sub);
      if (user) req.user = user;
    }
    next();
  };
}

export function requireRole(role) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    if (req.user.role !== role) {
      return res.status(403).json({ error: `Forbidden: ${role} role required` });
    }
    next();
  };
}
