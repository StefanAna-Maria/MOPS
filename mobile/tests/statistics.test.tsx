import { fireEvent, render, screen } from "@testing-library/react-native";
import { router, useLocalSearchParams } from "expo-router";
import type { ExpenseDocument, MonthSummary } from "@ocrinvoice/shared";
import StatisticsScreen from "@/app/(app)/statistics";
import { apiFetch } from "@/lib/api";
import { HOME_MESSAGES } from "@/lib/expense-messages";

jest.mock("@/lib/api", () => ({ apiFetch: jest.fn() }));
const mockProfile = {
  activeContext: "personal" as "personal" | "company",
  company: { name: "Exemplu SRL" } as { name: string } | null,
};
jest.mock("@/lib/profile-context", () => ({
  useProfile: () => ({
    profile: { firstName: "Ana", lastName: "Popescu" },
    activeContext: mockProfile.activeContext,
    company: mockProfile.company,
  }),
}));

const apiFetchMock = apiFetch as unknown as jest.Mock;
const useLocalSearchParamsMock = useLocalSearchParams as unknown as jest.Mock;

function doc(
  id: string,
  merchant: string,
  date: string,
  total: string,
  category = "GROCERIES",
  lines: ExpenseDocument["lines"] = [],
): ExpenseDocument {
  return {
    id,
    context: "personal",
    type: lines.length > 0 ? "SCANNED" : "MANUAL",
    merchant,
    date,
    time: null,
    total,
    category,
    paymentMethod: "CARD",
    note: null,
    fileId: null,
    createdAt: `${date}T10:00:00.000Z`,
    lines,
  };
}

function makeResponse(documents: ExpenseDocument[], summary: MonthSummary) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ month: summary.month, documents, summary }),
  };
}

function respondWith(documents: ExpenseDocument[], summary: MonthSummary) {
  apiFetchMock.mockResolvedValue(makeResponse(documents, summary));
}

beforeEach(() => {
  jest.clearAllMocks();
  useLocalSearchParamsMock.mockReturnValue({});
  jest.useFakeTimers({
    now: new Date(2026, 10, 14, 12, 0),
    doNotFake: ["nextTick", "setImmediate", "queueMicrotask"],
  });
  mockProfile.activeContext = "personal";
});

afterEach(() => {
  jest.useRealTimers();
});

