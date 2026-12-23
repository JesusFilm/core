import omit from 'lodash/omit'
import { MockedFunction, vi } from 'vitest'

import { Prisma } from '@core/prisma/users/client'
import { graphql } from '@core/shared/gql'
import { getUserFromPayload } from '@core/yoga/firebaseClient'

import { getClient } from '../../../test/client'
import { prismaMock } from '../../../test/prismaMock'

import { findOrFetchUser } from './findOrFetchUser'
import { user } from './user.mock'
import { validateEmail } from './validateEmail'
import { verifyUser } from './verifyUser'

vi.mock('@core/yoga/firebaseClient', () => {
  return {
    __esModule: true,
    getUserIdFromPayload: vi.fn().mockReturnValue('testUserId'),
    getUserFromPayload: vi.fn().mockReturnValue({
      id: 'testUserId',
      firstName: 'Test',
      lastName: 'User',
      email: 'test@example.com',
      emailVerified: true,
      imageUrl: null
    }),
    impersonateUser: vi.fn().mockResolvedValue('1234')
  }
})

const getUserFromPayloadMock = getUserFromPayload as MockedFunction<
  typeof getUserFromPayload
>

vi.mock('./findOrFetchUser', () => ({
  findOrFetchUser: vi.fn().mockResolvedValue({
    id: '1',
    userId: '1',
    createdAt: new Date('2021-01-01T00:00:00.000Z'),
    firstName: 'Amin',
    lastName: 'One',
    email: 'amin@email.com',
    imageUrl: 'https://bit.ly/3Gth4',
    emailVerified: false,
    superAdmin: false
  })
}))

vi.mock('./validateEmail', () => ({
  __esModule: true,
  validateEmail: vi.fn().mockResolvedValue(true)
}))

vi.mock('./verifyUser', () => ({
  __esModule: true,
  verifyUser: vi.fn().mockResolvedValue(true)
}))

// The email resolvers look the row up with a raw LOWER(email) = LOWER($1)
// query (see findUserByEmail) and then load it by primary key.
function mockEmailLookup(row: { id: string }): void {
  prismaMock.$queryRaw.mockResolvedValueOnce([{ id: row.id }])
  prismaMock.user.findUnique.mockResolvedValueOnce(row as never)
}

function expectCaseInsensitiveEmailLookup(email: string, id: string): void {
  const [strings, ...values] = prismaMock.$queryRaw.mock
    .calls[0] as unknown as [TemplateStringsArray, ...unknown[]]
  expect(strings.join('?')).toContain('LOWER(email) = LOWER(?)')
  expect(values).toEqual([email])
  expect(prismaMock.user.findUnique).toHaveBeenCalledWith({ where: { id } })
  expect(prismaMock.user.findFirst).not.toHaveBeenCalled()
}

