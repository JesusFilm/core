import type { VerifyUserJob } from '../src/workers/email/service/service'

interface FakeJob {
  data: VerifyUserJob
  timestamp: number
  remove: () => Promise<void>
}

interface Entry<T> {
  value: T
  expiresAt: number
}

export class FakeEmailQueue {
  private readonly jobs = new Map<string, FakeJob>()
  private readonly strings = new Map<string, Entry<string>>()
  private readonly sortedSets = new Map<string, Entry<Map<string, number>>>()

  readonly client = Promise.resolve({
    set: async (
      key: string,
      value: string,
      _px: 'PX',
      ttlMs: number,
      _nx: 'NX'
    ) => {
      if (read(this.strings, key) != null) return null
      this.strings.set(key, { value, expiresAt: Date.now() + ttlMs })
      return 'OK'
    },
    eval: async (
      _script: string,
      _keyCount: number,
      key: string,
      value: string
    ) => {
      if (read(this.strings, key)?.value !== value) return 0
      return this.strings.delete(key) ? 1 : 0
    },
    del: async (key: string) => (this.strings.delete(key) ? 1 : 0),
    zrem: async (key: string, member: string) =>
      read(this.sortedSets, key)?.value.delete(member) === true ? 1 : 0,
    multi: () => {
      const commands: Array<() => number> = []
      const transaction = {
        zremrangebyscore: (key: string, _min: '-inf', max: number) => {
          commands.push(() => this.removeUpTo(key, max))
          return transaction
        },
        zadd: (key: string, score: number, member: string) => {
          commands.push(() => this.addMember(key, score, member))
          return transaction
        },
        pexpire: (key: string, ttlMs: number) => {
          commands.push(() => this.expireIn(key, ttlMs))
          return transaction
        },
        zcard: (key: string) => {
          commands.push(() => read(this.sortedSets, key)?.value.size ?? 0)
          return transaction
        },
        exec: async () => commands.map((command) => [null, command()])
      }
      return transaction
    }
  })

  async add(
    _name: string,
    data: VerifyUserJob,
    { jobId }: { jobId: string }
  ): Promise<void> {
    if (this.jobs.has(jobId)) return
    this.jobs.set(jobId, {
      data,
      timestamp: Date.now(),
      remove: async () => {
        this.jobs.delete(jobId)
      }
    })
  }

  async getJob(jobId: string): Promise<FakeJob | undefined> {
    return this.jobs.get(jobId)
  }

  clear(): void {
    this.jobs.clear()
    this.strings.clear()
    this.sortedSets.clear()
  }

  private removeUpTo(key: string, max: number): number {
    const members = read(this.sortedSets, key)?.value ?? new Map()
    const expired = [...members].filter(([, score]) => score <= max)
    expired.forEach(([member]) => members.delete(member))
    return expired.length
  }

  private addMember(key: string, score: number, member: string): number {
    const entry = read(this.sortedSets, key) ?? {
      value: new Map<string, number>(),
      expiresAt: Infinity
    }
    entry.value.set(member, score)
    this.sortedSets.set(key, entry)
    return 1
  }

  private expireIn(key: string, ttlMs: number): number {
    const entry = read(this.sortedSets, key)
    if (entry == null) return 0
    entry.expiresAt = Date.now() + ttlMs
    return 1
  }
}

function read<T>(
  entries: Map<string, Entry<T>>,
  key: string
): Entry<T> | undefined {
  const entry = entries.get(key)
  if (entry == null || entry.expiresAt > Date.now()) return entry
  entries.delete(key)
  return undefined
}
