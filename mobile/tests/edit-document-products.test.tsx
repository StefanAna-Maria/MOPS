import { Alert } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { act, fireEvent, render, screen } from "@testing-library/react-native";
import type { ExpenseDocument } from "@ocrinvoice/shared";
import EditDocumentScreen from "@/app/(app)/edit-document/[id]";
import { apiFetch } from "@/lib/api";
import { EDIT_MESSAGES } from "@/lib/expense-messages";

jest.mock("@/lib/api", () => ({ apiFetch: jest.fn() }));
jest.mock("@/lib/categories", () => ({
  ...jest.requireActual("@/lib/categories"),
  fetchCategories: async () => jest.requireActual("@/lib/categories").BUILT_IN_CATEGORIES,
}));

const apiFetchMock = apiFetch as unknown as jest.Mock;
const paramsMock = useLocalSearchParams as unknown as jest.Mock;

const receipt: ExpenseDocument = {
  id: "doc-2",
  context: "personal",
  type: "SCANNED",
  merchant: "Carrefour Express",
  date: "2026-11-05",
  time: "17:58",
  total: "26.17",
  category: "GROCERIES",
  categoryName: "Alimente",
  paymentMethod: "CARD",
  note: null,
  fileId: "file-1",
  createdAt: "2026-11-05T10:00:00.000Z",
  lines: [
    { id: "l1", position: 1, name: "Pâine", amount: "10.00", category: "GROCERIES" },
    { id: "l2", position: 2, name: "Lapte", amount: "16.17", category: "GROCERIES" },
  ],
};

function respond(status: number, body: unknown) {
  apiFetchMock.mockResolvedValueOnce({ ok: status < 400, status, json: async () => body });
}

async function open(document: ExpenseDocument = receipt) {
  paramsMock.mockReturnValue({ id: document.id });
  respond(200, { document });
  await render(<EditDocumentScreen />);
  await screen.findByLabelText("Magazin");
}

const amountField = () => screen.getByLabelText("Sumă plătită");
const saveButton = () => screen.getByRole("button", { name: EDIT_MESSAGES.save });
const press = (name: string) => fireEvent.press(screen.getByRole("button", { name }));
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);
const patches = () => apiFetchMock.mock.calls.filter(([, init]) => init?.method === "PATCH");
const sentBody = () => JSON.parse(patches()[0][1].body);

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: new Date(2026, 10, 14, 10, 0), doNotFake: ["nextTick", "setImmediate", "queueMicrotask"] });
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
});

afterEach(() => {
  jest.useRealTimers();
});

