import { ApolloLink } from '@apollo/client'
import { getMainDefinition } from '@apollo/client/utilities'
import { v4 as uuidv4 } from 'uuid'

/** Capture before queues, debouncing and authentication can defer a request. */
export class AdminActionLink extends ApolloLink {
  constructor() {
    super((operation, forward) => {
      const definition = getMainDefinition(operation.query)
      if (
        definition.kind === 'OperationDefinition' &&
        definition.operation === 'mutation'
      ) {
        operation.setContext(({ adminActionId }) => ({
          adminActionId: adminActionId ?? uuidv4()
        }))
      }
      return forward(operation)
    })
  }
}
