import {
  TencentCredentials,
  type Config as TencentCredsConfig,
} from "@distilled.cloud/tencent/Credentials";
import { ConfigError } from "@distilled.cloud/core/errors";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { getAuthProvider } from "../Auth/AuthProvider.ts";
import { ALCHEMY_PROFILE, AlchemyProfile } from "../Auth/Profile.ts";
import {
  TENCENT_AUTH_PROVIDER_NAME,
  type TencentAuthConfig,
  type TencentResolvedCredentials,
} from "./Auth/AuthProvider.ts";

export { TencentCredentials } from "@distilled.cloud/tencent/Credentials";

/**
 * Build a `TencentCredentials` layer that resolves Tencent Cloud credentials
 * via the Alchemy AuthProvider using the configured profile (defaults to
 * "default", overridable with the `ALCHEMY_PROFILE` env/config value).
 */
export const fromAuthProvider = () =>
  Layer.effect(
    TencentCredentials,
    Effect.gen(function* () {
      const profile = yield* AlchemyProfile;
      const auth = yield* getAuthProvider<
        TencentAuthConfig,
        TencentResolvedCredentials
      >(TENCENT_AUTH_PROVIDER_NAME);
      const profileName = yield* ALCHEMY_PROFILE;
      const ci = yield* Config.boolean("CI").pipe(Config.withDefault(false));

      return profile.loadOrConfigure(auth, profileName, { ci }).pipe(
        Effect.flatMap((config) =>
          auth.read(profileName, config as TencentAuthConfig),
        ),
        Effect.map(
          (creds): TencentCredsConfig => ({
            secretId: creds.secretId,
            secretKey: creds.secretKey,
            token: creds.token ?? undefined,
            region: creds.region,
          }),
        ),
        Effect.mapError(
          (e) =>
            new ConfigError({
              message: `Failed to resolve Tencent credentials for profile '${profileName}': ${(e as { message?: string }).message ?? String(e)}`,
            }),
        ),
      ) as Effect.Effect<TencentCredsConfig, never, never>;
    }),
  );
