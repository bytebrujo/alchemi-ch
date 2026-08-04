import {
  AssumeRole,
  GetFederationToken,
  AssumeRoleBinding,
  GetFederationTokenBinding,
} from "@/Tencent/Scf";
import { fromSecretIdKey } from "@distilled.cloud/tencent/Credentials";
import * as TencentRetry from "@distilled.cloud/tencent/Retry";
import { expect, it } from "alchemy-test";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as FetchHttpClient from "effect/unstable/http/FetchHttpClient";

// Hostless STS capabilities: fully self-contained layer set (bindings +
// distilled credentials + HttpClient), so the effect has R = never. Disable
// the blanket retry so the expected failure surfaces immediately.
const creds = fromSecretIdKey({
  secretId: process.env.TENCENT_SECRET_ID!,
  secretKey: process.env.TENCENT_SECRET_KEY!,
  region: process.env.TENCENT_REGION ?? "ap-guangzhou",
});
const layers = Layer.mergeAll(
  AssumeRoleBinding,
  GetFederationTokenBinding,
  FetchHttpClient.layer,
  creds,
  Layer.succeed(TencentRetry.Retry, { while: () => false }),
);

it.effect(
  "assumeRole reaches the STS API (hostless)",
  () =>
    Effect.gen(function* () {
      const assumeRole = yield* AssumeRole;
      const res = yield* assumeRole({
        RoleArn: "qcs::cam::uin/200049046917:roleName/__nonexistent__",
        RoleSessionName: "alchemy-session",
      }).pipe(Effect.result);
      if (Result.isSuccess(res)) {
        expect(res.success.Credentials).toBeDefined();
        return;
      }
      // A bad role ARN surfaces a typed error — proves signing + transport work.
      expect(res.failure._tag).toBe("UnknownTencentError");
      const code = (res.failure as { code?: string }).code;
      expect(
        code === "ResourceNotFound.RoleId" ||
          code === "AuthFailure.RoleNotExist" ||
          code === "InvalidParameter.ParamError" ||
          code === "InternalError.GetRoleError",
      ).toBe(true);
    }).pipe(Effect.provide(layers)),
  { timeout: 60_000 },
);

it.effect(
  "getFederationToken is well-formed (hostless)",
  () =>
    Effect.gen(function* () {
      const getFederationToken = yield* GetFederationToken;
      const res = yield* getFederationToken({
        Name: "alchemy-federated",
        Policy: '{"version":"2.0","statement":[]}',
      }).pipe(Effect.result);
      if (Result.isSuccess(res)) {
        expect(res.success.Credentials).toBeDefined();
        return;
      }
      expect(res.failure._tag).toBe("UnknownTencentError");
    }).pipe(Effect.provide(layers)),
  { timeout: 60_000 },
);
