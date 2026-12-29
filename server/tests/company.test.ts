import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import app from "../src/index.js";
import { prisma } from "../src/lib/prisma.js";
import { clearSentEmails, sentEmails } from "../src/lib/email.js";
import { createSignedInUser, get, lastCodeSentTo, resetDatabase, send, uniqueEmail } from "./helpers.js";

const validCompany = {
  cui: "RO 14399840",
  name: "Exemplu SRL",
  address: "Str. Exemplu nr. 1, București",
};

const secondValidCui = "RO 123456789";

beforeEach(async () => {
  await resetDatabase();
  clearSentEmails();
});

async function createCompanyWithAdmin() {
  const admin = await createSignedInUser({ usageType: "COMPANY" });
  const response = await send("POST", "/api/company", validCompany, { cookie: admin.cookie });
  const body = await response.json();
  return { admin, company: body.company };
}

describe("company", () => {
  it("returns 401 without a session", async () => {
    expect((await get("/api/company")).status).toBe(401);
    expect((await get("/api/company/lookup?cui=14399840")).status).toBe(401);
    expect((await send("POST", "/api/company", validCompany)).status).toBe(401);
    expect((await send("POST", "/api/company/invitations", { email: "a@b.com" })).status).toBe(401);
    expect((await send("POST", "/api/company/join", { cui: "14399840", code: "123456" })).status).toBe(401);
  });

  it("CA-21.1: saves a valid company with the CUI normalized and makes the creator ADMIN", async () => {
    const { cookie } = await createSignedInUser({ usageType: "COMPANY" });

    const response = await send("POST", "/api/company", { ...validCompany, vatPayer: true }, { cookie });

    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.company.cui).toBe("14399840");
    expect(body.company.name).toBe("Exemplu SRL");
    expect(body.company.registrationNumber).toBeNull();
    expect(body.company.vatPayer).toBe(true);
    expect(body.company.role).toBe("ADMIN");
  });

  it("uses false for VAT payer when it is not sent", async () => {
    const { cookie } = await createSignedInUser();

    const body = await (await send("POST", "/api/company", validCompany, { cookie })).json();

    expect(body.company.vatPayer).toBe(false);
  });

  it("rejects a CUI with a wrong control digit", async () => {
    const { cookie } = await createSignedInUser();

    const response = await send("POST", "/api/company", { ...validCompany, cui: "14399841" }, { cookie });

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("INVALID_CUI");
  });

  it.each([
    ["the name is missing", { ...validCompany, name: "" }],
    ["the address is missing", { ...validCompany, address: "  " }],
    ["the registration number is too long", { ...validCompany, registrationNumber: "J".repeat(31) }],
  ])("rejects the company when %s", async (_reason, company) => {
    const { cookie } = await createSignedInUser();

    const response = await send("POST", "/api/company", company, { cookie });

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("INVALID_COMPANY");
  });

  it("rejects a request body that is not valid JSON", async () => {
    const { cookie } = await createSignedInUser();

    const response = await app.request("/api/company", {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: "{not json",
    });

    expect(response.status).toBe(400);
  });

  it("allows only one company per account", async () => {
    const { cookie } = await createSignedInUser();
    await send("POST", "/api/company", validCompany, { cookie });

    const response = await send(
      "POST",
      "/api/company",
      { ...validCompany, cui: secondValidCui, name: "Alta SRL" },
      { cookie },
    );

    expect(response.status).toBe(409);
    expect((await response.json()).code).toBe("COMPANY_ALREADY_EXISTS");
  });

  it("returns the company and role in GET /api/company and GET /api/me", async () => {
    const { cookie } = await createSignedInUser();
    await send("POST", "/api/company", validCompany, { cookie });

    const company = await (await get("/api/company", { cookie })).json();
    const me = await (await get("/api/me", { cookie })).json();

    expect(company.company.name).toBe("Exemplu SRL");
    expect(company.company.role).toBe("ADMIN");
    expect(me.company.name).toBe("Exemplu SRL");
    expect(me.company.role).toBe("ADMIN");
  });

  it("does not show one user's company to another user", async () => {
    const owner = await createSignedInUser();
    await send("POST", "/api/company", validCompany, { cookie: owner.cookie });
    const other = await createSignedInUser();

    const body = await (await get("/api/company", { cookie: other.cookie })).json();

    expect(body.company).toBeNull();
  });

  it("CA-21.2: rejects creating a second company with an already registered CUI and lookup reports it exists", async () => {
    const { admin } = await createCompanyWithAdmin();
    const other = await createSignedInUser();

    const lookupNew = await get(`/api/company/lookup?cui=${encodeURIComponent(secondValidCui)}`, {
      cookie: other.cookie,
    });
    expect(lookupNew.status).toBe(200);
    expect(await lookupNew.json()).toEqual({ exists: false });

    const lookupExisting = await get("/api/company/lookup?cui=14399840", { cookie: other.cookie });
    expect(lookupExisting.status).toBe(200);
    expect(await lookupExisting.json()).toEqual({ exists: true, companyName: "Exemplu SRL" });

    const createDuplicate = await send(
      "POST",
      "/api/company",
      { cui: "14399840", name: "Alta Denumire SRL", address: "Alta Strada" },
      { cookie: other.cookie },
    );
    expect(createDuplicate.status).toBe(409);
    const body = await createDuplicate.json();
    expect(body.code).toBe("COMPANY_CUI_ALREADY_EXISTS");
    expect(body.companyName).toBe("Exemplu SRL");
    expect(await prisma.company.count()).toBe(1);
    expect((await (await get("/api/company", { cookie: admin.cookie })).json()).company.role).toBe("ADMIN");
  });

  it("rejects lookup with an invalid CUI", async () => {
    const { cookie } = await createSignedInUser();

    const response = await get("/api/company/lookup?cui=14399841", { cookie });

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("INVALID_CUI");
  });
});

