import { eq } from 'drizzle-orm';
import { db } from './index.ts';
import { users } from './schema.ts';

export interface DbUserRecord {
  id: number;
  uid: string;
  email: string;
  role: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Atomically inserts or updates a Firebase-authenticated user record by UID.
 * Never trusts role elevations from client requests; defaults new accounts to VIEWER.
 */
export async function getOrCreateUser(uid: string, email: string): Promise<DbUserRecord> {
  try {
    const result = await db
      .insert(users)
      .values({ uid, email })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, updatedAt: new Date() },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getUserByUid(uid: string): Promise<DbUserRecord | null> {
  try {
    const rows = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database user lookup failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}
