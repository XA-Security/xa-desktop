import type {
  DesktopXaAuthActionResult,
  DesktopXaAuthLockReason,
  DesktopXaAuthState,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import { constant } from "effect/Function";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient, HttpClientRequest } from "effect/http";

import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

export interface DesktopXaAuthConfig {
  /** Digital XA origin, which owns sign-in and the employee record. */
  readonly authBaseUrl: string;
  /** Digital XA's firewall lets requests carrying this through; the mobile app sends it too. */
  readonly portalSecret: string | null;
  readonly supabaseUrl: string;
  readonly supabaseAnonKey: string;
}

declare const __XA_BUILD_AUTH_CONFIG__: DesktopXaAuthConfig | null;

const buildConfig: DesktopXaAuthConfig | null =
  typeof __XA_BUILD_AUTH_CONFIG__ === "undefined" ? null : __XA_BUILD_AUTH_CONFIG__;

/** How often a signed-in employee's status is checked against Digital XA. */
const RECHECK_INTERVAL = Duration.minutes(5);
/** How long the last successful check keeps the app usable while Digital XA cannot be reached. */
export const OFFLINE_GRACE = Duration.hours(4);
const REQUEST_TIMEOUT = Duration.seconds(20);

/** The only employee status that may use the app; suspended and onboarding staff may not. */
const ACTIVE_EMPLOYEE_STATUS = "active";

const StoredSession = Schema.Struct({
  accessToken: Schema.String,
  refreshToken: Schema.String,
  employeeName: Schema.String,
  /** Epoch milliseconds of the last check that confirmed an active employee; 0 before the first. */
  verifiedAt: Schema.Number,
});
type StoredSession = typeof StoredSession.Type;
const StoredSessionJson = Schema.fromJsonString(StoredSession);
const decodeStoredSession = Schema.decodeUnknownEffect(StoredSessionJson);
const encodeStoredSession = Schema.encodeEffect(StoredSessionJson);

const decodeVerifyCodeBody = Schema.decodeUnknownOption(
  Schema.Struct({ accessToken: Schema.String, refreshToken: Schema.String }),
);
const decodeRefreshBody = Schema.decodeUnknownOption(
  Schema.Struct({ access_token: Schema.String, refresh_token: Schema.String }),
);
const decodeErrorBody = Schema.decodeUnknownOption(Schema.Struct({ error: Schema.String }));
const optionalName = Schema.optional(Schema.NullOr(Schema.String));
const decodeProfileBody = Schema.decodeUnknownOption(
  Schema.Struct({
    employee: Schema.Struct({
      status: Schema.String,
      firstName: optionalName,
      lastName: optionalName,
      preferredName: optionalName,
    }),
  }),
);

export class DesktopXaAuthLockedError extends Schema.TaggedError<DesktopXaAuthLockedError>()(
  "DesktopXaAuthLockedError",
  {},
) {
  override get message(): string {
    return "Sign in with an active Digital XA employee account to use this app.";
  }
}

interface HttpReply {
  readonly status: number;
  readonly body: unknown;
}

type SessionCheck =
  | { readonly _tag: "Active"; readonly employeeName: string }
  | { readonly _tag: "Denied"; readonly reason: "session-ended" | "not-active" }
  | { readonly _tag: "Unreachable" };

/** Reads the outcome of a profile request made with a token Supabase just accepted or issued. */
function classifyProfileReply(reply: HttpReply): SessionCheck {
  if (reply.status === 401 || reply.status === 403 || reply.status === 404) {
    return { _tag: "Denied", reason: "not-active" };
  }
  if (reply.status !== 200) return { _tag: "Unreachable" };
  const profile = decodeProfileBody(reply.body);
  if (Option.isNone(profile)) return { _tag: "Unreachable" };
  const { status, firstName, lastName, preferredName } = profile.value.employee;
  if (status !== ACTIVE_EMPLOYEE_STATUS) return { _tag: "Denied", reason: "not-active" };
  const given = preferredName?.trim() || firstName?.trim() || "";
  return { _tag: "Active", employeeName: [given, lastName?.trim() ?? ""].join(" ").trim() };
}

