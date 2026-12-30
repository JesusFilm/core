import { conflict } from '../errors'

export function assertExpectedJourney(
  journeyId: string | null,
  expectedJourneyId: string | null | undefined
): void {
  if (expectedJourneyId == null || journeyId === expectedJourneyId) return

  throw conflict(
    'another journey was just linked; refresh and try again',
    'journeyId'
  )
}
