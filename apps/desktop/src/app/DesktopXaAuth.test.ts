import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import type { DesktopXaAuthLockReason, DesktopXaAuthState } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ElectronSafeStorage from "../electron/ElectronSafeStorage.ts";
import * as DesktopConfig from "./DesktopConfig.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";
import * as DesktopXaAuth from "./DesktopXaAuth.ts";

const textDecoder = new TextDecoder();
const textEncoder = new TextEncoder();

/** Digital XA and its Supabase project, as far as the desktop app talks to them. */
interface FakeDigitalXa {
  employeeStatus: string;
  /** The only access token the profile endpoint accepts. */
  accessToken: string;
  sessionRevoked: boolean;
  reachable: boolean;
  refreshes: number;
}

const makeDigitalXa = (): FakeDigitalXa => ({
  employeeStatus: "active",
  accessToken: "access-1",
  sessionRevoked: false,
  reachable: true,
  refreshes: 0,
});

const layerDigitalXa = (server: FakeDigitalXa) =>
  Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request) =>
      Effect.sync(() => {
        const reply = (status: number, body: unknown) =>
          HttpClientResponse.fromWeb(
            request,
            new Response(JSON.stringify(body), {
              status,
              headers: { "content-type": "application/json" },
            }),
          );
        if (!server.reachable) return reply(503, {});
        switch (new URL(request.url).pathname) {
          case "/api/portal/auth/verify-code":
            return reply(200, { accessToken: server.accessToken, refreshToken: "refresh-1" });
          case "/api/portal/me":
            return request.headers.authorization === `Bearer ${server.accessToken}`
              ? reply(200, {
                  employee: { status: server.employeeStatus, firstName: "Sam", lastName: "Reyes" },
                })
              : reply(401, { error: "Unauthorized" });
          case "/auth/v1/token":
            if (server.sessionRevoked) return reply(400, { code: "session_not_found" });
            server.refreshes += 1;
            return reply(200, { access_token: server.accessToken, refresh_token: "refresh-2" });
          default:
            return reply(404, {});
        }
      }),
    ),
  );

const layerSafeStorage = Layer.succeed(ElectronSafeStorage.ElectronSafeStorage, {
  isEncryptionAvailable: Effect.succeed(true),
  encryptString: (value) => Effect.succeed(textEncoder.encode(`enc:${value}`)),
  decryptString: (value) => Effect.succeed(textDecoder.decode(value).slice("enc:".length)),
  selectedStorageBackend: Effect.succeedNone,
} satisfies ElectronSafeStorage.ElectronSafeStorage["Service"]);

/** One launch of the app against `server`, keeping its state under `baseDir`. */
const launch = <A, E>(
  baseDir: string,
  server: FakeDigitalXa,
  use: (auth: DesktopXaAuth.DesktopXaAuth["Service"]) => Effect.Effect<A, E, Scope.Scope>,
) =>
  Effect.gen(function* () {
    const auth = yield* DesktopXaAuth.DesktopXaAuth;
    yield* auth.start;
    return yield* use(auth);
  }).pipe(
    Effect.provide(
      DesktopXaAuth.layerWith({
        authBaseUrl: "https://digital.example.test",
        portalSecret: null,
        supabaseUrl: "https://project.example.test",
        supabaseAnonKey: "anon-key",
      }).pipe(
        Layer.provide(
          Layer.mergeAll(
            DesktopEnvironment.layer({
              dirname: "/repo/apps/desktop/src",
              homeDirectory: baseDir,
              platform: "darwin",
              processArch: "x64",
              appVersion: "1.2.3",
              appPath: "/repo",
              isPackaged: true,
              resourcesPath: "/missing/resources",
              runningUnderArm64Translation: false,
            }).pipe(
              Layer.provide(
                Layer.mergeAll(
                  NodeServices.layer,
                  DesktopConfig.layerTest({ T3CODE_HOME: baseDir }),
                ),
              ),
            ),
            layerSafeStorage,
            layerDigitalXa(server),
            NodeServices.layer,
          ),
        ),
      ),
    ),
  );

const signIn = (auth: DesktopXaAuth.DesktopXaAuth["Service"]) =>
  auth.verifyCode({ phone: "780 555 0123", code: "123456" });

