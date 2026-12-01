import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "../src/lib/prisma.js";
import { createSignedInUser, get, resetDatabase, send } from "./helpers.js";

function todayIso() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Bucharest" }).format(new Date());
}

function addDays(isoDate: string, days: number) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** What the edit screen sends: every field of the form. */
function edit(extra: Record<string, unknown> = {}) {
  return {
    merchant: "Piața Obor",
    amount: "25,40",
    date: todayIso(),
    category: "GROCERIES",
    paymentMethod: "CARD",
    note: "legume",
    ...extra,
  };
}

function patch(id: string, body: unknown, cookie?: string) {
  return send("PATCH", `/api/documents/${id}`, body, { cookie });
}

async function addExpense(cookie: string, extra: Record<string, unknown> = {}) {
  const response = await send(
    "POST",
    "/api/documents/manual",
    { clientRequestId: randomUUID(), description: "Greșit", amount: "10", date: todayIso(), ...extra },
    { cookie },
  );
  return (await response.json()).document as { id: string };
}

/** A scanned receipt with two products, saved the way US-11 saves it. */
async function addScannedReceipt(email: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { email } });
  const fileId = randomUUID().replace(/-/g, "");
  await prisma.file.create({
    data: {
      id: fileId,
      userId: user.id,
      originalName: "receipt.jpg",
      mimeType: "image/jpeg",
      size: 12,
      storageKey: `${user.id}/${fileId}.jpg`,
      ocrResult: { create: { status: "DONE" } },
    },
  });
  const document = await prisma.document.create({
    data: {
      userId: user.id,
      type: "SCANNED",
      merchant: "Carrefour",
      date: new Date(`${todayIso()}T00:00:00.000Z`),
      time: "17:58",
      total: "30.00",
      category: "GROCERIES",
      paymentMethod: "CARD",
      clientRequestId: `scan-${fileId}`,
      fileId,
      lines: {
        create: [
          { position: 1, name: "Pâine", amount: "10.00", category: "GROCERIES" },
          { position: 2, name: "Lapte", amount: "20.00", category: "GROCERIES" },
        ],
      },
    },
  });
  return { id: document.id, fileId };
}

async function savedDocument(id: string) {
  return prisma.document.findUniqueOrThrow({ where: { id }, include: { lines: { orderBy: { position: "asc" } } } });
}

beforeEach(async () => {
  await resetDatabase();
});

