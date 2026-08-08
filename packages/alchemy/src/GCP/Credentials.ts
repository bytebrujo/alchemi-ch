import {
  Credentials as GcpCredentials,
  type Config as GcpCredsConfig,
} from "@distilled.cloud/gcp/Credentials";
import { ConfigError } from "@distilled.cloud/core/errors";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { getAuthProvider } from "../Auth/AuthProvider.ts";
import { ALCHEMY_PROFILE, AlchemyProfile } from "../Auth/Profile.ts";
import {
  GCP_AUTH_PROVIDER_NAME,
  type GcpAuthConfig,
  type GcpResolvedCredentials,
} from "./Auth/AuthProvider.ts";

export { Credentials as GcpCredentials } from "@distilled.cloud/gcp/Credentials";

/**
 * Build a `GcpCredentials` layer that resolves GCP credentials
 * via the Alchemy AuthProvider using the configured profile (defaults to
 * "default", overridable with the `ALCHEMY_PROFILE` env/config value).
 */
export const fromAuthProvider = () =>
  Layer.effect(
    GcpCredentials,
    Effect.gen(function* () {
      const profile = yield* AlchemyProfile;
      const auth = yield* getAuthProvider<
        GcpAuthConfig,
        GcpResolvedCredentials
      >(GCP_AUTH_PROVIDER_NAME);
      const profileName = yield* ALCHEMY_PROFILE;
      const ci = yield* Config.boolean("CI").pipe(Config.withDefault(false));

      return profile.loadOrConfigure(auth, profileName, { ci }).pipe(
        Effect.flatMap((config) =>
          auth.read(profileName, config as GcpAuthConfig),
        ),
        Effect.map(
          (creds): GcpCredsConfig => ({
            accessToken: creds.accessToken,
            project: creds.project,
          }),
        ),
        Effect.mapError(
          (e) =>
            new ConfigError({
              message: `Failed to resolve GCP credentials for profile '${profileName}': ${(e as { message?: string }).message ?? String(e)}`,
            }),
        ),
      ) as Effect.Effect<GcpCredsConfig, never, never>;
    }),
  );
