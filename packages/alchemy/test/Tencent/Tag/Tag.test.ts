import * as Tencent from "@/Tencent";
import { Tag } from "@/Tencent/Tag";
import * as Test from "@/Test/Alchemy";
import * as tag from "@distilled.cloud/tencent/tag";
import { expect } from "alchemy-test";
import * as Effect from "effect/Effect";

const { test } = Test.make({ providers: Tencent.providers() });

const provider: typeof test.provider = ((name, fn, opts) =>
  test.provider(
    name,
    fn,
    opts ?? { timeout: 120_000 },
  )) as typeof test.provider;

// Every test uses a deterministic tag key+value unique to the case so repeated
// runs converge instead of colliding on a previously-created tag.
const tagKey = "alchemy:test:tag";
const tagValue = "v1";

provider("create and delete a tag", (stack) =>
  Effect.gen(function* () {
    yield* stack.destroy();

    const deployed = yield* stack.deploy(
      Effect.gen(function* () {
        return yield* Tag("TestTag", { key: tagKey, value: tagValue });
      }),
    );

    expect(deployed.key).toBe(tagKey);
    expect(deployed.value).toBe(tagValue);

    // Out-of-band verification: the tag exists in the account.
    const described = yield* tag.describeTags({
      TagKey: tagKey,
      TagValue: tagValue,
    });
    expect(described.TotalCount).toBeGreaterThan(0);

    yield* stack.destroy();

    // After destroy the tag is gone.
    const after = yield* tag.describeTags({
      TagKey: tagKey,
      TagValue: tagValue,
    });
    expect(after.TotalCount ?? 0).toBe(0);
  }),
);
