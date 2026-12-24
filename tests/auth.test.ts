import { describe, expect, it, beforeAll, afterAll, beforeEach } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import { buildApp } from '../src/server/app.js';
import { WsHub } from '../src/server/ws/hub.js';
import { users } from '../src/server/db/schema.js';
import { hashPassword } from '../src/server/auth/password.js';
import { getTestDb, truncateAll } from './setup/db.js';

describe('auth: signup, login, roles', () => {
  const { db, close } = getTestDb();
  let app: FastifyInstance;

  beforeAll(async () => {
    const hub = new WsHub(async () => []);
    app = await buildApp({ db, hub, jwtSecret: 'test-secret' });
  });

  afterAll(async () => {
    await app.close();
    await close();
  });

  beforeEach(async () => {
    await truncateAll(db);
  });

  it('signs up a fan, lowercases the email, and never returns the password hash', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'Fan@Example.com', password: 'hunter22', name: 'Fan One' },
    });

    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.token).toBeTypeOf('string');
    expect(body.user.email).toBe('fan@example.com');
    expect(body.user.role).toBe('fan');
    expect(body.user).not.toHaveProperty('passwordHash');
    expect(body.user).not.toHaveProperty('password_hash');
    expect(body.user).not.toHaveProperty('password');
  });

  it('rejects a duplicate email with 409, case-insensitively', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'dup@example.com', password: 'hunter22', name: 'First' },
    });
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'DUP@Example.com', password: 'different1', name: 'Second' },
    });
    expect(res.statusCode).toBe(409);
  });

  it('logs in with correct credentials and rejects wrong ones', async () => {
    await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'login@example.com', password: 'correct-horse', name: 'Login Test' },
    });

    const good = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'LOGIN@example.com', password: 'correct-horse' },
    });
    expect(good.statusCode).toBe(200);
    expect(good.json().token).toBeTypeOf('string');

    const bad = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'login@example.com', password: 'wrong-password' },
    });
    expect(bad.statusCode).toBe(401);
  });

  it('enforces fan/admin roles server-side on a protected route', async () => {
    const fanSignup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'fan2@example.com', password: 'hunter22', name: 'Fan Two' },
    });
    const fanToken = fanSignup.json().token;

    const noToken = await app.inject({ method: 'GET', url: '/api/admin/ping' });
    expect(noToken.statusCode).toBe(401);

    const asFan = await app.inject({
      method: 'GET',
      url: '/api/admin/ping',
      headers: { authorization: `Bearer ${fanToken}` },
    });
    expect(asFan.statusCode).toBe(403);

    const passwordHash = await hashPassword('admin-pass');
    const [admin] = await db
      .insert(users)
      .values({ email: 'admin@example.com', passwordHash, name: 'Admin', role: 'admin' })
      .returning();
    if (!admin) throw new Error('failed to insert admin user');

    const adminLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@example.com', password: 'admin-pass' },
    });
    const adminToken = adminLogin.json().token;

    const asAdmin = await app.inject({
      method: 'GET',
      url: '/api/admin/ping',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(asAdmin.statusCode).toBe(200);
    expect(asAdmin.json()).toEqual({ ok: true });

    // sanity: signup never creates admins
    const dbUser = await db.query.users.findFirst({ where: eq(users.email, 'fan2@example.com') });
    expect(dbUser?.role).toBe('fan');
    expect(admin.role).toBe('admin');
  });

  it('issues tokens that expire, and rejects an expired one with 401', async () => {
    const signup = await app.inject({
      method: 'POST',
      url: '/api/auth/signup',
      payload: { email: 'expiry@example.com', password: 'hunter22', name: 'Expiry Test' },
    });
    const { user } = signup.json();

    const expiredToken = app.jwt.sign(
      { sub: user.id, email: user.email, name: user.name, role: user.role },
      { expiresIn: '1ms' },
    );
    await new Promise((resolve) => setTimeout(resolve, 20));

    const res = await app.inject({
      method: 'GET',
      url: '/api/admin/ping',
      headers: { authorization: `Bearer ${expiredToken}` },
    });
    expect(res.statusCode).toBe(401);
  });
});
