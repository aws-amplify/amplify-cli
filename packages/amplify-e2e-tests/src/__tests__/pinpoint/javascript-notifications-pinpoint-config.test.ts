import { createNewProjectDir, deleteProject, deleteProjectDir, initJSProjectWithProfile } from '@aws-amplify/amplify-e2e-core';

import { javascriptValidate, runPinpointConfigTest } from './notifications-pinpoint-config-util';

const envName = 'integtest';
const projectSettings = {
  envName,
  disableAmplifyAppCreation: false,
};
const frontendConfig = {
  frontend: 'javascript',
};

describe('javascript notifications pinpoint configuration', () => {
  let projectRoot: string;

  beforeEach(async () => {
    projectRoot = await createNewProjectDir('notifications-pinpoint');
    await initJSProjectWithProfile(projectRoot, projectSettings);
  });

  afterEach(async () => {
    await deleteProject(projectRoot);
    deleteProjectDir(projectRoot);
  });

  // Skipped: AWS ended support for Amazon Pinpoint on October 30, 2026. Enabling the SMS channel (UpdateSmsChannel) now returns
  // ForbiddenException, so `amplify add notifications` cannot complete.
  it.skip('should add pinpoint to JS configuration', async () => {
    await runPinpointConfigTest(projectRoot, envName, frontendConfig, javascriptValidate);
  });
});
