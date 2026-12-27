type Field = { resolve: (...args: never[]) => unknown }

/** Records one module's field definitions without constructing a schema. */
export function fieldBuilderMock() {
  const fields = new Map<string, Field>()
  const argument = () => undefined
  const field = (options: Field) => options
  const fieldTypes = { prismaField: field, boolean: field, int: field }
  const t = {
    arg: Object.assign(argument, {
      boolean: argument,
      id: argument,
      int: argument,
      string: argument
    }),
    withAuth: (_auth: unknown) => fieldTypes,
    ...fieldTypes
  }
  const register = (name: string, define: (builder: typeof t) => Field) => {
    fields.set(name, define(t))
  }
  const registerFields = (
    define: (builder: typeof t) => Record<string, Field>
  ) => {
    for (const [name, definition] of Object.entries(define(t)))
      fields.set(name, definition)
  }
  return {
    queryField: register,
    mutationField: register,
    queryFields: registerFields,
    mutationFields: registerFields,
    prismaObject: () => undefined,
    selection: () => undefined,
    asEntity: () => undefined,
    resolve<Args extends unknown[], Result>(name: string) {
      const definition = fields.get(name)
      if (!definition) throw new Error(`Missing field: ${name}`)
      return definition.resolve as (...args: Args) => Result
    }
  }
}
