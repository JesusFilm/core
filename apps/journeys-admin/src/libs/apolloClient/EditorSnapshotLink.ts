import { ApolloCache, ApolloLink } from '@apollo/client'
import { getMainDefinition } from '@apollo/client/utilities'
import { DocumentNode } from 'graphql'
import { Observable } from 'rxjs'

interface PendingOperation {
  operation: ApolloLink.Operation
  abandonedJourneyId?: string
  cancel: () => void
}

function references(value: unknown, ids: Set<string>): boolean {
  if (typeof value === 'string') return ids.has(value)
  if (Array.isArray(value)) return value.some((item) => references(item, ids))
  return (
    value != null &&
    typeof value === 'object' &&
    Object.values(value).some((item) => references(item, ids))
  )
}

/** Ends abandoned observers before replacing the cache. Already dispatched
 * writes still settle on the server, then request another authoritative read.
 */
export class EditorSnapshotLink extends ApolloLink {
  private pending = new Set<PendingOperation>()
  private listeners = new Map<string, Set<() => void>>()

  public onSettled(journeyId: string, listener: () => void): () => void {
    const listeners = this.listeners.get(journeyId) ?? new Set<() => void>()
    this.listeners.set(journeyId, listeners)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
      if (!listeners.size) this.listeners.delete(journeyId)
    }
  }

  public replace(
    journeyId: string,
    ids: Set<string>,
    apply: () => void,
    cache: ApolloCache,
    replacedQueries: readonly DocumentNode[]
  ): void {
    const replacedQueryNames = new Set(
      replacedQueries.flatMap((query) => {
        const definition = getMainDefinition(query)
        return definition.kind === 'OperationDefinition' && definition.name
          ? [definition.name.value]
          : []
      })
    )
    const matching = [...this.pending].filter(({ operation }) =>
      references(operation.variables, ids)
    )
    matching
      .filter(({ operation }) => operation.operationType === 'mutation')
      .forEach((entry) => {
        entry.abandonedJourneyId = journeyId
        entry.cancel()
      })
    apply()
    matching
      .filter(
        ({ operation }) =>
          operation.operationType === 'query' &&
          operation.operationName != null &&
          replacedQueryNames.has(operation.operationName)
      )
      .forEach(({ operation, cancel }) => {
        operation.setContext({
          editorReplacementData: cache.readQuery({
            query: operation.query,
            variables: operation.variables
          })
        })
        cancel()
      })
  }

  public request(
    operation: ApolloLink.Operation,
    forward: ApolloLink.ForwardFunction
  ): Observable<ApolloLink.Result> {
    if (
      operation.operationType === 'subscription' ||
      operation.getContext().editorSnapshotRead
    )
      return forward(operation)
    return new Observable((observer) => {
      let abandoned = false
      let finished = false
      const entry: PendingOperation = {
        operation,
        cancel: () => {
          abandoned = true
          const definition = getMainDefinition(operation.query)
          const emptyResult =
            definition.kind === 'OperationDefinition'
              ? Object.fromEntries(
                  definition.selectionSet.selections
                    .filter((selection) => selection.kind === 'Field')
                    .map((field) => [
                      field.alias?.value ?? field.name.value,
                      null
                    ])
                )
              : null
          observer.next({
            data: operation.getContext().editorReplacementData ?? emptyResult
          })
          observer.complete()
        }
      }
      this.pending.add(entry)
      const subscription = forward(operation).subscribe({
        next: (result) => {
          if (!abandoned) observer.next(result)
        },
        error: (error) => {
          finished = true
          if (!abandoned) observer.error(error)
          else if (entry.abandonedJourneyId)
            this.listeners
              .get(entry.abandonedJourneyId)
              ?.forEach((listener) => listener())
          this.pending.delete(entry)
        },
        complete: () => {
          finished = true
          if (!abandoned) observer.complete()
          else if (entry.abandonedJourneyId)
            this.listeners
              .get(entry.abandonedJourneyId)
              ?.forEach((listener) => listener())
          this.pending.delete(entry)
        }
      })
      return () => {
        this.pending.delete(entry)
        if (
          !abandoned ||
          operation.operationType !== 'mutation' ||
          !operation.getContext().editorDispatched ||
          finished
        )
          subscription.unsubscribe()
      }
    })
  }
}

export const editorDispatchLink = new ApolloLink((operation, forward) => {
  operation.setContext({ editorDispatched: true })
  return forward(operation)
})
