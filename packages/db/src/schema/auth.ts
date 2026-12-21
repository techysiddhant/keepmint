import type { UserPreferences } from '@keepmint/core'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
} from 'drizzle-orm/pg-core'
import { approvalStatus, importAccess, userRole } from './enums'

// Better Auth core tables (+ admin plugin fields). Property names must match
// Better Auth's field names; columns become snake_case through `casing`.

export const user = pgTable('user', {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),

  // admin plugin
  role: userRole().notNull().default('user'),
  banned: boolean().notNull().default(false),
  banReason: text(),
  banExpires: timestamp({ withTimezone: true }),

  // Keepmint
  timezone: text().notNull().default('UTC'),
  aiEnabled: boolean().notNull().default(true),
  dailyAiLimit: integer(),
  dailyAiLimitUntil: timestamp({ withTimezone: true }),
  /** `waiting`: signed up past the limit; can't log in until an admin approves. */
  approvalStatus: approvalStatus().notNull().default('approved'),
  approvedAt: timestamp({ withTimezone: true }),
  /** The admin who approved a waiting account (null when it got in by itself). */
  approvedBy: text(),
  /** When the "You're in" email went out (null: not sent yet, or it failed). */
  approvalEmailedAt: timestamp({ withTimezone: true }),
  importAccess: importAccess().notNull().default('none'),
  importAiAllowance: integer().notNull().default(0),
  importAiUsed: integer().notNull().default(0),
  preferences: jsonb()
    // Settings → AI & sorting; read with resolvePreferences() so missing keys get defaults.
    .$type<Partial<UserPreferences>>()
    .notNull()
    .default(sql`'{}'::jsonb`),
  lastActiveAt: timestamp({ withTimezone: true }),
  // Consent to the Terms and Privacy Policy (DPDP Act): set by the server at sign-up.
  termsAcceptedAt: timestamp({ withTimezone: true }),
  termsVersion: text(),
  // Soft delete: set when the account is closed. Rows are never hard-deleted (a trigger
  // blocks it); a deleted user can't log in and their data stays for records.
  deletedAt: timestamp({ withTimezone: true }),
})

export const session = pgTable(
  'session',
  {
    id: text().primaryKey(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    token: text().notNull().unique(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    ipAddress: text(),
    userAgent: text(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    impersonatedBy: text(),
  },
  (t) => [index().on(t.userId)],
)

export const account = pgTable(
  'account',
  {
    id: text().primaryKey(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    userId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    refreshTokenExpiresAt: timestamp({ withTimezone: true }),
    scope: text(),
    password: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.userId)],
)

export const verification = pgTable(
  'verification',
  {
    id: text().primaryKey(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index().on(t.identifier)],
)

/**
 * Better Auth's request counters (one row per IP + endpoint), shared by every server
 * instance. Holds no user data. Better Auth deletes rows whose window has passed; the
 * founder approved that pruning on 2 Nov 2026 (it's the one automatic delete allowed).
 */
export const rateLimit = pgTable('rate_limit', {
  id: text().primaryKey(),
  key: text().notNull().unique(),
  count: integer().notNull(),
  lastRequest: bigint({ mode: 'number' }).notNull(),
})