describe("Eliminarea produselor (US-13)", () => {
  it("CA-13.1: removing a product subtracts its value from the amount, and saves nothing yet", async () => {
    await open();

    await press("Șterge produsul 2");

    expect(amountField()).toHaveDisplayValue("10,00");
    expect(screen.getByText("Produs eliminat: Lapte")).toBeOnTheScreen();
    expect(screen.queryByLabelText("Produsul 2")).toBeNull();
    expect(saveButton()).toBeEnabled();
    expect(patches()).toHaveLength(0);
  });

  it("CA-13.1: Anulează brings the product and the amount back", async () => {
    await open();
    await press("Șterge produsul 1");
    expect(amountField()).toHaveDisplayValue("16,17");

    await press("Anulează eliminarea produsului 1");

    expect(amountField()).toHaveDisplayValue("26,17");
    expect(screen.getByLabelText("Produsul 1")).toHaveDisplayValue("Pâine");
    expect(screen.queryByText(/Produs eliminat/)).toBeNull();
  });

  it("a product can be removed again after Anulează", async () => {
    await open();
    await press("Șterge produsul 1");
    await press("Anulează eliminarea produsului 1");

    await press("Șterge produsul 1");

    expect(amountField()).toHaveDisplayValue("16,17");
  });

  it("CA-13.1: a removed product is left out when the changes are saved", async () => {
    await open();
    await press("Șterge produsul 1");
    respond(200, { document: receipt });

    await fireEvent.press(saveButton());

    expect(sentBody().amount).toBe("16.17");
    expect(sentBody().items).toEqual([{ id: "l2", name: "Lapte", amount: "16.17", category: "GROCERIES" }]);
  });

  it("Renunță after removing and adding saves nothing", async () => {
    await open();
    await press("Șterge produsul 2");
    await press("Adaugă un produs");

    await fireEvent.press(screen.getByText(EDIT_MESSAGES.cancel));

    expect(patches()).toHaveLength(0);
    expect(router.back).toHaveBeenCalled();
  });

  it("the last product cannot be removed", async () => {
    await open();

    await press("Șterge produsul 2");

    expect(screen.queryByRole("button", { name: "Șterge produsul 1" })).toBeNull();
    expect(screen.getByText("Documentul trebuie să aibă cel puțin un produs.")).toBeOnTheScreen();
  });

  it("removing a discount raises the amount", async () => {
    await open({
      ...receipt,
      total: "16.80",
      lines: [
        receipt.lines[0],
        { ...receipt.lines[1], amount: "10.00" },
        { ...receipt.lines[1], id: "l3", name: "Reducere", amount: "-3.20" },
      ],
    });

    await press("Șterge produsul 3");

    expect(amountField()).toHaveDisplayValue("20,00");
    expect(saveButton()).toBeEnabled();
  });

  it("refuses a removal that would leave the amount at zero or below", async () => {
    await open({
      ...receipt,
      total: "6.80",
      lines: [receipt.lines[0], { ...receipt.lines[1], amount: "-3.20" }],
    });

    await press("Șterge produsul 1");

    expect(Alert.alert).toHaveBeenCalledWith("Nu poți elimina produsul", expect.any(String));
    expect(amountField()).toHaveDisplayValue("6,80");
    expect(screen.getByLabelText("Produsul 1")).toBeOnTheScreen();
  });

  it("keeps a difference that was already there", async () => {
    await open({ ...receipt, total: "30.00" });

    await press("Șterge produsul 2");

    expect(amountField()).toHaveDisplayValue("13,83");
    expect(saveButton()).toBeDisabled();
  });

  it("two quick taps subtract the value once", async () => {
    await open();
    const button = screen.getByRole("button", { name: "Șterge produsul 2" });

    await act(async () => {
      const onClick = button.props.onClick as (event: unknown) => void;
      const tap = () => onClick({ nativeEvent: {}, target: button, currentTarget: button });
      tap();
      tap();
    });

    expect(amountField()).toHaveDisplayValue("10,00");
  });
});

describe("Adăugarea de produse (US-13)", () => {
  it("CA-13.1: a new product starts empty, with a hint, and cannot be saved before it is filled in", async () => {
    await open();

    await press("Adaugă un produs");

    expect(screen.getByLabelText("Produsul 3")).toHaveDisplayValue("");
    expect(screen.getByText("Completează numele și suma produsului nou.")).toBeOnTheScreen();
    expect(screen.queryByText("Scrie numele produsului.")).toBeNull();
    expect(amountField()).toHaveDisplayValue("26,17");
    expect(saveButton()).toBeDisabled();
  });

  it("CA-13.1: what is typed for a new product is added to the amount", async () => {
    await open();
    await press("Adaugă un produs");

    // Typed one character at a time, as on the phone.
    for (const value of ["5", "5,", "5,5", "5,50"]) {
      await type("Suma produsului 3", value);
    }
    expect(amountField()).toHaveDisplayValue("31,67");

    await type("Suma produsului 3", "");
    expect(amountField()).toHaveDisplayValue("26,17");
  });

  it("a new discount typed with its minus sign lowers the amount", async () => {
    await open();
    await press("Adaugă un produs");

    for (const value of ["-", "-2", "-2,5"]) {
      await type("Suma produsului 3", value);
    }

    expect(amountField()).toHaveDisplayValue("23,67");
  });

  it("CA-13.1: sends a new product without an id, only on save", async () => {
    await open();
    await press("Adaugă un produs");
    await type("Produsul 3", " Ouă ");
    await type("Suma produsului 3", "12,4");
    expect(patches()).toHaveLength(0);
    respond(200, { document: receipt });

    await fireEvent.press(saveButton());

    expect(sentBody().amount).toBe("38.57");
    expect(sentBody().items).toHaveLength(3);
    expect(sentBody().items[2]).toEqual({ name: "Ouă", amount: "12.40", category: "OTHER" });
  });

  it("removing a new product takes back what it added", async () => {
    await open();
    await press("Adaugă un produs");
    await type("Suma produsului 3", "4");

    await press("Șterge produsul 3");

    expect(amountField()).toHaveDisplayValue("26,17");
    expect(screen.queryByLabelText("Produsul 3")).toBeNull();
    expect(screen.queryByText(/Produs eliminat/)).toBeNull();
    expect(saveButton()).toBeEnabled();
  });
});