describe("PATCH /api/documents/:id", () => {
  it("returns 401 without a session", async () => {
    expect((await patch("abc", edit())).status).toBe(401);
  });

  it("CA-13.1: changes the merchant, date, amount, category, payment and note of a manual expense", async () => {
    const { cookie } = await createSignedInUser();
    const { id } = await addExpense(cookie);
    const yesterday = addDays(todayIso(), -1);

    const response = await patch(
      id,
      edit({ merchant: "Piața Obor, taraba 4", amount: "25,40", date: yesterday, category: "HEALTH", paymentMethod: "TRANSFER", note: "corectat" }),
      cookie,
    );

    expect(response.status).toBe(200);
    const { document } = await response.json();
    expect(document).toMatchObject({
      id,
      type: "MANUAL",
      merchant: "Piața Obor, taraba 4",
      date: yesterday,
      total: "25.40",
      category: "HEALTH",
      categoryName: "Sănătate",
      paymentMethod: "TRANSFER",
      note: "corectat",
    });
    const saved = await savedDocument(id);
    expect(saved).toMatchObject({ merchant: "Piața Obor, taraba 4", category: "HEALTH", paymentMethod: "TRANSFER", note: "corectat" });
    expect(saved.total.toFixed(2)).toBe("25.40");
    expect(saved.date.toISOString().slice(0, 10)).toBe(yesterday);
  });

  it("CA-13.1: the single product of a manual expense follows the edit", async () => {
    const { cookie } = await createSignedInUser();
    const { id } = await addExpense(cookie);

    await patch(id, edit({ merchant: "Farmacia Tei", amount: "99,99", category: "HEALTH" }), cookie);

    const { lines } = await savedDocument(id);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ name: "Farmacia Tei", category: "HEALTH" });
    expect(lines[0].amount.toFixed(2)).toBe("99.99");
  });

  it("CA-13.1: a scanned document changes its own values, and keeps its products, time, type and photo", async () => {
    const { cookie, email } = await createSignedInUser();
    const { id, fileId } = await addScannedReceipt(email);

    const response = await patch(
      id,
      edit({ merchant: "Carrefour Express", amount: "31,50", category: "SHOPPING", paymentMethod: "CASH", note: "fără pungă" }),
      cookie,
    );

    expect(response.status).toBe(200);
    const saved = await savedDocument(id);
    expect(saved).toMatchObject({
      type: "SCANNED",
      merchant: "Carrefour Express",
      time: "17:58",
      category: "SHOPPING",
      paymentMethod: "CASH",
      note: "fără pungă",
      fileId,
    });
    expect(saved.total.toFixed(2)).toBe("31.50");
    expect(saved.lines.map((line) => [line.name, line.amount.toFixed(2), line.category])).toEqual([
      ["Pâine", "10.00", "GROCERIES"],
      ["Lapte", "20.00", "GROCERIES"],
    ]);
  });

  it("CA-13.1: the profile of the document does not change", async () => {
    const { cookie } = await createSignedInUser();
    await send("POST", "/api/company", { cui: "RO 14399840", name: "Exemplu SRL", address: "Str. 1" }, { cookie });
    const response = await send(
      "POST",
      "/api/documents/manual",
      { clientRequestId: randomUUID(), description: "Birou", amount: "50", date: todayIso(), context: "company" },
      { cookie },
    );
    const { id } = (await response.json()).document;

    const { document } = await (await patch(id, edit(), cookie)).json();

    expect(document.context).toBe("company");
  });

  it("CA-13.1: an empty note removes the note, and the note may be left out", async () => {
    const { cookie } = await createSignedInUser();
    const { id } = await addExpense(cookie, { note: "veche" });

    await patch(id, edit({ note: "   " }), cookie);
    expect((await savedDocument(id)).note).toBeNull();

    await patch(id, edit({ note: "nouă" }), cookie);
    expect((await savedDocument(id)).note).toBe("nouă");

    const { note: _removed, ...withoutNote } = edit();
    await patch(id, withoutNote, cookie);
    expect((await savedDocument(id)).note).toBeNull();
  });

  it("CA-13.1: accepts a category I created", async () => {
    const { cookie } = await createSignedInUser();
    const { category } = await (await send("POST", "/api/categories", { name: "Sală de sport" }, { cookie })).json();
    const { id } = await addExpense(cookie);

    const response = await patch(id, edit({ category: category.id }), cookie);

    expect(response.status).toBe(200);
    expect((await response.json()).document).toMatchObject({ category: category.id, categoryName: "Sală de sport" });
  });

  it("CA-13.1: refuses a category that belongs to another user", async () => {
    const other = await createSignedInUser();
    const { category } = await (await send("POST", "/api/categories", { name: "Secret" }, { cookie: other.cookie })).json();
    const { cookie } = await createSignedInUser();
    const { id } = await addExpense(cookie);

    const response = await patch(id, edit({ category: category.id }), cookie);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: "INVALID_EXPENSE", fields: ["category"] });
    expect((await savedDocument(id)).category).toBe("OTHER");
  });

  it.each([
    ["an empty merchant", { merchant: "   " }, ["merchant"]],
    ["a merchant over 120 characters", { merchant: "a".repeat(121) }, ["merchant"]],
    ["a zero amount", { amount: "0" }, ["amount"]],
    ["a negative amount", { amount: "-5" }, ["amount"]],
    ["an amount that is not a number", { amount: "douăzeci" }, ["amount"]],
    ["an amount with three decimals", { amount: "12,345" }, ["amount"]],
    ["an amount that is too large", { amount: "10000000" }, ["amount"]],
    ["an invalid date", { date: "2026-02-30" }, ["date"]],
    ["a date that is not a date", { date: "ieri" }, ["date"]],
    ["a future date", { date: addDays(todayIso(), 1) }, ["date"]],
    ["an unknown category", { category: "SPAȚIU" }, ["category"]],
    ["an unknown payment method", { paymentMethod: "BITCOIN" }, ["paymentMethod"]],
    ["a note over 500 characters", { note: "n".repeat(501) }, ["note"]],
    ["several wrong fields", { merchant: "", amount: "0", date: addDays(todayIso(), 5) }, ["merchant", "amount", "date"]],
  ])("CA-13.1: refuses %s, like when an expense is added, and nothing changes", async (_case, wrong, fields) => {
    const { cookie } = await createSignedInUser();
    const { id } = await addExpense(cookie, { description: "Original", amount: "10", note: "a" });

    const response = await patch(id, edit(wrong), cookie);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: "INVALID_EXPENSE", fields });
    const saved = await savedDocument(id);
    expect(saved).toMatchObject({ merchant: "Original", note: "a", category: "OTHER", paymentMethod: "CASH" });
    expect(saved.total.toFixed(2)).toBe("10.00");
    expect(saved.lines[0]).toMatchObject({ name: "Original" });
  });

  it("CA-13.1: a date is checked against today in the phone's time zone, like when an expense is added", async () => {
    const { cookie } = await createSignedInUser();
    const { id } = await addExpense(cookie);
    const tomorrow = addDays(todayIso(), 1);

    const refused = await send("PATCH", `/api/documents/${id}`, edit({ date: tomorrow }), {
      cookie,
    });

    expect(refused.status).toBe(400);
  });

  it.each([
    ["merchant"],
    ["amount"],
    ["date"],
    ["category"],
    ["paymentMethod"],
  ])("refuses an edit without %s instead of resetting it", async (field) => {
    const { cookie } = await createSignedInUser();
    const { id } = await addExpense(cookie, { category: "HEALTH", paymentMethod: "CARD" });
    const body: Record<string, unknown> = edit();
    delete body[field];

    const response = await patch(id, body, cookie);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: "INVALID_EXPENSE", fields: [field] });
    expect(await savedDocument(id)).toMatchObject({ category: "HEALTH", paymentMethod: "CARD" });
  });

  it("refuses a body that is not JSON", async () => {
    const { cookie } = await createSignedInUser();
    const { id } = await addExpense(cookie);

    const response = await patch(id, "not an object", cookie);

    expect(response.status).toBe(400);
  });

  it("CA-13.2: the list shows the corrected values", async () => {
    const { cookie } = await createSignedInUser();
    const { id } = await addExpense(cookie, { description: "Greșit", amount: "10" });
    await addExpense(cookie, { description: "Alta", amount: "5" });

    await patch(id, edit({ merchant: "Corect", amount: "42,10" }), cookie);

    const { documents } = await (await get("/api/documents?context=personal", { cookie })).json();
    const byMerchant = Object.fromEntries(documents.map((doc: { merchant: string; total: string }) => [doc.merchant, doc.total]));
    expect(byMerchant).toEqual({ Corect: "42.10", Alta: "5.00" });
  });

  it("CA-13.2: the totals change by the difference, so the day total follows", async () => {
    const { cookie } = await createSignedInUser();
    const { id } = await addExpense(cookie, { amount: "10" });
    await addExpense(cookie, { amount: "5" });
    const dayTotal = async () => {
      const { documents } = await (await get("/api/documents?context=personal", { cookie })).json();
      return documents.reduce((sum: number, doc: { total: string }) => sum + Math.round(Number(doc.total) * 100), 0);
    };
    expect(await dayTotal()).toBe(1500);

    await patch(id, edit({ amount: "30" }), cookie);

    expect(await dayTotal()).toBe(3500);
  });

  it("CA-13.2: a document moved to a day of another month leaves this month's list", async () => {
    const { cookie } = await createSignedInUser();
    const { id } = await addExpense(cookie);
    const firstOfMonth = `${todayIso().slice(0, 8)}01`;
    const lastMonth = addDays(firstOfMonth, -1);

    await patch(id, edit({ date: lastMonth }), cookie);

    const { documents } = await (await get("/api/documents?context=personal", { cookie })).json();
    expect(documents).toEqual([]);
    expect((await (await get(`/api/documents/${id}`, { cookie })).json()).document.date).toBe(lastMonth);
  });

  it("CA-13.2: the document opened afterwards shows the corrected values", async () => {
    const { cookie } = await createSignedInUser();
    const { id } = await addExpense(cookie);

    await patch(id, edit({ merchant: "Corect", note: "ok" }), cookie);

    const { document } = await (await get(`/api/documents/${id}`, { cookie })).json();
    expect(document).toMatchObject({ merchant: "Corect", total: "25.40", note: "ok" });
  });

  it("another user's document gets 404 and stays as it was", async () => {
    const owner = await createSignedInUser();
    const { id } = await addExpense(owner.cookie, { description: "Al altcuiva" });
    const other = await createSignedInUser();

    const response = await patch(id, edit({ merchant: "Furat" }), other.cookie);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ code: "DOCUMENT_NOT_FOUND" });
    expect((await savedDocument(id)).merchant).toBe("Al altcuiva");
  });

  it("returns 404 for a document that does not exist", async () => {
    const { cookie } = await createSignedInUser();

    const response = await patch("nu-exista", edit(), cookie);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ code: "DOCUMENT_NOT_FOUND" });
  });
});

