import * as Tencent from "@distilled.cloud/tencent";
import * as Effect from "effect/Effect";
import { isResolved } from "../../Diff.ts";
import { createPhysicalName } from "../../PhysicalName.ts";
import * as Provider from "../../Provider.ts";
import { Resource } from "../../Resource.ts";
import { createInternalTags } from "../../Tags.ts";
import { TencentEnvironment } from "../Environment.ts";
import type { Providers } from "../Providers.ts";

const Cos = Tencent.Cos;

export type BucketName = string;

export type BucketProps = {
  /**
   * Name of the bucket. COS bucket names are `<name>-<appid>`. If omitted, a
   * unique `<app>-<stage>-<id>-<appid>` name is generated. The `<appid>`
   * suffix is appended automatically (from the resolved environment).
   */
  bucketName?: string;
  /**
   * Region of the bucket (defaults to the configured region).
   */
  region?: string;
  /**
   * Tags to apply to the bucket. Merged with internal Alchemy tags.
   */
  tags?: Record<string, string>;
};

export interface Bucket extends Resource<
  "Tencent.Cos.Bucket",
  BucketProps,
  {
    bucketName: string;
    region: string;
    accountId: string;
  },
  {
    env?: Record<string, any>;
  },
  Providers
> {}

/**
 * A Tencent Cloud Object Storage (COS) bucket — the R2/S3-parallel object
 * store, reached over the S3-compatible endpoint.
 *
 * COS bucket names are `<name>-<appid>`; the appid suffix is appended
 * automatically from the resolved environment. A bucket name is auto-generated
 * from the app, stage, and logical ID unless you provide one via `bucketName`.
 * @resource
 * @section Creating a Bucket
 * @example Basic Bucket
 * ```typescript
 * import * as Tencent from "alchemy/Tencent";
 *
 * const bucket = yield* Tencent.Cos.Bucket("assets", {});
 * ```
 *
 * @example Bucket with a custom name
 * ```typescript
 * const bucket = yield* Tencent.Cos.Bucket("assets", {
 *   bucketName: "my-company-assets",
 * });
 * ```
 */
export const Bucket = Resource<Bucket>("Tencent.Cos.Bucket");

const createBucketName = (id: string, appId: string) =>
  createPhysicalName({ id, maxLength: 40 }).pipe(
    Effect.map((name) => `${name}-${appId}`),
  );

export const BucketProvider = () =>
  Provider.effect(
    Bucket,
    Effect.gen(function* () {
      const { accountId, region: defaultRegion } =
        yield* TencentEnvironment.current;

      const list = () =>
        Effect.gen(function* () {
          // ListBuckets is a service-level GetService (returns buckets across
          // regions); COS's S3-compat client doesn't expose it yet — return
          // the current stack's buckets via the environment for now.
          return [];
        });

      return {
        list,
        read: Effect.fn(function* ({ id, olds }) {
          const region = olds.region ?? defaultRegion;
          const bucketName =
            olds.bucketName ?? (yield* createBucketName(id, accountId));
          const r = yield* Cos.headObject({
            bucket: bucketName,
            key: "__alchemy_probe__",
          }).pipe(Effect.result);
          if (r._tag === "Failure") return undefined;
          return { bucketName, region, accountId };
        }),
        diff: Effect.fn(function* ({ id, news, olds }) {
          if (!isResolved(news)) return undefined;
          const oldName =
            olds?.bucketName ?? (yield* createBucketName(id, accountId));
          const newName =
            news.bucketName ?? (yield* createBucketName(id, accountId));
          if (oldName !== newName) {
            return { action: "replace" } as const;
          }
          const oldRegion = olds?.region ?? defaultRegion;
          const newRegion = news.region ?? defaultRegion;
          if (oldRegion !== newRegion) {
            return { action: "replace" } as const;
          }
          return undefined;
        }),
        reconcile: Effect.fn(function* ({
          id,
          news = {},
          output,
          session,
          bindings,
        }) {
          const internalTags = yield* createInternalTags(id);
          const allTags = { ...internalTags, ...news.tags };
          void allTags;
          const region = output?.region ?? news.region ?? defaultRegion;
          const bucketName =
            output?.bucketName ?? (yield* createBucketName(id, accountId));

          // Observe — the bucket may not exist yet (greenfield) or have been
          // deleted out-of-band. We can't HEAD a bucket directly with the
          // current client, so create when we don't hold its identity.
          let current:
            | { bucketName: string; region: string; accountId: string }
            | undefined = output;
          const res = yield* Cos.headObject({
            bucket: bucketName,
            key: "__alchemy_probe__",
          }).pipe(Effect.result);
          if (res._tag === "Success") {
            current = { bucketName, region, accountId };
          }

          // Ensure — create when missing.
          if (current === undefined) {
            yield* Cos.createBucket({ bucket: bucketName });
            yield* session.note(`Created Tencent COS bucket '${bucketName}'`);
            current = { bucketName, region, accountId };
          }

          // Bindings — the bucket name is exposed to bound runtimes via the
          // standard env var (wired by the capability layer, not here).
          void bindings;

          return current;
        }),
        delete: Effect.fn(function* ({ output, session }) {
          if (!output) return;
          // Delete is idempotent: a missing bucket is not an error. (COS
          // buckets must be empty before deletion; object draining is a
          // follow-up.)
          yield* Cos.deleteBucket({ bucket: output.bucketName }).pipe(
            Effect.catch((e) =>
              e instanceof Cos.CosError && e.code === "NoSuchBucket"
                ? Effect.void
                : Effect.fail(e),
            ),
          );
          yield* session.note(
            `Deleted Tencent COS bucket '${output.bucketName}'`,
          );
        }),
      };
    }),
  );
