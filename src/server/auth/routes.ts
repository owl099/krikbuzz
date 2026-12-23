import type { FastifyInstance } from 'fastify';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { users } from '../db/schema.js';
import { hashPassword, verifyPassword } from './password.js';

interface SignupBody {
  email?: unknown;
  password?: unknown;
  name?: unknown;
}

interface LoginBody {
  email?: unknown;
  password?: unknown;
}

function publicUser(user: { id: string; email: string; name: string; role: string }) {
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function registerAuthRoutes(app: FastifyInstance, db: Db) {
  app.post<{ Body: SignupBody }>('/api/auth/signup', async (request, reply) => {
    const { email, password, name } = request.body ?? {};

    if (!isNonEmptyString(email) || !email.includes('@')) {
      return reply.code(400).send({ error: 'A valid email is required' });
    }
    if (!isNonEmptyString(password) || password.length < 8) {
      return reply.code(400).send({ error: 'Password must be at least 8 characters' });
    }
    if (!isNonEmptyString(name)) {
      return reply.code(400).send({ error: 'Name is required' });
    }

    const normalizedEmail = email.trim().toLowerCase();

    const existing = await db.query.users.findFirst({ where: eq(users.email, normalizedEmail) });
    if (existing) {
      return reply.code(409).send({ error: 'Email is already registered' });
    }

    const passwordHash = await hashPassword(password);
    const [created] = await db
      .insert(users)
      .values({ email: normalizedEmail, passwordHash, name: name.trim(), role: 'fan' })
      .returning();

    if (!created) {
      return reply.code(500).send({ error: 'Failed to create user' });
    }

    const token = app.jwt.sign({
      sub: created.id,
      email: created.email,
      name: created.name,
      role: created.role as 'fan' | 'admin',
    });

    return reply.code(201).send({ token, user: publicUser(created) });
  });

  app.post<{ Body: LoginBody }>('/api/auth/login', async (request, reply) => {
    const { email, password } = request.body ?? {};

    if (!isNonEmptyString(email) || !isNonEmptyString(password)) {
      return reply.code(400).send({ error: 'Email and password are required' });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await db.query.users.findFirst({ where: eq(users.email, normalizedEmail) });
    if (!user) {
      return reply.code(401).send({ error: 'Invalid email or password' });
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      return reply.code(401).send({ error: 'Invalid email or password' });
    }

    const token = app.jwt.sign({
      sub: user.id,
      email: user.email,
      name: user.name,
      role: user.role as 'fan' | 'admin',
    });

    return reply.send({ token, user: publicUser(user) });
  });
}
