import { $TSContext, $TSObject, JSONUtilities } from '@aws-amplify/amplify-cli-core';
import { printer } from '@aws-amplify/amplify-prompts';
import * as fs from 'fs-extra';
import {
  formatAdminRoleNamesWarning,
  printAdminRoleNamesWarning,
} from '../../../extensions/amplify-helpers/print-admin-role-names-warning';

jest.mock('@aws-amplify/amplify-prompts');
jest.mock('fs-extra');
jest.mock('@aws-amplify/amplify-cli-core', () => ({
  ...(jest.requireActual('@aws-amplify/amplify-cli-core') as $TSObject),
  pathManager: {
    getResourceDirectoryPath: jest.fn((_p, category, name) => `backend/${category}/${name}`),
  },
  JSONUtilities: { readJson: jest.fn() },
}));

const printerMock = printer as jest.Mocked<typeof printer>;
const fsMock = fs as jest.Mocked<typeof fs>;
const readJsonMock = JSONUtilities.readJson as jest.Mock;

describe('formatAdminRoleNamesWarning', () => {
  it('returns undefined when no file has entries', () => {
    expect(formatAdminRoleNamesWarning([])).toBeUndefined();
    expect(formatAdminRoleNamesWarning([{ file: 'f', entries: [] }])).toBeUndefined();
  });

  it('lists the entries of each file', () => {
    const text = formatAdminRoleNamesWarning([
      { file: 'a/custom-roles.json', entries: ['roleA', 'roleB'] },
      { file: 'b/custom-roles.json', entries: [] },
    ]);
    expect(text).toContain('adminRoleNames entries must be exact IAM role names');
    expect(text).toContain('Entries in a/custom-roles.json:\n  roleA\n  roleB');
    expect(text).not.toContain('b/custom-roles.json');
  });
});

describe('printAdminRoleNamesWarning', () => {
  const context = { amplify: { getEnvInfo: () => ({ envName: 'dev' }) } } as unknown as $TSContext;

  beforeEach(() => {
    jest.clearAllMocks();
    fsMock.existsSync.mockReturnValue(true);
  });

  it('prints nothing when there is no custom-roles.json', async () => {
    fsMock.existsSync.mockReturnValue(false);
    await printAdminRoleNamesWarning(context, ['myapi']);
    expect(printerMock.warn).not.toHaveBeenCalled();
  });

  it('prints nothing when adminRoleNames is missing or empty', async () => {
    readJsonMock.mockReturnValueOnce({}).mockReturnValueOnce({ adminRoleNames: [] });
    await printAdminRoleNamesWarning(context, ['api1', 'api2']);
    expect(printerMock.warn).not.toHaveBeenCalled();
  });

  it('lists the entries with ${env} substituted', async () => {
    readJsonMock.mockReturnValue({ adminRoleNames: ['lambdaRole-${env}', 'amplify-productcat'] });
    await printAdminRoleNamesWarning(context, ['myapi']);
    expect(printerMock.warn).toHaveBeenCalledWith(
      expect.stringContaining('backend/api/myapi/custom-roles.json:\n  lambdaRole-dev\n  amplify-productcat'),
    );
  });

  it('accepts a single string entry', async () => {
    readJsonMock.mockReturnValue({ adminRoleNames: 'onlyRole' });
    await printAdminRoleNamesWarning(context, ['myapi']);
    expect(printerMock.warn).toHaveBeenCalledWith(expect.stringContaining('  onlyRole'));
  });

  it('skips only the malformed file and still warns for the others', async () => {
    readJsonMock
      .mockImplementationOnce(() => {
        throw new Error('bad json');
      })
      .mockImplementationOnce(() => ({ adminRoleNames: ['goodRole'] }));
    await expect(printAdminRoleNamesWarning(context, ['brokenApi', 'goodApi'])).resolves.toBeUndefined();
    expect(printerMock.warn).toHaveBeenCalledTimes(1);
    const text = printerMock.warn.mock.calls[0][0] as string;
    expect(text).toContain('backend/api/goodApi/custom-roles.json:\n  goodRole');
    expect(text).not.toContain('brokenApi');
  });
});