describe("PATCH /api/documents/:id with products", () => {
  async function receipt() {
    const user = await createSignedInUser();
    const { id } = await addScannedReceipt(user.email);
    const { lines } = await savedDocument(id);
    const items = lines.map((line) => ({
      id: line.id,
      name: line.name,
      amount: line.amount.toFixed(2),
      category: line.category,
    }));
    return { ...user, id, items };
  }

  const products = async (id: string) =>
    (await savedDocument(id)).lines.map((line) => [line.name, line.amount.toFixed(2), line.category]);

  it("CA-13.1: changes the name, amount and category of each product", async () => {
    const { cookie, id, items } = await receipt();

    const response = await patch(
      id,
      edit({
        amount: "37,50",
        items: [
          { ...items[0], name: "  Pâine integrală ", amount: "12,50" },
          { ...items[1], name: "Detergent", amount: "25", category: "SHOPPING" },
        ],
      }),
      cookie,
    );

    expect(response.status).toBe(200);
    expect((await response.json()).document.total).toBe("37.50");
    expect(await products(id)).toEqual([
      ["Pâine integrală", "12.50", "GROCERIES"],
      ["Detergent", "25.00", "SHOPPING"],
    ]);
  });

  it("keeps each product's id and position, whatever order they are sent in", async () => {
    const { cookie, id, items } = await receipt();

    await patch(id, edit({ amount: "30", items: [{ ...items[1], name: "Lapte bio" }, items[0]] }), cookie);

    const { lines } = await savedDocument(id);
    expect(lines.map((line) => [line.id, line.position, line.name])).toEqual([
      [items[0].id, 1, "Pâine"],
      [items[1].id, 2, "Lapte bio"],
    ]);
  });

  it("accepts a discount: a product with a negative amount", async () => {
    const { cookie, id, items } = await receipt();

    const response = await patch(
      id,
      edit({ amount: "26,80", items: [{ ...items[0], amount: "-3,20" }, { ...items[1], amount: "30" }] }),
      cookie,
    );

    expect(response.status).toBe(200);
  });

  it("refuses products that do not add up to the total, and changes nothing", async () => {
    const { cookie, id, items } = await receipt();

    const response = await patch(id, edit({ amount: "30", items: [{ ...items[0], amount: "11" }, items[1]] }), cookie);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: "INVALID_EXPENSE", fields: ["itemsTotal"] });
    expect(await products(id)).toEqual([
      ["Pâine", "10.00", "GROCERIES"],
      ["Lapte", "20.00", "GROCERIES"],
    ]);
    expect((await savedDocument(id)).merchant).toBe("Carrefour");
  });

  type Item = { id: string; name: string; amount: string; category: string };
  it.each([
    ["an empty product name", (items: Item[]) => [{ ...items[0], name: "  " }, items[1]]],
    ["a name over 120 characters", (items: Item[]) => [{ ...items[0], name: "a".repeat(121) }, items[1]]],
    ["an amount that is not a number", (items: Item[]) => [{ ...items[0], amount: "zece" }, items[1]]],
    ["an amount with three decimals", (items: Item[]) => [{ ...items[0], amount: "10,001" }, items[1]]],
    ["an unknown category", (items: Item[]) => [{ ...items[0], category: "SPAȚIU" }, items[1]]],
    ["another user's category", (items: Item[]) => [{ ...items[0], category: "c".repeat(25) }, items[1]]],
    ["an unknown product id", (items: Item[]) => [...items, { ...items[0], id: "nou" }]],
    ["an invalid new product", (items: Item[]) => [...items, { id: undefined as unknown as string, name: "", amount: "1", category: "OTHER" }]],
    ["an id that is not a text", (items: Item[]) => [items[0], { ...items[1], id: 7 as unknown as string }]],
    ["the same product twice", (items: Item[]) => [items[0], items[0]]],
    ["a product of another document", (items: Item[]) => [items[0], { ...items[1], id: "strain" }]],
    ["an empty list", () => []],
  ])("refuses %s", async (_case, change) => {
    const { cookie, id, items } = await receipt();

    const response = await patch(id, edit({ amount: "30", items: change(items) }), cookie);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: "INVALID_EXPENSE", fields: ["items"] });
    expect(await products(id)).toEqual([
      ["Pâine", "10.00", "GROCERIES"],
      ["Lapte", "20.00", "GROCERIES"],
    ]);
  });

  it("an invoice line keeps its quantity, price and VAT only while its amount stays the same", async () => {
    const { cookie, id, items } = await receipt();
    for (const item of items) {
      await prisma.documentLine.update({
        where: { id: item.id },
        data: { quantity: "2", unitPrice: "4.00", vatAmount: "2.00" },
      });
    }

    await patch(
      id,
      edit({ amount: "35", items: [{ ...items[0], name: "Alt nume" }, { ...items[1], amount: "25" }] }),
      cookie,
    );

    const [kept, changed] = (await savedDocument(id)).lines;
    expect(kept.unitPrice?.toFixed(2)).toBe("4.00");
    expect(kept.vatAmount?.toFixed(2)).toBe("2.00");
    expect([changed.quantity, changed.unitPrice, changed.vatAmount]).toEqual([null, null, null]);
  });

  it("CA-13.1: removes the products left out of the list", async () => {
    const { cookie, id, items } = await receipt();

    const response = await patch(id, edit({ amount: "20", items: [items[1]] }), cookie);

    expect(response.status).toBe(200);
    const { lines } = await savedDocument(id);
    expect(lines.map((line) => [line.id, line.position, line.name])).toEqual([[items[1].id, 1, "Lapte"]]);
    expect(await prisma.documentLine.count({ where: { id: items[0].id } })).toBe(0);
  });

  it("CA-13.1: adds new products after the ones kept", async () => {
    const { cookie, id, items } = await receipt();
    const added = [
      { name: "Ouă", amount: "12,40", category: "GROCERIES" },
      { name: "Reducere", amount: "-2,40", category: "OTHER" },
    ];

    const response = await patch(id, edit({ amount: "40", items: [...items, ...added] }), cookie);

    expect(response.status).toBe(200);
    const { lines } = await savedDocument(id);
    expect(lines.map((line) => [line.position, line.name, line.amount.toFixed(2)])).toEqual([
      [1, "Pâine", "10.00"],
      [2, "Lapte", "20.00"],
      [3, "Ouă", "12.40"],
      [4, "Reducere", "-2.40"],
    ]);
    expect(lines[2].unitPrice).toBeNull();
  });

  it("removes and adds in the same edit", async () => {
    const { cookie, id, items } = await receipt();

    await patch(
      id,
      edit({ amount: "25", items: [items[1], { name: "Unt", amount: "5", category: "GROCERIES" }] }),
      cookie,
    );

    expect(await products(id)).toEqual([
      ["Lapte", "20.00", "GROCERIES"],
      ["Unt", "5.00", "GROCERIES"],
    ]);
  });

  it("refuses removed or added products that do not add up to the total, and removes nothing", async () => {
    const { cookie, id, items } = await receipt();

    const removed = await patch(id, edit({ amount: "30", items: [items[0]] }), cookie);
    const added = await patch(
      id,
      edit({ amount: "30", items: [...items, { name: "Unt", amount: "5", category: "GROCERIES" }] }),
      cookie,
    );

    for (const response of [removed, added]) {
      expect(await response.json()).toEqual({ code: "INVALID_EXPENSE", fields: ["itemsTotal"] });
    }
    expect(await products(id)).toHaveLength(2);
  });

  it("another user cannot remove products", async () => {
    const owner = await receipt();
    const other = await createSignedInUser();

    const response = await patch(owner.id, edit({ amount: "20", items: [owner.items[1]] }), other.cookie);

    expect(response.status).toBe(404);
    expect(await products(owner.id)).toHaveLength(2);
  });

  it("a manual expense ignores a list of products: its only product follows the expense", async () => {
    const { cookie } = await createSignedInUser();
    const { id } = await addExpense(cookie);

    const response = await patch(id, edit({ merchant: "Piață", items: [] }), cookie);

    expect(response.status).toBe(200);
    expect(await products(id)).toEqual([["Piață", "25.40", "GROCERIES"]]);
  });
});
