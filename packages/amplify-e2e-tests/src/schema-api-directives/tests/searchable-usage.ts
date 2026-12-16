import * as path from 'path';
import * as fs from 'fs-extra';
import {
  addApi,
  amplifyOverrideApi,
  amplifyPush,
  configureAmplify,
  getApiKey,
  getConfiguredAppsyncClientAPIKeyAuth,
} from '@aws-amplify/amplify-e2e-core';

import { testMutations, testQueries, updateSchemaInTestProject } from '../common';

export async function runTest(projectDir: string, testModule: any) {
  // v2 so the search domain can be encrypted through an override; the v1 transformer has no encryption settings.
  await addApi(projectDir, { transformerVersion: 2 });
  updateSchemaInTestProject(projectDir, testModule.schema);
  const apiName = fs.readdirSync(path.join(projectDir, 'amplify', 'backend', 'api'))[0];
  await amplifyOverrideApi(projectDir);
  fs.copyFileSync(
    path.join(__dirname, '..', '..', '..', 'overrides', 'override-api-gql-searchable.ts'),
    path.join(projectDir, 'amplify', 'backend', 'api', apiName, 'override.ts'),
  );
  await amplifyPush(projectDir);
  await new Promise<void>((res) => setTimeout(() => res(), 60000));

  const awsconfig = configureAmplify(projectDir);
  const apiKey = getApiKey(projectDir);
  const appSyncClient = getConfiguredAppsyncClientAPIKeyAuth(awsconfig.aws_appsync_graphqlEndpoint, awsconfig.aws_appsync_region, apiKey);

  await testMutations(testModule, appSyncClient);
  await new Promise<void>((res) => setTimeout(() => res(), 60000));
  await testQueries(testModule, appSyncClient);
}

//schema
export const schema = `
type Post @model @searchable @auth(rules: [{ allow: public }]) {
  id: ID!
  title: String!
  createdAt: String!
  updatedAt: String!
  upvotes: Int
}`;

//mutations
export const mutation = `
mutation CreatePost {
  createPost(input: { title: "Stream me to Elasticsearch!" }) {
    id
    title
    createdAt
    updatedAt
    upvotes
  }
}`;

export const expected_result_mutation = {
  data: {
    createPost: {
      id: '<check-defined>',
      title: 'Stream me to Elasticsearch!',
      createdAt: '<check-defined>',
      updatedAt: '<check-defined>',
      upvotes: null,
    },
  },
};

//queries
//#error: add "s" for searchPosts
export const query1 = `
#error: add "s" for searchPosts
query SearchPosts {
  searchPosts(filter: { title: { match: "Stream" }}) {
    items {
      id
      title
    }
  }
}`;
export const expected_result_query1 = {
  data: {
    searchPosts: {
      items: [
        {
          id: '<check-defined>',
          title: 'Stream me to Elasticsearch!',
        },
      ],
    },
  },
};

export const query2 = `
#error: add "s" for searchPosts
query SearchPosts {
  searchPosts(filter: { title: { wildcard: "S*Elasticsearch!" }}) {
    items {
      id
      title
    }
  }
}`;
//#error: wildcard is not working properly, the query does not contain the expected items
export const expected_result_query2 = {
  data: {
    searchPosts: {
      items: [],
    },
  },
};
