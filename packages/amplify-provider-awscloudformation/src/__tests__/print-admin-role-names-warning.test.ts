import { $TSContext, $TSObject, JSONUtilities } from '@aws-amplify/amplify-cli-core';
import { printer } from '@aws-amplify/amplify-prompts';
import * as fs from 'fs-extra';
import { checkAdminRoleName, formatAdminRoleNamesWarning, IamLookups, printAdminRoleNamesWarning } from '../print-admin-role-names-warning';
import { IAMClient } from '../aws-utils/aws-iam';

jest.mock('@aws-amplify/amplify-prompts');
jest.mock('fs-extra');
jest.mock('../aws-utils/aws-iam', () => ({ IAMClient: { getInstance: jest.fn() } }));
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

const lookups = (roles: string[], users: string[] = []): IamLookups => ({
  roleExists: jest.fn(async (n: string) => roles.includes(n)),
  userExists: jest.fn(async (n: string) => users.includes(n)),
  listRoleNames: jest.fn(async () => roles),
});

describe('checkAdminRoleName', () => {
  const roles = ['amplify-productcat-dev-123456-authRole', 'productcat-lambda-role-dev', 'Admin', 'exactRole'];

  it('accepts an exact role name', async () => {
    expect(await checkAdminRoleName('exactRole', lookups(roles))).toEqual({ kind: 'ok' });
  });

  it('accepts a role/session entry when the role exists', async () => {
    expect(await checkAdminRoleName('Admin/some-session', lookups(roles))).toEqual({ kind: 'ok' });
  });

  it('checks the role name inside an sts assumed-role arn', async () => {
    expect(await checkAdminRoleName('arn:aws:sts::111122223333:assumed-role/exactRole', lookups(roles))).toEqual({ kind: 'ok' });
  });

  it('skips other arns, which the API category already reports', async () => {
    const iam = lookups(roles);
    expect(await checkAdminRoleName('arn:aws:iam::111122223333:role/exactRole', iam)).toEqual({ kind: 'skipped' });
    expect(iam.roleExists).not.toHaveBeenCalled();
  });

  it('reports an account id without calling IAM', async () => {
    const iam = lookups(roles);
    expect(await checkAdminRoleName('111122223333', iam)).toEqual({ kind: 'accountId' });
    expect(iam.roleExists).not.toHaveBeenCalled();
  });

  it('lists the roles that contain a partial name', async () => {
    expect(await checkAdminRoleName('productcat', lookups(roles))).toEqual({
      kind: 'noMatch',
      containingRoles: ['amplify-productcat-dev-123456-authRole', 'productcat-lambda-role-dev'],
    });
  });

  it('reports an IAM user name', async () => {
    expect(await checkAdminRoleName('ci-bot', lookups(roles, ['ci-bot']))).toEqual({ kind: 'iamUser' });
  });

  it('reports an entry that matches nothing', async () => {
    expect(await checkAdminRoleName('unknown', lookups(roles))).toEqual({ kind: 'noMatch', containingRoles: [] });
  });

  it('skips the entry when the role lookup fails', async () => {
    const iam = lookups(roles);
    iam.roleExists = jest.fn(async () => undefined);
    expect(await checkAdminRoleName('productcat', iam)).toEqual({ kind: 'skipped' });
    expect(iam.listRoleNames).not.toHaveBeenCalled();
  });
});

describe('formatAdminRoleNamesWarning', () => {
  it('returns undefined when every entry is fine', () => {
    expect(
      formatAdminRoleNamesWarning([
        { file: 'f', entry: 'a', check: { kind: 'ok' } },
        { file: 'f', entry: 'b', check: { kind: 'skipped' } },
      ]),
    ).toBeUndefined();
  });

  it('describes each problem entry', () => {
    const text = formatAdminRoleNamesWarning([
      { file: 'f', entry: 'ok', check: { kind: 'ok' } },
      { file: 'f', entry: '111122223333', check: { kind: 'accountId' } },
      { file: 'f', entry: 'ci-bot', check: { kind: 'iamUser' } },
      { file: 'f', entry: 'productcat', check: { kind: 'noMatch', containingRoles: ['productcat-lambda-role-dev'] } },
    ]);
    expect(text).toContain('"111122223333" looks like an AWS account ID');
    expect(text).toContain('"ci-bot" is an IAM user');
    expect(text).toContain('"productcat" matches no role. Roles whose names contain it:');
    expect(text).toContain('productcat-lambda-role-dev');
    expect(text).not.toContain('"ok"');
  });
});

describe('printAdminRoleNamesWarning', () => {
  const context = { amplify: { getEnvInfo: () => ({ envName: 'dev' }) } } as unknown as $TSContext;
  const send = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    (IAMClient.getInstance as jest.Mock).mockResolvedValue({ client: { send } });
    fsMock.existsSync.mockReturnValue(true);
  });

  it('prints nothing when there is no custom-roles.json', async () => {
    fsMock.existsSync.mockReturnValue(false);
    await printAdminRoleNamesWarning(context, ['myapi']);
    expect(printerMock.warn).not.toHaveBeenCalled();
    expect(IAMClient.getInstance).not.toHaveBeenCalled();
  });

  it('substitutes ${env} and prints nothing for exact role names', async () => {
    readJsonMock.mockReturnValue({ adminRoleNames: ['lambdaRole-${env}'] });
    send.mockResolvedValue({});
    await printAdminRoleNamesWarning(context, ['myapi']);
    expect(send.mock.calls[0][0].input).toEqual({ RoleName: 'lambdaRole-dev' });
    expect(printerMock.warn).not.toHaveBeenCalled();
  });

  it('warns about a partial name', async () => {
    readJsonMock.mockReturnValue({ adminRoleNames: 'productcat' });
    send.mockImplementation(async (cmd) => {
      const name = cmd.constructor.name;
      if (name === 'GetRoleCommand' || name === 'GetUserCommand') {
        throw Object.assign(new Error('not found'), { name: 'NoSuchEntityException' });
      }
      return { Roles: [{ RoleName: 'productcat-lambda-role-dev' }], IsTruncated: false };
    });
    await printAdminRoleNamesWarning(context, ['myapi']);
    expect(printerMock.warn).toHaveBeenCalledWith(expect.stringContaining('productcat-lambda-role-dev'));
  });

  it('stays quiet when IAM calls are denied', async () => {
    readJsonMock.mockReturnValue({ adminRoleNames: ['productcat'] });
    send.mockRejectedValue(Object.assign(new Error('denied'), { name: 'AccessDenied' }));
    await printAdminRoleNamesWarning(context, ['myapi']);
    expect(printerMock.warn).not.toHaveBeenCalled();
  });
});
