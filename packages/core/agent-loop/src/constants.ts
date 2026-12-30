/** Shared agent-loop scheduler defaults.
 * @module squid-agent-loop/constants
 */

/** Default maximum in-flight parallel-safe calls per agent step. */
export const DEFAULT_MAX_PARALLEL_TOOL_CALLS = 10

/** Default maximum steps per turn before the loop force-ends the turn. */
export const DEFAULT_MAX_STEPS_PER_TURN = 25

/** Consecutive silent steps (no visible text) before injecting a communication nudge. */
export const DEFAULT_SILENT_STEPS_THRESHOLD = 5