const makeBaseDir = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.makeTempDirectoryScoped({ prefix: "xa-auth-" });
});

const nextLockedState = (auth: DesktopXaAuth.DesktopXaAuth["Service"]) =>
  auth.changes.pipe(
    Stream.filter((state) => state.status === "locked"),
    Stream.runHead,
    Effect.map(Option.getOrNull),
  );

const ACTIVE: DesktopXaAuthState = { status: "active", reason: null, employeeName: "Sam Reyes" };
const locked = (reason: DesktopXaAuthLockReason): DesktopXaAuthState => ({
  status: "locked",
  reason,
  employeeName: null,
});

describe("DesktopXaAuth", () => {
  it.effect("stays locked until an active employee signs in, then remembers them", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;
      const server = makeDigitalXa();

      yield* launch(baseDir, server, (auth) =>
        Effect.gen(function* () {
          assert.deepEqual(yield* auth.state, locked("signed-out"));
          assert.isFalse(yield* auth.isActive);
          assert.isTrue((yield* signIn(auth)).ok);
          assert.deepEqual(yield* auth.state, ACTIVE);
        }),
      );
      const nextLaunch = yield* launch(baseDir, server, (auth) => auth.state);

      assert.deepEqual(nextLaunch, ACTIVE);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("turns away an employee who is not active", () =>
    Effect.gen(function* () {
      const server = makeDigitalXa();
      server.employeeStatus = "onboarding";

      const result = yield* launch(yield* makeBaseDir, server, signIn);

      assert.isFalse(result.ok);
      assert.deepEqual(result.state, locked("not-active"));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("locks and forgets the session when the employee's status changes", () =>
    Effect.gen(function* () {
      const baseDir = yield* makeBaseDir;
      const server = makeDigitalXa();

      const afterChange = yield* launch(baseDir, server, (auth) =>
        Effect.gen(function* () {
          yield* signIn(auth);
          server.employeeStatus = "suspended";
          // No one asks: the scheduled check has to notice.
          yield* TestClock.adjust("6 minutes");
          return yield* nextLockedState(auth);
        }),
      );
      server.employeeStatus = "active";
      const nextLaunch = yield* launch(baseDir, server, (auth) => auth.state);

      assert.deepEqual(afterChange, locked("not-active"));
      assert.deepEqual(nextLaunch, locked("signed-out"));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("locks when Digital XA has revoked the session", () =>
    Effect.gen(function* () {
      const server = makeDigitalXa();

      const state = yield* launch(yield* makeBaseDir, server, (auth) =>
        Effect.gen(function* () {
          yield* signIn(auth);
          server.accessToken = "never-issued";
          server.sessionRevoked = true;
          return yield* auth.checkNow;
        }),
      );

      assert.deepEqual(state, locked("session-ended"));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("refreshes an expired access token once and keeps the new one", () =>
    Effect.gen(function* () {
      const server = makeDigitalXa();

      const state = yield* launch(yield* makeBaseDir, server, (auth) =>
        Effect.gen(function* () {
          yield* signIn(auth);
          server.accessToken = "access-2";
          yield* auth.checkNow;
          return yield* auth.checkNow;
        }),
      );

      assert.deepEqual(state, ACTIVE);
      assert.equal(server.refreshes, 1);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("rides out a short outage, then locks until Digital XA answers again", () =>
    Effect.gen(function* () {
      const server = makeDigitalXa();
      yield* TestClock.adjust("1 hour");

      const states = yield* launch(yield* makeBaseDir, server, (auth) =>
        Effect.gen(function* () {
          yield* signIn(auth);
          server.reachable = false;
          const duringOutage = yield* auth.checkNow;
          yield* TestClock.adjust(Duration.sum(DesktopXaAuth.OFFLINE_GRACE, Duration.minutes(1)));
          const afterGrace = yield* auth.checkNow;
          server.reachable = true;
          return { duringOutage, afterGrace, reconnected: yield* auth.checkNow };
        }),
      );

      assert.deepEqual(states, {
        duringOutage: ACTIVE,
        afterGrace: locked("offline-too-long"),
        reconnected: ACTIVE,
      });
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
