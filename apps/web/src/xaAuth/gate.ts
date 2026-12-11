/**
 * Holds the desktop app at a sign-in screen until an active XA employee is signed in, and
 * returns it there if that access ends. Browser builds have no bridge and pass straight through.
 */
export async function awaitXaAccess(): Promise<void> {
  const bridge = window.desktopBridge?.xaAuth;
  if (!bridge) return;

  const state = await bridge.getState();
  if (state.status !== "active") {
    const { showXaSignIn } = await import("./XaSignInScreen");
    showXaSignIn(bridge, state);
    // The screen reloads the page once someone is signed in; the app never boots from here.
    return new Promise(() => {});
  }
  // The main process has already stopped the backend; reloading puts the sign-in screen back.
  bridge.onState((next) => {
    if (next.status === "locked") window.location.reload();
  });
}
