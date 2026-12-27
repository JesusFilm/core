/**
 * Function to harden prompts by enclosing them in guillemets to prevent injection attacks
 * This is a token-efficient approach that maintains security
 *
 * @param prompt - The string to be hardened against prompt injection
 * @returns String enclosed in security markers with escaped special characters
 */
export function hardenPrompt(prompt: string): string {
  if (prompt == null) return ''

  const escaped = prompt
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/«/g, '\\u00AB')
    .replace(/»/g, '\\u00BB')

  return `«${escaped}»`
}
