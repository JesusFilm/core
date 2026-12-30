import { ApolloLink } from '@apollo/client'
import { defer, finalize } from 'rxjs'

import { mutationWriteReferences } from '../mutationWriteReferences'

/** Tracks writes before debouncing and queueing, including writes that skip the queue. */
export class MutationActivityLink extends ApolloLink {
  private pending = new Set<Set<string>>()
  private revision = 0
  private settled = 0
  private settledById = new Map<string, number>()
  private reads = new Map<symbol, number>()

  public beginRead(): { release: () => void } {
    const key = Symbol()
    this.reads.set(key, this.settled)
    return {
      release: () => {
        this.reads.delete(key)
        const oldestRead = Math.min(this.settled, ...this.reads.values())
        for (const [id, settled] of this.settledById)
          if (settled <= oldestRead) this.settledById.delete(id)
      }
    }
  }

  public snapshot(ids?: ReadonlySet<string>): {
    pending: number
    revision: number
    settled: number
  } {
    if (ids) {
      return {
        pending: [...this.pending].filter((references) =>
          [...ids].some((id) => references.has(id))
        ).length,
        revision: this.revision,
        settled: Math.max(
          0,
          ...[...ids].map((id) => this.settledById.get(id) ?? 0)
        )
      }
    }
    return {
      pending: this.pending.size,
      revision: this.revision,
      settled: this.settled
    }
  }

  public request(
    operation: ApolloLink.Operation,
    forward: ApolloLink.ForwardFunction
  ): ReturnType<ApolloLink.ForwardFunction> {
    if (operation.operationType !== 'mutation') return forward(operation)

    return defer(() => {
      const references = mutationWriteReferences(operation)
      this.pending.add(references)
      this.revision++
      return defer(() => forward(operation)).pipe(
        finalize(() => {
          this.pending.delete(references)
          this.settled++
          if (this.reads.size > 0)
            for (const id of references) this.settledById.set(id, this.settled)
        })
      )
    })
  }
}
