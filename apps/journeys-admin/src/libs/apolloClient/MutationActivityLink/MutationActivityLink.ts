import { ApolloLink } from '@apollo/client'
import { defer, finalize } from 'rxjs'

function collectReferences(value: unknown, references: Set<string>): void {
  if (typeof value === 'string') {
    references.add(value)
    return
  }
  if (value != null && typeof value === 'object')
    Object.values(value).forEach((item) => collectReferences(item, references))
}

/** Tracks writes before debouncing and queueing, including writes that skip the queue. */
export class MutationActivityLink extends ApolloLink {
  private pending = new Set<Set<string>>()
  private revision = 0
  private settled = 0
  private settledById = new Map<string, number>()

  public snapshot(ids?: ReadonlySet<string>): {
    pending: number
    revision: number
    settled: number
  } {
    if (ids) {
      for (const id of ids)
        if (!this.settledById.has(id)) this.settledById.set(id, 0)
      return {
        pending: [...this.pending].filter((references) =>
          [...ids].some((id) => references.has(id))
        ).length,
        revision: this.revision,
        settled: Math.max(0, ...[...ids].map((id) => this.settledById.get(id)!))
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
      const references = new Set<string>()
      collectReferences(operation.variables, references)
      collectReferences(
        operation.getContext().editorSnapshotJourneyId,
        references
      )
      this.pending.add(references)
      this.revision++
      return defer(() => forward(operation)).pipe(
        finalize(() => {
          this.pending.delete(references)
          this.settled++
          for (const id of references)
            if (this.settledById.has(id)) this.settledById.set(id, this.settled)
        })
      )
    })
  }
}
