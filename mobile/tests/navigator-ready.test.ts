import { isNavigatorReady } from "@/lib/navigator-ready";

const signedOut = { isSignedIn: false, hasProfile: false, hasProfileError: false };

describe("when the screens can be shown", () => {
  it("waits for the session when the app starts", () => {
    expect(isNavigatorReady({ ...signedOut, isPending: true, hasStarted: false })).toBe(false);
    expect(isNavigatorReady({ ...signedOut, isPending: false, hasStarted: false })).toBe(true);
  });

  it("keeps the screens while the session reloads after Creează cont, so the code screen stays open", () => {
    // better-auth reloads the session after a sign-up and marks it pending again for a signed-out user.
    expect(isNavigatorReady({ ...signedOut, isPending: true, hasStarted: true })).toBe(true);
  });

  it("waits for the profile after signing in, unless it could not be loaded", () => {
    const signedIn = { isPending: false, hasStarted: true, isSignedIn: true };
    expect(isNavigatorReady({ ...signedIn, hasProfile: false, hasProfileError: false })).toBe(false);
    expect(isNavigatorReady({ ...signedIn, hasProfile: true, hasProfileError: false })).toBe(true);
    expect(isNavigatorReady({ ...signedIn, hasProfile: false, hasProfileError: true })).toBe(true);
  });
});
