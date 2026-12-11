import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { sendPasswordResetEmail } from 'firebase/auth'
import { Form, Formik, FormikHelpers } from 'formik'
import { useTranslation } from 'next-i18next/pages'
import { ReactElement } from 'react'
import { InferType, object, string } from 'yup'

import { getFirebaseAuth } from '../../../libs/auth'
import { PageProps } from '../types'

export function PasswordResetPage({
  userEmail,
  setUserEmail,
  setActivePage
}: PageProps): ReactElement {
  const auth = getFirebaseAuth()
  const { t } = useTranslation('apps-journeys-admin')
  const validationSchema = object().shape({
    email: string()
      .trim()
      .lowercase()
      .email(t('Please enter a valid email address'))
      .required(t('Please enter your email address'))
  })

  async function PasswordReset(
    values: InferType<typeof validationSchema>,
    { setFieldError }: FormikHelpers<InferType<typeof validationSchema>>
  ): Promise<void> {
    try {
      await sendPasswordResetEmail(auth, values.email)
      if (setActivePage != null && setUserEmail != null) {
        setUserEmail(values.email)
        setActivePage('reset')
      }
    } catch (error) {
      setFieldError(
        'email',
        t('An error occurred: {{message}}', { message: error.message })
      )
    }
  }

  return (
    <>
      <Formik
        initialValues={{ email: userEmail }}
        validationSchema={validationSchema}
        onSubmit={PasswordReset}
      >
        {({
          values,
          handleChange,
          handleBlur,
          errors,
          touched,
          isValid,
          isSubmitting
        }) => (
          <Form>
            <Stack
              sx={{
                gap: 4
              }}
            >
              <Typography
                variant="h6"
                sx={{
                  textAlign: 'left'
                }}
              >
                {t('Reset Password')}
              </Typography>
              <Typography
                sx={{
                  textAlign: 'left'
                }}
              >
                {t(
                  'Get instructions sent to this email that explain how to reset your password.'
                )}
              </Typography>
              <TextField
                autoComplete="on"
                name="email"
                label={t('Email')}
                placeholder={t('Enter your email address here')}
                variant="filled"
                value={values.email}
                onChange={handleChange}
                onBlur={handleBlur}
                error={errors.email != null && touched.email != null}
                helperText={
                  touched?.email != null && errors.email != null && errors.email
                }
                fullWidth
              />
              <Stack direction="row" spacing={2}>
                <Button
                  size="large"
                  fullWidth
                  onClick={() => setActivePage?.('password')}
                >
                  {t('Cancel')}
                </Button>
                <Button
                  variant="blockContained"
                  fullWidth
                  color="solid"
                  type="submit"
                  disabled={!isValid}
                  loading={isSubmitting}
                >
                  {t('Send')}
                </Button>
              </Stack>
            </Stack>
          </Form>
        )}
      </Formik>
    </>
  )
}