describe("company invitations (US-21)", () => {
  it("CA-21.6 / CA-21.7 / CA-21.8: admin invites colleague by email; code is hashed and expires in 7 days", async () => {
    const { admin, company } = await createCompanyWithAdmin();
    const colleagueEmail = uniqueEmail();

    const response = await send("POST", "/api/company/invitations", { email: colleagueEmail.toUpperCase() }, {
      cookie: admin.cookie,
    });

    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.invitation.email).toBe(colleagueEmail);
    expect(body.invitation.code).toBeUndefined();

    const mails = sentEmails().filter((mail) => mail.to === colleagueEmail);
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toContain("Exemplu SRL");
    expect(mails[0].text).toContain("Exemplu SRL");
    const code = lastCodeSentTo(colleagueEmail);
    expect(code).toMatch(/^\d{6}$/);

    // CA-21.8: DB stores only a hash, never the plain code.
    const stored = await prisma.companyInvitation.findUniqueOrThrow({ where: { id: body.invitation.id } });
    expect(stored.companyId).toBe(company.id);
    expect(stored.codeHash).not.toContain(code!);
    expect(stored.codeHash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{64}$/);

    // CA-21.7: expires in 7 days.
    const days = (stored.expiresAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThanOrEqual(7.01);
  });

  it("CA-21.3: colleague joins as EMPLOYEE with the right code and can use the company context", async () => {
    const { admin } = await createCompanyWithAdmin();
    const colleague = await createSignedInUser();

    await send("POST", "/api/company/invitations", { email: colleague.email }, { cookie: admin.cookie });
    const code = lastCodeSentTo(colleague.email)!;

    const joinResponse = await send("POST", "/api/company/join", { cui: "14399840", code }, {
      cookie: colleague.cookie,
    });

    expect(joinResponse.status).toBe(200);
    const joined = await joinResponse.json();
    expect(joined.company.name).toBe("Exemplu SRL");
    expect(joined.company.role).toBe("EMPLOYEE");

    const me = await (await get("/api/me", { cookie: colleague.cookie })).json();
    expect(me.company.name).toBe("Exemplu SRL");
    expect(me.company.role).toBe("EMPLOYEE");

    // Company profile works for documents too.
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Bucharest" }).format(new Date());
    const docResponse = await send(
      "POST",
      "/api/documents/manual",
      { clientRequestId: randomUUID(), context: "company", description: "Papetărie", amount: "25", date: today },
      { cookie: colleague.cookie },
    );
    expect(docResponse.status).toBe(201);
  });

  it("CA-21.4: rejects a wrong code and does not add the user to the company", async () => {
    const { admin } = await createCompanyWithAdmin();
    const colleague = await createSignedInUser();
    await send("POST", "/api/company/invitations", { email: colleague.email }, { cookie: admin.cookie });
    const realCode = lastCodeSentTo(colleague.email)!;
    const wrongCode = realCode === "000000" ? "111111" : "000000";

    const response = await send("POST", "/api/company/join", { cui: "14399840", code: wrongCode }, {
      cookie: colleague.cookie,
    });

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("INVALID_INVITE_CODE");
    expect((await (await get("/api/company", { cookie: colleague.cookie })).json()).company).toBeNull();
  });

  it("CA-21.4 / CA-21.7: rejects an expired code", async () => {
    const { admin } = await createCompanyWithAdmin();
    const colleague = await createSignedInUser();
    const inviteRes = await send("POST", "/api/company/invitations", { email: colleague.email }, {
      cookie: admin.cookie,
    });
    const { invitation } = await inviteRes.json();
    const code = lastCodeSentTo(colleague.email)!;

    await prisma.companyInvitation.update({
      where: { id: invitation.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const response = await send("POST", "/api/company/join", { cui: "14399840", code }, {
      cookie: colleague.cookie,
    });

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("INVITE_CODE_EXPIRED");
    expect((await (await get("/api/company", { cookie: colleague.cookie })).json()).company).toBeNull();
  });

  it("CA-21.4 / CA-21.7: code works only once (cannot be reused)", async () => {
    const { admin } = await createCompanyWithAdmin();
    const colleague = await createSignedInUser();
    await send("POST", "/api/company/invitations", { email: colleague.email }, { cookie: admin.cookie });
    const code = lastCodeSentTo(colleague.email)!;

    expect((await send("POST", "/api/company/join", { cui: "14399840", code }, { cookie: colleague.cookie })).status).toBe(200);

    // Even if the membership were removed later, the used code cannot be used again.
    await prisma.companyMember.deleteMany({ where: { user: { email: colleague.email } } });

    const secondTry = await send("POST", "/api/company/join", { cui: "14399840", code }, {
      cookie: colleague.cookie,
    });
    expect(secondTry.status).toBe(400);
    expect((await secondTry.json()).code).toBe("INVITE_CODE_USED");
    expect((await (await get("/api/company", { cookie: colleague.cookie })).json()).company).toBeNull();
  });

  it("CA-21.7: code only works for the invited email address", async () => {
    const { admin } = await createCompanyWithAdmin();
    const invited = await createSignedInUser();
    const intruder = await createSignedInUser();

    await send("POST", "/api/company/invitations", { email: invited.email }, { cookie: admin.cookie });
    const code = lastCodeSentTo(invited.email)!;

    const response = await send("POST", "/api/company/join", { cui: "14399840", code }, {
      cookie: intruder.cookie,
    });

    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("INVALID_INVITE_CODE");
    expect((await (await get("/api/company", { cookie: intruder.cookie })).json()).company).toBeNull();

    // The actually invited user can still use it.
    const validResponse = await send("POST", "/api/company/join", { cui: "14399840", code }, {
      cookie: invited.cookie,
    });
    expect(validResponse.status).toBe(200);
  });

  it("CA-21.7: sending a new invitation replaces the old unused code for the same colleague", async () => {
    const { admin } = await createCompanyWithAdmin();
    const colleague = await createSignedInUser();

    await send("POST", "/api/company/invitations", { email: colleague.email }, { cookie: admin.cookie });
    const firstCode = lastCodeSentTo(colleague.email)!;
    await send("POST", "/api/company/invitations", { email: colleague.email }, { cookie: admin.cookie });
    const secondCode = lastCodeSentTo(colleague.email)!;

    if (firstCode !== secondCode) {
      const oldAttempt = await send("POST", "/api/company/join", { cui: "14399840", code: firstCode }, {
        cookie: colleague.cookie,
      });
      expect(oldAttempt.status).toBe(400);
      expect((await oldAttempt.json()).code).toBe("INVALID_INVITE_CODE");
    }

    const newAttempt = await send("POST", "/api/company/join", { cui: "14399840", code: secondCode }, {
      cookie: colleague.cookie,
    });
    expect(newAttempt.status).toBe(200);
  });

  it("CA-21.5: blocks further attempts with 429 TOO_MANY_ATTEMPTS after too many wrong codes", async () => {
    const { admin } = await createCompanyWithAdmin();
    const colleague = await createSignedInUser();
    await send("POST", "/api/company/invitations", { email: colleague.email }, { cookie: admin.cookie });
    const realCode = lastCodeSentTo(colleague.email)!;
    const wrongCode = realCode === "000000" ? "111111" : "000000";

    for (let i = 0; i < 5; i++) {
      const res = await send("POST", "/api/company/join", { cui: "14399840", code: wrongCode }, {
        cookie: colleague.cookie,
      });
      expect(res.status).toBe(400);
    }

    const blocked = await send("POST", "/api/company/join", { cui: "14399840", code: realCode }, {
      cookie: colleague.cookie,
    });
    expect(blocked.status).toBe(429);
    expect((await blocked.json()).code).toBe("TOO_MANY_ATTEMPTS");
    expect((await (await get("/api/company", { cookie: colleague.cookie })).json()).company).toBeNull();
  });

  it("CA-21.9: refuses invitation requests from an employee or a user without a company with 403", async () => {
    const { admin } = await createCompanyWithAdmin();
    const employee = await createSignedInUser();
    const outsider = await createSignedInUser();

    await send("POST", "/api/company/invitations", { email: employee.email }, { cookie: admin.cookie });
    const code = lastCodeSentTo(employee.email)!;
    await send("POST", "/api/company/join", { cui: "14399840", code }, { cookie: employee.cookie });
    clearSentEmails();

    const employeeRes = await send("POST", "/api/company/invitations", { email: uniqueEmail() }, {
      cookie: employee.cookie,
    });
    expect(employeeRes.status).toBe(403);
    expect((await employeeRes.json()).code).toBe("FORBIDDEN");

    const outsiderRes = await send("POST", "/api/company/invitations", { email: uniqueEmail() }, {
      cookie: outsider.cookie,
    });
    expect(outsiderRes.status).toBe(403);
    expect((await outsiderRes.json()).code).toBe("FORBIDDEN");
    expect(sentEmails()).toHaveLength(0);
  });

  it("validates invitation email, rejects inviting self or an existing member", async () => {
    const { admin } = await createCompanyWithAdmin();
    const employee = await createSignedInUser();

    const badEmail = await send("POST", "/api/company/invitations", { email: "not-an-email" }, {
      cookie: admin.cookie,
    });
    expect(badEmail.status).toBe(400);
    expect((await badEmail.json()).code).toBe("INVALID_EMAIL");

    const selfInvite = await send("POST", "/api/company/invitations", { email: admin.email }, {
      cookie: admin.cookie,
    });
    expect(selfInvite.status).toBe(400);
    expect((await selfInvite.json()).code).toBe("CANNOT_INVITE_SELF");

    await send("POST", "/api/company/invitations", { email: employee.email }, { cookie: admin.cookie });
    const code = lastCodeSentTo(employee.email)!;
    await send("POST", "/api/company/join", { cui: "14399840", code }, { cookie: employee.cookie });

    const duplicateMember = await send("POST", "/api/company/invitations", { email: employee.email }, {
      cookie: admin.cookie,
    });
    expect(duplicateMember.status).toBe(409);
    expect((await duplicateMember.json()).code).toBe("ALREADY_A_MEMBER");
  });
});
