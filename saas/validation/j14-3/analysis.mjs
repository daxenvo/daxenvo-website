import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  analyze,
  simulate,
  sourceSchema,
} from "../../src/lib/ai/analysis.server.ts";

// Same gateway contract as ledger.ts, injected into the engine in the disposable
// cluster. The production DSN validator never accepts a local database.
export async function analyzeFixture(sql, actor, company, request, row) {
  const source = sourceSchema.parse(row);
  const scope = { actor, company, request, operation: randomUUID() };
  const transaction = (work) =>
    sql.begin(async (tx) => {
      await tx.unsafe("set local role daxenvo_ai_gateway");
      await tx`select set_config('daxenvo.ai_company',${company},true),set_config('daxenvo.ai_actor',${actor},true)`;
      return work(tx);
    });
  const ledger = {
    reserve: ({ operation }, hash, bound) =>
      transaction(async (tx) => {
        const [r] =
          await tx`select daxenvo_private.ai_reserve_analysis(${operation},${request},${hash},${bound}) result`;
        return r.result;
      }),
    finish: ({ operation }, state, input, output, result) =>
      transaction(async (tx) => {
        const [r] =
          await tx`select daxenvo_private.ai_finish_analysis(${operation},${request},${state},${input},${output},${JSON.stringify(result)}::text::jsonb) result`;
        return r.result;
      }),
  };
  let calls = 0;
  const provider = (...args) => {
    calls++;
    return simulate(...args);
  };
  const run = (operation) =>
    analyze({ ...scope, operation }, source, ledger, provider);
  // Boundaries isolated to this disposable tenant.
  await sql`update daxenvo_private.ai_policy set daily_budget=1 where company_id=${company}`;
  assert.equal((await run(randomUUID())).error, "BUDGET_LIMIT");
  await sql`update daxenvo_private.ai_policy set daily_budget=100000,daily_tokens=1 where company_id=${company}`;
  assert.equal((await run(randomUUID())).error, "QUOTA_LIMIT");
  assert.equal(calls, 0);
  await sql`update daxenvo_private.ai_policy set daily_tokens=50000 where company_id=${company}`;
  const initial = await run(scope.operation);
  assert.equal(initial.state, "completed", initial.error);
  assert.equal(initial.result.analysePar, "simulation");
  assert.equal(initial.result.requiresHumanReview, true);
  assert.equal((await run(scope.operation)).duplicate, true);
  assert.equal((await run(randomUUID())).error, "CONFLICT");
  assert.equal(calls, 1);
  const [attempt] =
    await sql`select count(*)::int n, bool_and(charge>0 and charge<=reserved_cost) valid
    from daxenvo_private.ai_attempt where request_id=${request}`;
  assert.equal(attempt.n, 1);
  assert.ok(attempt.valid);
  return scope.operation;
}
