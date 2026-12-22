import { LinkError } from '@apollo/client/errors'
import { useApolloClient } from '@apollo/client/react'
import Stack from '@mui/material/Stack'
import { Theme } from '@mui/material/styles'
import TextField from '@mui/material/TextField'
import useMediaQuery from '@mui/material/useMediaQuery'
import {
  Form,
  Formik,
  FormikProps,
  FormikValues,
  useFormikContext
} from 'formik'
import isEqual from 'lodash/isEqual'
import { useTranslation } from 'next-i18next/pages'
import { useSnackbar } from 'notistack'
import { ReactElement, useEffect, useRef, useState } from 'react'
import { v4 as uuidv4 } from 'uuid'
import { object, string } from 'yup'

import { useJourney } from '@core/journeys/ui/JourneyProvider'
import { useLanguagesQuery } from '@core/journeys/ui/useLanguagesQuery'
import { Dialog } from '@core/shared/ui/Dialog'
import { LanguageAutocomplete } from '@core/shared/ui/LanguageAutocomplete'

import { GetAdminJourneys_journeys as Journey } from '../../../../../../__generated__/GetAdminJourneys'
import { useEditorSnapshotGeneration } from '../../../../../libs/useAdminJourneyQuery/editorSnapshot'
import { useJourneyAiEditingBadgeSync } from '../../../../../libs/useJourneyAiEditingBadgeSync'
import { useTitleDescLanguageUpdateMutation } from '../../../../../libs/useTitleDescLanguageUpdateMutation'
import { JourneyAiEditing } from '../../../../JourneyAiEditing'
import { JourneyAiEditingSave } from '../../../../JourneyAiEditing/JourneyAiEditing'

interface JourneyDetailsDialogProps {
  open: boolean
  onClose: () => void
  journey?: Journey
}

interface JourneyLanguage {
  id: string
  localName?: string
  nativeName?: string
}

interface JourneyDetailsValues {
  title: string
  description: string | null
  language?: JourneyLanguage
}

function JourneyDetailsRefresh({
  details
}: {
  details: JourneyDetailsValues
}): null {
  const { values, initialValues, isSubmitting, resetForm, setValues } =
    useFormikContext<JourneyDetailsValues>()

  useEffect(() => {
    if (isSubmitting) return
    const baseline = {
      title:
        values.title === initialValues.title
          ? details.title
          : initialValues.title,
      description:
        values.description === initialValues.description
          ? details.description
          : initialValues.description,
      language:
        values.language?.id === initialValues.language?.id
          ? details.language
          : initialValues.language
    }
    const refreshed = {
      title:
        values.title === initialValues.title ? details.title : values.title,
      description:
        values.description === initialValues.description
          ? details.description
          : values.description,
      language:
        values.language?.id === initialValues.language?.id
          ? details.language
          : values.language
    }
    if (isEqual(initialValues, baseline) && isEqual(values, refreshed)) return
    resetForm({ values: baseline })
    void setValues(refreshed, false)
  }, [details, initialValues, isSubmitting, resetForm, setValues, values])

  return null
}

/**
 * JourneyDetailsDialog component provides a dialog for editing journey details.
 * It allows users to update the title, description, and language of a journey.
 *
 * @param {JourneyDetailsDialogProps} props - The component props
 * @param {boolean} props.open - Controls the visibility of the dialog
 * @param {() => void} props.onClose - Callback function to handle dialog close
 * @param {Journey} [props.journey] - Optional journey data object. If not provided, uses journey from context
 * @returns {ReactElement} A dialog component with form fields for journey details
 */
