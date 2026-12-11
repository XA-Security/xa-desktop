import "@fontsource-variable/inter";
import "../index.css";

import type {
  DesktopBridge,
  DesktopXaAuthActionResult,
  DesktopXaAuthLockReason,
  DesktopXaAuthState,
} from "@t3tools/contracts";
import { GTProvider, T, useGT } from "gt-react";
import React, { useState } from "react";
import ReactDOM from "react-dom/client";

import { Alert, AlertDescription } from "../components/ui/alert";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { StandalonePage, StandalonePageHeader } from "../components/ui/standalone-page";
import { initializeI18n } from "../i18n/initializeI18n";
import { resolveWebLocaleSelection } from "../i18n/locales";

type XaAuthBridge = DesktopBridge["xaAuth"];

/**
 * Shows the sign-in screen in place of the app. Once an active employee is in, the page reloads
 * so the app boots exactly as it does for someone already signed in.
 */
export function showXaSignIn(bridge: XaAuthBridge, initial: DesktopXaAuthState): void {
  // The app's own i18n runtime reads settings from the backend, which a locked app cannot reach.
  initializeI18n();
  const { catalogLocale } = resolveWebLocaleSelection(
    "system",
    navigator.languages,
    window.desktopBridge?.getPreferredSystemLanguages(),
  );
  const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);
  const show = (state: DesktopXaAuthState) => {
    if (state.status === "active") {
      window.location.reload();
      return;
    }
    root.render(
      <React.StrictMode>
        <GTProvider locale={catalogLocale}>
          <XaSignInScreen bridge={bridge} onState={show} reason={state.reason} />
        </GTProvider>
      </React.StrictMode>,
    );
  };
  bridge.onState(show);
  show(initial);
}

function XaSignInScreen({
  bridge,
  onState,
  reason,
}: {
  readonly bridge: XaAuthBridge;
  readonly onState: (state: DesktopXaAuthState) => void;
  readonly reason: DesktopXaAuthLockReason | null;
}) {
  const gt = useGT();
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const describeFailure = (result: DesktopXaAuthActionResult) => {
    if (result.error === "unreachable") {
      return gt`Couldn't reach Digital XA. Check your connection and try again.`;
    }
    if (result.error === "not-configured") return null;
    if (result.serverMessage) return result.serverMessage;
    // The lock reason below already says why an inactive account was turned away.
    if (result.state.reason === "not-active") return null;
    return gt`That didn't work. Check what you entered and try again.`;
  };

  const run = (action: () => Promise<DesktopXaAuthActionResult>, onOk: () => void) => {
    setPending(true);
    setFailure(null);
    void action()
      .then(
        (result) => {
          if (result.ok) onOk();
          else setFailure(describeFailure(result));
          onState(result.state);
        },
        () => setFailure(gt`Something went wrong while signing in. Try again.`),
      )
      .then(() => setPending(false));
  };

  const reasonMessage =
    reason === "session-ended"
      ? gt`Your Digital XA session ended. Sign in again to keep working.`
      : reason === "not-active"
        ? gt`This app is only for active XA employees, and your Digital XA account isn't active. Contact People & Culture if that's wrong.`
        : reason === "offline-too-long"
          ? gt`Digital XA hasn't been reachable for a while, so your access couldn't be confirmed. Reconnect and check again.`
          : reason === "not-configured"
            ? gt`This build wasn't set up with Digital XA sign-in, so it can't be used. Install the official build from XA.`
            : null;

  return (
    <StandalonePage>
      <StandalonePageHeader
        title={gt`Sign in with Digital XA`}
        description={
          step === "phone"
            ? gt`Enter the mobile number on your XA employee profile and we'll text you a code.`
            : gt`Enter the code we texted to ${{ phone }}.`
        }
      />

      {reasonMessage ? (
        <Alert className="mt-5" variant={reason === "session-ended" ? "info" : "warning"}>
          <AlertDescription>{reasonMessage}</AlertDescription>
        </Alert>
      ) : null}

      {reason === "not-configured" ? null : reason === "offline-too-long" ? (
        <div className="mt-6 flex flex-wrap gap-2">
          <Button
            disabled={pending}
            size="sm"
            onClick={() => {
              setPending(true);
              void bridge
                .checkNow()
                .then(onState, () => {})
                .then(() => setPending(false));
            }}
          >
            {pending ? gt`Checking...` : gt`Check again`}
          </Button>
          <Button
            disabled={pending}
            size="sm"
            variant="outline"
            onClick={() => void bridge.signOut().then(onState)}
          >
            <T>Sign in as someone else</T>
          </Button>
        </div>
      ) : (
        <form
          className="mt-6 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (step === "phone") {
              run(
                () => bridge.sendCode(phone.trim()),
                () => setStep("code"),
              );
            } else {
              run(
                () => bridge.verifyCode({ phone: phone.trim(), code: code.trim() }),
                () => {},
              );
            }
          }}
        >
          {step === "phone" ? (
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="xa-sign-in-phone">
                <T>Mobile number</T>
              </label>
              <Input
                id="xa-sign-in-phone"
                autoComplete="tel"
                autoFocus
                disabled={pending}
                nativeInput
                onChange={(event) => setPhone(event.currentTarget.value)}
                placeholder="780 555 0123"
                type="tel"
                value={phone}
              />
            </div>
          ) : (
            <div className="space-y-2">
              <label className="text-sm font-medium" htmlFor="xa-sign-in-code">
                <T>Verification code</T>
              </label>
              <Input
                id="xa-sign-in-code"
                autoComplete="one-time-code"
                autoFocus
                disabled={pending}
                font="mono"
                inputMode="numeric"
                nativeInput
                onChange={(event) => setCode(event.currentTarget.value)}
                value={code}
              />
            </div>
          )}

          {failure ? (
            <Alert variant="error">
              <AlertDescription>{failure}</AlertDescription>
            </Alert>
          ) : null}

          <div className="flex flex-wrap gap-2">
            <Button
              disabled={pending || (step === "phone" ? !phone.trim() : !code.trim())}
              size="sm"
              type="submit"
            >
              {step === "phone"
                ? pending
                  ? gt`Sending code...`
                  : gt`Text me a code`
                : pending
                  ? gt`Signing in...`
                  : gt`Sign in`}
            </Button>
            {step === "code" ? (
              <Button
                disabled={pending}
                size="sm"
                variant="outline"
                onClick={() => {
                  setCode("");
                  setFailure(null);
                  setStep("phone");
                }}
              >
                <T>Use a different number</T>
              </Button>
            ) : null}
          </div>
        </form>
      )}

      <p className="mt-6 text-xs leading-relaxed text-muted-foreground">
        <T>
          Access follows your employee status in Digital XA and is checked while the app is open.
        </T>
      </p>
    </StandalonePage>
  );
}
