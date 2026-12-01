import {
  MAX_AMOUNT_CENTS,
  isDescriptionValid,
  isCustomCategoryId,
  isExpenseCategory,
  isIsoDate,
  isPaymentDateValid,
  isPaymentMethod,
  parseAmount,
  type ExpenseCategory,
  type PaymentMethod,
} from "./expense.js";
import type { DocumentKind } from "./scan.js";

export function parseLineAmount(input: string): string | null {
  const match = /^(-?)(\d+)(?:[.,](\d{1,2}))?$/.exec(input.trim());
  if (!match) {
    return null;
  }
  const units = match[2].replace(/^0+(?=\d)/, "");
  const decimals = (match[3] ?? "").padEnd(2, "0");
  if (units.length > 7) {
    return null;
  }
  const cents = Number(units) * 100 + Number(decimals);
  if (cents > MAX_AMOUNT_CENTS) {
    return null;
  }
  return cents === 0 ? "0.00" : `${match[1]}${units}.${decimals}`;
}

function toCents(amount: string) {
  const [units, decimals] = amount.replace("-", "").split(".");
  const cents = Number(units) * 100 + Number(decimals);
  return amount.startsWith("-") ? -cents : cents;
}

function fromCents(cents: number) {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export type TotalCheck = {
  itemsTotal: string;
  difference: string;
  matches: boolean;
};

export function checkTotal(total: string | null, amounts: (string | null)[]): TotalCheck {
  const read = amounts.filter((amount): amount is string => amount !== null);
  const itemsCents = read.reduce((sum, amount) => sum + toCents(amount), 0);
  const totalCents = total === null ? null : toCents(total);
  const complete = totalCents !== null && amounts.length > 0 && read.length === amounts.length;
  return {
    itemsTotal: fromCents(itemsCents),
    difference: fromCents(Math.abs((totalCents ?? 0) - itemsCents)),
    matches: complete && totalCents === itemsCents,
  };
}

export function suggestCategory(
  items: { amount: string | null; category: string | null }[],
): string {
  const spent = new Map<string, number>();
  for (const item of items) {
    if (item.amount !== null && item.category !== null) {
      spent.set(item.category, (spent.get(item.category) ?? 0) + toCents(item.amount));
    }
  }
  let best: string = "OTHER";
  let bestCents = 0;
  for (const [category, cents] of spent) {
    if (cents > bestCents) {
      best = category;
      bestCents = cents;
    }
  }
  return best;
}

export type ScannedDocumentItem = {
  name: string;
  /** The line total WITH VAT. */
  amount: string;
  /** A built-in code or the id of one of the user's own categories (US-03). */
  category: string;
  /** US-09, invoice lines only: as read from the invoice. unitPrice is WITHOUT VAT; amount = unitPrice x quantity + vatAmount. */
  quantity?: number | null;
  unitPrice?: string | null;
  vatAmount?: string | null;
};

export type ScannedDocumentInput = {
  /** US-09: a receipt or an invoice (saved as type SCANNED or SCANNED_INVOICE). Missing means RECEIPT. */
  documentKind?: DocumentKind;
  merchant: string;
  date: string;
  time: string | null;
  total: string;
  paymentMethod: PaymentMethod;
  /** A built-in code or the id of one of the user's own categories (US-03). */
  category: string;
  items: ScannedDocumentItem[];
};

export type ScannedDocumentField =
  | "merchant"
  | "date"
  | "time"
  | "total"
  | "paymentMethod"
  | "category"
  | "items"
  | "itemsTotal";

export type ScannedDocumentValidation =
  | { ok: true; value: ScannedDocumentInput }
  | { ok: false; fields: ScannedDocumentField[] };

function readItem(raw: unknown): ScannedDocumentItem | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const item = raw as Record<string, unknown>;
  const name = typeof item.name === "string" ? item.name.trim() : "";
  const amount = typeof item.amount === "string" ? parseLineAmount(item.amount) : null;
  // A built-in code or the id of one of the user's own categories (US-03; the server checks it is theirs).
  if (!isDescriptionValid(name) || !amount || !isCategoryValue(item.category)) {
    return null;
  }
  const scanned: ScannedDocumentItem = { name, amount, category: item.category };
  // Invoice details are optional; a value that is not a valid number is left out rather than refusing the document.
  const quantity = typeof item.quantity === "number" && Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : null;
  const unitPrice = typeof item.unitPrice === "string" ? parseLineAmount(item.unitPrice) : null;
  const vatAmount = typeof item.vatAmount === "string" ? parseLineAmount(item.vatAmount) : null;
  if (quantity !== null || unitPrice !== null || vatAmount !== null) {
    scanned.quantity = quantity;
    scanned.unitPrice = unitPrice;
    scanned.vatAmount = vatAmount;
  }
  return scanned;
}

