import { Alert } from "react-native";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { router } from "expo-router";
import { CompanyForm } from "@/components/company-form";
import { ContextSwitcher } from "@/components/context-switcher";
import InviteMemberScreen from "@/app/(app)/invite-member";
import { apiFetch } from "@/lib/api";
import { setLanguageSetting } from "@/i18n";
import type { Company } from "@ocrinvoice/shared";

jest.mock("expo-secure-store", () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn(async () => {}) }));
jest.mock("@/lib/api", () => ({ apiFetch: jest.fn() }));

const mockProfileState: {
  company: Company | null;
  setCompany: jest.Mock;
  reload: jest.Mock;
  setActiveContext: jest.Mock;
  setProfile: jest.Mock;
} = {
  company: null,
  setCompany: jest.fn(),
  reload: jest.fn(),
  setActiveContext: jest.fn(),
  setProfile: jest.fn(),
};

jest.mock("@/lib/profile-context", () => ({
  useProfile: () => ({
    profile: { id: "p1", userId: "u1", firstName: "Ana", lastName: "Popescu", personalEnabled: true },
    company: mockProfileState.company,
    activeContext: "personal",
    setCompany: mockProfileState.setCompany,
    reload: mockProfileState.reload,
    setActiveContext: mockProfileState.setActiveContext,
    setProfile: mockProfileState.setProfile,
  }),
}));

const apiFetchMock = apiFetch as unknown as jest.Mock;

function jsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

const sampleCompany: Company = {
  id: "c1",
  cui: "14399840",
  name: "Exemplu SRL",
  address: "Str. Exemplu nr. 1, București",
  registrationNumber: null,
  vatPayer: false,
  role: "ADMIN",
};

beforeEach(() => {
  jest.clearAllMocks();
  mockProfileState.company = null;
  jest.spyOn(Alert, "alert").mockImplementation(() => {});
  setLanguageSetting("ro");
});

afterAll(() => {
  setLanguageSetting("auto");
});

describe("CompanyForm (US-21)", () => {
  it("CA-21.1: creates a new company as ADMIN when the CUI is not yet registered", async () => {
    const onSaved = jest.fn();
    apiFetchMock
      .mockResolvedValueOnce(jsonResponse(200, { exists: false }))
      .mockResolvedValueOnce(jsonResponse(201, { company: sampleCompany }));

    await render(<CompanyForm submitTitle="Salvează firma" onSaved={onSaved} />);

    await fireEvent.changeText(screen.getByPlaceholderText("RO12345678"), "RO 14399840");
    await fireEvent.press(screen.getByRole("button", { name: "Continuă" }));

    expect(apiFetchMock).toHaveBeenNthCalledWith(1, "/api/company/lookup?cui=RO%2014399840");
    expect(await screen.findByPlaceholderText("Exemplu SRL")).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByPlaceholderText("Exemplu SRL"), "Exemplu SRL");
    await fireEvent.changeText(screen.getByPlaceholderText("Str. Exemplu nr. 1, București"), "Str. 1");
    await fireEvent.press(screen.getByRole("button", { name: "Salvează firma" }));

    expect(mockProfileState.setCompany).toHaveBeenCalledWith(sampleCompany);
    expect(onSaved).toHaveBeenCalledWith(sampleCompany);
  });

  it("CA-21.2 / CA-21.3: shows that the company exists, asks for the invite code, and joins as EMPLOYEE", async () => {
    const joinedCompany: Company = { ...sampleCompany, role: "EMPLOYEE" };
    const onSaved = jest.fn();
    apiFetchMock
      .mockResolvedValueOnce(jsonResponse(200, { exists: true, companyName: "Exemplu SRL" }))
      .mockResolvedValueOnce(jsonResponse(200, { company: joinedCompany }));

    await render(<CompanyForm submitTitle="Salvează firma" onSaved={onSaved} />);

    await fireEvent.changeText(screen.getByPlaceholderText("RO12345678"), "14399840");
    await fireEvent.press(screen.getByRole("button", { name: "Continuă" }));

    expect(await screen.findByText("Firma există deja")).toBeOnTheScreen();
    expect(screen.getByText(/Exemplu SRL/)).toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText("Cod de confirmare"), "123456");
    await fireEvent.press(screen.getByRole("button", { name: "Intră în firmă" }));

    expect(apiFetchMock).toHaveBeenNthCalledWith(2, "/api/company/join", {
      method: "POST",
      body: JSON.stringify({ cui: "14399840", code: "123456" }),
    });
    expect(mockProfileState.setCompany).toHaveBeenCalledWith(joinedCompany);
    expect(onSaved).toHaveBeenCalledWith(joinedCompany);

    // CA-21.3: once set in profile context, the company appears in "Alege profilul".
    mockProfileState.company = joinedCompany;
    await render(<ContextSwitcher />);
    await fireEvent.press(screen.getByRole("button", { name: /Profil activ/ }));
    expect(screen.getByText("Alege profilul")).toBeOnTheScreen();
    expect(screen.getByText("Exemplu SRL")).toBeOnTheScreen();
  });

  it.each([
    ["INVALID_INVITE_CODE", "Cod greșit"],
    ["INVITE_CODE_EXPIRED", "Codul a expirat"],
    ["INVITE_CODE_USED", "Cod deja folosit"],
  ])("CA-21.4: shows an error alert for %s and does not join", async (code, expectedTitle) => {
    const onSaved = jest.fn();
    apiFetchMock
      .mockResolvedValueOnce(jsonResponse(200, { exists: true, companyName: "Exemplu SRL" }))
      .mockResolvedValueOnce(jsonResponse(400, { code }));

    await render(<CompanyForm submitTitle="Salvează firma" onSaved={onSaved} />);

    await fireEvent.changeText(screen.getByPlaceholderText("RO12345678"), "14399840");
    await fireEvent.press(screen.getByRole("button", { name: "Continuă" }));
    await fireEvent.changeText(await screen.findByLabelText("Cod de confirmare"), "999999");
    await fireEvent.press(screen.getByRole("button", { name: "Intră în firmă" }));

    expect(Alert.alert).toHaveBeenCalledWith(expectedTitle, expect.any(String));
    expect(mockProfileState.setCompany).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("CA-21.5: shows Prea multe încercări when the server responds 429", async () => {
    apiFetchMock
      .mockResolvedValueOnce(jsonResponse(200, { exists: true, companyName: "Exemplu SRL" }))
      .mockResolvedValueOnce(jsonResponse(429, { code: "TOO_MANY_ATTEMPTS" }));

    await render(<CompanyForm submitTitle="Salvează firma" onSaved={jest.fn()} />);

    await fireEvent.changeText(screen.getByPlaceholderText("RO12345678"), "14399840");
    await fireEvent.press(screen.getByRole("button", { name: "Continuă" }));
    await fireEvent.changeText(await screen.findByLabelText("Cod de confirmare"), "999999");
    await fireEvent.press(screen.getByRole("button", { name: "Intră în firmă" }));

    expect(Alert.alert).toHaveBeenCalledWith("Prea multe încercări", expect.any(String));
  });

  it("CA-21.2: switches to invite code step if POST /api/company returns COMPANY_CUI_ALREADY_EXISTS", async () => {
    apiFetchMock
      .mockResolvedValueOnce(jsonResponse(200, { exists: false }))
      .mockResolvedValueOnce(jsonResponse(409, { code: "COMPANY_CUI_ALREADY_EXISTS", companyName: "Exemplu SRL" }));

    await render(<CompanyForm submitTitle="Salvează firma" onSaved={jest.fn()} />);

    await fireEvent.changeText(screen.getByPlaceholderText("RO12345678"), "14399840");
    await fireEvent.press(screen.getByRole("button", { name: "Continuă" }));
    await fireEvent.changeText(await screen.findByPlaceholderText("Exemplu SRL"), "Exemplu SRL");
    await fireEvent.changeText(screen.getByPlaceholderText("Str. Exemplu nr. 1, București"), "Str. 1");
    await fireEvent.press(screen.getByRole("button", { name: "Salvează firma" }));

    expect(await screen.findByText("Firma există deja")).toBeOnTheScreen();
  });
});

