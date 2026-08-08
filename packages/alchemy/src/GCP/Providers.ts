import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/unstable/http/FetchHttpClient";
import { CredentialsStoreLive } from "../Auth/Credentials.ts";
import { ProfileLive } from "../Auth/Profile.ts";
import * as Provider from "../Provider.ts";
import { GcpAuth } from "./Auth/AuthProvider.ts";
import * as Credentials from "./Credentials.ts";
import { Default as DefaultEnvironment } from "./Environment.ts";
import * as Storage from "./Storage/index.ts";

export class Providers extends Provider.ProviderCollection<Providers>()(
  "GCP",
) {}

export type ProviderRequirements = Layer.Services<ReturnType<typeof providers>>;

export const providers = (): Layer.Layer<Providers, never, any> =>
  Layer.effect(Providers, Provider.collection([Storage.Bucket])).pipe(
    Layer.provide(Layer.mergeAll(Layer.mergeAll(Storage.BucketProvider()))),
    Layer.provideMerge(Credentials.fromAuthProvider()),
    Layer.provideMerge(FetchHttpClient.layer),
    Layer.provideMerge(DefaultEnvironment),
    Layer.provideMerge(ProfileLive),
    Layer.provideMerge(GcpAuth),
    Layer.provideMerge(CredentialsStoreLive),
    Layer.orDie,
  );
