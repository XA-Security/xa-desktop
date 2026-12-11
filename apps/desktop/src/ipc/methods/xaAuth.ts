import { DesktopXaAuthActionResultSchema, DesktopXaAuthStateSchema } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopXaAuth from "../../app/DesktopXaAuth.ts";
import * as IpcChannels from "../channels.ts";
import * as DesktopIpc from "../DesktopIpc.ts";

export const getXaAuthState = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.XA_AUTH_GET_STATE_CHANNEL,
  payload: Schema.Void,
  result: DesktopXaAuthStateSchema,
  handler: Effect.fn("desktop.ipc.xaAuth.getState")(function* () {
    return yield* (yield* DesktopXaAuth.DesktopXaAuth).state;
  }),
});

export const checkXaAuthNow = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.XA_AUTH_CHECK_NOW_CHANNEL,
  payload: Schema.Void,
  result: DesktopXaAuthStateSchema,
  handler: Effect.fn("desktop.ipc.xaAuth.checkNow")(function* () {
    return yield* (yield* DesktopXaAuth.DesktopXaAuth).checkNow;
  }),
});

export const sendXaAuthCode = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.XA_AUTH_SEND_CODE_CHANNEL,
  payload: Schema.String,
  result: DesktopXaAuthActionResultSchema,
  handler: Effect.fn("desktop.ipc.xaAuth.sendCode")(function* (phone) {
    return yield* (yield* DesktopXaAuth.DesktopXaAuth).sendCode(phone);
  }),
});

export const verifyXaAuthCode = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.XA_AUTH_VERIFY_CODE_CHANNEL,
  payload: Schema.Struct({ phone: Schema.String, code: Schema.String }),
  result: DesktopXaAuthActionResultSchema,
  handler: Effect.fn("desktop.ipc.xaAuth.verifyCode")(function* (input) {
    return yield* (yield* DesktopXaAuth.DesktopXaAuth).verifyCode(input);
  }),
});

export const signOutOfXa = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.XA_AUTH_SIGN_OUT_CHANNEL,
  payload: Schema.Void,
  result: DesktopXaAuthStateSchema,
  handler: Effect.fn("desktop.ipc.xaAuth.signOut")(function* () {
    return yield* (yield* DesktopXaAuth.DesktopXaAuth).signOut;
  }),
});
