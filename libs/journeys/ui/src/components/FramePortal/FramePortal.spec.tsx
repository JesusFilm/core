import Typography from '@mui/material/Typography'
import { render, waitFor } from '@testing-library/react'

import { FramePortal } from '.'

describe('FramePortal', () => {
  it('loads only supported fonts from saved themes and replaces the link on edits', async () => {
    const fonts = {
      headerFont: 'Playfair Display',
      bodyFont: 'Unknown & family=Other',
      labelFont: 'Invalid" data-untrusted="yes'
    }
    const { container, rerender } = render(
      <div>
        <FramePortal fontFamilies={fonts}>
          <span>Preview</span>
        </FramePortal>
      </div>
    )
    const iframe = container.querySelector('iframe')!
    const links = () =>
      iframe.contentDocument!.head.querySelectorAll<HTMLLinkElement>(
        'link[href^="https://fonts.googleapis.com/css2?"]'
      )
    await waitFor(() => expect(links()).toHaveLength(1))
    const families = () =>
      new URL(links()[0].href).searchParams
        .getAll('family')
        .map((family) => family.split(':')[0])
    expect(
      iframe.contentDocument!.head.querySelector('[data-untrusted]')
    ).toBeNull()
    expect(families()).toEqual([
      'El Messiri',
      'Montserrat',
      'Open Sans',
      'Playfair Display'
    ])

    rerender(
      <div>
        <FramePortal
          fontFamilies={{
            headerFont: 'Inter',
            bodyFont: 'Inter',
            labelFont: ''
          }}
        >
          <span>Preview</span>
        </FramePortal>
      </div>
    )
    expect(links()).toHaveLength(1)
    expect(families()).toEqual([
      'El Messiri',
      'Inter',
      'Montserrat',
      'Open Sans'
    ])
  })

  it('should render children in iframe', async () => {
    const { baseElement } = render(
      <div>
        <FramePortal dir="ltr">
          <Typography sx={{ fontFamily: 'sans-serif' }}>hello world</Typography>
        </FramePortal>
      </div>
    )
    const iframe = baseElement.getElementsByTagName('iframe')[0]
    await waitFor(() =>
      expect(
        iframe.contentDocument?.body.getElementsByTagName('p')[0].innerHTML
      ).toBe('hello world')
    )
    expect(iframe.contentDocument?.body).toHaveStyle(
      'background-color: rgba(0, 0, 0, 0)'
    )
  })
})
