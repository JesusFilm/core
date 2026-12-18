import { ReactElement } from 'react'

import { ClassicJourneyPage } from '../../../src/components/Classic/ClassicJourneyPage'

// NS classic: the mobile-only, offline-first journey editor prototype.
//
// Deliberately no getServerSideProps or getStaticProps: Next statically
// optimises the page to one HTML shell per locale, shared by every journey id,
// so a service worker can later serve it offline. Everything the current
// editor page does on the server happens in the browser instead.
export default function ClassicJourneyEditPage(): ReactElement {
  return <ClassicJourneyPage />
}
