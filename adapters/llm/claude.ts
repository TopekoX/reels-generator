/** Claude API implementation of `LlmProvider`. */
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { Usage } from "../../core/research/pricing.ts";
import { checkPublicUrl } from "../../core/research/url.ts";
import type { LlmProvider, WebResearchResult } from "./types.ts";

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;
type Message = Anthropic.Beta.Messages.BetaMessage;

/** The slice of the SDK used here, so tests can supply a fake. */
export type MessagesClient = { beta: { messages: { stream(params: Params): { finalMessage(): Promise<Message> } } } };

const MAX_CONTINUATIONS = 4;
const MAX_PAGE_CHARS = 20_000;

const usageOf = (m: Message): Usage => ({
  model: m.model,
  inputTokens: m.usage.input_tokens,
  outputTokens: m.usage.output_tokens,
  cacheWriteTokens: m.usage.cache_creation_input_tokens ?? 0,
  cacheReadTokens: m.usage.cache_read_input_tokens ?? 0,
  searches: m.usage.server_tool_use?.web_search_requests ?? 0,
});

/** Builds the source list from tool results and citations, never from the model's prose. */
export const collectSources = (messages: Message[], retrievedAt: string): Pick<WebResearchResult, "sources" | "limitations"> => {
  const found = new Map<string, WebResearchResult["sources"][number]>();
  const fetched: string[] = []; // URLs of fetched documents, in order
  const errors = new Map<string, number>();

  const source = (rawUrl: string, title?: string | null) => {
    let url: string;
    try {
      url = checkPublicUrl(rawUrl);
    } catch {
      return undefined;
    }
    let entry = found.get(url);
    if (!entry) found.set(url, (entry = { kind: "web", url, title: title || url, publishedAt: null, retrievedAt, excerpts: [] }));
    return entry;
  };
  const addExcerpt = (entry: ReturnType<typeof source>, text: string) => {
    if (entry && text && !entry.excerpts.includes(text)) entry.excerpts.push(text);
  };
  const fail = (tool: string, code: string) => errors.set(`${tool}: ${code}`, (errors.get(`${tool}: ${code}`) ?? 0) + 1);

  const blocks = messages.flatMap((m) => m.content);
  for (const block of blocks) {
    if (block.type === "web_search_tool_result") {
      if (!Array.isArray(block.content)) {
        fail("web_search", block.content.error_code);
        continue;
      }
      for (const r of block.content) {
        const entry = source(r.url, r.title);
        if (entry && r.page_age) entry.publishedAt = r.page_age;
      }
    } else if (block.type === "web_fetch_tool_result") {
      if (block.content.type !== "web_fetch_result") {
        fail("web_fetch", block.content.error_code);
        continue;
      }
      const { url, content, retrieved_at } = block.content;
      const entry = source(url, content.title);
      fetched.push(entry?.url ?? "");
      if (entry && retrieved_at) entry.retrievedAt = retrieved_at;
      if (content.source.type === "text") addExcerpt(entry, content.source.data.slice(0, MAX_PAGE_CHARS));
    }
  }
  for (const block of blocks) {
    if (block.type !== "text") continue;
    for (const c of block.citations ?? []) {
      if (c.type === "web_search_result_location") addExcerpt(source(c.url, c.title), c.cited_text);
      else if (c.type === "char_location") {
        const byTitle = [...found.values()].find((s) => s.title === c.document_title);
        addExcerpt(byTitle ?? found.get(fetched[c.document_index] ?? ""), c.cited_text);
      }
    }
  }

  const all = [...found.values()];
  const sources = all.filter((s) => s.excerpts.length > 0);
  const limitations = [...errors].map(([what, n]) => `Tool gagal (${what}) ${n} kali.`);
  const unread = all.length - sources.length;
  if (unread > 0) limitations.push(`${unread} hasil pencarian tidak dikutip atau dibaca, jadi tidak dipakai sebagai sumber.`);
  return { sources, limitations };
};

const explain = (error: unknown): never => {
  if (error instanceof Anthropic.AuthenticationError || /authentication method|apiKey/i.test((error as Error).message)) {
    throw new Error("Claude API menolak atau tidak menemukan kredensial; isi ANTHROPIC_API_KEY di .env");
  }
  throw error;
};

export const createClaudeProvider = ({
  model,
  client = new Anthropic() as unknown as MessagesClient,
  now = () => new Date(),
}: {
  model: string;
  client?: MessagesClient;
  now?: () => Date;
}): LlmProvider => {
  const send = async (params: Omit<Params, "model" | "max_tokens">, onUsage: (u: Usage) => void): Promise<Message> => {
    try {
      const message = await client.beta.messages
        .stream({
          model,
          max_tokens: 16_000,
          // A declined request is retried server-side on a fallback model.
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          ...params,
          output_config: { effort: "medium", ...params.output_config },
        })
        .finalMessage();
      onUsage(usageOf(message));
      if (message.stop_reason === "refusal") throw new Error(`model menolak permintaan (${message.stop_details?.category ?? "tanpa kategori"})`);
      return message;
    } catch (error) {
      return explain(error);
    }
  };

  return {
    async research({ system, prompt, maxSearches, maxFetches, onUsage, mayContinue }) {
      const tools: Anthropic.Beta.Messages.BetaToolUnion[] = [];
      // "direct": results and citations come back in the response instead of inside code execution.
      if (maxSearches > 0) tools.push({ type: "web_search_20260318", name: "web_search", max_uses: maxSearches, allowed_callers: ["direct"] });
      if (maxFetches > 0)
        tools.push({ type: "web_fetch_20260318", name: "web_fetch", max_uses: maxFetches, allowed_callers: ["direct"], citations: { enabled: true }, max_content_tokens: 8_000 });

      const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: "user", content: prompt }];
      const responses: Message[] = [];
      const limitations: string[] = [];
      for (let turn = 0; ; turn++) {
        const response = await send({ system, messages, tools }, onUsage);
        responses.push(response);
        if (response.stop_reason === "max_tokens") limitations.push("Pencarian terpotong oleh batas panjang jawaban.");
        if (response.stop_reason !== "pause_turn") break;
        if (turn >= MAX_CONTINUATIONS || !mayContinue()) {
          limitations.push("Pencarian dihentikan sebelum selesai (batas biaya atau langkah).");
          break;
        }
        messages.push({ role: "assistant", content: response.content as Anthropic.Beta.Messages.BetaContentBlockParam[] });
      }

      const collected = collectSources(responses, now().toISOString());
      const notes = responses.flatMap((r) => r.content.flatMap((b) => (b.type === "text" ? [b.text] : []))).join("");
      return { notes, sources: collected.sources, limitations: [...limitations, ...collected.limitations] };
    },

    async generateStructured({ system, prompt, schema, onUsage }) {
      // Send only the JSON schema: if the SDK parsed the reply it would throw before the usage is recorded.
      const { type, schema: jsonSchema } = zodOutputFormat(schema);
      const response = await send({ system, messages: [{ role: "user", content: prompt }], output_config: { format: { type, schema: jsonSchema } } }, onUsage);
      if (response.stop_reason !== "end_turn") throw new Error(`jawaban model tidak lengkap (${response.stop_reason})`);
      const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error("jawaban model bukan JSON yang valid");
      }
      return schema.parse(json);
    },
  };
};
