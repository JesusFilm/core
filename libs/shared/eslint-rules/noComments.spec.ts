import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import tsParser from '@typescript-eslint/parser'
import { Linter, RuleTester } from 'eslint'

import { corePlugin, noCommentsConfig, noCommentsRule } from './noComments.mjs'

type MessageId = 'notAllowed' | 'tsIgnore' | 'bareExpectError' | 'bareDisable'

RuleTester.describe = describe
RuleTester.it = it
RuleTester.itOnly = it.only

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tsParser,
    parserOptions: { ecmaFeatures: { jsx: true } }
  }
})

const licenseHeaders: Array<[string, string]> = [
  ['a copyright line', '// Copyright 2026 Example Inc.\nexport const a = 1'],
  [
    'an SPDX header over several lines',
    '// Example tool\n// SPDX-License-Identifier: MIT\nexport const a = 1'
  ],
  [
    'a block license header',
    '/*\n * Licensed under the MIT License.\n */\nexport const a = 1'
  ]
]

const toolDirectives: Array<[string, string, string?]> = [
  ['a hashbang', '#!/usr/bin/env node\nexport const a = 1'],
  [
    'eslint-disable naming a rule',
    '// eslint-disable-next-line no-console\nconsole.log(1)'
  ],
  [
    'eslint-disable naming a rule with a reason',
    '// eslint-disable-next-line no-console -- CLI output\nconsole.log(1)'
  ],
  [
    'an eslint global declaration',
    '/* global Buffer */\nexport const b = Buffer'
  ],
  ['eslint inline rule config', '/* eslint no-console: off */\nconsole.log(1)'],
  [
    'ts-expect-error with a reason',
    "// @ts-expect-error the fixture is wrong on purpose\nconst a: number = '1'"
  ],
  ['ts-check', '// @ts-check\nexport const a = 1', 'file.mjs'],
  ['prettier-ignore', '// prettier-ignore\nconst grid = [1,0,\n  0,1]'],
  ['a triple-slash reference', '/// <reference types="node" />\nexport {}'],
  [
    'vite-ignore',
    'export const load = (p: string) => import(/* @vite-ignore */ p)'
  ],
  ['a pure annotation', 'export const v = /* @__PURE__ */ make()'],
  ['an istanbul directive', '/* istanbul ignore next */\nexport const a = 1'],
  ['a v8 directive', '/* v8 ignore next */\nexport const a = 1'],
  ['a c8 directive', '/* c8 ignore next */\nexport const a = 1'],
  ['a vitest environment', '// @vitest-environment node\nexport {}'],
  ['a jest environment', '/** @jest-environment node */\nexport {}'],
  [
    'a jsx import source',
    '/** @jsxImportSource @emotion/react */\nexport {}',
    'file.tsx'
  ],
  [
    'a webpack magic comment',
    "export const load = () => import(/* webpackChunkName: 'x' */ './x')"
  ],
  ['a GraphQL tag for codegen', 'export const Q = /* GraphQL */ `query { a }`'],
  ['gitleaks allow', "const token = 'fake' // gitleaks:allow"],
  [
    'a type annotation in a JS file',
    "/** @type {const} */\nconst a = ['x']\n/**\n * @typedef {{\n *   x: string,\n * }} Shape\n */",
    'file.mjs'
  ]
]

