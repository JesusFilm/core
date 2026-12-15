import { createCatalog } from './catalog'
import { SourceError } from './source'

const ROOTS = [
  { id: 'jesus', collection: 'JESUS' },
  { id: 'matt', collection: 'LUMO' },
  { id: 'mark', collection: 'LUMO' }
]

describe('createCatalog', () => {
  it('names each collection of its roots once, matched without regard to case', () => {
    const catalog = createCatalog({ getChildIds: async () => [] }, ROOTS)
    expect(catalog.collections).toEqual(['JESUS', 'LUMO'])
    expect(catalog.collectionNamed(' lumo ')).toBe('LUMO')
    expect(catalog.collectionNamed('Magdalena')).toBeUndefined()
  })

  it('lists each root before its children and keeps the first parent of a shared child', async () => {
    const children: Record<string, string[]> = {
      jesus: ['a'],
      matt: ['b', 'shared'],
      mark: ['shared', 'c']
    }
    const catalog = createCatalog(
      { getChildIds: async (id) => children[id] ?? [] },
      ROOTS
    )
    expect(
      (await catalog.items()).map((item) => [item.id, item.parentId])
    ).toEqual([
      ['jesus', null],
      ['a', 'jesus'],
      ['matt', null],
      ['b', 'matt'],
      ['shared', 'matt'],
      ['mark', null],
      ['c', 'mark']
    ])
    expect(await catalog.find('shared')).toEqual({
      id: 'shared',
      collection: 'LUMO',
      parentId: 'matt'
    })
  })

  it('loads again after a failed load instead of keeping the failure', async () => {
    const getChildIds = vi
      .fn<(id: string) => Promise<string[]>>()
      .mockRejectedValueOnce(new SourceError('Gateway returned 503'))
      .mockResolvedValue(['a'])
    const catalog = createCatalog({ getChildIds }, [ROOTS[0]])
    await expect(catalog.items()).rejects.toThrow(SourceError)
    expect((await catalog.items()).map((item) => item.id)).toEqual([
      'jesus',
      'a'
    ])
  })
})
