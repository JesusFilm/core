import { useFormikContext } from 'formik'
import isEqual from 'lodash/isEqual'
import { ReactElement, useEffect, useRef } from 'react'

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
  const previousRefresh = useRef({
    details,
    baseline: initialValues,
    pending: { title: false, description: false, language: false }
  })

  useEffect(() => {
    const previous = previousRefresh.current
    const pendingTitle =
      initialValues.title === previous.baseline.title &&
      (details.title !== previous.details.title || previous.pending.title)
    const pendingDescription =
      initialValues.description === previous.baseline.description &&
      (details.description !== previous.details.description ||
        previous.pending.description)
    const pendingLanguage =
      isEqual(initialValues.language, previous.baseline.language) &&
      (!isEqual(details.language, previous.details.language) ||
        previous.pending.language)
    if (isSubmitting) {
      previousRefresh.current = {
        details,
        baseline: initialValues,
        pending: {
          title: pendingTitle,
          description: pendingDescription,
          language: pendingLanguage
        }
      }
      return
    }
    const cleanTitle = values.title === initialValues.title && pendingTitle
    const cleanDescription =
      values.description === initialValues.description && pendingDescription
    const cleanLanguage =
      values.language?.id === initialValues.language?.id && pendingLanguage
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
    previousRefresh.current = {
      details,
      baseline,
      pending: {
        title: pendingTitle && !cleanTitle,
        description: pendingDescription && !cleanDescription,
        language: pendingLanguage && !cleanLanguage
      }
    }
    if (isEqual(initialValues, baseline) && isEqual(values, refreshed)) return
    resetForm({ values: baseline })
    void setValues(refreshed)
  }, [details, initialValues, isSubmitting, resetForm, setValues, values])

  return <></>
}
