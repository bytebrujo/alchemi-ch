import * as Retry from "@distilled.cloud/tencent/Retry";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/unstable/http/FetchHttpClient";
import { CredentialsStoreLive } from "../Auth/Credentials.ts";
import { ProfileLive } from "../Auth/Profile.ts";
import * as Provider from "../Provider.ts";
import { TencentAuth } from "./Auth/AuthProvider.ts";
import * as Credentials from "./Credentials.ts";
import { Default as DefaultEnvironment } from "./Environment.ts";
import * as Scf from "./Scf/index.ts";
import * as Tag from "./Tag/index.ts";

export class Providers extends Provider.ProviderCollection<Providers>()(
  "Tencent",
) {}

export const providers = () =>
  Layer.effect(Providers, Provider.collection([Scf.Function, Tag.Tag])).pipe(
    Layer.provide(
      Layer.mergeAll(
        // Nested mergeAll groups — a flat ~200-argument mergeAll exceeds
        // tsc's variadic inference and silently drops the tail layers.
        Layer.mergeAll(Scf.FunctionProvider(), Tag.TagProvider()),
      ),
    ),
    // The distilled ops require TencentCredentials + HttpClient; provide
    // both so every lifecycle operation is self-contained.
    Layer.provideMerge(Credentials.fromAuthProvider()),
    Layer.provideMerge(FetchHttpClient.layer),
    Layer.provideMerge(DefaultEnvironment),
    Layer.provideMerge(ProfileLive),
    Layer.provideMerge(TencentAuth),
    Layer.provideMerge(CredentialsStoreLive),
    Layer.provideMerge(Layer.succeed(Retry.Retry, Retry.makeDefault)),
    Layer.orDie,
  );
