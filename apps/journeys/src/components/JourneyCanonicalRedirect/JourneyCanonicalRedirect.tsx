import { ReactElement, useEffect } from 'react'

export interface JourneyRedirectProps {
  journeyRedirect: string
}

/** Keep visitor query data out of the shared static redirect page. */
export function JourneyCanonicalRedirect({
  journeyRedirect
}: JourneyRedirectProps): ReactElement {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    params.delete('lang')
    const search = params.toString()
    window.location.replace(
      journeyRedirect +
        (search === '' ? '' : '?' + search) +
        window.location.hash
    )
  }, [journeyRedirect])

  return <></>
}
