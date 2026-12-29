import { Hono } from "hono";
import { isValidCui, normalizeCui } from "@ocrinvoice/shared";
import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { requireSession, type SessionVariables } from "../lib/session.js";
import { companyInvitationEmail, sendEmail } from "../lib/email.js";
import {
  INVITE_EXPIRY_MS,
  clearJoinRateLimit,
  consumeInviteSendSlot,
  findUserCompany,
  generateInviteCode,
  hashInviteCode,
  isJoinRateLimited,
  isValidInviteEmail,
  normalizeEmail,
  recordFailedJoinAttempt,
  serializeCompany,
  verifyInviteCode,
} from "../lib/company.js";

const company = new Hono<{ Variables: SessionVariables }>();

company.use("*", requireSession);

company.get("/", async (c) => {
  const user = c.get("user");
  const existing = await findUserCompany(user.id);
  return c.json({ company: existing });
});

// CA-21.2: lets the app check whether a CUI is already registered before asking for company details or an invite code.
company.get("/lookup", async (c) => {
  const rawCui = c.req.query("cui") ?? "";
  const cui = normalizeCui(rawCui);
  if (!isValidCui(cui)) {
    return c.json({ code: "INVALID_CUI" }, 400);
  }
  const existing = await prisma.company.findUnique({
    where: { cui },
    select: { name: true },
  });
  if (!existing) {
    return c.json({ exists: false });
  }
  return c.json({ exists: true, companyName: existing.name });
});

// CA-21.1 / CA-21.2: the first user to register a CUI creates the company and becomes its ADMIN.
company.post("/", async (c) => {
  const user = c.get("user");
  const body = await c.req.json().catch(() => null);

  const cui = typeof body?.cui === "string" ? normalizeCui(body.cui) : "";
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const address = typeof body?.address === "string" ? body.address.trim() : "";
  const registrationNumber =
    typeof body?.registrationNumber === "string" && body.registrationNumber.trim()
      ? body.registrationNumber.trim()
      : null;
  const vatPayer = body?.vatPayer === true;

  if (!isValidCui(cui)) {
    return c.json({ code: "INVALID_CUI" }, 400);
  }
  if (!name || name.length > 200 || !address || address.length > 300) {
    return c.json({ code: "INVALID_COMPANY" }, 400);
  }
  if (registrationNumber && registrationNumber.length > 30) {
    return c.json({ code: "INVALID_COMPANY" }, 400);
  }

  const membership = await prisma.companyMember.findUnique({ where: { userId: user.id } });
  if (membership) {
    return c.json({ code: "COMPANY_ALREADY_EXISTS" }, 409);
  }

  const existingByCui = await prisma.company.findUnique({
    where: { cui },
    select: { name: true },
  });
  if (existingByCui) {
    return c.json({ code: "COMPANY_CUI_ALREADY_EXISTS", companyName: existingByCui.name }, 409);
  }

  try {
    const created = await prisma.company.create({
      data: {
        cui,
        name,
        address,
        registrationNumber,
        vatPayer,
        members: {
          create: {
            userId: user.id,
            role: "ADMIN",
          },
        },
      },
    });
    return c.json({ company: serializeCompany(created, "ADMIN") }, 201);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const concurrent = await prisma.company.findUnique({ where: { cui }, select: { name: true } });
      if (concurrent) {
        return c.json({ code: "COMPANY_CUI_ALREADY_EXISTS", companyName: concurrent.name }, 409);
      }
      return c.json({ code: "COMPANY_ALREADY_EXISTS" }, 409);
    }
    throw error;
  }
});

