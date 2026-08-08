import type { Config as TencentCredsConfig } from "@distilled.cloud/tencent/Credentials";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Context from "effect/Context";
import * as FetchHttpClient from "effect/unstable/http/FetchHttpClient";
import { getCallerIdentity } from "@distilled.cloud/tencent/sts";
import { TencentCredentials } from "./Credentials.ts";
import { fromAuthProvider } from "./Credentials.ts";
import { TencentAuth } from "./Auth/AuthProvider.ts";
import { CredentialsStoreLive } from "../Auth/Credentials.ts";

export interface TencentEnvironmentShape {
  readonly accountId: string;
  readonly region: string;
  readonly credentials: Effect.Effect<TencentCredsConfig>;
}

export class TencentEnvironment extends Context.Service<
  TencentEnvironment,
  Effect.Effect<TencentEnvironmentShape>
>()("Tencent::Environment") {
  static current = TencentEnvironment.use((env) => env);
  readonly kind = "Environment" as const;
}

/**
 * The default Tencent environment layer: resolves credentials via the Alchemy
 * auth provider (profile `testing` for the test account), resolves the region
 * from the credential config, and derives the account ID from
 * `sts.GetCallerIdentity`.
 */
export const Default = Layer.effect(
  TencentEnvironment,
  Effect.gen(function* () {
    const resolveCredentials = yield* TencentCredentials;
    const creds = yield* resolveCredentials;

    const identity = yield* getCallerIdentity({}).pipe(
      Effect.mapError(
        (e) =>
          new Error(
            `Failed to resolve Tencent account ID: ${(e as { message?: string }).message ?? String(e)}`,
          ),
      ),
    );

    const accountId = identity.AccountId ?? "";
    if (accountId.length === 0) {
      return yield* Effect.fail(
        new Error("Tencent: GetCallerIdentity returned no AccountId"),
      );
    }

    return Effect.succeed({
      accountId,
      region: creds.region,
      credentials: Effect.succeed(creds),
    });
  }),
).pipe(
  Layer.provideMerge(fromAuthProvider()),
  Layer.provideMerge(FetchHttpClient.layer),
  Layer.provideMerge(TencentAuth),
  Layer.provideMerge(CredentialsStoreLive),
  Layer.orDie,
);
