/**
 * Structural check for Prisma unique-constraint failures. Keeping it structural
 * avoids importing generated runtime classes into business logic.
 */
interface PrismaErrorLike {
  readonly code?: unknown;
  readonly meta?: unknown;
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as PrismaErrorLike).code === 'P2002'
  );
}

export function isNotFoundError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as PrismaErrorLike).code === 'P2025'
  );
}
