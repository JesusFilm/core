import { hoverOnly } from '.'

describe('hoverOnly', () => {
  it('should wrap styles in a hover media query', () => {
    expect(hoverOnly({ backgroundColor: 'red', color: 'white' })).toEqual({
      '@media (hover: hover)': {
        '&:hover': {
          backgroundColor: 'red',
          color: 'white'
        }
      }
    })
  })

  it('should pass styles through unaltered', () => {
    expect(
      hoverOnly({
        borderColor: 'rgba(255, 255, 255, 0.5) !important',
        opacity: 1,
        '& .MuiSvgIcon-root': { color: 'inherit' }
      })
    ).toEqual({
      '@media (hover: hover)': {
        '&:hover': {
          borderColor: 'rgba(255, 255, 255, 0.5) !important',
          opacity: 1,
          '& .MuiSvgIcon-root': { color: 'inherit' }
        }
      }
    })
  })

  it('should invent no keys when given empty styles', () => {
    expect(hoverOnly({})).toEqual({
      '@media (hover: hover)': {
        '&:hover': {}
      }
    })
  })
})
