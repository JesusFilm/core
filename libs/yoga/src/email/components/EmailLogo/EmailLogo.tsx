import { ReactElement } from 'react'
import { Img } from 'react-email'

export interface EmailLogoProps {
  logo?: 'JesusFilmOne' | 'NextSteps'
}

export function EmailLogo({ logo }: EmailLogoProps): ReactElement {
  let logoUrl: string
  switch (logo) {
    case 'NextSteps':
      logoUrl = 'https://your.nextstep.is/LogoHorizontal.png'
      break
    case 'JesusFilmOne':
    default:
      logoUrl =
        'https://www.jesusfilm.org/journeys/assets/jesus-film-logo-full.png'
      break
  }

  return <Img src={logoUrl} />
}

export default EmailLogo