/** The state a check leaves the app in, given when an active employee was last confirmed. */
function stateAfterCheck(input: {
  readonly check: SessionCheck;
  readonly session: StoredSession;
  readonly now: number;
}): { readonly state: DesktopXaAuthState; readonly session: Option.Option<StoredSession> } {
  const { check, session, now } = input;
  switch (check._tag) {
    case "Active":
      return {
        state: { status: "active", reason: null, employeeName: check.employeeName },
        session: Option.some({ ...session, employeeName: check.employeeName, verifiedAt: now }),
      };
    case "Denied":
      return { state: locked(check.reason), session: Option.none() };
    case "Unreachable": {
      const withinGrace =
        session.verifiedAt > 0 && now - session.verifiedAt <= Duration.toMillis(OFFLINE_GRACE);
      return {
        state: withinGrace
          ? { status: "active", reason: null, employeeName: session.employeeName }
          : locked("offline-too-long"),
        // Kept so the app unlocks by itself once Digital XA answers again.
        session: Option.some(session),
      };
    }
  }
}

const locked = (reason: DesktopXaAuthLockReason): DesktopXaAuthState => ({
  status: "locked",
  reason,
  employeeName: null,
});

const CHECKING: DesktopXaAuthState = { status: "checking", reason: null, employeeName: null };

export class DesktopXaAuth extends Context.Service<
  DesktopXaAuth,
  {
    /** Loads the saved session, checks it, and keeps checking until the app quits. */
    readonly start: Effect.Effect<void, never, Scope.Scope>;
    /** The state once the saved session has been checked; never "checking". */
    readonly state: Effect.Effect<DesktopXaAuthState>;
    /** Without waiting for the first check, which counts as not active. */
    readonly checkNow: Effect.Effect<DesktopXaAuthState>;
    readonly isActive: Effect.Effect<boolean>;
    readonly requireActive: Effect.Effect<void, DesktopXaAuthLockedError>;
    readonly changes: Stream.Stream<DesktopXaAuthState>;
    readonly sendCode: (phone: string) => Effect.Effect<DesktopXaAuthActionResult>;
    readonly verifyCode: (input: {
      readonly phone: string;
      readonly code: string;
    }) => Effect.Effect<DesktopXaAuthActionResult>;
    readonly signOut: Effect.Effect<DesktopXaAuthState>;
  }
>()("@t3tools/desktop/app/DesktopXaAuth") {}