// CA-21.6 / CA-21.7 / CA-21.8 / CA-21.9: an administrator invites a colleague by email with a one-time hashed code.
company.post("/invitations", async (c) => {
  const user = c.get("user");
  const membership = await prisma.companyMember.findUnique({
    where: { userId: user.id },
    include: { company: true },
  });
  if (!membership || membership.role !== "ADMIN") {
    return c.json({ code: "FORBIDDEN" }, 403);
  }

  const body = await c.req.json().catch(() => null);
  const email = typeof body?.email === "string" ? normalizeEmail(body.email) : "";
  if (!isValidInviteEmail(email)) {
    return c.json({ code: "INVALID_EMAIL" }, 400);
  }
  if (email === normalizeEmail(user.email)) {
    return c.json({ code: "CANNOT_INVITE_SELF" }, 400);
  }

  const existingMember = await prisma.companyMember.findFirst({
    where: {
      companyId: membership.companyId,
      user: { email: { equals: email, mode: "insensitive" } },
    },
    select: { id: true },
  });
  if (existingMember) {
    return c.json({ code: "ALREADY_A_MEMBER" }, 409);
  }

  const allowed = await consumeInviteSendSlot(user.id);
  if (!allowed) {
    return c.json({ code: "TOO_MANY_ATTEMPTS" }, 429);
  }

  const code = generateInviteCode();
  const codeHash = hashInviteCode(code);
  const expiresAt = new Date(Date.now() + INVITE_EXPIRY_MS);

  // A new invitation for the same colleague replaces any older unused one for this company.
  const invitation = await prisma.$transaction(async (tx) => {
    await tx.companyInvitation.deleteMany({
      where: { companyId: membership.companyId, email, usedAt: null },
    });
    return tx.companyInvitation.create({
      data: {
        companyId: membership.companyId,
        invitedById: user.id,
        email,
        codeHash,
        expiresAt,
      },
    });
  });

  if (process.env.NODE_ENV === "development") {
    console.log(`[company-invite] ${membership.company.name} (${membership.company.cui}) -> ${email}: ${code}`);
  }

  try {
    await sendEmail(companyInvitationEmail(email, membership.company.name, membership.company.cui, code));
  } catch {
    await prisma.companyInvitation.delete({ where: { id: invitation.id } }).catch(() => {});
    return c.json({ code: "EMAIL_SEND_FAILED" }, 502);
  }

  return c.json(
    {
      invitation: {
        id: invitation.id,
        email: invitation.email,
        expiresAt: invitation.expiresAt.toISOString(),
      },
    },
    201,
  );
});

// CA-21.2 / CA-21.3 / CA-21.4 / CA-21.5 / CA-21.7: join an existing company as EMPLOYEE using an email invite code.
company.post("/join", async (c) => {
  const user = c.get("user");
  const membership = await prisma.companyMember.findUnique({ where: { userId: user.id } });
  if (membership) {
    return c.json({ code: "COMPANY_ALREADY_EXISTS" }, 409);
  }

  const body = await c.req.json().catch(() => null);
  const cui = typeof body?.cui === "string" ? normalizeCui(body.cui) : "";
  const code = typeof body?.code === "string" ? body.code.trim() : "";

  if (!isValidCui(cui)) {
    return c.json({ code: "INVALID_CUI" }, 400);
  }

  if (await isJoinRateLimited(user.id)) {
    return c.json({ code: "TOO_MANY_ATTEMPTS" }, 429);
  }

  if (!code) {
    await recordFailedJoinAttempt(user.id);
    return c.json({ code: "INVALID_INVITE_CODE" }, 400);
  }

  const targetCompany = await prisma.company.findUnique({ where: { cui } });
  if (!targetCompany) {
    await recordFailedJoinAttempt(user.id);
    return c.json({ code: "INVALID_INVITE_CODE" }, 400);
  }

  const userEmail = normalizeEmail(user.email);
  const invitations = await prisma.companyInvitation.findMany({
    where: { companyId: targetCompany.id, email: userEmail },
    orderBy: { createdAt: "desc" },
  });

  const now = new Date();
  let matchedStatus: "valid" | "used" | "expired" | null = null;
  let validInvitationId: string | null = null;

  for (const invitation of invitations) {
    if (!verifyInviteCode(code, invitation.codeHash)) {
      continue;
    }
    if (invitation.usedAt !== null) {
      matchedStatus ??= "used";
      continue;
    }
    if (invitation.expiresAt <= now) {
      matchedStatus ??= "expired";
      continue;
    }
    matchedStatus = "valid";
    validInvitationId = invitation.id;
    break;
  }

  if (matchedStatus !== "valid" || !validInvitationId) {
    await recordFailedJoinAttempt(user.id);
    if (matchedStatus === "used") {
      return c.json({ code: "INVITE_CODE_USED" }, 400);
    }
    if (matchedStatus === "expired") {
      return c.json({ code: "INVITE_CODE_EXPIRED" }, 400);
    }
    return c.json({ code: "INVALID_INVITE_CODE" }, 400);
  }

  try {
    const joined = await prisma.$transaction(async (tx) => {
      const consumed = await tx.companyInvitation.updateMany({
        where: { id: validInvitationId, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now, usedById: user.id },
      });
      if (consumed.count === 0) {
        return false;
      }
      await tx.companyMember.create({
        data: {
          companyId: targetCompany.id,
          userId: user.id,
          role: "EMPLOYEE",
        },
      });
      return true;
    });

    if (!joined) {
      await recordFailedJoinAttempt(user.id);
      return c.json({ code: "INVITE_CODE_USED" }, 400);
    }
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return c.json({ code: "COMPANY_ALREADY_EXISTS" }, 409);
    }
    throw error;
  }

  await clearJoinRateLimit(user.id);
  return c.json({ company: serializeCompany(targetCompany, "EMPLOYEE") }, 200);
});

export default company;
