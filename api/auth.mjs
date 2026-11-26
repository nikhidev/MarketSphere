import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { pool, Problem, transaction } from './db.mjs';
import { z } from 'zod';

export const credentials = z.object({ email: z.email().max(254).transform(email => email.toLowerCase()), password: z.string().min(10).max(128) });
const hashToken = token => createHash('sha256').update(token).digest('hex');
export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return salt + ':' + scryptSync(password, salt, 64).toString('hex');
}
const invalidHash = hashPassword('unregistered account placeholder');
export async function login(email, password) {
  const { rows: [account] } = await pool.query('SELECT * FROM accounts WHERE email=$1', [email]);
  const known = account?.password_hash || invalidHash;
  const actual = hashPassword(password, known.split(':')[0]);
  if (!timingSafeEqual(Buffer.from(known), Buffer.from(actual)) || !account) throw new Problem(401, 'Invalid email or password');
  return account;
}
function tokenFrom(req) {
  const cookie = req.headers.cookie?.split(';').map(item => item.trim()).find(item => item.startsWith('ms_session='));
  return cookie?.slice(11) || '';
}
export async function setSession(req, res, account, rotate = false) {
  const token = randomBytes(32).toString('hex');
  await transaction(async db => {
    if (rotate) {
      const replaced = await db.query('DELETE FROM sessions WHERE token_hash=$1 AND expires_at > now()', [hashToken(tokenFrom(req))]);
      if (!replaced.rowCount) throw new Problem(401, 'Session expired');
    }
    await db.query("INSERT INTO sessions VALUES ($1,$2,now()+interval '8 hours')", [hashToken(token), account.id]);
  });
  res.cookie('ms_session', token, { maxAge: 28800000, httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === 'true' });
  res.json({ id: account.id, email: account.email, role: account.role });
}
export async function logout(req, res) {
  await pool.query('DELETE FROM sessions WHERE token_hash=$1', [hashToken(tokenFrom(req))]);
  res.clearCookie('ms_session', { httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === 'true' }).status(204).end();
}
export function allow(...roles) {
  return async (req, _res, next) => {
    const { rows: [account] } = await pool.query(
      'SELECT a.id,a.email,a.role FROM accounts a JOIN sessions s ON a.id=s.account_id WHERE token_hash=$1 AND expires_at > now()', [hashToken(tokenFrom(req))]);
    if (!account) throw new Problem(401, 'Sign in to continue');
    if (roles.length && !roles.includes(account.role)) throw new Problem(403, 'This role cannot perform that action');
    req.account = account;
    next();
  };
}