const publicDocs: Array<[string, string, string?]> = [
  ['a doc on an exported function', '/** Adds. */\nexport function add() {}'],
  [
    'a doc on an exported const',
    '/** The answer. */\nexport const answer = 42'
  ],
  [
    'a doc on a default export',
    '/** The default. */\nexport default function main() {}'
  ],
  [
    'a doc on a declaration exported by name',
    '/** Later. */\nconst later = 1\nexport { later }'
  ],
  [
    'a doc on a declaration exported as default by name',
    '/** Later. */\nconst later = 1\nexport default later'
  ],
  [
    'docs on members of an exported class',
    'export class Box {\n  /** The width. */\n  width = 1\n  /** Grows. */\n  grow() {}\n}'
  ],
  [
    'a doc on a member of an exported interface',
    'export interface Shape {\n  /** The side count. */\n  sides: number\n}'
  ],
  [
    'a doc on a nested member of an exported type',
    'export type Shape = {\n  inner: {\n    /** The side count. */\n    sides: number\n  }\n}'
  ],
  [
    'a doc on a member of an exported enum',
    'export enum Tone {\n  /** Loud. */\n  Loud\n}'
  ],
  [
    'a doc in an ambient module',
    "declare module 'x' {\n  /** Runs. */\n  function run(): void\n}",
    'file.d.ts'
  ],
  [
    'a doc in a global declaration file',
    '/** A global. */\ndeclare const VERSION: string',
    'file.d.ts'
  ]
]

const links: Array<[string, string]> = [
  [
    'a URL',
    '// https://github.com/vercel/next.js/issues/1\nexport const a = 1'
  ],
  [
    'a URL inside a run of line comments',
    '// The registry drops the header on redirects:\n// https://example.com/issues/12\nexport const a = 1'
  ]
]

const notComments: Array<[string, string, string?]> = [
  ['comment-like text in a string', "export const a = '// not a comment'"],
  [
    'comment-like text in a template',
    'export const a = `/* not ${1} a comment */`'
  ],
  ['comment-like text in a regex', 'export const a = /\\/\\/ x/'],
  [
    'comment-like JSX text',
    'export const A = () => <p>// not a comment</p>',
    'file.tsx'
  ]
]

const generated: Array<[string, string, string]> = [
  [
    'a file whose header says it is generated',
    '/* eslint-disable */\n/* This file was generated by gql.tada. */\n// narration\nexport {}',
    'graphql-env.d.ts'
  ],
  [
    'a file under __generated__',
    '// narration\nexport {}',
    'src/__generated__/globalTypes.ts'
  ]
]

const failures: Array<[string, string, MessageId?, string?]> = [
  ['a plain line comment', '// narration\nexport const a = 1'],
  ['a trailing comment', 'export const a = 1 // narration'],
  ['a block comment', '/* narration */\nexport const a = 1'],
  [
    'a doc on a non-exported function',
    '/** Helper. */\nfunction helper() {}\nhelper()'
  ],
  [
    'a doc inside an exported function',
    'export function f() {\n  /** Local. */\n  const a = 1\n  return a\n}'
  ],
  [
    'a doc on a member of a non-exported class',
    'class Box {\n  /** The width. */\n  width = 1\n}\nexport const b = new Box()'
  ],
  [
    'a doc on a private member of an exported class',
    'export class Box {\n  /** Hidden. */\n  private width = 1\n}'
  ],
  [
    'a doc on a non-exported type',
    '/** Internal. */\ntype Shape = { sides: number }\nexport const s: Shape = { sides: 1 }'
  ],
  [
    'a doc on a property of an exported object',
    'export const config = {\n  /** The port. */\n  port: 1\n}'
  ],
  [
    'a doc on an import',
    "/** Module overview. */\nimport { a } from './a'\nexport { a }"
  ],
  ['a TODO without a link', '// TODO: tidy this\nexport const a = 1'],
  ['commented-out code', '// const old = 1\nexport const a = 1'],
  ['a section banner', '// ---------- helpers ----------\nexport const a = 1'],
  [
    'the word license below the header',
    'export const a = 1\n// the license file is read here'
  ],
  [
    'a JSX comment',
    'export const A = () => <div>{/* narration */}</div>',
    'notAllowed',
    'file.tsx'
  ],
  ['ts-ignore', "// @ts-ignore\nconst a: number = '1'", 'tsIgnore'],
  ['ts-nocheck', '// @ts-nocheck\nexport const a = 1'],
  [
    'ts-expect-error without a reason',
    "// @ts-expect-error\nconst a: number = '1'",
    'bareExpectError'
  ],
  [
    'eslint-disable-next-line without a rule',
    '// eslint-disable-next-line\nconsole.log(1)',
    'bareDisable'
  ],
  [
    'eslint-disable-next-line with only a reason',
    '// eslint-disable-next-line -- trust me\nconsole.log(1)',
    'bareDisable'
  ],
  [
    'ts-ignore carrying a link',
    "// @ts-ignore https://example.com/issues/1\nconst a: number = '1'",
    'tsIgnore'
  ],
  [
    'a bare ts-expect-error grouped under a link',
    "// https://example.com/issues/1\n// @ts-expect-error\nconst a: number = '1'",
    'bareExpectError'
  ],
  [
    'a bare eslint-disable-next-line grouped under a link',
    '// https://example.com/issues/1\n// eslint-disable-next-line\nconsole.log(1)',
    'bareDisable'
  ],
  [
    'ts-ignore under a license header',
    "// Copyright 2026 Example Inc.\n// @ts-ignore\nconst a: number = '1'",
    'tsIgnore'
  ],
  [
    'a URL placeholder that is not a link',
    '// `https://<host>` is what we accept\nexport const a = 1'
  ],
  [
    'prose beside a type annotation in a JS file',
    '/**\n * Adds.\n * @param {number} a\n */\nfunction add(a) { return a }\nadd(1)',
    'notAllowed',
    'file.mjs'
  ],
  [
    'a type tag in a TS file',
    '/** @type {number} */\nconst a = 1\nexport const b = a'
  ],
  [
    'a test-file comment',
    "describe('x', () => {\n  // arrange\n  it('works', () => {})\n})",
    'notAllowed',
    'x.spec.ts'
  ]
]

