import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname } from 'node:path'

// Prints the Test Shard Plan for the Main workflow as a JSON array:
//   []                      nothing with a `test` target is affected
//   ["1/1"]                 the affected tests fit on one runner
//   ["1/3","2/3","3/3"]     too many for one runner, so split them
//
// Usage: tsx tools/scripts/test-shards.ts --base=<sha> --head=<sha>
// The arguments are passed to `nx show projects --affected`, so give it the
// same range the test job gives `nx affected`.

// A full run (about 1,750 test files) took about 35 minutes of test time
// across three shards in December 2026, a little over a second per file. 250
// files is therefore about five minutes on one runner; past that, the wait for
// two more runners is worth it.
const SINGLE_SHARD_MAX_TEST_FILES = 250
const LARGE_RUN_SHARDS = 3

const TEST_FILE = /\.(spec|test)\.[cm]?[jt]sx?$/

function lines(stdout: string): string[] {
  return stdout.split('\n').filter((line) => line !== '')
}

function git(args: string[]): string[] {
  return lines(
    execFileSync('git', args, {
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024
    })
  )
}

function affectedTestProjects(nxArgs: string[]): string[] {
  const stdout = execFileSync(
    'pnpm',
    [
      '-s',
      'exec',
      'nx',
      'show',
      'projects',
      '--affected',
      '--withTarget',
      'test',
      '--json',
      ...nxArgs
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }
  )
  // nx may print notices before the list, so take the last JSON array line.
  const json = lines(stdout)
    .reverse()
    .find((line) => line.startsWith('['))
  if (json == null) throw new Error(`no project list in nx output:\n${stdout}`)
  return JSON.parse(json) as string[]
}

function projectRoots(): Map<string, string> {
  const roots = new Map<string, string>()
  for (const file of git(['ls-files', 'project.json', '*/project.json'])) {
    const { name } = JSON.parse(readFileSync(file, 'utf8')) as {
      name?: string
    }
    if (name != null) roots.set(name, dirname(file))
  }
  return roots
}

function shards(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `${index + 1}/${count}`)
}

function main(): void {
  const projects = affectedTestProjects(process.argv.slice(2))
  if (projects.length === 0) {
    console.error('No affected project has a test target.')
    console.log('[]')
    return
  }

  const roots = projectRoots()
  const testFiles = git(['ls-files']).filter((file) => TEST_FILE.test(file))

  let total = 0
  for (const project of projects) {
    const root = roots.get(project)
    if (root == null) {
      // Not declared by a project.json, so its size is unknown: split the run
      // rather than risk one slow runner.
      console.error(`${project}: no project.json found, assuming a large run`)
      total = Infinity
      continue
    }
    const count = testFiles.filter((file) => file.startsWith(`${root}/`)).length
    console.error(`${project}: ${count} test files`)
    total += count
  }

  const count = total > SINGLE_SHARD_MAX_TEST_FILES ? LARGE_RUN_SHARDS : 1
  console.error(`${total} test files in affected projects: ${count} shard(s)`)
  console.log(JSON.stringify(shards(count)))
}

main()
