/** The real SDK talking to a local fake server: checks what we send and how we read replies. */
import { createServer, type Server } from "node:http";
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { createClaudeProvider, type MessagesClient } from "./claude";

type Reply = { content: Record<string, any>[]; stop_reason?: string; searches?: number };
let server: Server | undefined;
afterEach(() => server?.close());

const sse = ({ content, stop_reason = "end_turn", searches = 0 }: Reply) => {
  const usage = { input_tokens: 100, output_tokens: 50, server_tool_use: { web_search_requests: searches, web_fetch_requests: 0 } };
  const events: object[] = [{ type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, usage } }];
  content.forEach((block, index) => {
    if (block.type === "text") {
      events.push({ type: "content_block_start", index, content_block: { type: "text", text: "", citations: [] } });
      for (const citation of block.citations ?? []) events.push({ type: "content_block_delta", index, delta: { type: "citations_delta", citation } });
      events.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } });
    } else events.push({ type: "content_block_start", index, content_block: block });
    events.push({ type: "content_block_stop", index });
  });
  events.push({ type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage }, { type: "message_stop" });
  return events.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
};

const start = async (replies: Reply[]) => {
  const requests: { headers: Record<string, any>; body: any }[] = [];
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      requests.push({ headers: req.headers, body: JSON.parse(body) });
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end(sse(replies[requests.length - 1] ?? replies[replies.length - 1]));
    });
  });
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
  const { port } = server!.address() as { port: number };
  const client = new Anthropic({ apiKey: "test-key", authToken: null, baseURL: `http://127.0.0.1:${port}`, maxRetries: 0 });
  return { requests, provider: createClaudeProvider({ model: "claude-opus-5-5", client: client as unknown as MessagesClient }) };
};

const search = { type: "web_search_tool_result", tool_use_id: "t1", content: [
  { type: "web_search_result", url: "https://a.example.com/x", title: "A", encrypted_content: "e", page_age: "April 30, 2025" },
  { type: "web_search_result", url: "https://unread.example.com/", title: "U", encrypted_content: "e", page_age: null },
  { type: "web_search_result", url: "http://127.0.0.1/admin", title: "lokal", encrypted_content: "e", page_age: null },
] };
const fetched = { type: "web_fetch_tool_result", tool_use_id: "t2", content: { type: "web_fetch_result", url: "https://b.example.org/y", retrieved_at: "2026-12-07T01:02:03Z",
  content: { type: "document", title: "B", source: { type: "text", media_type: "text/plain", data: "isi halaman" } } } };
const failed = { type: "web_search_tool_result", tool_use_id: "t3", content: { type: "web_search_tool_result_error", error_code: "max_uses_exceeded" } };
const cited = { type: "text", text: "catatan https://karangan.example", citations: [{ type: "web_search_result_location", url: "https://a.example.com/x", title: "A", cited_text: "kutipan", encrypted_index: "i" }] };

const input = { system: "s", prompt: "p", maxSearches: 3, maxFetches: 2, mayContinue: () => true };

describe("research", () => {
  it("sends direct web tools and builds sources only from tool results", async () => {
    const { provider, requests } = await start([{ content: [search, fetched, failed, cited], searches: 2 }]);
    const used: unknown[] = [];
    const result = await provider.research({ ...input, onUsage: (u) => used.push(u) });

    const [{ headers, body }] = requests;
    expect(headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    expect(body).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", output_config: { effort: "medium" }, stream: true });
    expect(body.tools).toEqual([
      { type: "web_search_20260318", name: "web_search", max_uses: 3, allowed_callers: ["direct"] },
      { type: "web_fetch_20260318", name: "web_fetch", max_uses: 2, allowed_callers: ["direct"], citations: { enabled: true }, max_content_tokens: 8000 },
    ]);
    expect(result.sources.map((s) => [s.url, s.publishedAt, s.excerpts])).toEqual([
      ["https://a.example.com/x", "April 30, 2025", ["kutipan"]],
      ["https://b.example.org/y", null, ["isi halaman"]],
    ]);
    expect(result.sources[1].retrievedAt).toBe("2026-12-07T01:02:03Z");
    expect(result.limitations.join(" ")).toMatch(/max_uses_exceeded.*1 hasil pencarian/s);
    expect(used).toEqual([{ model: "claude-opus-5-5", inputTokens: 100, outputTokens: 50, cacheWriteTokens: 0, cacheReadTokens: 0, searches: 2 }]);
  });

  it("continues a paused turn by sending it back, and stops when told to", async () => {
    const first = await start([{ content: [search], stop_reason: "pause_turn" }, { content: [cited] }]);
    const result = await first.provider.research({ ...input, onUsage: () => {} });
    expect(first.requests).toHaveLength(2);
    expect(first.requests[1].body.messages.map((m: any) => m.role)).toEqual(["user", "assistant"]);
    expect(result.sources).toHaveLength(1);
    server!.close();

    const second = await start([{ content: [cited], stop_reason: "pause_turn" }]);
    const stopped = await second.provider.research({ ...input, onUsage: () => {}, mayContinue: () => false });
    expect(second.requests).toHaveLength(1);
    expect(stopped.limitations[0]).toContain("dihentikan");
  });
});

describe("generateStructured", () => {
  const schema = z.object({ a: z.string() });
  const ask = (provider: Awaited<ReturnType<typeof start>>["provider"], used: unknown[] = []) =>
    provider.generateStructured({ system: "s", prompt: "p", schema, onUsage: (u) => used.push(u) });

  it("asks for a JSON schema without tools and validates the answer", async () => {
    const { provider, requests } = await start([{ content: [{ type: "text", text: '{"a":"ok"}' }] }]);
    expect(await ask(provider)).toEqual({ a: "ok" });
    expect(requests[0].body.tools).toBeUndefined();
    expect(requests[0].body.output_config.format).toMatchObject({ type: "json_schema", schema: { type: "object" } });
  });

  it.each([
    [{ content: [], stop_reason: "refusal" }, "menolak"],
    [{ content: [{ type: "text", text: '{"a":' }], stop_reason: "max_tokens" }, "tidak lengkap"],
    [{ content: [{ type: "text", text: "bukan json" }] }, "JSON"],
    [{ content: [{ type: "text", text: '{"a":1}' }] }, "expected string"],
  ])("rejects a bad reply and still records its cost (%#)", async (reply, message) => {
    const { provider } = await start([reply]);
    const used: unknown[] = [];
    await expect(ask(provider, used)).rejects.toThrow(message);
    expect(used).toHaveLength(1);
  });
});
