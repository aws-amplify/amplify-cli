import { createNewProjectDir, deleteProject, deleteProjectDir, initIosProjectWithProfile } from '@aws-amplify/amplify-e2e-core';
import { iosValidate, runPinpointConfigTest } from './notifications-pinpoint-config-util';

const envName = 'integtest';
const projectSettings = {
  envName,
  disableAmplifyAppCreation: false,
};
const frontendConfig = {
  frontend: 'ios',
};

describe('ios notifications pinpoint configuration', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await createNewProjectDir('notifications-pinpoint');
    await initIosProjectWithProfile(projectRoot, projectSettings);
  });

  afterEach(async () => {
    await deleteProject(projectRoot);
    deleteProjectDir(projectRoot);
  });

  // Skipped: AWS ended support for Amazon Pinpoint on October 30, 2026. Enabling the SMS channel (UpdateSmsChannel) now returns
  // ForbiddenException, so `amplify add notifications` cannot complete.
  it.skip('should add pinpoint to iOS configuration', async () => {
    await runPinpointConfigTest(projectRoot, envName, frontendConfig, iosValidate);
  });
});
