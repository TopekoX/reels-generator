/**
 * Heuristic guard against invented performance numbers. A number next to a metric word
 * must also appear in the text of the cited sources, otherwise the claim is not kept.
 * It cannot catch vague wording ("sangat viral") or numbers written as words.
 */
const METRIC =
  /\b(?:views?|tayangan|ditonton|penonton|plays?|likes?|disukai|komentar|comments?|shares?|dibagikan|subscribers?|pelanggan|followers?|pengikut|engagement|retention|retensi|watch ?time|downloads?|unduhan)\b/i;
const NUMBER = "\\d+(?:[.,]\\d+)*\\s?(?:%|(?:ribu|rb|juta|jt|miliar|thousand|million|billion|[kmb])(?![a-z]))?";
const REACH = 25;

const SUFFIX: Record<string, string> = { ribu: "k", rb: "k", thousand: "k", juta: "m", jt: "m", million: "m", miliar: "b", billion: "b" };

const normalise = (n: string) =>
  n.toLowerCase().replace(/\s/g, "").replace(/(ribu|rb|thousand|juta|jt|million|miliar|billion)$/, (s) => SUFFIX[s]).replace(/,/g, ".");

const numbersIn = (text: string) => (text.match(new RegExp(NUMBER, "gi")) ?? []).map(normalise);

/** Numbers presented as a metric: a metric word close by, in the same sentence, with no other number between. */
export const metricNumbers = (text: string): string[] =>
  [...text.matchAll(new RegExp(NUMBER, "gi"))].flatMap((match) => {
    const start = match.index;
    const end = start + match[0].length;
    const before = text.slice(Math.max(0, start - REACH), start).split(/[.!?](?=\s)|\n|\d/).at(-1)!;
    const after = text.slice(end, end + REACH).split(/[.!?](?=\s|$)|\n|\d/)[0];
    return METRIC.test(before) || METRIC.test(after) ? [normalise(match[0])] : [];
  });

export const unsupportedMetrics = (text: string, evidence: string[]): string[] => {
  const known = new Set(evidence.flatMap(numbersIn));
  return metricNumbers(text).filter((n) => !known.has(n));
};