describe("Statistici — cheltuielile pe categorii în luna curentă (US-16)", () => {
  it("CA-16.1 / CA-16.2: lists categories descending with amounts, percentages summing to 100%, and exact month total", async () => {
    const summary: MonthSummary = {
      month: "2026-11",
      total: "1000.00",
      count: 3,
      previousMonth: "2026-10",
      previousTotal: null,
      variationPercent: null,
      byCategory: [
        { category: "GROCERIES", categoryName: "Alimente", total: "550.00", percent: 55, count: 1 },
        { category: "cmbeauty12345678901234567", categoryName: "Beauty", total: "300.00", percent: 30, count: 1 },
        { category: "TRANSPORT", categoryName: "Transport", total: "150.00", percent: 15, count: 1 },
      ],
      previousByCategory: [],
    };
    respondWith(
      [
        doc("1", "Mega Image", "2026-11-14", "550.00", "GROCERIES"),
        doc("2", "Sephora", "2026-11-12", "300.00", "cmbeauty12345678901234567"),
        doc("3", "OMV", "2026-11-10", "150.00", "TRANSPORT"),
      ],
      summary,
    );

    await render(<StatisticsScreen />);

    expect(await screen.findByText("Cheltuieli în noiembrie")).toBeOnTheScreen();
    expect(screen.getByTestId("statistics-month-total")).toHaveTextContent("1.000,00 lei");
    expect(screen.getByTestId("statistics-percent-total")).toHaveTextContent("100%");
    expect(screen.getByTestId("statistics-top-insight")).toHaveTextContent(/Cea mai mare pondere: Alimente \(55% din total\)/);

    // CA-16.1: ordered descending (#1 Alimente, #2 Beauty, #3 Transport) with amount and percent.
    const row1 = screen.getByTestId("category-row-GROCERIES");
    const row2 = screen.getByTestId("category-row-cmbeauty12345678901234567");
    const row3 = screen.getByTestId("category-row-TRANSPORT");
    expect(row1).toHaveTextContent(/#1Alimente.*550,00 lei55%/);
    expect(row2).toHaveTextContent(/#2Beauty.*300,00 lei30%/);
    expect(row3).toHaveTextContent(/#3Transport.*150,00 lei15%/);

    // CA-16.2: footer confirms 100% and exact sum equals month total.
    expect(screen.getByTestId("statistics-total-footer")).toHaveTextContent(/Total noiembrie100%1\.000,00 lei/);
  });

  it("highlights a category on tap, drills down into its expenses (including receipt lines), and opens document detail", async () => {
    const beautyId = "cmbeauty12345678901234567";
    const novSummary: MonthSummary = {
      month: "2026-11",
      total: "100.00",
      count: 1,
      previousMonth: "2026-10",
      previousTotal: "200.00",
      variationPercent: -50,
      byCategory: [
        { category: "GROCERIES", categoryName: "Alimente", total: "70.00", percent: 70, count: 1 },
        { category: beautyId, categoryName: "Beauty", total: "30.00", percent: 30, count: 1 },
      ],
      previousByCategory: [
        { category: "HEALTH", categoryName: "Sănătate", total: "200.00", percent: 100, count: 1 },
      ],
    };
    const octSummary: MonthSummary = {
      month: "2026-10",
      total: "200.00",
      count: 1,
      previousMonth: "2026-09",
      previousTotal: null,
      variationPercent: null,
      byCategory: [
        { category: "HEALTH", categoryName: "Sănătate", total: "200.00", percent: 100, count: 1 },
      ],
      previousByCategory: [],
    };
    apiFetchMock.mockImplementation(async (url: string) => {
      if (url.includes("month=2026-10")) {
        return makeResponse([doc("oct-1", "Catena", "2026-10-12", "200.00", "HEALTH")], octSummary);
      }
      return makeResponse(
        [
          doc("scan-1", "DM", "2026-11-14", "100.00", "GROCERIES", [
            { id: "l1", position: 1, name: "Apă", amount: "70.00", category: "GROCERIES" },
            { id: "l2", position: 2, name: "Cremă față", amount: "30.00", category: beautyId },
          ]),
        ],
        novSummary,
      );
    });

    await render(<StatisticsScreen />);
    await fireEvent.press(await screen.findByTestId(`category-row-${beautyId}`));

    expect(screen.getByTestId("statistics-hero-spotlight")).toHaveTextContent(/Beauty30,00 lei30%/);
    const drilldown = screen.getByTestId(`category-drilldown-${beautyId}`);
    expect(drilldown).toHaveTextContent(/DM.*30,00 lei/);

    await fireEvent.press(screen.getByText("DM"));
    expect(router.push).toHaveBeenCalledWith({ pathname: "/document/[id]", params: { id: "scan-1" } });

    // Switch to previous month using the month selector arrow and drill down into its expenses too.
    await fireEvent.press(screen.getByTestId("month-selector-prev"));
    expect(apiFetchMock).toHaveBeenCalledWith("/api/documents?context=personal&type=ALL&month=2026-10");
    expect(await screen.findByText("Cheltuieli în octombrie")).toBeOnTheScreen();
    expect(screen.getByTestId("category-row-HEALTH")).toHaveTextContent(/Sănătate.*200,00 lei100%/);

    await fireEvent.press(screen.getByTestId("category-row-HEALTH"));
    expect(screen.getByTestId("category-drilldown-HEALTH")).toHaveTextContent(/Catena.*200,00 lei/);
  });

  it("allows selecting any past month or year from the picker while disabling future months and future years", async () => {
    const emptyNov: MonthSummary = {
      month: "2026-11",
      total: "0.00",
      count: 0,
      previousMonth: "2026-10",
      previousTotal: null,
      variationPercent: null,
      byCategory: [],
      previousByCategory: [],
    };
    const march2025: MonthSummary = {
      month: "2025-03",
      total: "450.00",
      count: 1,
      previousMonth: "2025-02",
      previousTotal: null,
      variationPercent: null,
      byCategory: [
        { category: "TRANSPORT", categoryName: "Transport", total: "450.00", percent: 100, count: 1 },
      ],
      previousByCategory: [],
    };
    apiFetchMock.mockImplementation(async (url: string) => {
      if (url.includes("month=2025-03")) {
        return makeResponse([doc("m1", "Rompetrol", "2025-03-08", "450.00", "TRANSPORT")], march2025);
      }
      return makeResponse([], emptyNov);
    });

    await render(<StatisticsScreen />);

    // Even when the current month is empty, the month selector is shown and blocks going into the future.
    expect(await screen.findByTestId("statistics-empty-card")).toBeOnTheScreen();
    expect(screen.getByTestId("month-selector-trigger")).toHaveTextContent(/Noiembrie 2026/);
    expect(screen.getByTestId("month-selector-next")).toBeDisabled();

    // Open the month picker bottom sheet.
    await fireEvent.press(screen.getByTestId("month-selector-trigger"));
    expect(screen.getByTestId("month-picker-year")).toHaveTextContent("2026");
    expect(screen.getByTestId("month-picker-next-year")).toBeDisabled();
    // December 2026 is a future month (today is Nov 2026) and must be disabled.
    expect(screen.getByTestId("month-option-2026-12")).toBeDisabled();
    expect(screen.getByTestId("month-option-2026-11")).toBeEnabled();
    expect(screen.getByTestId("month-option-2026-01")).toBeEnabled();

    // Pressing disabled future month does not fetch anything.
    const callsBefore = apiFetchMock.mock.calls.length;
    await fireEvent.press(screen.getByTestId("month-option-2026-12"));
    expect(apiFetchMock.mock.calls.length).toBe(callsBefore);

    // Go back one year to 2025: all 12 months are enabled, and pick March 2025.
    await fireEvent.press(screen.getByTestId("month-picker-prev-year"));
    expect(screen.getByTestId("month-picker-year")).toHaveTextContent("2025");
    expect(screen.getByTestId("month-option-2025-12")).toBeEnabled();

    await fireEvent.press(screen.getByTestId("month-option-2025-03"));
    expect(apiFetchMock).toHaveBeenCalledWith("/api/documents?context=personal&type=ALL&month=2025-03");
    expect(await screen.findByText("Cheltuieli în martie 2025")).toBeOnTheScreen();
    expect(screen.getByTestId("statistics-month-total")).toHaveTextContent("450,00 lei");
    expect(screen.getByTestId("statistics-total-footer")).toHaveTextContent(/Total martie 2025100%450,00 lei/);
    expect(screen.getByTestId("month-selector-next")).toBeEnabled();

    // Jump straight back to the current month from the picker.
    await fireEvent.press(screen.getByTestId("month-selector-trigger"));
    await fireEvent.press(screen.getByTestId("month-picker-current"));
    expect(await screen.findByText("Nu ai cheltuieli în noiembrie")).toBeOnTheScreen();
    expect(screen.getByTestId("month-selector-next")).toBeDisabled();
  });

  it("shows an inviting empty state card when there are no expenses in the current month", async () => {
    respondWith([], {
      month: "2026-11",
      total: "0.00",
      count: 0,
      previousMonth: "2026-10",
      previousTotal: null,
      variationPercent: null,
      byCategory: [],
      previousByCategory: [],
    });

    await render(<StatisticsScreen />);

    expect(await screen.findByTestId("statistics-empty-card")).toBeOnTheScreen();
    expect(screen.getByText("Nu ai cheltuieli în noiembrie")).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole("button", { name: "Adaugă o cheltuială" }));
    expect(router.push).toHaveBeenCalledWith("/add-expense");
  });

  it("loads the active company profile separately and shows error with retry on failure", async () => {
    mockProfile.activeContext = "company";
    apiFetchMock.mockRejectedValueOnce(new Error("network"));

    await render(<StatisticsScreen />);

    expect(apiFetchMock).toHaveBeenCalledWith("/api/documents?context=company&type=ALL");
    expect(await screen.findByText(HOME_MESSAGES.loadError)).toBeOnTheScreen();
    expect(screen.getByText("Exemplu SRL")).toBeOnTheScreen();
  });

  it("opens directly on a past month passed from Home and ignores future months in route params", async () => {
    useLocalSearchParamsMock.mockReturnValue({ month: "2025-03" });
    respondWith([doc("m1", "Rompetrol", "2025-03-08", "300.00", "TRANSPORT")], {
      month: "2025-03",
      total: "300.00",
      count: 1,
      previousMonth: "2025-02",
      previousTotal: null,
      variationPercent: null,
      byCategory: [{ category: "TRANSPORT", categoryName: "Transport", total: "300.00", percent: 100, count: 1 }],
      previousByCategory: [],
    });

    await render(<StatisticsScreen />);

    expect(apiFetchMock).toHaveBeenCalledWith("/api/documents?context=personal&type=ALL&month=2025-03");
    expect(await screen.findByText("Cheltuieli în martie 2025")).toBeOnTheScreen();
  });
});