/** A built-in category code or the id of one of the user's own categories. */
function isCategoryValue(value: unknown): value is string {
  return isExpenseCategory(value) || isCustomCategoryId(value);
}

/** US-13: one product of a saved document, as corrected by the user. */
export type EditedDocumentItem = {
  /** The saved product being corrected; missing for a product the user adds. */
  id?: string;
  name: string;
  /** The line total WITH VAT; negative for a discount. */
  amount: string;
  category: string;
};

/**
 * US-13: the corrected products of a saved document, with the same rules as when it was checked (a name of 1-120
 * characters, an amount with at most two decimals, a category). Null when the list or any product is not valid.
 */
export function parseEditedItems(raw: unknown): EditedDocumentItem[] | null {
  if (!Array.isArray(raw) || raw.length === 0) {
    return null;
  }
  const items: EditedDocumentItem[] = [];
  for (const value of raw) {
    const id = (value as { id?: unknown } | null)?.id;
    const item = readItem(value);
    if ((id !== undefined && typeof id !== "string") || !item) {
      return null;
    }
    items.push({ ...(id === undefined ? {} : { id }), name: item.name, amount: item.amount, category: item.category });
  }
  return items;
}

export function validateScannedDocument(
  body: unknown,
  today: string,
  currentTime?: string,
): ScannedDocumentValidation {
  const data = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const fields: ScannedDocumentField[] = [];

  const merchant = typeof data.merchant === "string" ? data.merchant.trim() : "";
  if (!isDescriptionValid(merchant)) {
    fields.push("merchant");
  }

  const date = isIsoDate(data.date) ? data.date : null;
  if (!isPaymentDateValid(date, today)) {
    fields.push("date");
  }

  const time = data.time === undefined || data.time === null ? null : data.time;
  const timeValid = time === null || (typeof time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(time));
  const timeInFuture = timeValid && time !== null && date === today && currentTime !== undefined && time > currentTime;
  if (!timeValid || timeInFuture) {
    fields.push("time");
  }

  const total = typeof data.total === "string" ? parseAmount(data.total) : null;
  if (!total) {
    fields.push("total");
  }

  if (!isPaymentMethod(data.paymentMethod)) {
    fields.push("paymentMethod");
  }

  if (!isCategoryValue(data.category)) {
    fields.push("category");
  }

  const rawItems = Array.isArray(data.items) ? data.items : [];
  const items = rawItems.map(readItem);
  const validItems = items.filter((item): item is ScannedDocumentItem => item !== null);
  if (rawItems.length === 0 || validItems.length !== rawItems.length) {
    fields.push("items");
  }

  if (fields.length > 0) {
    return { ok: false, fields };
  }

  if (!checkTotal(total, validItems.map((item) => item.amount)).matches) {
    return { ok: false, fields: ["itemsTotal"] };
  }

  return {
    ok: true,
    value: {
      documentKind: data.documentKind === "INVOICE" ? "INVOICE" : "RECEIPT",
      merchant,
      date: date as string,
      time: time as string | null,
      total: total as string,
      paymentMethod: data.paymentMethod as PaymentMethod,
      category: data.category as string,
      items: validItems,
    },
  };
}
