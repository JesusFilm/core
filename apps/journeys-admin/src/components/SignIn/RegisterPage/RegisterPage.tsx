import { gql } from '@apollo/client'
import { useMutation } from '@apollo/client/react'
import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import Button from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import InputAdornment from '@mui/material/InputAdornment'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import {
  EmailAuthProvider,
  createUserWithEmailAndPassword,
  linkWithCredential,
  signInWithEmailAndPassword,
  updateProfile
} from 'firebase/auth'
import { Form, Formik } from 'formik'
import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import React, { ReactElement } from 'react'
import { InferType, object, string } from 'yup'

import { getFirebaseAuth, login, loginWithCredential } from '../../../libs/auth'
import {
  getPendingGuestJourney,
  setPendingGuestToken
} from '../../../libs/pendingGuestJourney'
import { useHandleNewAccountRedirect } from '../../../libs/useRedirectNewAccount'
import { PageProps } from '../types'
import { getJourneyIdFromRedirect } from '../utils'

export const JOURNEY_PUBLISH = gql`
  mutation JourneyPublish($id: ID!) {
    journeyPublish(id: $id) {
      id
    }
  }
`

export function RegisterPage({
  setActivePage,
  userEmail
}: PageProps): ReactElement {
  const { t } = useTranslation('apps-journeys-admin')
  const [showPassword, setShowPassword] = React.useState(false)
  // Formik's isSubmitting turns false as soon as the submit handler resolves,
  // which is before a triggered reload or redirect has unloaded the page.
  // This keeps the Sign Up button loading until the browser navigates away.
  const [isRedirecting, setIsRedirecting] = React.useState(false)
  const router = useRouter()
  const [journeyPublish] = useMutation(JOURNEY_PUBLISH)

  useHandleNewAccountRedirect()

  const handleClickShowPassword = (): void => setShowPassword((show) => !show)

  const handleMouseDownPassword = (
    event: React.MouseEvent<HTMLButtonElement>
  ): void => {
    event.preventDefault()
  }

  const validationSchema = object().shape({
    email: string()
      .trim()
      .lowercase()
      .email(t('Please enter a valid email address'))
      .required(t('Required')),
    name: string()
      .trim()
      .min(2, t('Too Short!'))
      .max(50, t('Too Long!'))
      .required(t('Enter your account name')),
    password: string()
      .required(t('Enter your password'))
      .min(6, t('Password must be at least 6 characters long'))
  })

  async function createAccountAndSignIn(
    email: string,
    name: string,
    password: string
  ): Promise<void> {
    const auth = getFirebaseAuth()
    const userCredential = await createUserWithEmailAndPassword(
      auth,
      email,
      password
    )
    await updateProfile(userCredential.user, {
      displayName: name
    })
    const credential = await signInWithEmailAndPassword(auth, email, password)
    await loginWithCredential(credential)
  }

  async function convertAnonymousAccountToPermanent(
    email: string,
    name: string,
    password: string
  ): Promise<void> {
    const auth = getFirebaseAuth()
    const currentUser = auth.currentUser
    if (currentUser == null || !currentUser.isAnonymous) return

    const credential = EmailAuthProvider.credential(email, password)
    const userCredential = await linkWithCredential(currentUser, credential)
    await updateProfile(userCredential.user, { displayName: name })

    const journeyId = getJourneyIdFromRedirect(
      router.query.redirect as string | undefined
    )
    if (journeyId != null) {
      await journeyPublish({ variables: { id: journeyId } })
    }

    const pending = getPendingGuestJourney()
    if (pending != null) {
      const signInCredential = await signInWithEmailAndPassword(
        auth,
        email,
        password
      )
      const idToken = await signInCredential.user.getIdToken()
      await login(idToken)
      const existingRedirect = router.query.redirect as string | undefined
      const redirectUrl =
        existingRedirect ?? `/templates/${pending.journeyId}/customize`
      window.location.href = `/users/sign-in?redirect=${encodeURIComponent(redirectUrl)}`
      return
    }

    const signInCredential = await signInWithEmailAndPassword(
      auth,
      email,
      password
    )
    await loginWithCredential(signInCredential)
  }

  async function handleCreateAccount(
    values: InferType<typeof validationSchema>,
    { setFieldError }
  ): Promise<void> {
    try {
      const auth = getFirebaseAuth()
      const currentUser = auth.currentUser

      if (currentUser?.isAnonymous === true) {
        await convertAnonymousAccountToPermanent(
          values.email,
          values.name,
          values.password
        )
      } else {
        await createAccountAndSignIn(values.email, values.name, values.password)
      }
      setIsRedirecting(true)
    } catch (error) {
      if (error.code === 'auth/email-already-in-use') {
        const auth = getFirebaseAuth()
        if (auth.currentUser?.isAnonymous === true) {
          try {
            await setPendingGuestToken(auth.currentUser)
            const credential = await signInWithEmailAndPassword(
              auth,
              values.email,
              values.password
            )
            const idToken = await credential.user.getIdToken()
            await login(idToken)

            const pending = getPendingGuestJourney()
            if (pending != null) {
              const existingRedirect = router.query.redirect as
                | string
                | undefined
              const redirectUrl =
                existingRedirect ?? `/templates/${pending.journeyId}/customize`
              window.location.href = `/users/sign-in?redirect=${encodeURIComponent(redirectUrl)}`
              setIsRedirecting(true)
              return
            }

            window.location.reload()
            setIsRedirecting(true)
            return
          } catch {
            // Password incorrect - show original error
          }
        }
        setFieldError(
          'email',
          t('The email address is already used by another account')
        )
      } else {
        console.error(error)
      }
    }
  }
  return (
    <>
      <Formik
        initialValues={{ name: '', password: '', email: userEmail }}
        validationSchema={validationSchema}
        onSubmit={handleCreateAccount}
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
          <Form data-testid="RegisterForm">
            <Stack
              data-testid="RegisterPage"
              sx={{
                gap: 4
              }}
            >
              <Typography
                variant="h6"
                sx={{
                  textAlign: 'left',
                  mb: 2
                }}
              >
                {t('Create account')}
              </Typography>
              <TextField
                id="name"
                autoComplete="name"
                name="name"
                label={t('Name')}
                placeholder={t('First & last name')}
                variant="filled"
                value={values.name}
                onChange={handleChange}
                onBlur={handleBlur}
                error={errors.name != null && touched.name != null}
                helperText={
                  touched?.name != null &&
                  errors.name != null && <>{errors.name}</>
                }
                fullWidth
              />
              <TextField
                id="username"
                type="email"
                autoComplete="username"
                name="email"
                label={t('Email')}
                placeholder={t('Enter your email address here')}
                variant="filled"
                value={values.email}
                onChange={handleChange}
                onBlur={handleBlur}
                error={errors.email != null && touched.email != null}
                helperText={
                  touched?.email != null &&
                  errors.email != null && <>{errors.email}</>
                }
                fullWidth
              />
              <TextField
                id="new-password"
                autoComplete="new-password"
                name="password"
                label={t('Password')}
                placeholder={t('Choose password')}
                variant="filled"
                value={values.password}
                onChange={handleChange}
                onBlur={handleBlur}
                error={errors.password != null && touched.password != null}
                helperText={
                  touched?.password != null &&
                  errors.password != null && <>{errors.password}</>
                }
                fullWidth
                type={showPassword ? 'text' : 'password'}
                slotProps={{
                  input: {
                    endAdornment: (
                      <InputAdornment position="end">
                        <IconButton
                          aria-label="toggle password visibility"
                          onClick={handleClickShowPassword}
                          onMouseDown={handleMouseDownPassword}
                        >
                          {showPassword ? <VisibilityOff /> : <Visibility />}
                        </IconButton>
                      </InputAdornment>
                    )
                  }
                }}
              />
              <Stack direction="row" spacing={2}>
                <Button
                  variant="text"
                  size="large"
                  fullWidth
                  onClick={() => {
                    setActivePage?.('home')
                    router.back()
                  }}
                >
                  {t('Cancel')}
                </Button>
                <Button
                  variant="blockContained"
                  color="solid"
                  type="submit"
                  fullWidth
                  disabled={!isValid}
                  loading={isSubmitting || isRedirecting}
                >
                  {t('Sign Up')}
                </Button>
              </Stack>
            </Stack>
          </Form>
        )}
      </Formik>
    </>
  )
}
