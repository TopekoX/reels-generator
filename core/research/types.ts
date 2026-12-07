/** A source the application collected itself; the model can only refer to it by `ref`. */
export type Source = {
  ref: string;
  kind: "web" | "document" | "video" | "competitor";
  url: string | null;
  title: string;
  /** As given by the provider; null when unknown. Never guessed. */
  publishedAt: string | null;
  retrievedAt: string;
  /** Text we actually received: cited passages, fetched page text, or the user's file. */
  excerpts: string[];
};
