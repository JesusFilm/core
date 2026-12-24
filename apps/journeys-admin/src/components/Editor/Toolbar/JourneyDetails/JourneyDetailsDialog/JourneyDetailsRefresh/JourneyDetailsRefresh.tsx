import { useFormikContext } from 'formik'
import isEqual from 'lodash/isEqual'
import { ReactElement, useEffect } from 'react'

export interface JourneyLanguage {
  id: string
  localName?: string
  nativeName?: string
}

export interface JourneyDetailsValues {
  title: string
  description: string | null
  language?: JourneyLanguage
}

interface JourneyDetailsRefreshProps {
  details: JourneyDetailsValues
}

export function JourneyDetailsRefresh({
  details
}: JourneyDetailsRefreshProps): ReactElement {
  const { values, initialValues, isSubmitting, resetForm, setValues } =
    useFormikContext<JourneyDetailsValues>()

  useEffect(() => {
    if (isSubmitting) return
    const cleanTitle = values.title === initialValues.title
    const cleanDescription = values.description === initialValues.description
    const cleanLanguage = values.language?.id === initialValues.language?.id
    const baseline = {
      title: cleanTitle ? details.title : initialValues.title,
      description: cleanDescription
        ? details.description
        : initialValues.description,
      language: cleanLanguage ? details.language : initialValues.language
    }
    const refreshed = {
      title: cleanTitle ? details.title : values.title,
      description: cleanDescription ? details.description : values.description,
      language: cleanLanguage ? details.language : values.language
    }
    if (isEqual(initialValues, baseline) && isEqual(values, refreshed)) return
    resetForm({ values: baseline })
    void setValues(refreshed, false)
  }, [details, initialValues, isSubmitting, resetForm, setValues, values])

  return <></>
}
