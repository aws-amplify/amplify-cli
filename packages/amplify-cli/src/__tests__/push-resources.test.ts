import { $TSAny, $TSContext } from '@aws-amplify/amplify-cli-core';
import { ManuallyTimedCodePath } from '@aws-amplify/amplify-cli-core';
import { prompter } from '@aws-amplify/amplify-prompts';
import { pushResources } from '../extensions/amplify-helpers/push-resources';
import { showResourceTable } from '../extensions/amplify-helpers/resource-status';
import { printAdminRoleNamesWarning } from '../extensions/amplify-helpers/print-admin-role-names-warning';

jest.mock('@aws-amplify/amplify-cli-core', () => ({
  ...(jest.requireActual('@aws-amplify/amplify-cli-core') as $TSAny),
  FeatureFlags: {
    isInitialized: jest.fn().mockReturnValue(true),
    getNumber: jest.fn().mockResolvedValue(0),
  },
}));

jest.mock('@aws-amplify/amplify-category-custom', () => ({ generateDependentResourcesType: jest.fn() }));
// this method also returns if there are resources to be created or updated
jest.mock('../extensions/amplify-helpers/resource-status', () => ({
  showResourceTable: jest.fn().mockReturnValue(Promise.resolve(false)),
}));
jest.mock('../extensions/amplify-helpers/print-admin-role-names-warning', () => ({ printAdminRoleNamesWarning: jest.fn() }));
jest.mock('../utils/verify-expected-env-params', () => ({ verifyExpectedEnvParams: jest.fn() }));
jest.mock('../extensions/amplify-helpers/auto-updates', () => ({ showBuildDirChangesMessage: jest.fn() }));
jest.mock('@aws-amplify/amplify-prompts', () => ({
  ...(jest.requireActual('@aws-amplify/amplify-prompts') as $TSAny),
  prompter: { yesOrNo: jest.fn() },
}));

const mockContext = {
  exeInfo: {
    forcePush: false,
  },
  amplify: {
    executeProviderUtils: jest.fn(),
    getResourceStatus: jest.fn().mockResolvedValue({
      resourcesToBeCreated: [],
      resourcesToBeUpdated: [],
    }),
  },
  usageData: {
    startCodePathTimer: jest.fn(),
    stopCodePathTimer: jest.fn(),
  },
  parameters: {
    options: {},
  },
} as unknown as $TSContext;

describe('push resources', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should start and stop usage timer if there are no resources to push', async () => {
    await pushResources(mockContext, 'auth');
    expect(mockContext.usageData.startCodePathTimer).toBeCalledWith(ManuallyTimedCodePath.PUSH_TRANSFORM);
    expect(mockContext.usageData.stopCodePathTimer).toBeCalledWith(ManuallyTimedCodePath.PUSH_TRANSFORM);
    expect(mockContext.usageData.startCodePathTimer).toBeCalledTimes(1);
    expect(mockContext.usageData.stopCodePathTimer).toBeCalledTimes(1);
  });

  it('prints the custom-roles.json warning for pushed GraphQL APIs before the confirmation prompt', async () => {
    const calls: string[] = [];
    (showResourceTable as jest.Mock).mockResolvedValueOnce(true);
    (mockContext.amplify.getResourceStatus as jest.Mock).mockImplementation(async (category?: string) => ({
      allResources: [],
      resourcesToBeCreated: [{ category: 'api', service: 'AppSync', resourceName: 'newApi' }],
      resourcesToBeUpdated: [
        { category: 'api', service: 'AppSync', resourceName: 'changedApi' },
        { category: 'api', service: 'API Gateway', resourceName: 'restApi' },
      ].filter(() => category === 'api'),
    }));
    (printAdminRoleNamesWarning as jest.Mock).mockImplementationOnce(async () => {
      calls.push('warning');
    });
    (prompter.yesOrNo as jest.Mock).mockImplementationOnce(async () => {
      calls.push('prompt');
      throw new Error('stop after prompt');
    });

    await expect(pushResources(mockContext, 'api')).rejects.toThrow('stop after prompt');
    expect(printAdminRoleNamesWarning).toHaveBeenCalledWith(mockContext, ['newApi', 'changedApi']);
    expect(mockContext.amplify.getResourceStatus).toHaveBeenCalledWith('api', undefined, undefined, undefined);
    expect(calls).toEqual(['warning', 'prompt']);
    (mockContext.amplify.getResourceStatus as jest.Mock).mockResolvedValue({ resourcesToBeCreated: [], resourcesToBeUpdated: [] });
  });

  it('passes the push scope through, so pushing a function does not warn about APIs', async () => {
    (showResourceTable as jest.Mock).mockResolvedValueOnce(true);
    (mockContext.amplify.getResourceStatus as jest.Mock).mockImplementation(async (category?: string) => ({
      allResources: [],
      resourcesToBeCreated: [],
      resourcesToBeUpdated:
        category === 'function'
          ? [{ category: 'function', service: 'Lambda', resourceName: 'F' }]
          : [{ category: 'api', service: 'AppSync', resourceName: 'otherApi' }],
    }));
    (prompter.yesOrNo as jest.Mock).mockRejectedValueOnce(new Error('stop after prompt'));

    await expect(pushResources(mockContext, 'function', 'F')).rejects.toThrow('stop after prompt');
    expect(mockContext.amplify.getResourceStatus).toHaveBeenCalledWith('function', 'F', undefined, undefined);
    expect(printAdminRoleNamesWarning).toHaveBeenCalledWith(mockContext, []);
    (mockContext.amplify.getResourceStatus as jest.Mock).mockResolvedValue({ resourcesToBeCreated: [], resourcesToBeUpdated: [] });
  });
});
