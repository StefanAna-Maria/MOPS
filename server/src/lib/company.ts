import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { Company, CompanyRole } from "@ocrinvoice/shared";
import { prisma } from "./prisma.js";

export const INVITE_CODE_LENGTH = 6;
export const INVITE_EXPIRY_DAYS = 7;
export const INVITE_EXPIRY_MS = INVITE_EXPIRY_DAYS * 24 * 60 * 60 * 1000;

export const JOIN_RATE_LIMIT_WINDOW_MS = 60_000;
export const JOIN_RATE_LIMIT_MAX_FAILURES = 5;

export const INVITE_SEND_WINDOW_MS = 60_000;
export const INVITE_SEND_MAX = 10;

type CompanyRecord = {
  id: string;
  cui: string;
  name: string;
  address: string;
  registrationNumber: string | null;
  vatPayer: boolean;
};

export function serializeCompany(company: CompanyRecord, role: CompanyRole): Company {
  return {
    id: company.id,
    cui: company.cui,
    name: company.name,
    address: company.address,
    registrationNumber: company.registrationNumber,
    vatPayer: company.vatPayer,
    role,
  };
}

export async function findUserCompany(userId: string): Promise<Company | null> {
  const membership = await prisma.companyMember.findUnique({
    where: { userId },
    include: { company: true },
  });
  if (!membership) {
    return null;
  }
  return serializeCompany(membership.company, membership.role as CompanyRole);
}

export function normalizeEmail(value: string) {
  return value.trim().toLowerCase();
}

export function isValidInviteEmail(value: string) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function generateInviteCode() {
  return randomInt(0, 10 ** INVITE_CODE_LENGTH)
    .toString()
    .padStart(INVITE_CODE_LENGTH, "0");
}

function digestWithSalt(salt: string, code: string) {
  return createHash("sha256").update(`${salt}:${code}`).digest("hex");
}

/** CA-21.8: stores only a per-invitation salted SHA-256 hash, never the plain code. */
export function hashInviteCode(code: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${digestWithSalt(salt, code)}`;
}

export function verifyInviteCode(code: string, storedHash: string) {
  const separator = storedHash.indexOf(":");
  if (separator <= 0) {
    return false;
  }
  const salt = storedHash.slice(0, separator);
  const expectedHex = storedHash.slice(separator + 1);
  const actualHex = digestWithSalt(salt, code);
  if (expectedHex.length !== actualHex.length) {
    return false;
  }
  return timingSafeEqual(Buffer.from(expectedHex, "hex"), Buffer.from(actualHex, "hex"));
}

function joinRateLimitKey(userId: string) {
  return `company-join:${userId}`;
}

function inviteSendRateLimitKey(userId: string) {
  return `company-invite:${userId}`;
}

export async function isJoinRateLimited(userId: string, now = Date.now()) {
  const row = await prisma.rateLimit.findUnique({ where: { key: joinRateLimitKey(userId) } });
  if (!row) {
    return false;
  }
  return now - Number(row.lastRequest) < JOIN_RATE_LIMIT_WINDOW_MS && row.count >= JOIN_RATE_LIMIT_MAX_FAILURES;
}

export async function recordFailedJoinAttempt(userId: string, now = Date.now()) {
  const key = joinRateLimitKey(userId);
  const existing = await prisma.rateLimit.findUnique({ where: { key } });
  if (!existing) {
    await prisma.rateLimit.create({
      data: { id: randomUUID(), key, count: 1, lastRequest: BigInt(now) },
    });
    return 1;
  }
  const withinWindow = now - Number(existing.lastRequest) < JOIN_RATE_LIMIT_WINDOW_MS;
  const nextCount = withinWindow ? existing.count + 1 : 1;
  await prisma.rateLimit.update({
    where: { key },
    data: { count: nextCount, lastRequest: BigInt(now) },
  });
  return nextCount;
}

export async function clearJoinRateLimit(userId: string) {
  await prisma.rateLimit.deleteMany({ where: { key: joinRateLimitKey(userId) } });
}

export async function consumeInviteSendSlot(userId: string, now = Date.now()) {
  const key = inviteSendRateLimitKey(userId);
  const existing = await prisma.rateLimit.findUnique({ where: { key } });
  if (!existing) {
    await prisma.rateLimit.create({
      data: { id: randomUUID(), key, count: 1, lastRequest: BigInt(now) },
    });
    return true;
  }
  const withinWindow = now - Number(existing.lastRequest) < INVITE_SEND_WINDOW_MS;
  if (withinWindow && existing.count >= INVITE_SEND_MAX) {
    return false;
  }
  await prisma.rateLimit.update({
    where: { key },
    data: { count: withinWindow ? existing.count + 1 : 1, lastRequest: BigInt(now) },
  });
  return true;
}
