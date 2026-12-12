import type { ESLint, Linter, Rule } from 'eslint'

/**
 * Fails every comment that is not a license header, a tool directive, a doc
 * comment on an exported declaration, or a link to an outside constraint.
 */
export declare const noCommentsRule: Rule.RuleModule

/**
 * The repo's local ESLint plugin. Register it once per config, under `core`.
 */
export declare const corePlugin: ESLint.Plugin

/**
 * The flat-config entry a project adds to its `eslint.config.mjs` to become a
 * no-comments project.
 */
export declare const noCommentsConfig: Linter.Config
