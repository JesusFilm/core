import type { VerifyUserJob } from '../src/workers/email/service/service'

interface FakeJob {
  data: VerifyUserJob
  timestamp: number
  remove: () => Promise<void>
}

interface Entry {
  value: string
  expiresAt: number
}

export class FakeEmailQueue {
  private readonly jobs = new Map<string, FakeJob>()
  private readonly entries = new Map<string, Entry>()

  readonly client = Promise.resolve({
    set: async (
      key: string,
      value: string | number,
      _px: 'PX',
      ttlMs: number,
      _nx: 'NX'
    ) => this.setIfMissing(key, String(value), ttlMs),
    del: async (key: string) => (this.entries.delete(key) ? 1 : 0),
    multi: () => {
      const commands: Array<() => unknown> = []
      const transaction = {
        set: (
          key: string,
          value: string | number,
          _px: 'PX',
          ttlMs: number,
          _nx: 'NX'
        ) => {
          commands.push(() => this.setIfMissing(key, String(value), ttlMs))
          return transaction
        },
        incr: (key: string) => {
          commands.push(() => this.increment(key))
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
    this.entries.clear()
  }

  private read(key: string): Entry | undefined {
    const entry = this.entries.get(key)
    if (entry == null || entry.expiresAt > Date.now()) return entry
    this.entries.delete(key)
    return undefined
  }

  private setIfMissing(key: string, value: string, ttlMs: number): 'OK' | null {
    if (this.read(key) != null) return null
    this.entries.set(key, { value, expiresAt: Date.now() + ttlMs })
    return 'OK'
  }

  private increment(key: string): number {
    const entry = this.read(key)
    const value = Number(entry?.value ?? 0) + 1
    this.entries.set(key, {
      value: String(value),
      expiresAt: entry?.expiresAt ?? Infinity
    })
    return value
  }
}