describe('api-users', () => {
  const client = getClient()

  describe('me', () => {
    const ME_QUERY = graphql(`
      query Me($input: MeInput) {
        me(input: $input) {
          ... on AuthenticatedUser {
            id
            firstName
            lastName
            email
            imageUrl
            superAdmin
            emailVerified
          }
          ... on AnonymousUser {
            id
          }
        }
      }
    `)

    const authClient = getClient({
      headers: {
        authorization: '1234'
      }
    })

    it('should query me', async () => {
      prismaMock.user.findUnique.mockResolvedValue(user)
      const data = await authClient({
        document: ME_QUERY
      })
      expect(findOrFetchUser).toHaveBeenCalledWith(
        {},
        'testUserId',
        undefined,
        'NextSteps'
      )
      expect(data).toHaveProperty(
        'data.me',
        omit(user, ['createdAt', 'userId'])
      )
    })

    it('should query me on a per app basis', async () => {
      prismaMock.user.findUnique.mockResolvedValue(user)
      const data = await authClient({
        document: ME_QUERY,
        variables: {
          input: {
            app: 'JesusFilmOne'
          }
        }
      })
      expect(findOrFetchUser).toHaveBeenCalledWith(
        {},
        'testUserId',
        undefined,
        'JesusFilmOne'
      )
      expect(data).toHaveProperty(
        'data.me',
        omit(user, ['createdAt', 'userId'])
      )
    })

    describe('when user is not found', () => {
      beforeEach(() => {
        getUserFromPayloadMock.mockReturnValueOnce(null)
      })

      it('should return null when no current user', async () => {
        const data = await client({
          document: ME_QUERY
        })
        expect(data).toHaveProperty('data.me', null)
      })
    })

    it('should send verification email when guest converts to authenticated', async () => {
      const findOrFetchUserMock = findOrFetchUser as MockedFunction<
        typeof findOrFetchUser
      >
      findOrFetchUserMock.mockResolvedValueOnce({
        id: '1',
        userId: 'testUserId',
        firstName: 'Test',
        lastName: null,
        email: null,
        imageUrl: null,
        createdAt: new Date(),
        superAdmin: false,
        emailVerified: false
      })
      prismaMock.user.update.mockResolvedValueOnce({
        id: '1',
        userId: 'testUserId',
        firstName: 'Test',
        lastName: 'User',
        email: 'test@example.com',
        imageUrl: null,
        createdAt: new Date(),
        superAdmin: false,
        emailVerified: false
      })

      await authClient({ document: ME_QUERY })

      expect(verifyUser).toHaveBeenCalledWith(
        'testUserId',
        'test@example.com',
        undefined,
        'NextSteps'
      )
    })

    it('should include imageUrl in update when guest converts via Google', async () => {
      getUserFromPayloadMock.mockReturnValueOnce({
        id: 'testUserId',
        firstName: 'Jane',
        lastName: 'Smith',
        email: 'jane@gmail.com',
        emailVerified: true,
        imageUrl: 'https://lh3.googleusercontent.com/photo.jpg'
      })
      const findOrFetchUserMock = findOrFetchUser as MockedFunction<
        typeof findOrFetchUser
      >
      findOrFetchUserMock.mockResolvedValueOnce({
        id: '1',
        userId: 'testUserId',
        firstName: 'Unknown User',
        lastName: null,
        email: null,
        imageUrl: null,
        createdAt: new Date(),
        superAdmin: false,
        emailVerified: true
      })
      prismaMock.user.update.mockResolvedValueOnce({
        id: '1',
        userId: 'testUserId',
        firstName: 'Jane',
        lastName: 'Smith',
        email: 'jane@gmail.com',
        imageUrl: 'https://lh3.googleusercontent.com/photo.jpg',
        createdAt: new Date(),
        superAdmin: false,
        emailVerified: true
      })

      await authClient({ document: ME_QUERY })

      expect(prismaMock.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            imageUrl: 'https://lh3.googleusercontent.com/photo.jpg'
          })
        })
      )
    })

    it('should not send verification email when guest converts via verified provider', async () => {
      const findOrFetchUserMock = findOrFetchUser as MockedFunction<
        typeof findOrFetchUser
      >
      findOrFetchUserMock.mockResolvedValueOnce({
        id: '1',
        userId: 'testUserId',
        firstName: 'Test',
        lastName: null,
        email: null,
        imageUrl: null,
        createdAt: new Date(),
        superAdmin: false,
        emailVerified: true
      })
      prismaMock.user.update.mockResolvedValueOnce({
        id: '1',
        userId: 'testUserId',
        firstName: 'Test',
        lastName: 'User',
        email: 'test@example.com',
        imageUrl: null,
        createdAt: new Date(),
        superAdmin: false,
        emailVerified: true
      })

      const verifyUserMock = verifyUser as MockedFunction<typeof verifyUser>
      verifyUserMock.mockClear()

      await authClient({ document: ME_QUERY })

      expect(verifyUser).not.toHaveBeenCalled()
    })

    it('should still return user when verification email enqueue fails', async () => {
      const findOrFetchUserMock = findOrFetchUser as MockedFunction<
        typeof findOrFetchUser
      >
      findOrFetchUserMock.mockResolvedValueOnce({
        id: '1',
        userId: 'testUserId',
        firstName: 'Test',
        lastName: null,
        email: null,
        imageUrl: null,
        createdAt: new Date(),
        superAdmin: false,
        emailVerified: false
      })
      const updatedUser = {
        id: '1',
        userId: 'testUserId',
        firstName: 'Test',
        lastName: 'User',
        email: 'test@example.com',
        imageUrl: null,
        createdAt: new Date(),
        superAdmin: false,
        emailVerified: false
      }
      prismaMock.user.update.mockResolvedValueOnce(updatedUser)
      const verifyUserMock = verifyUser as MockedFunction<typeof verifyUser>
      verifyUserMock.mockRejectedValueOnce(new Error('Queue unavailable'))

      const data = await authClient({ document: ME_QUERY })

      expect(data).toHaveProperty('data.me.email', 'test@example.com')
      expect(data).not.toHaveProperty('errors')
    })

    it('should return error when email is already in use', async () => {
      const findOrFetchUserMock = findOrFetchUser as MockedFunction<
        typeof findOrFetchUser
      >
      findOrFetchUserMock.mockResolvedValueOnce({
        id: '1',
        userId: 'testUserId',
        firstName: 'Test',
        lastName: null,
        email: null,
        imageUrl: null,
        createdAt: new Date(),
        superAdmin: false,
        emailVerified: false
      })
      prismaMock.user.update.mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError(
          'Unique constraint failed on the fields: (`email`)',
          { code: 'P2002', clientVersion: 'prismaVersion' }
        )
      )

      const data = await authClient({
        document: ME_QUERY
      })

      expect(data).toHaveProperty(
        'errors',
        expect.arrayContaining([
          expect.objectContaining({
            message: 'Email already in use'
          })
        ])
      )
    })
  })

  describe('userByEmail', () => {
    const USER_QUERY = graphql(`
      query UserByEmail($email: String!) {
        userByEmail(email: $email) {
          id
          firstName
          lastName
          email
          imageUrl
          superAdmin
          emailVerified
        }
      }
    `)

    beforeAll(() => {
      process.env = {
        ...process.env,
        INTEROP_TOKEN: 'token',
        NAT_ADDRESSES: '1.1.1.1,127.0.0.1'
      }
    })

    const authClient = getClient({
      headers: {
        'interop-token': 'token'
      }
    })

    it('should query user if interop token is valid', async () => {
      getUserFromPayloadMock.mockReturnValueOnce(null)
      mockEmailLookup(user)
      const data = await authClient({
        document: USER_QUERY,
        variables: {
          email: 'abc@example.com'
        }
      })
      expectCaseInsensitiveEmailLookup('abc@example.com', user.id)
      expect(data).toHaveProperty(
        'data.userByEmail',
        omit(user, ['createdAt', 'userId'])
      )
    })

    it('should throw when no interop token', async () => {
      const data = await client({
        document: USER_QUERY,
        variables: {
          email: 'abc@example.com'
        }
      })
      expect(data).toHaveProperty('data.userByEmail', null)
    })
  })

  describe('user', () => {
    const USER_QUERY = graphql(`
      query User($id: ID!) {
        user(id: $id) {
          id
          firstName
          lastName
          email
          imageUrl
          superAdmin
          emailVerified
        }
      }
    `)

    beforeAll(() => {
      process.env = {
        ...process.env,
        INTEROP_TOKEN: 'token',
        NAT_ADDRESSES: '1.1.1.1,127.0.0.1'
      }
    })

    const authClient = getClient({
      headers: {
        'interop-token': 'token'
      }
    })

    it('should query user if interop token is valid', async () => {
      getUserFromPayloadMock.mockReturnValueOnce(null)
      prismaMock.user.findUnique.mockResolvedValue(user)
      const data = await authClient({
        document: USER_QUERY,
        variables: {
          id: '2'
        }
      })
      expect(prismaMock.user.findUnique).toHaveBeenCalledWith({
        where: {
          userId: user.userId
        }
      })
      expect(data).toHaveProperty(
        'data.user',
        omit(user, ['createdAt', 'userId'])
      )
    })

    it('should throw when no interop token', async () => {
      const data = await client({
        document: USER_QUERY,
        variables: {
          id: '1'
        }
      })
      expect(data).toHaveProperty('data.user', null)
    })
  })

  describe('createVerificationRequest', () => {
    const CREATE_VERIFICATION_REQUEST_MUTATION = graphql(`
      mutation CreateVerificationRequest(
        $input: CreateVerificationRequestInput
      ) {
        createVerificationRequest(input: $input)
      }
    `)

    const authClient = getClient({
      headers: {
        authorization: '1234'
      }
    })

    it('should create verification request', async () => {
      prismaMock.user.findUnique.mockResolvedValue(user)
      const data = await authClient({
        document: CREATE_VERIFICATION_REQUEST_MUTATION
      })
      expect(verifyUser).toHaveBeenCalledWith(
        'testUserId',
        'test@example.com',
        undefined,
        'NextSteps'
      )
      expect(data).toHaveProperty('data.createVerificationRequest', true)
    })

    it('should create verification request on a per app basis', async () => {
      prismaMock.user.findUnique.mockResolvedValue(user)
      const data = await authClient({
        document: CREATE_VERIFICATION_REQUEST_MUTATION,
        variables: {
          input: {
            app: 'JesusFilmOne'
          }
        }
      })
      expect(verifyUser).toHaveBeenCalledWith(
        'testUserId',
        'test@example.com',
        undefined,
        'JesusFilmOne'
      )
      expect(data).toHaveProperty('data.createVerificationRequest', true)
    })

    it('should return an error when no more codes can be requested', async () => {
      prismaMock.user.findUnique.mockResolvedValue(user)
      vi.mocked(verifyUser).mockResolvedValueOnce(false)
      const data = await authClient({
        document: CREATE_VERIFICATION_REQUEST_MUTATION
      })
      expect(data).toMatchObject({
        data: { createVerificationRequest: null },
        errors: [{ extensions: { code: 'TOO_MANY_REQUESTS' } }]
      })
    })

    describe('when user is not found', () => {
      beforeEach(() => {
        getUserFromPayloadMock.mockReturnValueOnce(null)
      })

      it('should return null when no current user', async () => {
        const data = await client({
          document: CREATE_VERIFICATION_REQUEST_MUTATION
        })
        expect(data).toHaveProperty('data.createVerificationRequest', null)
      })
    })
  })

  describe('userImpersonate', () => {
    const USER_IMPERSONATE_MUTATION = graphql(`
      mutation UserImpersonate($email: String!) {
        userImpersonate(email: $email)
      }
    `)

    const authClient = getClient({
      headers: {
        authorization: '1234'
      },
      context: {
        currentUser: {
          ...user,
          superAdmin: true
        }
      }
    })

    it('should impersonate a user', async () => {
      prismaMock.user.findUnique.mockResolvedValueOnce({
        ...user,
        superAdmin: true
      })
      mockEmailLookup(user)
      const data = await authClient({
        document: USER_IMPERSONATE_MUTATION,
        variables: {
          email: 'abc@example.com'
        }
      })
      expectCaseInsensitiveEmailLookup('abc@example.com', user.id)
      expect(data).toHaveProperty('data.userImpersonate', '1234')
    })

    it('should return null when no current user', async () => {
      const data = await client({
        document: USER_IMPERSONATE_MUTATION,
        variables: {
          email: 'abc@example.com'
        }
      })
      expect(data).toHaveProperty('data.userImpersonate', null)
    })
  })

  describe('validateEmail', () => {
    const VALIDATE_EMAIL_MUTATION = graphql(`
      mutation ValidateEmail($token: String!, $email: String!) {
        validateEmail(token: $token, email: $email) {
          id
          firstName
          lastName
          email
          imageUrl
          superAdmin
          emailVerified
        }
      }
    `)

    it('should query user if interop token is valid', async () => {
      mockEmailLookup(user)
      const data = await client({
        document: VALIDATE_EMAIL_MUTATION,
        variables: {
          email: 'abc@example.com',
          token: 'token'
        }
      })
      expectCaseInsensitiveEmailLookup('abc@example.com', user.id)
      expect(data).toHaveProperty('data.validateEmail', {
        ...omit(user, ['createdAt', 'userId']),
        emailVerified: true
      })
    })

    it('should pass on who is signed in', async () => {
      prismaMock.user.findUnique.mockResolvedValueOnce(user)
      mockEmailLookup(user)
      await client({
        document: VALIDATE_EMAIL_MUTATION,
        variables: { email: 'abc@example.com', token: 'token' }
      })
      expect(validateEmail).toHaveBeenLastCalledWith(
        user.userId,
        'abc@example.com',
        'token',
        'testUserId'
      )
    })

    it('should validate when signed out', async () => {
      getUserFromPayloadMock.mockReturnValueOnce(null)
      mockEmailLookup(user)
      const data = await client({
        document: VALIDATE_EMAIL_MUTATION,
        variables: { email: 'abc@example.com', token: 'token' }
      })
      expect(validateEmail).toHaveBeenLastCalledWith(
        user.userId,
        'abc@example.com',
        'token',
        undefined
      )
      expect(data).toHaveProperty('data.validateEmail.emailVerified', true)
    })

    it('should throw when user not found', async () => {
      prismaMock.$queryRaw.mockResolvedValue([])
      const data = await client({
        document: VALIDATE_EMAIL_MUTATION,
        variables: {
          email: 'abc@example.com',
          token: 'token'
        }
      })
      expect(data).toHaveProperty('data.validateEmail', null)
    })
  })
})
