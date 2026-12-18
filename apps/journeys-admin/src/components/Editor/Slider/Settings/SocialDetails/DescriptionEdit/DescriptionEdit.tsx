import { gql } from '@apollo/client'
import { useMutation } from '@apollo/client/react'
import TextField from '@mui/material/TextField'
import { Form, Formik } from 'formik'
import noop from 'lodash/noop'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement } from 'react'
import { object, string } from 'yup'

import { useEditorSnapshotGeneration } from '../../../../../../libs/useAdminJourneyQuery/editorSnapshot'

import { useJourney } from '@core/journeys/ui/JourneyProvider'

import { JourneySeoDescriptionUpdate } from '../../../../../../../__generated__/JourneySeoDescriptionUpdate'

export const JOURNEY_SEO_DESCRIPTION_UPDATE = gql`
  mutation JourneySeoDescriptionUpdate($id: ID!, $input: JourneyUpdateInput!) {
    journeyUpdate(id: $id, input: $input) {
      id
      seoDescription
    }
  }
`

interface DescriptionEditProps {
  hideHelperText?: boolean
}

export function DescriptionEdit({
  hideHelperText = false
}: DescriptionEditProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const snapshotGeneration = useEditorSnapshotGeneration()
  const [journeyUpdate] = useMutation<JourneySeoDescriptionUpdate>(
    JOURNEY_SEO_DESCRIPTION_UPDATE
  )

  const { journey } = useJourney()

  async function handleSubmit(e: React.FocusEvent): Promise<void> {
    if (journey == null) return
    const target = e.target as HTMLInputElement
    await journeyUpdate({
      variables: {
        id: journey.id,
        input: {
          seoDescription: target.value
        }
      },
      optimisticResponse: {
        journeyUpdate: {
          id: journey.id,
          __typename: 'Journey',
          seoDescription: target.value
        }
      }
    })
  }

  const initialValues =
    journey != null
      ? {
          seoDescription: journey.seoDescription ?? ''
        }
      : null

  const seoDescriptionSchema = object().shape({
    seoDescription: string().max(179, t('Character limit reached')) // 180 characters just a few more words than 18 on average
  })

  return (
    <>
      {initialValues != null ? (
        <Formik
          key={snapshotGeneration}
          initialValues={initialValues}
          enableReinitialize
          validationSchema={seoDescriptionSchema}
          onSubmit={noop}
        >
          {({ values, touched, errors, handleChange, handleBlur, dirty }) => (
            <Form style={{ width: '100%' }} data-editor-dirty={dirty}>
              <TextField
                id="seoDescription"
                name="seoDescription"
                variant="filled"
                label={t('Secondary Text')}
                fullWidth
                multiline
                maxRows={5}
                value={values.seoDescription}
                error={
                  touched.seoDescription === true &&
                  Boolean(errors.seoDescription)
                }
                helperText={
                  hideHelperText
                    ? undefined
                    : errors.seoDescription != null
                      ? (errors.seoDescription as string)
                      : t('Recommended length: up to 18 words')
                }
                onChange={handleChange}
                onBlur={(e) => {
                  handleBlur(e)
                  void handleSubmit(e)
                }}
                data-testid="DescriptionEdit"
                slotProps={{
                  htmlInput: { maxLength: 180 }
                }}
              />
            </Form>
          )}
        </Formik>
      ) : (
        <TextField
          variant="filled"
          label={t('Secondary Text')}
          fullWidth
          disabled
          helperText={
            hideHelperText ? undefined : t('Recommended length: up to 18 words')
          }
          data-testid="DescriptionEdit"
        />
      )}
    </>
  )
}
