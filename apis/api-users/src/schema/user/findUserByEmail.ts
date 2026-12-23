import { Prisma, User, prisma } from '@core/prisma/users/client'

export async function findUserByEmail(
  email: string,
  query: { select?: Prisma.UserSelect; include?: undefined } = {}
): Promise<User | null> {
  const rows = await prisma.$queryRaw<
    Array<{ id: string }>
  >`SELECT id FROM "User" WHERE LOWER(email) = LOWER(${email}) ORDER BY "createdAt" ASC, id ASC LIMIT 1`
  const id = rows?.[0]?.id
  if (id == null) return null
  return await prisma.user.findUnique({
    ...(query as Prisma.UserFindUniqueArgs),
    where: { id }
  })
}

export async function isEmailHeldByAnotherUser(
  email: string,
  userId: string
): Promise<boolean> {
  const rows = await prisma.$queryRaw<
    Array<{ id: string }>
  >`SELECT id FROM "User" WHERE LOWER(email) = LOWER(${email}) AND "userId" <> ${userId} LIMIT 1`
  return (rows?.length ?? 0) > 0
}
