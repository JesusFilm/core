import { type TFunction } from 'next-i18next/pages'

import { type TreeBlock } from '@core/journeys/ui/block'

import {
  BlockFields_ButtonBlock as ButtonBlock,
  BlockFields_CardBlock as CardBlock
} from '../../../../../../__generated__/BlockFields'

import { getClassicSections } from './getClassicSections'

const t = ((key: string) => key) as unknown as TFunction

const card = {
  __typename: 'CardBlock',
  id: 'card.id',
  coverBlockId: null,
  children: []
} as unknown as TreeBlock<CardBlock>

const button = {
  __typename: 'ButtonBlock',
  id: 'button.id',
  children: []
} as unknown as TreeBlock<ButtonBlock>

function labels(
  block: TreeBlock | undefined,
  options: { showTracking?: boolean; showAiChat?: boolean } = {}
): string[] {
  return getClassicSections(block, {
    t,
    showTracking: options.showTracking ?? false,
    showAiChat: options.showAiChat ?? false
  }).map(({ label }) => label)
}

describe('getClassicSections', () => {
  it('lists the card sections in the classic order', () => {
    expect(labels(card)).toEqual(['Background', 'Filter', 'Style', 'Layout'])
  })

  it('adds Tracking and AI chat to the card only when they apply', () => {
    expect(labels(card, { showTracking: true, showAiChat: true })).toEqual([
      'Background',
      'Filter',
      'Style',
      'Layout',
      'Tracking',
      'AI chat'
    ])
  })

  it('uses the ids of the Properties accordions', () => {
    expect(
      getClassicSections(card, {
        t,
        showTracking: false,
        showAiChat: false
      }).map(({ id }) => id)
    ).toEqual([
      'card.id-cover-block',
      'card.id-background-color',
      'card.id-theme-mode',
      'card.id-layout'
    ])
  })

  it('lists a block type sections in their Properties order', () => {
    expect(labels(button)).toEqual([
      'Action',
      'Color',
      'Button Size',
      'Alignment',
      'Variant',
      'Leading Icon',
      'Trailing Icon'
    ])
  })

  it('puts Tracking first on a block that can be tracked', () => {
    expect(labels(button, { showTracking: true })[0]).toBe('Tracking')
  })

  it('returns no sections without a block or for a type with none', () => {
    expect(labels(undefined)).toEqual([])
    expect(
      labels({
        __typename: 'MultiselectOptionBlock',
        id: 'option.id',
        children: []
      } as unknown as TreeBlock)
    ).toEqual([])
  })
})
