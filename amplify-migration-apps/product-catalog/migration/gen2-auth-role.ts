/**
 * Name of the Gen2 identity pool authenticated role. After refactor the Gen1 identity pool is owned by the Gen2
 * stack, so Gen1 clients receive credentials for this role. The Gen1 API lets it through as an admin role, which
 * matches on the exact role name, so the name must be known when the Gen1 app is pushed (see pre-push.ts).
 */
export function gen2AuthRoleName(appName: string): string {
  return `${appName}-gen2-auth`;
}
