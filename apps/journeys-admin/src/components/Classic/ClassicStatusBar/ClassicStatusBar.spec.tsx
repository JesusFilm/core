import { render, waitFor } from '@testing-library/react'

import { ThemeProvider } from '../../ThemeProvider'

import { ClassicStatusBar } from './ClassicStatusBar'

describe('ClassicStatusBar', () => {
  it('makes the page background behind the status bar white while mounted', () => {
    document.body.style.backgroundColor = 'rgb(239, 239, 239)'

    const { unmount } = render(
      <ThemeProvider>
        <ClassicStatusBar />
      </ThemeProvider>
    )

    expect(document.body).toHaveStyle({ backgroundColor: 'rgb(255, 255, 255)' })
    expect(document.documentElement).toHaveStyle({
      backgroundColor: 'rgb(255, 255, 255)'
    })

    unmount()

    expect(document.body).toHaveStyle({ backgroundColor: 'rgb(239, 239, 239)' })
    document.body.style.backgroundColor = ''
  })

  it('puts the toolbar colour back when a card overwrites the theme colour', async () => {
    const meta = document.createElement('meta')
    meta.setAttribute('name', 'theme-color')
    meta.setAttribute('content', '#FFFFFF')
    document.head.appendChild(meta)

    const { unmount } = render(
      <ThemeProvider>
        <ClassicStatusBar />
      </ThemeProvider>
    )
    meta.setAttribute('content', '#30313D4D')

    await waitFor(() =>
      expect(meta.getAttribute('content')?.toUpperCase()).toBe('#FFFFFF')
    )

    unmount()
    meta.remove()
  })
})