export function JourneyDetailsDialog({
  open,
  onClose,
  journey
}: JourneyDetailsDialogProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const client = useApolloClient()
  const aiEditingSaveRef = useRef<JourneyAiEditingSave>(null)
  const formikRef = useRef<FormikProps<JourneyDetailsValues>>(null)
  const [aiEditingDirty, setAiEditingDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const dialogSessionRef = useRef<object | null>(null)
  const submittingSessionRef = useRef<object | null>(null)
  const snapshotGeneration = useEditorSnapshotGeneration()
  const smUp = useMediaQuery((theme: Theme) => theme.breakpoints.up('sm'))
  const [titleDescLanguageUpdate] = useTitleDescLanguageUpdateMutation()
  const { journey: journeyFromContext } = useJourney()
  const journeyData = journey ?? journeyFromContext

  useEffect(() => {
    dialogSessionRef.current = open ? {} : null
    setSaving(false)
    return () => {
      dialogSessionRef.current = null
    }
  }, [open, journeyData?.id, snapshotGeneration])
  useJourneyAiEditingBadgeSync(
    journeyData?.template !== true ? journeyData?.id : undefined,
    open
  )
  const { enqueueSnackbar } = useSnackbar()
  const { data, loading } = useLanguagesQuery({ languageId: '529' })
  const titleSchema = object().shape({
    title: string().required(t('Required'))
  })
  const journeyLanguage: JourneyLanguage | undefined =
    journeyData != null
      ? {
          id: journeyData.language.id,
          localName: journeyData.language.name.find(({ primary }) => !primary)
            ?.value,
          nativeName: journeyData.language.name.find(({ primary }) => primary)
            ?.value
        }
      : undefined

  async function handleUpdateJourneyDetails(
    values: JourneyDetailsValues
  ): Promise<void> {
    const session = dialogSessionRef.current
    if (
      journeyData == null ||
      values.language == null ||
      formikRef.current == null ||
      session == null ||
      submittingSessionRef.current === session
    )
      return
    const language = values.language
    const aiEditingSave = aiEditingSaveRef.current
    submittingSessionRef.current = session
    setSaving(true)

    try {
      const baseline = formikRef.current.initialValues
      const titleChanged =
        values.title !== baseline.title && values.title !== journeyData.title
      const descriptionChanged =
        values.description !== baseline.description &&
        values.description !== journeyData.description
      const languageChanged =
        language.id !== baseline.language?.id &&
        language.id !== journeyData.language.id
      if (titleChanged || descriptionChanged || languageChanged) {
        const optimisticId = uuidv4()
        client.cache.recordOptimisticTransaction((cache) => {
          cache.modify({
            id: cache.identify({ __typename: 'Journey', id: journeyData.id }),
            fields: {
              ...(titleChanged && { title: () => values.title }),
              ...(descriptionChanged && {
                description: () => values.description
              }),
              ...(languageChanged && {
                language: (_existing, { toReference }) =>
                  toReference(
                    {
                      __typename: 'Language',
                      id: language.id,
                      bcp47: null,
                      iso3: null,
                      name: [
                        {
                          __typename: 'LanguageName',
                          value: language.nativeName ?? language.localName,
                          primary: language.nativeName != null
                        }
                      ]
                    },
                    true
                  )
              })
            }
          })
        }, optimisticId)
        const result = await titleDescLanguageUpdate({
          variables: {
            id: journeyData.id,
            input: {
              ...(titleChanged && { title: values.title }),
              ...(descriptionChanged && { description: values.description }),
              ...(languageChanged && { languageId: language.id })
            }
          },
          onError(error) {
            if (LinkError.is(error)) {
              enqueueSnackbar(
                t(
                  'Journey details update failed. Reload the page or try again.'
                ),
                {
                  variant: 'error',
                  preventDuplicate: true
                }
              )
              return
            }
            if (error instanceof Error) {
              enqueueSnackbar(error.message, {
                variant: 'error',
                preventDuplicate: true
              })
            }
          }
        }).finally(() => client.cache.removeOptimistic(optimisticId))
        if (result.error || !result.data) return
        if (dialogSessionRef.current !== session) return
        formikRef.current?.resetForm({ values, isSubmitting: true })
      }
      if (dialogSessionRef.current !== session) return
      const saved = await aiEditingSave?.save()
      if (saved === false || dialogSessionRef.current !== session) return
      onClose()
    } catch {
      return
    } finally {
      if (submittingSessionRef.current === session) {
        submittingSessionRef.current = null
      }
      if (dialogSessionRef.current === session) setSaving(false)
    }
  }

  function handleClose(resetForm: (values: FormikValues) => void): () => void {
    return () => {
      if (submittingSessionRef.current === dialogSessionRef.current) return
      dialogSessionRef.current = null
      onClose()
      // wait for dialog animation to complete
      setTimeout(() =>
        resetForm({
          values: {
            title: journeyData?.title,
            description: journeyData?.description,
            language: journeyLanguage
          }
        })
      )
    }
  }

  return (
    <>
      {journeyData != null && (
        <Formik
          key={`${journeyData.id}:${snapshotGeneration}:${open}`}
          innerRef={formikRef}
          initialValues={{
            title: journeyData.title,
            description: journeyData.description,
            language: journeyLanguage
          }}
          onSubmit={handleUpdateJourneyDetails}
          validationSchema={titleSchema}
        >
          {({
            values,
            errors,
            handleChange,
            handleSubmit,
            resetForm,
            setFieldValue,
            dirty,
            isSubmitting
          }) => (
            <Dialog
              open={open}
              onClose={
                saving || isSubmitting ? undefined : handleClose(resetForm)
              }
              loading={saving || isSubmitting}
              dialogAction={{
                onSubmit: handleSubmit,
                closeLabel: t('Cancel'),
                submitLabel: t('Save')
              }}
              testId="JourneyDetailsDialog"
              fullscreen={!smUp}
            >
              <Form data-editor-dirty={open && (dirty || aiEditingDirty)}>
                <JourneyDetailsRefresh
                  details={{
                    title: journeyData.title,
                    description: journeyData.description,
                    language: journeyLanguage
                  }}
                />
                <Stack spacing={6}>
                  <TextField
                    id="title"
                    name="title"
                    label={t('Title')}
                    disabled={saving || isSubmitting}
                    fullWidth
                    value={values.title}
                    variant="filled"
                    error={Boolean(errors.title)}
                    onKeyDown={(e) => e.stopPropagation()}
                    onChange={handleChange}
                    helperText={errors.title as string}
                  />
                  <TextField
                    id="description"
                    name="description"
                    label={t('Description')}
                    disabled={saving || isSubmitting}
                    helperText={t('Only you and other editors can see this')}
                    fullWidth
                    value={values.description}
                    multiline
                    variant="filled"
                    rows={2}
                    onChange={handleChange}
                  />
                  <LanguageAutocomplete
                    disabled={saving || isSubmitting}
                    onChange={async (value) =>
                      await setFieldValue('language', value)
                    }
                    value={values.language}
                    languages={data?.languages}
                    loading={loading}
                    renderInput={(params) => (
                      <TextField
                        {...params}
                        placeholder={t('Search Language')}
                        label={t('Language')}
                        variant="filled"
                      />
                    )}
                    popper={{
                      placement: !smUp ? 'top' : 'bottom'
                    }}
                  />
                  {open && journeyData.template !== true && (
                    <JourneyAiEditing
                      key={journeyData.id}
                      journeyId={journeyData.id}
                      journeyTitle={journeyData.title ?? undefined}
                      deferredSaveRef={aiEditingSaveRef}
                      onDirtyChange={setAiEditingDirty}
                      disabled={saving || isSubmitting}
                    />
                  )}
                </Stack>
              </Form>
            </Dialog>
          )}
        </Formik>
      )}
    </>
  )
}
