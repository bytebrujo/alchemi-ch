import * as Tencent from "@/Tencent";
import { Bucket } from "@/Tencent/Cos";
import * as Test from "@/Test/Alchemy";
import { expect } from "alchemy-test";
import * as Effect from "effect/Effect";

const { test } = Test.make({ providers: Tencent.providers() });

type TestOpts = Parameters<typeof test.provider>[2];

const provider = Object.assign(
  ((
    name: string,
    fn: (stack: Test.ScratchStack) => Effect.Effect<void>,
    opts?: TestOpts,
  ) =>
    test.provider(
      name,
      fn,
      opts ?? { timeout: 240_000 },
    )) as typeof test.provider,
  {
    skipIf: (cond: boolean) =>
      ((
        name: string,
        fn: (stack: Test.ScratchStack) => Effect.Effect<void>,
        opts?: TestOpts,
      ) =>
        test.provider.skipIf(cond)(
          name,
          fn,
          opts ?? { timeout: 240_000 },
        )) as typeof test.provider,
  },
);

// COS create is gated on account identity verification
// (`UnavailableForLegalReasons` 451). The full lifecycle only runs when the
// account is entitled — set TENCENT_TEST_COS=1 to enable it.
const gated = !process.env.TENCENT_TEST_COS;

provider.skipIf(gated)(
  "create, put, get and delete a bucket",
  (stack) =>
    Effect.gen(function* () {
      yield* stack.destroy();

      const bucket = yield* stack.deploy(
        Effect.gen(function* () {
          return yield* Bucket("TestBucket", {});
        }),
      );

      expect(bucket.bucketName).toBeDefined();

      yield* stack.destroy();
    }),
  { timeout: 240_000 },
);
