// Fuzzy matching for Quick Open and the command palette: every query
// character must appear in order; consecutive runs, word starts and matches
// in the file name score higher.

export interface FuzzyMatch {
  score: number;
  /** Indices of the matched characters in the candidate. */
  positions: number[];
}

const SCORE_MATCH = 1;
const BONUS_CONSECUTIVE = 4;
const BONUS_WORD_START = 6;
const BONUS_BASENAME = 3;
const BONUS_EXACT_CASE = 1;
const PENALTY_GAP = 0.1;

/** Matches `query` against `candidate`; `null` when it does not match. */
export function fuzzyMatch(query: string, candidate: string): FuzzyMatch | null {
  const needle = query.replace(/\s+/g, "");
  if (needle === "") return { score: 0, positions: [] };

  const lower = candidate.toLowerCase();
  const lowerNeedle = needle.toLowerCase();
  const basenameStart = Math.max(candidate.lastIndexOf("/"), candidate.lastIndexOf("\\")) + 1;

  // Greedy left-to-right match, then tighten by matching right-to-left from
  // the end of that window: cheap and gives compact, readable highlights.
  let index = -1;
  for (const char of lowerNeedle) {
    index = lower.indexOf(char, index + 1);
    if (index === -1) return null;
  }
  const positions = new Array<number>(lowerNeedle.length);
  let cursor = index + 1;
  for (let i = lowerNeedle.length - 1; i >= 0; i--) {
    cursor = lower.lastIndexOf(lowerNeedle.charAt(i), cursor - 1);
    positions[i] = cursor;
  }

  let score = 0;
  positions.forEach((position, i) => {
    score += SCORE_MATCH;
    const previous = positions[i - 1];
    if (previous !== undefined) {
      if (position === previous + 1) score += BONUS_CONSECUTIVE;
      else score -= (position - previous - 1) * PENALTY_GAP;
    }
    if (isWordStart(candidate, position)) score += BONUS_WORD_START;
    if (position >= basenameStart) score += BONUS_BASENAME;
    if (candidate.charAt(position) === needle.charAt(i)) score += BONUS_EXACT_CASE;
  });
  // Prefer shorter candidates when everything else is equal.
  score -= candidate.length * 0.01;
  return { score, positions };
}

function isWordStart(text: string, index: number): boolean {
  if (index === 0) return true;
  const previous = text.charAt(index - 1);
  const current = text.charAt(index);
  if ("/\\_-. ".includes(previous)) return true;
  return previous === previous.toLowerCase() && current !== current.toLowerCase();
}

export interface Ranked<T> {
  item: T;
  match: FuzzyMatch;
}

/** Items matching `query`, best first; ties keep their original order. */
export function rankItems<T>(
  query: string,
  items: readonly T[],
  text: (item: T) => string,
  limit = Infinity,
): Ranked<T>[] {
  const ranked: (Ranked<T> & { order: number })[] = [];
  items.forEach((item, order) => {
    const match = fuzzyMatch(query, text(item));
    if (match) ranked.push({ item, match, order });
  });
  ranked.sort((a, b) => b.match.score - a.match.score || a.order - b.order);
  return ranked.slice(0, limit).map(({ item, match }) => ({ item, match }));
}
