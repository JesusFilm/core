import { notFound } from 'next/navigation'
import { ReactNode } from 'react'

import { describeRateLimits } from '../../lib/agents/rateLimit'

import { Playground } from './Playground'

export const metadata = {
  title: 'Arclight for agents'
}

export default function AgentsPage(): ReactNode {
  if (process.env.NODE_ENV === 'production') notFound()
  return <Playground rateLimits={describeRateLimits()} />
}
