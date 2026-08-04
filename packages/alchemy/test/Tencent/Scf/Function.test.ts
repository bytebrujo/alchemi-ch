import * as Tencent from "@/Tencent";
import { Function } from "@/Tencent/Scf";
import * as Test from "@/Test/Alchemy";
import * as scf from "@distilled.cloud/tencent/scf";
import { expect } from "alchemy-test";
import * as Effect from "effect/Effect";
import { isSuccess } from "effect/Result";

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

const SOURCE = `export function handler() {
  return { statusCode: 200, body: "hello from alchemy" };
}`;

// SCF create is gated on account SCF activation + identity verification
// (`FailedOperation.AccountUnauthenticated`). The full lifecycle only runs
// when the account is entitled — set TENCENT_TEST_SCF=1 to enable it.
const gated = !process.env.TENCENT_TEST_SCF;

// Ungated probe: createFunction either succeeds (entitled) or surfaces the
// typed entitlement tag — proves the request is well-formed either way.
provider("createFunction is well-formed (probe)", (stack) =>
  Effect.gen(function* () {
    yield* stack.destroy();
    const res = yield* scf
      .createFunction({
        FunctionName: "alchemy-probe-fn",
        Handler: "index.handler",
        Runtime: "Nodejs16.13",
        Code: { ZipFile: "" },
      })
      .pipe(Effect.result);
    if (isSuccess(res)) {
      // Entitled account — the probe succeeded (and left a stray function).
      return;
    }
    expect(res.failure._tag).toBe("UnknownTencentError");
    const e = res.failure as { code?: string };
    // Either the entitlement gate or a validation error — both prove the
    // request reached the API with a correct signature.
    expect(
      e.code === "FailedOperation.AccountUnauthenticated" ||
        e.code === "InvalidParameterValue.Code" ||
        e.code === "ResourceInUse.FunctionName",
    ).toBe(true);
  }),
);

provider.skipIf(gated)(
  "create, update and delete a function",
  (stack) =>
    Effect.gen(function* () {
      yield* stack.destroy();

      const fn = yield* stack.deploy(
        Effect.gen(function* () {
          return yield* Function("TestFn", {
            handler: "index.handler",
            source: SOURCE,
            memorySize: 128,
            timeout: 3,
            environment: { FOO: "bar" },
          });
        }),
      );

      expect(fn.functionName).toBeDefined();
      expect(fn.handler).toBe("index.handler");

      // Out-of-band verification.
      const described = yield* scf.getFunction({
        FunctionName: fn.functionName,
      });
      expect(described.Handler).toBe("index.handler");
      expect(described.MemorySize).toBe(128);
      expect(
        described.Environment?.Variables?.some(
          (v) => v.Key === "FOO" && v.Value === "bar",
        ),
      ).toBe(true);

      // Update — change timeout + env.
      yield* stack.deploy(
        Effect.gen(function* () {
          return yield* Function("TestFn", {
            handler: "index.handler",
            source: SOURCE,
            memorySize: 128,
            timeout: 10,
            environment: { FOO: "baz" },
          });
        }),
      );
      const updated = yield* scf.getFunction({ FunctionName: fn.functionName });
      expect(updated.Timeout).toBe(10);

      yield* stack.destroy();

      // Deleted out-of-band.
      const after = yield* scf
        .getFunction({ FunctionName: fn.functionName })
        .pipe(Effect.result);
      expect(after._tag).toBe("Failure");
    }),
  { timeout: 240_000 },
);
