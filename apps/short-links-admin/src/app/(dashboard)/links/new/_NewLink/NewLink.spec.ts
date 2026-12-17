import { EMPTY_LINK_FORM_VALUES } from '../../_LinkForm'

import { toCreateInput } from './NewLink'

describe('toCreateInput', () => {
  it('leaves global out when it is not set, so an editor can create the link', () => {
    expect(toCreateInput(EMPTY_LINK_FORM_VALUES)).not.toHaveProperty('global')
  })

  it('sends global when it is set', () => {
    expect(
      toCreateInput({ ...EMPTY_LINK_FORM_VALUES, global: true })
    ).toHaveProperty('global', true)
  })
})
