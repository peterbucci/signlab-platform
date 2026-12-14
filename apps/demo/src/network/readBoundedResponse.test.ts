import { describe, expect, it, vi } from "vitest";

import { readBoundedResponse } from "./readBoundedResponse";

function oversized(): never {
  throw new Error("oversized");
}

describe("readBoundedResponse", () => {
  it.each(["5", "2"])("cancels an oversized body with content-length %s", async (size) => {
    const cancel = vi.fn();
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(Uint8Array.of(1, 2));
        controller.enqueue(Uint8Array.of(3, 4, 5));
      },
      cancel,
    });
    const response = new Response(body, { headers: { "content-length": size } });
    await expect(readBoundedResponse(response, 4, oversized)).rejects.toThrow("oversized");
    expect(cancel).toHaveBeenCalledOnce();
    expect(body.locked).toBe(false);
  });

  it.each([3, 4])("returns only received bytes with a limit of %d", async (limit) => {
    const bytes = Uint8Array.of(7, 8, 9);
    const result = await readBoundedResponse(new Response(bytes), limit, oversized);
    expect(new Uint8Array(result)).toEqual(bytes);
  });
});
