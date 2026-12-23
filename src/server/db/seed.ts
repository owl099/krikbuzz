import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { fileURLToPath } from 'node:url';
import { createDb } from './client.js';
import { users } from './schema.js';
import { hashPassword } from '../auth/password.js';

export async function seedAdmin(databaseUrl: string, admin: { email: string; password: string; name: string }) {
  const { db, sql } = createDb(databaseUrl);
  try {
    const normalizedEmail = admin.email.trim().toLowerCase();
    const existing = await db.query.users.findFirst({ where: eq(users.email, normalizedEmail) });
    if (existing) {
      if (existing.role !== 'admin') {
        await db.update(users).set({ role: 'admin' }).where(eq(users.id, existing.id));
      }
      return;
    }
    const passwordHash = await hashPassword(admin.password);
    await db.insert(users).values({
      email: normalizedEmail,
      passwordHash,
      name: admin.name,
      role: 'admin',
    });
  } finally {
    await sql.end();
  }
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const databaseUrl = process.env.DATABASE_URL;
  const email = process.env.ADMIN_EMAIL;
  const password = process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME ?? 'Admin';
  if (!databaseUrl || !email || !password) {
    throw new Error('DATABASE_URL, ADMIN_EMAIL and ADMIN_PASSWORD are required');
  }
  await seedAdmin(databaseUrl, { email, password, name });
  console.log(`Admin user ensured: ${email}`);
}
