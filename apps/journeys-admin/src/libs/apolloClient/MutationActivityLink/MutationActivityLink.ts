import { ApolloLink } from '@apollo/client'
import { defer, finalize } from 'rxjs'

/** Tracks writes before debouncing and queueing, including writes that skip the queue. */
export class MutationActivityLink extends ApolloLink {
  private pending = 0
  private revision = 0
  private confirmed = 0

  public snapshot(): { pending: number; revision: number; confirmed: number } {
    return {
      pending: this.pending,
      revision: this.revision,
      confirmed: this.confirmed
    }
  }

  public request(
    operation: ApolloLink.Operation,
    forward: ApolloLink.ForwardFunction
  ): ReturnType<ApolloLink.ForwardFunction> {
    if (operation.operationType !== 'mutation') return forward(operation)

    return defer(() => {
      this.pending++
      this.revision++
      return defer(() => forward(operation)).pipe(
        finalize(() => {
          this.pending--
          this.confirmed++
        })
      )
    })
  }
}
