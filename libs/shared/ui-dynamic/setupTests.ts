import { MockLink } from '@apollo/client/testing'
import '@testing-library/jest-dom/vitest'

MockLink.defaultOptions = { delay: 0 }
