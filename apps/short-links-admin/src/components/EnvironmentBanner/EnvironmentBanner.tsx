'use client'

import { ReactElement } from 'react'

import {
  ENVIRONMENT_BANNER_HEIGHT,
  isStagingEnvironment,
  shouldShowEnvironmentBanner
} from '../../libs/environment'

export function EnvironmentBanner(): ReactElement | null {
  if (!shouldShowEnvironmentBanner()) return null

  const environmentName = isStagingEnvironment() ? 'STAGE' : 'NON-PRODUCTION'

  return (
    <div
      role="status"
      style={{ height: ENVIRONMENT_BANNER_HEIGHT }}
      className="fixed inset-x-0 top-0 z-[9999] flex box-border items-center justify-center border-b-2 border-red-700 bg-red-500 px-4 text-sm font-bold text-white shadow"
    >
      {environmentName} ENVIRONMENT
    </div>
  )
}