const valid = (
  kind: string,
  cases: Array<[string, string, string?]>
): RuleTester.ValidTestCase[] =>
  cases.map(([name, code, filename]) => ({
    name: `${kind}: ${name}`,
    code,
    filename: filename ?? 'file.ts'
  }))

ruleTester.run('no-comments', noCommentsRule, {
  valid: [
    ...valid('license header', licenseHeaders),
    ...valid('tool directive', toolDirectives),
    ...valid('doc on a public API', publicDocs),
    ...valid('link', links),
    ...valid('not a comment', notComments),
    ...valid('generated', generated)
  ],
  invalid: failures.map(([name, code, messageId, filename]) => ({
    name,
    code,
    filename: filename ?? 'file.ts',
    errors: [{ messageId: messageId ?? 'notAllowed' }]
  }))
})

describe('noCommentsConfig', () => {
  const lint = (code: string, filename: string): string[] =>
    new Linter({ configType: 'flat' })
      .verify(
        code,
        [
          {
            files: ['**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
            languageOptions: { parser: tsParser }
          },
          noCommentsConfig
        ],
        filename
      )
      .map((message) => message.ruleId ?? message.message)

  it('reports under core/no-comments in project source', () => {
    expect(lint('// narration\nexport const a = 1', 'src/a.ts')).toEqual([
      'core/no-comments'
    ])
  })

  it('leaves tool config files alone', () => {
    expect(lint('// narration\nexport default {}', 'next.config.js')).toEqual(
      []
    )
  })

  it('leaves __generated__ directories alone', () => {
    expect(
      lint('// narration\nexport {}', 'src/__generated__/globalTypes.ts')
    ).toEqual([])
  })
})

describe('corePlugin', () => {
  it('versions the plugin by the rule source so lint caches miss when the rule changes', () => {
    const source = readFileSync(new URL('./noComments.mjs', import.meta.url))
    const sourceHash = createHash('sha256')
      .update(source)
      .digest('hex')
      .slice(0, 12)

    expect(corePlugin.meta?.version).toBe(`0.0.0-${sourceHash}`)
  })
})
