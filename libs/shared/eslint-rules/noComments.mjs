import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const LICENSE =
  /copyright|\(c\)|©|SPDX-License-Identifier|licensed under|\blicen[cs]e:|all rights reserved/i
const LINK = /https?:\/\/[a-z0-9][\w-]*(?:\.[\w-]+)+/i
const GENERATED_HEADER =
  /@generated\b|\bauto-?generated\b|\bdo not edit\b|\bgenerated (?:by|from|with)\b|\bthis file (?:is|was) generated\b/i
const GENERATED_PATH =
  /(?:^|[\\/])(?:generated|__generated__)[\\/]|\.generated\.[cm]?[jt]sx?$/

const DIRECTIVES = [
  /^\s*(?:eslint|oxlint)-disable(?:-next-line|-line)?\s+[\w@]/,
  /^\s*(?:eslint|oxlint)-enable\b/,
  /^\s*(?:globals?|eslint-env)\s+\w/,
  /^\s*(?:eslint|oxlint)\s+[\w@/-]+\s*:/,
  /^\s*@ts-expect-error\b\s*(?:[-:–—]+\s*)?\S/,
  /^\s*@ts-check\s*$/,
  /^\s*prettier-ignore\b/,
  /^\/\s*<reference\s/,
  /^\s*@vite-ignore\b/,
  /^\s*[@#]__PURE__\s*$/,
  /^\s*(?:v8|c8|istanbul)\s+ignore\b/,
  /^\s*\*?\s*@jsxImportSource\s+\S/,
  /^\s*\*?\s*@(?:vitest|jest)-environment(?:-options)?\s+\S/,
  /^\s*(?:webpack|turbopack)[A-Z]\w*\s*:/,
  /^\s*GraphQL\s*$/,
  /gitleaks:allow/
]

const BARE_DISABLE =
  /^\s*(?:eslint|oxlint)-disable(?:-next-line|-line)?\s*(?:--.*)?$/
const TS_IGNORE = /^\s*@ts-ignore\b/
const BARE_EXPECT_ERROR = /^\s*@ts-expect-error\s*$/

const JS_FILE = /\.[cm]?jsx?$/
const TYPE_TAG =
  /^@(?:import|type|typedef|param|returns?|template|satisfies|callback|overload|property|this|enum)\b/

const EXPORT_STATEMENTS = new Set([
  'ExportNamedDeclaration',
  'ExportDefaultDeclaration',
  'ExportAllDeclaration',
  'TSExportAssignment'
])
const MODULE_SYNTAX = new Set([
  ...EXPORT_STATEMENTS,
  'ImportDeclaration',
  'TSImportEqualsDeclaration'
])
const CLASS_MEMBERS = new Set([
  'PropertyDefinition',
  'MethodDefinition',
  'AccessorProperty',
  'TSAbstractPropertyDefinition',
  'TSAbstractMethodDefinition',
  'TSAbstractAccessorProperty',
  'TSIndexSignature'
])
const TYPE_MEMBERS = new Set([
  'TSPropertySignature',
  'TSMethodSignature',
  'TSCallSignatureDeclaration',
  'TSConstructSignatureDeclaration',
  'TSIndexSignature'
])
const TYPE_DECLARATIONS = new Set([
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration'
])

function isDirective(value) {
  return DIRECTIVES.some((pattern) => pattern.test(value))
}

function forbiddenDirective(value) {
  if (TS_IGNORE.test(value)) return 'tsIgnore'
  if (BARE_EXPECT_ERROR.test(value)) return 'bareExpectError'
  if (BARE_DISABLE.test(value)) return 'bareDisable'
  return null
}

function isJsTypeAnnotation(filename, comment) {
  if (!JS_FILE.test(filename)) return false
  if (comment.type !== 'Block' || !comment.value.startsWith('*')) return false
  const lines = comment.value
    .split('\n')
    .map((line) => line.replace(/^\s*\*+\s?/, '').trim())
    .filter(Boolean)
  let depth = 0
  for (const line of lines) {
    if (depth === 0 && !TYPE_TAG.test(line)) return false
    for (const character of line) {
      if (character === '{') depth += 1
      if (character === '}') depth -= 1
    }
  }
  return lines.length > 0
}

function headerComments(sourceCode) {
  const firstToken = sourceCode.ast.tokens[0]
  const headerEnd = firstToken ? firstToken.range[0] : sourceCode.text.length
  return sourceCode
    .getAllComments()
    .filter((comment) => comment.range[1] <= headerEnd)
    .map((comment) => comment.value)
    .join('\n')
}

function isGenerated(filename, sourceCode) {
  if (GENERATED_PATH.test(filename)) return true
  return GENERATED_HEADER.test(headerComments(sourceCode))
}

function declaredNames(node) {
  if (node.type === 'VariableDeclaration') {
    return node.declarations.flatMap((declaration) =>
      declaration.id.type === 'Identifier' ? [declaration.id.name] : []
    )
  }
  return node.id?.type === 'Identifier' ? [node.id.name] : []
}

function exportedByName(program) {
  const names = new Set()
  for (const statement of program.body) {
    if (
      statement.type === 'ExportNamedDeclaration' &&
      statement.source == null
    ) {
      for (const specifier of statement.specifiers) {
        if (specifier.local.type === 'Identifier') {
          names.add(specifier.local.name)
        }
      }
    }
    if (
      (statement.type === 'ExportDefaultDeclaration' &&
        statement.declaration.type === 'Identifier') ||
      (statement.type === 'TSExportAssignment' &&
        statement.expression.type === 'Identifier')
    ) {
      names.add((statement.declaration ?? statement.expression).name)
    }
  }
  return names
}

function createVisibility(sourceCode, filename) {
  const program = sourceCode.ast
  const exportedNames = exportedByName(program)
  const isGlobalDeclarationFile =
    /\.d\.[cm]?ts$/.test(filename) &&
    !program.body.some((statement) => MODULE_SYNTAX.has(statement.type))

  function isAmbientScope(moduleDeclaration) {
    if (moduleDeclaration.id.type === 'Literal') return true
    if (moduleDeclaration.kind === 'global') return true
    return moduleDeclaration.declare === true && isPublic(moduleDeclaration)
  }

  function isPublicScope(scope) {
    if (scope.type === 'Program') return true
    if (scope.type !== 'TSModuleBlock') return false
    const moduleDeclaration = scope.parent
    return isAmbientScope(moduleDeclaration) || isPublic(moduleDeclaration)
  }

  function isPublic(node) {
    if (node == null) return false
    if (EXPORT_STATEMENTS.has(node.type)) return isPublicScope(node.parent)
    const parent = node.parent
    if (parent == null) return false
    if (EXPORT_STATEMENTS.has(parent.type)) return isPublic(parent)
    if (parent.type === 'Program') {
      if (isGlobalDeclarationFile) return true
      return declaredNames(node).some((name) => exportedNames.has(name))
    }
    if (parent.type === 'TSModuleBlock') return isAmbientScope(parent.parent)
    return false
  }

  function closest(node, types) {
    let current = node.parent
    while (current != null && !types.has(current.type)) {
      current = current.parent
    }
    return current
  }

  function documentsPublicApi(node) {
    const parent = node.parent
    if (parent.type === 'Program' || parent.type === 'TSModuleBlock') {
      return isPublic(node)
    }
    if (EXPORT_STATEMENTS.has(parent.type)) return isPublic(node)
    if (CLASS_MEMBERS.has(node.type) && parent.type === 'ClassBody') {
      if (node.accessibility === 'private') return false
      if (node.key?.type === 'PrivateIdentifier') return false
      const owner = parent.parent
      return owner.type === 'ClassDeclaration' && isPublic(owner)
    }
    if (TYPE_MEMBERS.has(node.type)) {
      return isPublic(closest(node, TYPE_DECLARATIONS))
    }
    if (node.type === 'TSEnumMember') {
      return isPublic(closest(node, new Set(['TSEnumDeclaration'])))
    }
    return false
  }

  return function isPublicDoc(comment) {
    if (comment.type !== 'Block') return false
    if (!comment.value.startsWith('*') || comment.value === '*') return false
    const next = sourceCode.getTokenAfter(comment, { includeComments: true })
    if (next == null || next.type === 'Line' || next.type === 'Block') {
      return false
    }
    const start = next.range[0]
    let node = sourceCode.getNodeByRangeIndex(start)
    if (node == null || node.type === 'Program') return false
    while (
      node.parent != null &&
      node.parent.type !== 'Program' &&
      node.parent.range[0] === start
    ) {
      node = node.parent
    }
    return documentsPublicApi(node)
  }
}

function isOwnLine(sourceCode, comment) {
  const line = sourceCode.lines[comment.loc.start.line - 1]
  return line.slice(0, comment.loc.start.column).trim() === ''
}

function ownLineGroups(sourceCode, comments) {
  const groups = []
  let previousEndLine = -2
  for (const comment of comments) {
    const standalone =
      comment.type === 'Line' &&
      isOwnLine(sourceCode, comment) &&
      !isDirective(comment.value)
    const last = groups.at(-1)
    if (
      standalone &&
      last != null &&
      last[0].type === 'Line' &&
      comment.loc.start.line === previousEndLine + 1
    ) {
      last.push(comment)
    } else {
      groups.push([comment])
    }
    previousEndLine = standalone ? comment.loc.end.line : -2
  }
  return groups
}

/**
 * Fails every comment that is not a license header, a tool directive, a doc
 * comment on an exported declaration, or a link to an outside constraint.
 */
export const noCommentsRule = {
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Allow only license headers, tool directives, doc comments on exported declarations, and links.'
    },
    schema: [],
    messages: {
      notAllowed:
        'Comment is not a license header, tool directive, doc comment on an exported declaration, or link. Delete it; if it explains a surprise, reshape the code instead.',
      tsIgnore:
        'Use @ts-expect-error with a reason instead of @ts-ignore, or fix the type.',
      bareExpectError: '@ts-expect-error needs a reason after it.',
      bareDisable: 'A lint suppression must name the rules it disables.'
    }
  },
  create(context) {
    const sourceCode = context.sourceCode
    const filename = context.physicalFilename ?? context.filename
    return {
      Program() {
        if (isGenerated(filename, sourceCode)) return
        const comments = sourceCode
          .getAllComments()
          .filter((comment) => comment.type !== 'Shebang')
        if (comments.length === 0) return
        const isPublicDoc = createVisibility(sourceCode, filename)
        const firstStatement = sourceCode.ast.body[0]
        const headerEnd = firstStatement
          ? firstStatement.range[0]
          : sourceCode.text.length

        for (const group of ownLineGroups(sourceCode, comments)) {
          const isLicense =
            group[0].range[1] <= headerEnd &&
            group.some((comment) => LICENSE.test(comment.value))
          const groupLinks =
            group.length > 1 &&
            group.some((comment) => LINK.test(comment.value))
          for (const comment of group) {
            const forbidden = forbiddenDirective(comment.value)
            if (forbidden != null) {
              context.report({ loc: comment.loc, messageId: forbidden })
              continue
            }
            if (isLicense || groupLinks) continue
            if (isDirective(comment.value)) continue
            if (isJsTypeAnnotation(filename, comment)) continue
            if (isPublicDoc(comment)) continue
            if (LINK.test(comment.value)) continue
            context.report({ loc: comment.loc, messageId: 'notAllowed' })
          }
        }
      }
    }
  }
}

function ruleSourceVersion() {
  const source = readFileSync(new URL(import.meta.url))
  return `0.0.0-${createHash('sha256').update(source).digest('hex').slice(0, 12)}`
}

/**
 * The repo's local ESLint plugin. Register it once per config, under `core`.
 */
export const corePlugin = {
  meta: { name: '@core/eslint-rules', version: ruleSourceVersion() },
  rules: { 'no-comments': noCommentsRule }
}

/**
 * The flat-config entry a project adds to its `eslint.config.mjs` to become a
 * no-comments project.
 */
export const noCommentsConfig = {
  files: ['**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'],
  ignores: [
    '**/__generated__/**',
    '**/*.config.{ts,tsx,mts,cts,js,jsx,mjs,cjs}'
  ],
  plugins: { core: corePlugin },
  rules: { 'core/no-comments': 'error' }
}
