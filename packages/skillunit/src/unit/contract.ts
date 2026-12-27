/**
 * Re-export barrel for the SkillUnit JSON unit record contract, validation, number rule, and path helpers.
 * Zero Node imports so browser runners can bundle `skillunit/unit`.
 */
export * from './types.js';
export * from './numbers.js';
export * from './validate.js';
export { BUILT_LINE, leavesFolder, normalizeSkillPath, normalizeTarget, parseTarget, validTarget } from '../markdown.js';
