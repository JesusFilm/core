import Alert from '@mui/material/Alert'
import { ReactElement } from 'react'

interface NestedCollectionWarningProps {
  parentLabel?: string
  childLabel?: string
}

export function isNestedCollection(
  parentLabel?: string,
  childLabel?: string
): boolean {
  return parentLabel === 'collection' && childLabel === 'collection'
}

export function NestedCollectionWarning({
  parentLabel,
  childLabel
}: NestedCollectionWarningProps): ReactElement | null {
  if (!isNestedCollection(parentLabel, childLabel)) return null

  return (
    <Alert severity="warning">
      Nested collections are not recommended. A collection inside a collection
      is not fully supported or designed for. You can still continue.
    </Alert>
  )
}
