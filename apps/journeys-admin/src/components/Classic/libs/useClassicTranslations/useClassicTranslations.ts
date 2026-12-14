import { useRouter } from 'next/router'
import { useTranslation } from 'next-i18next/pages'
import { useEffect, useState } from 'react'

import { resolveLocaleFolder } from '../../../Editor/Slider/Content/Canvas/JourneyLocaleProvider/utils/loadJourneyLocaleResources'

const NAMESPACES = ['apps-journeys-admin', 'libs-journeys-ui'] as const

type Bundle = Record<string, unknown>

async function importBundles(
  folder: string
): Promise<[Bundle, Bundle]> {
  const [admin, ui] = await Promise.all([
    import(
      /* webpackChunkName: "locale-[request]" */
      `../../../../../../../libs/locales/${folder}/apps-journeys-admin.json`
    ),
    import(
      /* webpackChunkName: "locale-[request]" */
      `../../../../../../../libs/locales/${folder}/libs-journeys-ui.json`
    )
  ])
  return [admin?.default ?? admin, ui?.default ?? ui]
}

/**
 * The classic page has no getServerSideProps, so `serverSideTranslations`
 * never runs and the i18n instance from `appWithTranslation` starts empty
 * (`t()` returns the English key). Load this locale's bundles in the browser
 * and switch language so every `useTranslation` consumer re-renders.
 *
 * @returns true once the bundles are in place (or failed to load, in which
 * case the page falls back to the English keys)
 */
export function useClassicTranslations(): boolean {
  const { locale } = useRouter()
  const { i18n } = useTranslation()
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    if (locale == null || i18n == null) return
    let cancelled = false

    async function load(lng: string): Promise<void> {
      const alreadyLoaded = NAMESPACES.every((ns) =>
        i18n.hasResourceBundle(lng, ns)
      )
      if (!alreadyLoaded) {
        try {
          const bundles = await importBundles(resolveLocaleFolder(lng))
          NAMESPACES.forEach((ns, index) =>
            i18n.addResourceBundle(lng, ns, bundles[index], true, true)
          )
        } catch (error) {
          console.error(`Error loading classic translations for ${lng}`, error)
        }
      }
      if (cancelled) return
      // changeLanguage always emits languageChanged, which is what
      // react-i18next re-renders on (adding bundles alone does not)
      await i18n.changeLanguage(lng)
      if (!cancelled) setLoaded(true)
    }

    void load(locale)
    return () => {
      cancelled = true
    }
  }, [locale, i18n])

  return loaded
}
