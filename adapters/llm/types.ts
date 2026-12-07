import type { z } from "zod";
import type { Usage } from "../../core/research/pricing.ts";
import type { Source } from "../../core/research/types.ts";

export type WebResearchResult = {
  /** The model's working notes. Not a source. */
  notes: string;
  sources: Omit<Source, "ref">[];
  /** Tool errors, early stops and the like. */
  limitations: string[];
};

export interface LlmProvider {
  /** Searches and reads the web. Never receives the user's private files. */
  research(input: {
    system: string;
    prompt: string;
    maxSearches: number;
    maxFetches: number;
    onUsage: (u: Usage) => void;
    /** Called before continuing a long turn; return false to stop spending. */
    mayContinue: () => boolean;
  }): Promise<WebResearchResult>;

  /** One answer matching `schema`, with no tools. */
  generateStructured<T>(input: { system: string; prompt: string; schema: z.ZodType<T>; onUsage: (u: Usage) => void }): Promise<T>;
}
