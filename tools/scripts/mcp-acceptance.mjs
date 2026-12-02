import { createHash } from 'node:crypto'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import * as acceptanceModule from '../../mcps/next-steps/src/acceptance.ts'
import * as releaseModule from '../../mcps/next-steps/src/release.ts'

const {
  acceptanceCases,
  evidenceDigest,
  evidenceLedger,
  registryDigest,
  registryRows,
  releaseChecks,
  validateAcceptance
} = acceptanceModule.default ?? acceptanceModule
const { validateRelease } = releaseModule.default ?? releaseModule

const json = async (path) => JSON.parse(await readFile(path, 'utf8'))
const save = (path, value, flag = 'w') =>
  writeFile(path, JSON.stringify(value, null, 2) + '\n', { flag })

export async function verifyArtifacts(ledger, directory) {
  const root = await realpath(directory)
  for (const record of ledger.records)
    for (const artifact of record.artifacts) {
      const path = await realpath(resolve(root, artifact.path))
      if (!path.startsWith(root + sep))
        throw new Error('Artifact outside evidence directory')
      const digest = createHash('sha256')
        .update(await readFile(path))
        .digest('hex')
      if (digest !== artifact.sha256)
        throw new Error('Artifact digest mismatch')
    }
}

export async function createAcceptancePlan(
  manifest,
  directory,
  now = new Date()
) {
  const release = validateRelease(manifest)
  await mkdir(directory, { recursive: true })
  const ledger = {
    schemaVersion: 1,
    sourceCommit: release.sourceCommit,
    releaseDigest: evidenceDigest(release),
    registryDigest,
    notBefore: now.toISOString(),
    records: []
  }
  await save(resolve(directory, 'ledger.json'), ledger, 'wx')
  await save(
    resolve(directory, 'plan.json'),
    {
      qualification: 'unexecuted',
      productionApproved: false,
      ...ledger,
      acceptanceCases,
      registryRows,
      checks: releaseChecks().map((check) => ({
        ...check,
        status: 'unexecuted'
      }))
    },
    'wx'
  )
}

export async function acceptanceCommand(args, write = console.log) {
  try {
    const [mode, first, second, ...rest] = args
    if (mode === 'plan' && first && second && !rest.length)
      await createAcceptancePlan(await json(first), second)
    else if (mode === 'verify-stage' && first && second && !rest.length) {
      const ledger = evidenceLedger.parse(await json(first))
      const result = validateAcceptance(ledger, await json(second))
      await verifyArtifacts(ledger, dirname(resolve(first)))
      write(JSON.stringify(result))
      return 0
    } else throw new Error('Arguments')
    write(
      'Acceptance artifacts recorded. Staging, real-client qualification and production approval remain separate.'
    )
    return 0
  } catch {
    write(
      'Acceptance failed. Check arguments, candidate versions, execution counts, participants and evidence files. No release was approved.'
    )
    return 1
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
)
  process.exitCode = await acceptanceCommand(process.argv.slice(2))
