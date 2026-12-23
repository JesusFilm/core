'use client'

import { UserCredential, signInWithEmailAndPassword } from 'firebase/auth'
import Image from 'next/image'
import { useRouter } from 'next/navigation'
import { ReactElement, useCallback, useState } from 'react'
import { useLoadingCallback } from 'react-loading-hook'

import minimalLogo from '../../../assets/minimal-logo.png'
import { CenterPage } from '../../../components/CenterPage'
import { getFirebaseAuth, loginWithGoogle } from '../../../libs/auth/firebase'
import { loginWithCredential } from '../../api'

import { GoogleIcon } from './_GoogleIcon/GoogleIcon'
import { PasswordForm, PasswordFormValue } from './_PasswordForm'

import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

export default function SignIn(): ReactElement {
  const [hasLogged, setHasLogged] = useState(false)
  const router = useRouter()

  const handleLogin = useCallback(
    async function (credential: UserCredential): Promise<void> {
      await loginWithCredential(credential)
      router.push('/')
      router.refresh()
    },
    [router]
  )

  const [handleLoginWithEmailAndPassword, isEmailLoading, emailPasswordError] =
    useLoadingCallback(async ({ email, password }: PasswordFormValue) => {
      setHasLogged(false)

      const auth = getFirebaseAuth()
      await handleLogin(await signInWithEmailAndPassword(auth, email, password))

      setHasLogged(true)
    })

  const [handleLoginWithGoogle, isGoogleLoading, googleError] =
    useLoadingCallback(async () => {
      setHasLogged(false)

      const auth = getFirebaseAuth()
      await handleLogin(await loginWithGoogle(auth))

      setHasLogged(true)
    })

  return (
    <CenterPage>
      <Image
        src={minimalLogo}
        alt="Jesus Film Project"
        width={70}
        height={70}
      />
      {hasLogged && (
        <div className="flex h-72 items-center justify-center">
          <Spinner aria-label="Signing in" />
        </div>
      )}
      {!hasLogged && (
        <PasswordForm
          loading={isEmailLoading}
          onSubmit={handleLoginWithEmailAndPassword}
          error={emailPasswordError ?? googleError}
        >
          <Button
            variant="outline"
            loading={isGoogleLoading}
            onClick={handleLoginWithGoogle}
            className="w-full"
          >
            <GoogleIcon />
            Sign in with Google
          </Button>
        </PasswordForm>
      )}
    </CenterPage>
  )
}
