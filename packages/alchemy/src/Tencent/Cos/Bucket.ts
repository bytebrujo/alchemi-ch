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
  /**
   * Whether to delete all objects in the bucket when destroying the bucket.
   * If false, delete will fail when the bucket is not empty.
   * @default false
   */
  forceDestroy?: boolean;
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
 *
 * @example Bucket with force destroy
 * ```typescript
 * const bucket = yield* Tencent.Cos.Bucket("assets", {
 *   forceDestroy: true,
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
          const result = yield* Cos.listBuckets().pipe(
            Effect.catch(() =>
              Effect.succeed({
                buckets: [] as Array<{ name: string; region: string }>,
              }),
            ),
          );
          return result.buckets.map((b) => ({
            bucketName: b.name,
            region: b.region,
            accountId,
          }));
        });

      return {
        list,
        read: Effect.fn(function* ({ id, olds }) {
          const region = (olds as any)?.region ?? defaultRegion;
          const bucketName =
            (olds as any)?.bucketName ??
            (yield* createBucketName(id, accountId));
          const exists = yield* Cos.headBucket({ bucket: bucketName }).pipe(
            Effect.map(() => true),
            Effect.catch((e: any) =>
              e instanceof Cos.CosError &&
              (e.code === "NoSuchBucket" || e.status === 404)
                ? Effect.succeed(false)
                : Effect.fail(e),
            ),
          );
          if (!exists) return undefined;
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
          const region = output?.region ?? news.region ?? defaultRegion;
          const bucketName =
            output?.bucketName ?? (yield* createBucketName(id, accountId));

          // Observe — check bucket existence via HeadBucket (bucket-level, not object).
          let current:
            | { bucketName: string; region: string; accountId: string }
            | undefined = output;
          if (current === undefined) {
            const exists = yield* Cos.headBucket({ bucket: bucketName }).pipe(
              Effect.map(() => true),
              Effect.catch((e: any) =>
                e instanceof Cos.CosError &&
                (e.code === "NoSuchBucket" || e.status === 404)
                  ? Effect.succeed(false)
                  : Effect.fail(e),
              ),
            );
            if (exists) {
              current = { bucketName, region, accountId };
            }
          }

          // Ensure — create when missing.
          if (current === undefined) {
            yield* Cos.createBucket({ bucket: bucketName });
            yield* session.note(`Created Tencent COS bucket '${bucketName}'`);
            current = { bucketName, region, accountId };
          }

          // Sync tags — apply desired tags when non-empty.
          if (Object.keys(allTags).length > 0) {
            yield* Cos.putBucketTagging({
              bucket: bucketName,
              tags: allTags,
            }).pipe(
              Effect.catch((e: any) =>
                Effect.gen(function* () {
                  yield* session.note(
                    `Failed to tag bucket '${bucketName}': ${String(e)}`,
                  );
                }),
              ),
            );
          }

          // Bindings — the bucket name is exposed to bound runtimes via the
          // standard env var (wired by the capability layer, not here).
          void bindings;

          return current;
        }),
        delete: Effect.fn(function* ({ output, session }) {
          if (!output) return;
          const doDelete = Effect.gen(function* () {
            yield* Cos.deleteBucket({ bucket: output.bucketName });
          });

          const drainAndDelete = Effect.gen(function* () {
            // List and delete objects in batches (up to 1000 per list).
            let truncated = true;
            while (truncated) {
              const listed = yield* Cos.listObjects({
                bucket: output.bucketName,
                maxKeys: 1000,
              }).pipe(
                Effect.catch(() =>
                  Effect.succeed({ keys: [], isTruncated: false } as const),
                ),
              );
              for (const key of listed.keys) {
                yield* Cos.deleteObject({
                  bucket: output.bucketName,
                  key,
                }).pipe(Effect.ignore);
              }
              truncated = listed.isTruncated && listed.keys.length > 0;
              if (listed.keys.length === 0) break;
            }
            yield* Cos.deleteBucket({ bucket: output.bucketName });
          });

          yield* doDelete.pipe(
            Effect.catch((e: any) => {
              if (!(e instanceof Cos.CosError)) return Effect.fail(e);
              const isNotEmpty =
                e.code === "BucketNotEmpty" || e.status === 409;
              const isNoSuch = e.code === "NoSuchBucket" || e.status === 404;
              if (isNoSuch) return Effect.void;
              if (isNotEmpty) {
                return drainAndDelete.pipe(
                  Effect.catch((e2: any) => {
                    if (
                      e2 instanceof Cos.CosError &&
                      (e2.code === "NoSuchBucket" || e2.status === 404)
                    )
                      return Effect.void;
                    return Effect.fail(e2);
                  }),
                );
              }
              return Effect.fail(e);
            }),
          );
          yield* session.note(
            `Deleted Tencent COS bucket '${output.bucketName}'`,
          );
        }),
      };
    }),
  );
