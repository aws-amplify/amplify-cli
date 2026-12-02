import { $TSContext, AmplifyCategories, JSONUtilities, pathManager } from '@aws-amplify/amplify-cli-core';
import { printer } from '@aws-amplify/amplify-prompts';
import { GetRoleCommand, GetUserCommand, ListRolesCommand, NoSuchEntityException } from '@aws-sdk/client-iam';
import * as fs from 'fs-extra';
import * as path from 'path';
import { IAMClient } from './aws-utils/aws-iam';

const CUSTOM_ROLES_FILE_NAME = 'custom-roles.json';
const ENV_PLACEHOLDER_PATTERN = /\$\{env\}/g;
const STS_ASSUMED_ROLE_ARN_PATTERN = /^arn:[^:]*:sts::[^:]*:assumed-role\/(.+)$/;
const ACCOUNT_ID_PATTERN = /^\d{12}$/;
const MAX_LISTED_MATCHES = 5;
const MAX_LIST_ROLES_PAGES = 10;

/**
 * Result of checking one adminRoleNames entry. 'ok' and 'skipped' produce no output.
 */
export type AdminRoleNameCheck =
  | { kind: 'ok' }
  | { kind: 'skipped' }
  | { kind: 'accountId' }
  | { kind: 'iamUser' }
  | { kind: 'noMatch'; containingRoles: string[] };

/**
 * IAM lookups the check needs. Each returns undefined when the call fails for any reason other than "not found".
 */
export type IamLookups = {
  roleExists: (roleName: string) => Promise<boolean | undefined>;
  userExists: (userName: string) => Promise<boolean | undefined>;
  listRoleNames: () => Promise<string[] | undefined>;
};

/**
 * Checks one adminRoleNames entry (after ${env} substitution) against the exact role-name match used by the
 * GraphQL auth resolvers: the caller's assumed-role segment must equal the entry.
 */
export const checkAdminRoleName = async (entry: string, iam: IamLookups): Promise<AdminRoleNameCheck> => {
  let name = entry.trim();
  const assumedRoleArnMatch = STS_ASSUMED_ROLE_ARN_PATTERN.exec(name);
  if (assumedRoleArnMatch) {
    name = assumedRoleArnMatch[1];
  } else if (name.startsWith('arn:')) {
    // The API category already prints a warning for other ARNs and ignores them.
    return { kind: 'skipped' };
  }
  if (!name) {
    return { kind: 'skipped' };
  }
  if (ACCOUNT_ID_PATTERN.test(name)) {
    return { kind: 'accountId' };
  }

  // "<role>/<session>" entries are matched against the role name and session together; only the role can be checked.
  const roleName = name.split('/')[0];
  const roleExists = await iam.roleExists(roleName);
  if (roleExists !== false) {
    // The role exists, or the lookup failed and the entry cannot be checked.
    return roleExists ? { kind: 'ok' } : { kind: 'skipped' };
  }

  const allRoleNames = await iam.listRoleNames();
  const containingRoles = (allRoleNames ?? []).filter((r) => r.includes(roleName)).slice(0, MAX_LISTED_MATCHES);
  if (containingRoles.length === 0 && !name.includes('/') && (await iam.userExists(name))) {
    return { kind: 'iamUser' };
  }
  return { kind: 'noMatch', containingRoles };
};

/**
 * Builds the warning text for the given findings, or returns undefined when there is nothing to report.
 */