describe("InviteMemberScreen (US-21)", () => {
  beforeEach(() => {
    mockProfileState.company = sampleCompany;
  });

  it("CA-21.6: lets an admin invite a colleague by email and shows confirmation", async () => {
    apiFetchMock.mockResolvedValueOnce(
      jsonResponse(201, { invitation: { id: "i1", email: "coleg@exemplu.ro", expiresAt: "2027-01-05T00:00:00.000Z" } }),
    );

    await render(<InviteMemberScreen />);

    expect(screen.getByText("Invită în firmă")).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByPlaceholderText("nume@exemplu.com"), "coleg@exemplu.ro");
    await fireEvent.press(screen.getByRole("button", { name: "Trimite invitația" }));

    expect(apiFetchMock).toHaveBeenCalledWith("/api/company/invitations", {
      method: "POST",
      body: JSON.stringify({ email: "coleg@exemplu.ro" }),
    });
    expect(await screen.findByText("Invitație trimisă")).toBeOnTheScreen();
    expect(screen.getByText(/coleg@exemplu.ro/)).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole("button", { name: "Înapoi la Contul meu" }));
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it("CA-21.9: shows access denied alert if server answers 403", async () => {
    apiFetchMock.mockResolvedValueOnce(jsonResponse(403, { code: "FORBIDDEN" }));

    await render(<InviteMemberScreen />);

    await fireEvent.changeText(screen.getByPlaceholderText("nume@exemplu.com"), "coleg@exemplu.ro");
    await fireEvent.press(screen.getByRole("button", { name: "Trimite invitația" }));

    expect(Alert.alert).toHaveBeenCalledWith("Acces refuzat", expect.any(String));
  });

  it("shows alerts for already-a-member and self-invite errors", async () => {
    apiFetchMock
      .mockResolvedValueOnce(jsonResponse(409, { code: "ALREADY_A_MEMBER" }))
      .mockResolvedValueOnce(jsonResponse(400, { code: "CANNOT_INVITE_SELF" }));

    await render(<InviteMemberScreen />);

    await fireEvent.changeText(screen.getByPlaceholderText("nume@exemplu.com"), "coleg@exemplu.ro");
    await fireEvent.press(screen.getByRole("button", { name: "Trimite invitația" }));
    expect(Alert.alert).toHaveBeenCalledWith("Este deja în firmă", expect.any(String));

    await fireEvent.press(screen.getByRole("button", { name: "Trimite invitația" }));
    expect(Alert.alert).toHaveBeenCalledWith("Nu te poți invita pe tine", expect.any(String));
  });
});
