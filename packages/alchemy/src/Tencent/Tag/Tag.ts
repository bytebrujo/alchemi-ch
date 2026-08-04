import * as tag from "@distilled.cloud/tencent/tag";
import * as Effect from "effect/Effect";
import { isResolved } from "../../Diff.ts";
import * as Provider from "../../Provider.ts";
import { Resource } from "../../Resource.ts";
import type { Providers } from "../Providers.ts";

export type TagKey = string;
export type TagValue = string;

export type TagProps = {
  /**
   * Tag key (up to 128 characters, case-sensitive).
   */
  key: string;
  /**
   * Tag value (up to 256 characters, case-sensitive).
   */
  value: string;
};

export interface TagResource extends Resource<
  "Tencent.Tag.Tag",
  TagProps,
  {
    key: string;
    value: string;
  },
  never,
  Providers
> {}

/**
 * A Tencent Cloud tag — an existence-only `key`/`value` pair used to label
 * cloud resources (e.g. for internal Alchemy ownership branding).
 * @resource
 * @section Creating a Tag
 * @example Basic Tag
 * ```typescript
 * import * as Tencent from "alchemy/Tencent";
 *
 * const tag = yield* Tencent.Tag.Tag("team", {
 *   key: "team",
 *   value: "platform",
 * });
 * ```
 */
export const Tag = Resource<TagResource>("Tencent.Tag.Tag");

/**
 * The Tencent Tag resource is an existence-only resource: a tag key+value
 * pair is either present or absent — there is nothing mutable beyond its
 * identity. Its reconciler observes → creates when missing (a no-op sync).
 */
export const TagProvider = () =>
  Provider.effect(
    Tag,
    Effect.gen(function* () {
      return {
        list: () =>
          Effect.gen(function* () {
            const r = yield* tag.describeTags({});
            return (r.Tags ?? []).map((t) => ({
              key: t.TagKey ?? "",
              value: t.TagValue ?? "",
            }));
          }),
        read: Effect.fn(function* ({ olds }) {
          const r = yield* tag.describeTags({
            TagKey: olds.key,
            TagValue: olds.value,
          });
          return r.TotalCount && r.TotalCount > 0
            ? { key: olds.key, value: olds.value }
            : undefined;
        }),
        diff: Effect.fn(function* ({ news, olds }) {
          if (!isResolved(news)) return undefined;
          if (olds?.key !== news.key || olds?.value !== news.value) {
            return { action: "replace" } as const;
          }
          return undefined;
        }),
        reconcile: Effect.fn(function* ({ news = {}, output }) {
          const key = output?.key ?? news.key ?? "";
          const value = output?.value ?? news.value ?? "";
          // Observe — describe the exact tag; create when missing. A tag
          // identity is immutable, so there is no sync step.
          const existing = yield* tag
            .describeTags({ TagKey: key, TagValue: value })
            .pipe(
              Effect.map(
                (r) =>
                  (r.TotalCount && r.TotalCount > 0) ||
                  (r.Tags?.length ?? 0) > 0,
              ),
            );
          if (!existing) {
            yield* tag.createTag({ TagKey: key, TagValue: value });
          }
          return { key, value };
        }),
        delete: Effect.fn(function* ({ output }) {
          if (!output) return;
          yield* tag
            .deleteTag({
              TagKey: output.key,
              TagValue: output.value,
            })
            .pipe(Effect.ignore);
        }),
      };
    }),
  );