/** @public */
export const make = Effect.fn("DesktopXaAuth.make")(function* (config: DesktopXaAuthConfig | null) {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  const safeStorage = yield* ElectronSafeStorage.ElectronSafeStorage;
  const httpClient = yield* HttpClient.HttpClient;

  const sessionPath = environment.path.join(environment.stateDir, "xa-session");
  const stateRef = yield* SubscriptionRef.make<DesktopXaAuthState>(CHECKING);
  const sessionRef = yield* Ref.make(Option.none<StoredSession>());
  const firstCheckDone = yield* Deferred.make<void>();
  const mutex = yield* Semaphore.make(1);

  const setState = Effect.fn("DesktopXaAuth.setState")(function* (next: DesktopXaAuthState) {
    const previous = yield* SubscriptionRef.get(stateRef);
    if (
      previous.status === next.status &&
      previous.reason === next.reason &&
      previous.employeeName === next.employeeName
    ) {
      return;
    }
    yield* SubscriptionRef.set(stateRef, next);
  });

  const saveSession = Effect.fn("DesktopXaAuth.saveSession")(
    function* (session: Option.Option<StoredSession>) {
      yield* Ref.set(sessionRef, session);
      if (Option.isNone(session)) {
        yield* fileSystem.remove(sessionPath, { force: true });
        return;
      }
      // Without OS encryption the session lives only in memory, so the next launch asks again.
      if (!(yield* safeStorage.isEncryptionAvailable)) return;
      const encrypted = yield* safeStorage.encryptString(yield* encodeStoredSession(session.value));
      yield* fileSystem.makeDirectory(environment.stateDir, { recursive: true });
      yield* fileSystem.writeFileString(sessionPath, Base64.encode(encrypted), { mode: 0o600 });
    },
    Effect.catch((error) => Effect.logWarning("Could not save the Digital XA session.", error)),
  );

  const loadSession = Effect.gen(function* () {
    const encoded = yield* fileSystem.readFileString(sessionPath);
    const encrypted = yield* Effect.fromResult(Base64.decode(encoded.trim()));
    return yield* decodeStoredSession(yield* safeStorage.decryptString(encrypted));
  }).pipe(Effect.option, Effect.withSpan("DesktopXaAuth.loadSession"));

  const send = (request: HttpClientRequest.HttpClientRequest) =>
    httpClient.execute(request.pipe(HttpClientRequest.acceptJson)).pipe(
      // Digital XA and Supabase always answer in JSON. Anything else came from something in
      // front of them, such as a firewall challenge page, so it counts as not reaching them.
      Effect.flatMap((response) =>
        Effect.map(response.json, (body): HttpReply => ({ status: response.status, body })),
      ),
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.option,
    );

  const withPortalSecret =
    (settings: DesktopXaAuthConfig) => (request: HttpClientRequest.HttpClientRequest) =>
      settings.portalSecret === null
        ? request
        : HttpClientRequest.setHeader(request, "x-portal-secret", settings.portalSecret);

  const readProfile = (settings: DesktopXaAuthConfig, accessToken: string) =>
    send(
      HttpClientRequest.get(new URL("/api/portal/me", settings.authBaseUrl)).pipe(
        withPortalSecret(settings),
        HttpClientRequest.setHeader("authorization", `Bearer ${accessToken}`),
      ),
    );

  const refreshTokens = (settings: DesktopXaAuthConfig, refreshToken: string) =>
    send(
      HttpClientRequest.post(new URL("/auth/v1/token", settings.supabaseUrl), {
        urlParams: { grant_type: "refresh_token" },
      }).pipe(
        HttpClientRequest.setHeader("apikey", settings.supabaseAnonKey),
        HttpClientRequest.bodyJsonUnsafe({ refresh_token: refreshToken }),
      ),
    );

  /** Checks the session with Digital XA, refreshing its tokens once if the access token lapsed. */
  const checkSession = Effect.fn("DesktopXaAuth.checkSession")(function* (
    settings: DesktopXaAuthConfig,
    session: StoredSession,
  ) {
    const unreachable = (current: StoredSession) => ({
      check: { _tag: "Unreachable" } as SessionCheck,
      session: current,
    });
    const first = yield* readProfile(settings, session.accessToken);
    if (Option.isNone(first)) return unreachable(session);
    if (first.value.status !== 401 && first.value.status !== 403) {
      return { check: classifyProfileReply(first.value), session };
    }

    const refreshed = yield* refreshTokens(settings, session.refreshToken);
    if (Option.isNone(refreshed)) return unreachable(session);
    // Supabase answers a revoked, banned or signed-out session with one of these.
    if ([400, 401, 403].includes(refreshed.value.status)) {
      return { check: { _tag: "Denied", reason: "session-ended" } as SessionCheck, session };
    }
    const tokens = decodeRefreshBody(refreshed.value.body);
    if (refreshed.value.status !== 200 || Option.isNone(tokens)) return unreachable(session);
    const rotated: StoredSession = {
      ...session,
      accessToken: tokens.value.access_token,
      refreshToken: tokens.value.refresh_token,
    };
    const second = yield* readProfile(settings, rotated.accessToken);
    if (Option.isNone(second)) return unreachable(rotated);
    return { check: classifyProfileReply(second.value), session: rotated };
  });

  const checkAndApply = Effect.fn("DesktopXaAuth.checkAndApply")(function* (
    settings: DesktopXaAuthConfig,
    session: StoredSession,
  ) {
    const result = yield* checkSession(settings, session);
    const next = stateAfterCheck({
      check: result.check,
      session: result.session,
      now: yield* Clock.currentTimeMillis,
    });
    yield* saveSession(next.session);
    yield* setState(next.state);
    return result.check;
  });

  const recheck = mutex.withPermits(1)(
    Effect.gen(function* () {
      if (config === null) return yield* setState(locked("not-configured"));
      const session = yield* Ref.get(sessionRef);
      if (Option.isNone(session)) return yield* setState(locked("signed-out"));
      yield* checkAndApply(config, session.value);
    }),
  );

  const result = Effect.fn("DesktopXaAuth.result")(function* (
    error: DesktopXaAuthActionResult["error"],
    serverMessage: string | null = null,
  ) {
    const state = yield* SubscriptionRef.get(stateRef);
    return { ok: error === null, error, serverMessage, state } satisfies DesktopXaAuthActionResult;
  });

  const rejected = (reply: HttpReply) =>
    result(
      "rejected",
      Option.getOrNull(Option.map(decodeErrorBody(reply.body), (body) => body.error)),
    );

  const postToPortal = (settings: DesktopXaAuthConfig, path: string, body: object) =>
    send(
      HttpClientRequest.post(new URL(path, settings.authBaseUrl)).pipe(
        withPortalSecret(settings),
        HttpClientRequest.bodyJsonUnsafe(body),
      ),
    );

  return DesktopXaAuth.of({
    start: Effect.gen(function* () {
      yield* mutex.withPermits(1)(
        Effect.flatMap(loadSession, (session) => Ref.set(sessionRef, session)),
      );
      yield* recheck;
      yield* Deferred.succeed(firstCheckDone, undefined);
      yield* Effect.forkScoped(
        recheck.pipe(Effect.delay(RECHECK_INTERVAL), Effect.repeat(Schedule.forever)),
        { startImmediately: true },
      );
    }).pipe(Effect.withSpan("DesktopXaAuth.start")),
    state: Deferred.await(firstCheckDone).pipe(Effect.andThen(SubscriptionRef.get(stateRef))),
    checkNow: recheck.pipe(Effect.andThen(SubscriptionRef.get(stateRef))),
    isActive: Effect.map(SubscriptionRef.get(stateRef), (state) => state.status === "active"),
    requireActive: Effect.flatMap(SubscriptionRef.get(stateRef), (state) =>
      state.status === "active" ? Effect.void : Effect.fail(new DesktopXaAuthLockedError()),
    ),
    changes: SubscriptionRef.changes(stateRef),
    sendCode: Effect.fn("DesktopXaAuth.sendCode")(function* (phone) {
      if (config === null) return yield* result("not-configured");
      const reply = yield* postToPortal(config, "/api/portal/auth/send-code", { phone });
      if (Option.isNone(reply)) return yield* result("unreachable");
      return yield* reply.value.status === 200 ? result(null) : rejected(reply.value);
    }),
    verifyCode: Effect.fn("DesktopXaAuth.verifyCode")(function* (input) {
      if (config === null) return yield* result("not-configured");
      const reply = yield* postToPortal(config, "/api/portal/auth/verify-code", input);
      if (Option.isNone(reply)) return yield* result("unreachable");
      const tokens = decodeVerifyCodeBody(reply.value.body);
      if (reply.value.status !== 200 || Option.isNone(tokens)) {
        return yield* rejected(reply.value);
      }
      const check = yield* checkAndApply(config, {
        ...tokens.value,
        employeeName: "",
        verifiedAt: 0,
      });
      if (check._tag === "Active") return yield* result(null);
      return yield* result(check._tag === "Unreachable" ? "unreachable" : "rejected");
    }, mutex.withPermits(1)),
    signOut: mutex
      .withPermits(1)(
        Effect.gen(function* () {
          const session = yield* Ref.get(sessionRef);
          if (config !== null && Option.isSome(session)) {
            // Ends the session server-side too; the local copy is dropped either way.
            yield* send(
              HttpClientRequest.post(new URL("/auth/v1/logout", config.supabaseUrl), {
                urlParams: { scope: "local" },
              }).pipe(
                HttpClientRequest.setHeader("apikey", config.supabaseAnonKey),
                HttpClientRequest.setHeader("authorization", `Bearer ${session.value.accessToken}`),
              ),
            );
          }
          yield* saveSession(Option.none());
          const next = locked(config === null ? "not-configured" : "signed-out");
          yield* setState(next);
          return next;
        }),
      )
      .pipe(Effect.withSpan("DesktopXaAuth.signOut")),
  });
});

export const layerWith = (config: DesktopXaAuthConfig | null) =>
  Layer.effect(DesktopXaAuth, make(config));

export const layer = layerWith(buildConfig);

/** A service pinned to one state, for tests of code that only reads it. */
export const layerTest = (state: DesktopXaAuthState) => {
  const refused = Effect.succeed<DesktopXaAuthActionResult>({
    ok: false,
    error: "not-configured",
    serverMessage: null,
    state,
  });
  return Layer.succeed(
    DesktopXaAuth,
    DesktopXaAuth.of({
      start: Effect.void,
      state: Effect.succeed(state),
      checkNow: Effect.succeed(state),
      isActive: Effect.succeed(state.status === "active"),
      requireActive:
        state.status === "active" ? Effect.void : Effect.fail(new DesktopXaAuthLockedError()),
      changes: Stream.make(state),
      sendCode: constant(refused),
      verifyCode: constant(refused),
      signOut: Effect.succeed(state),
    }),
  );
};