export const formatAdminRoleNamesWarning = (findings: { file: string; entry: string; check: AdminRoleNameCheck }[]): string | undefined => {
  const problems = findings.filter((f) => f.check.kind !== 'ok' && f.check.kind !== 'skipped');
  if (problems.length === 0) {
    return undefined;
  }
  const lines = [
    `${CUSTOM_ROLES_FILE_NAME}: some adminRoleNames entries do not match an IAM role name exactly.`,
    'Each entry must be the exact name of an IAM role; partial names, account IDs and IAM users are not matched.',
    '',
  ];
  for (const file of [...new Set(problems.map((f) => f.file))]) {
    lines.push(`  ${file}`);
    for (const { entry, check } of problems.filter((f) => f.file === file)) {
      switch (check.kind) {
        case 'accountId':
          lines.push(`    "${entry}" looks like an AWS account ID, not a role name`);
          break;
        case 'iamUser':
          lines.push(`    "${entry}" is an IAM user; only IAM roles are matched`);
          break;
        case 'noMatch':
          if (check.containingRoles.length > 0) {
            lines.push(`    "${entry}" matches no role. Roles whose names contain it:`);
            check.containingRoles.forEach((r) => lines.push(`      ${r}`));
          } else {
            lines.push(`    "${entry}" matches no role in this account`);
          }
          break;
        default:
          break;
      }
    }
  }
  lines.push('', 'These entries will not grant admin access to the GraphQL API. Replace them with exact IAM role names.');
  return lines.join('\n');
};

const createIamLookups = async (context: $TSContext): Promise<IamLookups> => {
  const { client } = await IAMClient.getInstance(context);
  let roleNames: Promise<string[] | undefined> | undefined;
  const exists = async (send: () => Promise<unknown>): Promise<boolean | undefined> => {
    try {
      await send();
      return true;
    } catch (e) {
      return e instanceof NoSuchEntityException || e?.name === 'NoSuchEntityException' || e?.name === 'NoSuchEntity' ? false : undefined;
    }
  };
  const listAll = async (): Promise<string[] | undefined> => {
    try {
      const names: string[] = [];
      let marker: string | undefined;
      for (let page = 0; page < MAX_LIST_ROLES_PAGES; page++) {
        const result = await client.send(new ListRolesCommand({ Marker: marker, MaxItems: 1000 }));
        (result.Roles ?? []).forEach((r) => r.RoleName && names.push(r.RoleName));
        if (!result.IsTruncated || !result.Marker) {
          break;
        }
        marker = result.Marker;
      }
      return names;
    } catch (e) {
      return undefined;
    }
  };
  return {
    roleExists: (roleName) => exists(() => client.send(new GetRoleCommand({ RoleName: roleName }))),
    userExists: (userName) => exists(() => client.send(new GetUserCommand({ UserName: userName }))),
    listRoleNames: () => (roleNames ??= listAll()),
  };
};

/**
 * Prints a warning for adminRoleNames entries in custom-roles.json that the exact role-name check will not match.
 * Advisory only: it never fails the push, and any lookup error skips the affected entry.
 */
export const printAdminRoleNamesWarning = async (context: $TSContext, apiResourceNames: string[]): Promise<void> => {
  try {
    const envName = context.amplify.getEnvInfo().envName;
    const entriesByFile: { file: string; entry: string }[] = [];
    for (const apiResourceName of apiResourceNames) {
      const file = path.join(
        pathManager.getResourceDirectoryPath(undefined, AmplifyCategories.API, apiResourceName),
        CUSTOM_ROLES_FILE_NAME,
      );
      if (!fs.existsSync(file)) {
        continue;
      }
      const config = JSONUtilities.readJson<{ adminRoleNames?: string | string[] }>(file, { throwIfNotExist: false });
      const names = config?.adminRoleNames === undefined ? [] : [config.adminRoleNames].flat();
      names
        .filter((n): n is string => typeof n === 'string')
        .forEach((n) => entriesByFile.push({ file, entry: n.replace(ENV_PLACEHOLDER_PATTERN, envName) }));
    }
    if (entriesByFile.length === 0) {
      return;
    }
    const iam = await createIamLookups(context);
    const findings = [];
    for (const { file, entry } of entriesByFile) {
      findings.push({ file, entry, check: await checkAdminRoleName(entry, iam) });
    }
    const warning = formatAdminRoleNamesWarning(findings);
    if (warning) {
      printer.blankLine();
      printer.warn(warning);
      printer.blankLine();
    }
  } catch (e) {
    // advisory check only; never fail the push
  }
};
