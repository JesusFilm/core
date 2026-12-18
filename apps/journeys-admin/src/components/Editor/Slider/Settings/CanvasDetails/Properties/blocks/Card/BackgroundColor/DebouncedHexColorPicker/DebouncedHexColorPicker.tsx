import debounce from 'lodash/debounce'
import {
  ComponentProps,
  ReactElement,
  useEffect,
  useMemo,
  useState
} from 'react'
import { HexAlphaColorPicker, HexColorPicker } from 'react-colorful'

import { useEditorSnapshotGeneration } from '../../../../../../../../../../libs/useAdminJourneyQuery/editorSnapshot'

export function DebouncedHexColorPicker({
  color,
  onChange,
  enableAlpha = false,
  ...props
}: ComponentProps<typeof HexAlphaColorPicker> & {
  enableAlpha?: boolean
}): ReactElement {
  const [value, setValue] = useState(color)
  const [pending, setPending] = useState(false)
  const snapshotGeneration = useEditorSnapshotGeneration()

  const debouncedChange = useMemo(
    () =>
      debounce((value: string) => {
        onChange?.(value)
        setPending(false)
      }, 100),

    [onChange]
  )

  useEffect(() => {
    return () => {
      debouncedChange.cancel()
      setPending(false)
    }
  }, [debouncedChange, snapshotGeneration])

  useEffect(() => {
    setValue(color)
  }, [color, snapshotGeneration])

  async function handleChange(value: string): Promise<void> {
    setPending(true)
    void debouncedChange(value.toUpperCase())
    setValue(value.toUpperCase())
  }

  return enableAlpha ? (
    <HexAlphaColorPicker
      data-testid="HexAlphaColorPicker"
      color={value}
      onChange={handleChange}
      {...props}
      data-editor-dirty={pending}
    />
  ) : (
    <HexColorPicker
      data-testid="HexColorPicker"
      color={value}
      onChange={handleChange}
      {...props}
      data-editor-dirty={pending}
    />
  )
}
