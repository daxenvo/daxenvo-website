import assert from "node:assert/strict";
import test from "node:test";
import { readBoundedText } from "./body.ts";

function chunks(...parts: number[][]) {
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const part = parts.shift();
      if (part) controller.enqueue(Uint8Array.from(part));
      else controller.close();
    },
  });
  return new Request("http://localhost", { method:"POST", body:stream, duplex:"half" } as RequestInit);
}

test("un caractère UTF-8 partagé entre deux segments est conservé à la limite exacte", async () => {
  assert.equal(await readBoundedText(chunks([195],[169]),2),"é");
});
test("le plafond porte sur les octets cumulés même sans Content-Length", async () => {
  await assert.rejects(readBoundedText(chunks([65],[66],[67]),2),{status:413});
});
test("un corps UTF-8 invalide est refusé", async () => {
  await assert.rejects(readBoundedText(chunks([255]),2),{status:400});
});
