import { $TSContext, AmplifyCategories, JSONUtilities, pathManager } from '@aws-amplify/amplify-cli-core';
import { printer } from '@aws-amplify/amplify-prompts';
import * as fs from 'fs-extra';
import * as path from 'path';

const CUSTOM_ROLES_FILE_NAME = 'custom-roles.json';
const ENV_PLACEHOLDER_PATTERN = /\$\{env\}/g;

/**
 * Builds the warning for the adminRoleNames entries found in each custom-roles.json, or returns undefined when there are none.
 */
export const formatAdminRoleNamesWarning = (entriesByFile: { file: string; entries: string[] }[]): string | undefined => {
  const withEntries = entriesByFile.filter((f) => f.entries.length > 0);
  if (withEntries.length === 0) {
    return undefined;
  }
  const lines = [
    `${CUSTOM_ROLES_FILE_NAME}: adminRoleNames entries must be exact IAM role names.`,
    'Partial names, account IDs and IAM users no longer grant admin access to the GraphQL API.',
  ];
  for (const { file, entries } of withEntries) {
    lines.push(`Entries in ${file}:`);
    entries.forEach((entry) => lines.push(`  ${entry}`));
  }
  return lines.join('\n');
};

/**
 * Prints a reminder that adminRoleNames entries in custom-roles.json must be exact IAM role names, listing the entries.
 * Advisory only: it never fails the push.
 */
export const printAdminRoleNamesWarning = async (context: $TSContext, apiResourceNames: string[]): Promise<void> => {
  let envName: string;
  try {
    envName = context.amplify.getEnvInfo().envName;
  } catch (e) {
    return;
  }
  const entriesByFile: { file: string; entries: string[] }[] = [];
  for (const apiResourceName of apiResourceNames) {
    try {
      const file = path.join(
        pathManager.getResourceDirectoryPath(undefined, AmplifyCategories.API, apiResourceName),
        CUSTOM_ROLES_FILE_NAME,
      );
      if (!fs.existsSync(file)) {
        continue;
      }
      const config = JSONUtilities.readJson<{ adminRoleNames?: string | string[] }>(file, { throwIfNotExist: false });
      const names = config?.adminRoleNames === undefined ? [] : [config.adminRoleNames].flat();
      entriesByFile.push({
        file,
        entries: names.filter((n): n is string => typeof n === 'string').map((n) => n.replace(ENV_PLACEHOLDER_PATTERN, envName)),
      });
    } catch (e) {
      // a malformed custom-roles.json skips only that API; advisory only, never fail the push
    }
  }
  const warning = formatAdminRoleNamesWarning(entriesByFile);
  if (warning) {
    printer.blankLine();
    printer.warn(warning);
    printer.blankLine();
  }
};
