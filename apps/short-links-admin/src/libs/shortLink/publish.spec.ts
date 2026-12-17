import { wasPublishSkipped } from './publish'

describe('wasPublishSkipped', () => {
  it('is true when the timestamp did not change', () => {
    expect(
      wasPublishSkipped({ edgePublishedAt: 'a' }, { edgePublishedAt: 'a' })
    ).toBe(true)
  })

  it('is false when the timestamp changed', () => {
    expect(
      wasPublishSkipped({ edgePublishedAt: 'a' }, { edgePublishedAt: 'b' })
    ).toBe(false)
  })
})
