/**
 * Single source of truth for Claude model IDs (S-R04 / B-06).
 *
 * claude-opus-4-5 is deprecated (retires 2027-01-22) and was overkill for both
 * routes, so it is no longer referenced anywhere. Change a model here only.
 */
export const AI_MODELS = {
  /** Daily Drop: picks 5 items from ~30 and writes one-line reasons. Small model is plenty. */
  dailyDrop: 'claude-haiku-5-5',
  /** "Fit" stylist chat: needs conversational quality and tool use. */
  stylist: 'claude-sonnet-5-5',
  /** Item classification fallback (src/lib/classification.ts). Unchanged. */
  classification: 'claude-haiku-4-5',
} as const;
