/**
 * Name of the Gen2 identity pool authenticated role. After refactor the Gen1 identity pool is owned by the Gen2
 * stack, so Gen1 clients receive credentials for this role. The Gen1 API lets it through as an admin role, which
 * matches on the exact role name, so the name must be known when the Gen1 app is pushed (see pre-push.ts).
 *
 * The name is `amplify-<app>-<branch>-gen2-auth`:
 * - <app> is the package.json name without its npm scope, so it has no `/`.
 * - <branch> is the Gen2 branch, so a second branch or a sandbox gets its own role instead of colliding.
 * - the `amplify-` prefix lets the e2e cleanup remove leftover roles.
 * Characters IAM does not allow are replaced with `-`, and the name is cut to 64 characters.
 */
const MAX_ROLE_NAME_LENGTH = 64;
const INVALID_ROLE_NAME_CHARS = /[^\w+=,.@-]/g;

function appIdentifier(packageName: string): string {
  return packageName.split('/').pop() ?? packageName;
}

export function gen2AuthRoleName(packageName: string, branchName: string): string {
  return `amplify-${appIdentifier(packageName)}-${branchName}-gen2-auth`.replace(INVALID_ROLE_NAME_CHARS, '-').slice(0, MAX_ROLE_NAME_LENGTH);
}

/**
 * Statement for amplify/backend.ts that sets the same name as gen2AuthRoleName, with the branch read at synth time:
 * AWS_BRANCH for an Amplify Hosting branch (the e2e harness sets it too), otherwise the sandbox identifier.
 */
export function gen2AuthRoleNameStatement(packageName: string): string {
  const prefix = JSON.stringify(`amplify-${appIdentifier(packageName)}-`);
  return [
    "const gen2AuthRoleBranch: string = process.env.AWS_BRANCH ?? backend.stack.node.tryGetContext('amplify-backend-name');",
    `(backend.auth.resources.authenticatedUserIamRole.node.defaultChild as CfnRole).roleName = (${prefix} + gen2AuthRoleBranch + '-gen2-auth')`,
    `  .replace(${INVALID_ROLE_NAME_CHARS.toString()}, '-')`,
    `  .slice(0, ${MAX_ROLE_NAME_LENGTH});`,
    '',
  ].join('\n');
}
