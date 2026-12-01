type NavigatorState = {
  /** The session is being loaded (better-auth's useSession().isPending). */
  isPending: boolean;
  /** The app has already shown its first screen. */
  hasStarted: boolean;
  isSignedIn: boolean;
  hasProfile: boolean;
  hasProfileError: boolean;
};

/**
 * Whether the screens can be shown (otherwise the loader replaces them).
 *
 * The session is waited for only when the app starts. better-auth reloads it after a sign-up or a sign-in, and for a
 * user who is not signed in it marks that reload as pending again. Waiting for it then replaced the screens with the
 * loader and dropped the screen just opened: after "Creează cont" the app showed a blank screen and came back to the
 * sign-in screen instead of the code screen (2026-12-01, slow server on Vercel).
 */
export function isNavigatorReady({ isPending, hasStarted, isSignedIn, hasProfile, hasProfileError }: NavigatorState) {
  const sessionKnown = !isPending || hasStarted;
  return sessionKnown && (!isSignedIn || hasProfile || hasProfileError);
}
