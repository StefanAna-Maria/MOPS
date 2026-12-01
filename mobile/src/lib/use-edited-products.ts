import { useRef, useState } from "react";
import { checkTotal, isDescriptionValid, parseAmount, parseLineAmount, type DocumentLine } from "@ocrinvoice/shared";

export type EditedProduct = {
  /** The saved line's id, or a temporary key for a product added now. */
  key: string;
  isNew: boolean;
  name: string;
  /** As typed, with a comma or a dot. */
  amount: string;
  category: string;
  /** The saved amount, and whether the line had invoice details (quantity, unit price, VAT) that depend on it. */
  savedAmount: string | null;
  hasInvoiceDetails: boolean;
  /** Set while a saved product is removed: how many cents left the document's amount, given back by "Anulează". */
  removedCents: number | null;
};

/** An amount as typed ("-3,20", "12.5") in cents, or null when it cannot be read. */
function toCents(amount: string): number | null {
  const parsed = parseLineAmount(amount);
  if (parsed === null) {
    return null;
  }
  const cents = Number(parsed.replace(/[-.]/g, ""));
  return parsed.startsWith("-") ? -cents : cents;
}

/** Cents as the amount field shows them: 1250 → "12,50". */
function fromCents(cents: number) {
  const abs = Math.abs(cents);
  return `${cents < 0 ? "-" : ""}${Math.floor(abs / 100)},${String(abs % 100).padStart(2, "0")}`;
}

/**
 * US-13: the products of a saved document while they are corrected, removed or added. Nothing is saved here.
 *
 * The document's amount (`amount`, as typed) follows removals and additions: removing a product subtracts its value,
 * "Anulează" gives it back, and what is typed for a new product is added. Changing the amount of a saved product does
 * not move it, so a mistyped figure shows up as a difference. Saving is allowed when every product is valid and they
 * add up to the document's amount. With no products (a manual expense) there is nothing to check.
 */
export function useEditedProducts(lines: DocumentLine[], amount: string, setAmount: (update: (previous: string) => string) => void) {
  const [items, setItems] = useState<EditedProduct[]>(() =>
    lines.map((line) => ({
      key: line.id,
      isNew: false,
      name: line.name,
      amount: line.amount.replace(".", ","),
      category: line.category,
      savedAmount: line.amount,
      hasInvoiceDetails: !!line.unitPrice || !!line.vatAmount,
      removedCents: null,
    })),
  );
  const lastNewKey = useRef(0);
  // Guards a second tap that arrives before the screen has redrawn: the amount must move only once.
  const busy = useRef(new Set<string>());

  const active = items.filter((item) => item.removedCents === null);
  const amounts = active.map((item) => parseLineAmount(item.amount));
  const check = checkTotal(parseAmount(amount), amounts);
  const allValid = active.every((item, index) => isDescriptionValid(item.name) && amounts[index] !== null);

  /** Moves the document's amount by `cents`. An amount that cannot be read is left as the user typed it. */
  function moveAmount(cents: number) {
    if (cents === 0) {
      return;
    }
    setAmount((previous) => {
      const current = toCents(previous);
      return current === null ? previous : fromCents(current + cents);
    });
  }

  function update(key: string, change: Partial<Pick<EditedProduct, "name" | "amount" | "category">>) {
    const item = items.find((other) => other.key === key);
    if (!item) {
      return;
    }
    if (item.isNew && change.amount !== undefined) {
      moveAmount((toCents(change.amount) ?? 0) - (toCents(item.amount) ?? 0));
    }
    setItems((previous) => previous.map((other) => (other.key === key ? { ...other, ...change } : other)));
  }

  function add() {
    lastNewKey.current += 1;
    const item: EditedProduct = {
      key: `new-${lastNewKey.current}`,
      isNew: true,
      name: "",
      amount: "",
      category: "OTHER",
      savedAmount: null,
      hasInvoiceDetails: false,
      removedCents: null,
    };
    setItems((previous) => [...previous, item]);
  }

  /** False when it would leave the amount at zero or below, so the product stays. */
  function remove(key: string): boolean {
    const item = active.find((other) => other.key === key);
    if (!item || active.length < 2 || busy.current.has(key)) {
      return true;
    }
    const value = toCents(item.amount) ?? 0;
    const current = toCents(amount);
    // A new product only takes back what it added; removing it cannot make the saved amount wrong.
    if (!item.isNew && current !== null && current - value <= 0) {
      return false;
    }
    busy.current.add(key);
    moveAmount(current === null ? 0 : -value);
    setItems((previous) =>
      item.isNew
        ? previous.filter((other) => other.key !== key)
        : previous.map((other) =>
            other.key === key ? { ...other, removedCents: current === null ? 0 : value } : other,
          ),
    );
    return true;
  }

  function undoRemove(key: string) {
    const item = items.find((other) => other.key === key);
    if (!item || item.removedCents === null || !busy.current.has(key)) {
      return;
    }
    busy.current.delete(key);
    moveAmount(item.removedCents);
    setItems((previous) => previous.map((other) => (other.key === key ? { ...other, removedCents: null } : other)));
  }

  return {
    items,
    update,
    add,
    remove,
    undoRemove,
    /** The last product cannot be removed: a document has at least one. */
    canRemove: active.length > 1,
    total: check,
    /** Every amount can be read and the products add up to more than zero, so the sum can become the amount. */
    canUseItemsTotal: amounts.every((value) => value !== null) && !check.matches && Number(check.itemsTotal) > 0,
    canSave: items.length === 0 || (active.length > 0 && allValid && check.matches),
    toBody: () =>
      active.map((item) => ({
        ...(item.isNew ? {} : { id: item.key }),
        name: item.name.trim(),
        amount: parseLineAmount(item.amount) ?? item.amount,
        category: item.category,
      })),
  };
}

export type EditedProducts = ReturnType<typeof useEditedProducts>;
