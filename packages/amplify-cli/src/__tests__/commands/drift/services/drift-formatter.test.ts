import { ChangeAction } from '@aws-sdk/client-cloudformation';
import type { StackResourceDrift } from '@aws-sdk/client-cloudformation';
import type { StackDriftNode, CloudFormationDriftResults } from '../../../../commands/drift/detect-stack-drift';
import type { TemplateDriftResults } from '../../../../commands/drift/detect-template-drift';
import type { LocalDriftResults } from '../../../../commands/drift/detect-local-drift';
import { createUnifiedCategoryView } from '../../../../commands/drift/services/drift-formatter';

// Mock chalk to pass through strings without ANSI codes
jest.mock('chalk', () => {
  const passthrough = (s: string) => s;
  const chalkMock: any = passthrough;
  chalkMock.bold = passthrough;
  chalkMock.cyan = Object.assign(passthrough, { bold: passthrough });
  chalkMock.blue = passthrough;
  chalkMock.yellow = passthrough;
  chalkMock.red = passthrough;
  chalkMock.green = passthrough;
  chalkMock.gray = passthrough;
  return { __esModule: true, default: chalkMock };
});

function makeDrift(overrides: Partial<StackResourceDrift> = {}): StackResourceDrift {
  return {
    StackId: 'arn:aws:cloudformation:us-east-1:123456789012:stack/amplify-test-dev/guid',
    LogicalResourceId: 'TestResource',
    ResourceType: 'AWS::Lambda::Function',
    PhysicalResourceId: 'arn:aws:lambda:us-east-1:123456789012:function:test-fn',
    StackResourceDriftStatus: 'MODIFIED',
    PropertyDifferences: [],
    ...overrides,
  } as StackResourceDrift;
}

function makeNode(overrides: Partial<StackDriftNode> = {}): StackDriftNode {
  return {
    logicalId: 'testStack',
    category: 'Other',
    drifts: [],
    driftDetectionId: '',
    children: [],
    ...overrides,
  };
}

function makePhase1(overrides: Partial<CloudFormationDriftResults> = {}): CloudFormationDriftResults {
  const defaultRoot = makeNode({ logicalId: 'amplify-test-dev-12345', category: 'Core Infrastructure' });
  return {
    root: defaultRoot,
    skippedStacks: [],
    incomplete: false,
    ...overrides,
  };
}

const emptyPhase2: TemplateDriftResults = { changes: [], skipped: false };

const emptyPhase3: LocalDriftResults = { skipped: false };

describe('createUnifiedCategoryView', () => {
  it('returns undefined when no drift detected', () => {
    const phase1 = makePhase1();
    expect(createUnifiedCategoryView(phase1, emptyPhase2, emptyPhase3)).toBeUndefined();
  });

  it('shows CloudFormation drift grouped by category with ARN and property diffs', () => {
    const phase1 = makePhase1({
      root: makeNode({
        logicalId: 'amplify-test-dev-12345',
        category: 'Core Infrastructure',
        children: [
          makeNode({
            logicalId: 'storageTable',
            category: 'Storage',
            driftDetectionId: 'drift-id-storage',
            drifts: [
              makeDrift({
                StackResourceDriftStatus: 'MODIFIED',
                ResourceType: 'AWS::DynamoDB::Table',
                LogicalResourceId: 'MyTable',
                PhysicalResourceId: 'arn:aws:dynamodb:us-east-1:123456789012:table/MyTable',
                PropertyDifferences: [
                  {
                    PropertyPath: '/Tags/0/Value',
                    ExpectedValue: 'old-value',
                    ActualValue: 'new-value',
                    DifferenceType: 'NOT_EQUAL',
                  },
                ],
              }),
            ],
          }),
        ],
      }),
    });

    const output = createUnifiedCategoryView(phase1, emptyPhase2, emptyPhase3);
    expect(output).toMatchInlineSnapshot(`
      "
      STORAGE MyTable
        CloudFormation Drift: Deployed resources do not match templates
        Drift Id: https://us-east-1.console.aws.amazon.com/cloudformation/home?region=us-east-1#/stacks/drifts?stackId=arn%3Aaws%3Acloudformation%3Aus-east-1%3A123456789012%3Astack%2Famplify-test-dev%2Fguid

        arn:aws:dynamodb:us-east-1:123456789012:table/MyTable
        ~ AWS::DynamoDB::Table
          Property: /Tags/0/Value
            Deployed:  "new-value"
            Expected:  "old-value"

      "
    `);
  });

  it('shows root stack CF drift under Core Infrastructure category', () => {
    const phase1 = makePhase1({
      root: makeNode({
        logicalId: 'amplify-test-dev-12345',
        category: 'Core Infrastructure',
        driftDetectionId: 'root-drift-id',
        drifts: [
          makeDrift({
            StackResourceDriftStatus: 'MODIFIED',
            ResourceType: 'AWS::IAM::Role',
            LogicalResourceId: 'DeploymentRole',
          }),
        ],
      }),
    });

    const output = createUnifiedCategoryView(phase1, emptyPhase2, emptyPhase3);
    expect(output).toMatchInlineSnapshot(`
      "
      CORE INFRASTRUCTURE DeploymentRole
        CloudFormation Drift: Deployed resources do not match templates
        Drift Id: https://us-east-1.console.aws.amazon.com/cloudformation/home?region=us-east-1#/stacks/drifts?stackId=arn%3Aaws%3Acloudformation%3Aus-east-1%3A123456789012%3Astack%2Famplify-test-dev%2Fguid

        arn:aws:lambda:us-east-1:123456789012:function:test-fn
        ~ AWS::IAM::Role

      "
    `);
  });

  it('shows template drift with per-resource changeset IDs via fallback', () => {
    const phase1 = makePhase1();
    const nestedChangeSetId = 'arn:aws:cloudformation:us-east-1:123:changeSet/nested-api-cs/def';
    const phase2: TemplateDriftResults = {
      changes: [
        {
          LogicalResourceId: 'apiMyGraphQL',
          ResourceType: 'AWS::CloudFormation::Stack',
          Action: ChangeAction.Modify,
          ChangeSetId: nestedChangeSetId,
          PhysicalResourceId: 'arn:aws:cloudformation:us-east-1:123:stack/nested-api-stack/abc',
          nestedChanges: [
            {
              LogicalResourceId: 'Schema',
              ResourceType: 'AWS::AppSync::GraphQLSchema',
              Action: ChangeAction.Modify,
            },
            {
              LogicalResourceId: 'NewResolver',
              ResourceType: 'AWS::AppSync::Resolver',
              Action: ChangeAction.Add,
            },
          ],
        },
      ],
      skipped: false,
      changeSetId: 'arn:aws:cloudformation:us-east-1:123:changeSet/drift-detect-123/abc',
    };

    const output = createUnifiedCategoryView(phase1, phase2, emptyPhase3);
    expect(output).toMatchInlineSnapshot(`
      "
      API Schema
        Template Drift: S3 and deployed templates differ
        Changeset Id: https://us-east-1.console.aws.amazon.com/cloudformation/home?region=us-east-1#/stacks/changesets/changes?stackId=arn%3Aaws%3Acloudformation%3Aus-east-1%3A123%3Astack%2Fnested-api-stack%2Fabc&changeSetId=arn%3Aaws%3Acloudformation%3Aus-east-1%3A123%3AchangeSet%2Fnested-api-cs%2Fdef
        ~ AWS::AppSync::GraphQLSchema

      API NewResolver
        Template Drift: S3 and deployed templates differ
        Changeset Id: https://us-east-1.console.aws.amazon.com/cloudformation/home?region=us-east-1#/stacks/changesets/changes?stackId=arn%3Aaws%3Acloudformation%3Aus-east-1%3A123%3Astack%2Fnested-api-stack%2Fabc&changeSetId=arn%3Aaws%3Acloudformation%3Aus-east-1%3A123%3AchangeSet%2Fnested-api-cs%2Fdef
        + AWS::AppSync::Resolver

      "
    `);
  });

  it('shows template drift for direct resource changes (non-nested)', () => {
    const phase1 = makePhase1();
    const phase2: TemplateDriftResults = {
      changes: [{ LogicalResourceId: 'storageS3Bucket', ResourceType: 'AWS::S3::Bucket', Action: ChangeAction.Remove }],
      skipped: false,
    };

    const output = createUnifiedCategoryView(phase1, phase2, emptyPhase3);
    expect(output).toMatchInlineSnapshot(`
      "
      STORAGE storageS3Bucket
        Template Drift: S3 and deployed templates differ
        - AWS::S3::Bucket

      "
    `);
  });

  it('shows local drift with correct message', () => {
    const phase1 = makePhase1();
    const phase3: LocalDriftResults = {
      resourcesToBeUpdated: [{ category: 'auth', resourceName: 'userPoolGroups', service: 'Cognito' }],
      skipped: false,
    };

    const output = createUnifiedCategoryView(phase1, emptyPhase2, phase3);
    expect(output).toMatchInlineSnapshot(`
      "
      AUTH
        Local Drift: Undeployed changes in this category

      "
    `);
  });

  it('groups multiple drift types under the same category', () => {
    const phase1 = makePhase1({
      root: makeNode({
        logicalId: 'amplify-test-dev-12345',
        category: 'Core Infrastructure',
        driftDetectionId: 'root-id',
        children: [
          makeNode({
            logicalId: 'storageTable',
            category: 'Storage',
            driftDetectionId: 'storage-drift-id',
            drifts: [
              makeDrift({ StackResourceDriftStatus: 'MODIFIED', ResourceType: 'AWS::DynamoDB::Table', LogicalResourceId: 'Table1' }),
            ],
          }),
        ],
      }),
    });
    const phase3: LocalDriftResults = {
      resourcesToBeUpdated: [{ category: 'storage', resourceName: 'myBucket', service: 'S3' }],
      skipped: false,
    };

    const output = createUnifiedCategoryView(phase1, emptyPhase2, phase3);
    expect(output).toMatchInlineSnapshot(`
      "
      STORAGE Table1
        CloudFormation Drift: Deployed resources do not match templates
        Drift Id: https://us-east-1.console.aws.amazon.com/cloudformation/home?region=us-east-1#/stacks/drifts?stackId=arn%3Aaws%3Acloudformation%3Aus-east-1%3A123456789012%3Astack%2Famplify-test-dev%2Fguid

        arn:aws:lambda:us-east-1:123456789012:function:test-fn
        ~ AWS::DynamoDB::Table

      STORAGE
        Local Drift: Undeployed changes in this category

      "
    `);
  });

  it('does not show changeset ID when none provided', () => {
    const phase1 = makePhase1();
    const phase2: TemplateDriftResults = {
      changes: [{ LogicalResourceId: 'apiEndpoint', ResourceType: 'AWS::ApiGateway::RestApi', Action: ChangeAction.Modify }],
      skipped: false,
    };

    const output = createUnifiedCategoryView(phase1, phase2, emptyPhase3);
    expect(output).toMatchInlineSnapshot(`
      "
      API apiEndpoint
        Template Drift: S3 and deployed templates differ
        ~ AWS::ApiGateway::RestApi

      "
    `);
  });

  it('shows DELETED CF drift with minus symbol', () => {
    const phase1 = makePhase1({
      root: makeNode({
        logicalId: 'amplify-test-dev-12345',
        category: 'Core Infrastructure',
        children: [
          makeNode({
            logicalId: 'funcStack',
            category: 'Function',
            driftDetectionId: 'func-drift-id',
            drifts: [
              makeDrift({
                StackResourceDriftStatus: 'DELETED',
                ResourceType: 'AWS::Lambda::Function',
                LogicalResourceId: 'MyFunction',
              }),
            ],
          }),
        ],
      }),
    });

    const output = createUnifiedCategoryView(phase1, emptyPhase2, emptyPhase3);
    expect(output).toMatchInlineSnapshot(`
      "
      FUNCTION MyFunction
        CloudFormation Drift: Deployed resources do not match templates
        Drift Id: https://us-east-1.console.aws.amazon.com/cloudformation/home?region=us-east-1#/stacks/drifts?stackId=arn%3Aaws%3Acloudformation%3Aus-east-1%3A123456789012%3Astack%2Famplify-test-dev%2Fguid

        arn:aws:lambda:us-east-1:123456789012:function:test-fn
        - AWS::Lambda::Function

      "
    `);
  });

  it('renders separate blocks for multiple CF drifts in same category', () => {
    const phase1 = makePhase1({
      root: makeNode({
        logicalId: 'amplify-test-dev-12345',
        category: 'Core Infrastructure',
        children: [
          makeNode({
            logicalId: 'storageStack',
            category: 'Storage',
            driftDetectionId: 'storage-drift-id',
            drifts: [
              makeDrift({
                StackResourceDriftStatus: 'MODIFIED',
                ResourceType: 'AWS::DynamoDB::Table',
                LogicalResourceId: 'Table1',
              }),
              makeDrift({
                StackResourceDriftStatus: 'MODIFIED',
                ResourceType: 'AWS::S3::Bucket',
                LogicalResourceId: 'Bucket1',
                PhysicalResourceId: 'arn:aws:s3:::my-bucket',
              }),
            ],
          }),
        ],
      }),
    });

    const output = createUnifiedCategoryView(phase1, emptyPhase2, emptyPhase3);
    expect(output).toMatchInlineSnapshot(`
      "
      STORAGE Table1
        CloudFormation Drift: Deployed resources do not match templates
        Drift Id: https://us-east-1.console.aws.amazon.com/cloudformation/home?region=us-east-1#/stacks/drifts?stackId=arn%3Aaws%3Acloudformation%3Aus-east-1%3A123456789012%3Astack%2Famplify-test-dev%2Fguid

        arn:aws:lambda:us-east-1:123456789012:function:test-fn
        ~ AWS::DynamoDB::Table

      STORAGE Bucket1
        CloudFormation Drift: Deployed resources do not match templates
        Drift Id: https://us-east-1.console.aws.amazon.com/cloudformation/home?region=us-east-1#/stacks/drifts?stackId=arn%3Aaws%3Acloudformation%3Aus-east-1%3A123456789012%3Astack%2Famplify-test-dev%2Fguid

        arn:aws:s3:::my-bucket
        ~ AWS::S3::Bucket

      "
    `);
  });

  it('flattens deeply nested template changes (3+ levels) to leaf resources', () => {
    const phase1 = makePhase1();
    const outerChangeSetId = 'arn:aws:cloudformation:us-east-1:123:changeSet/outer-cs/abc';
    const deepChangeSetId = 'arn:aws:cloudformation:us-east-1:123:changeSet/deep-cs/ghi';
    const phase2: TemplateDriftResults = {
      changes: [
        {
          LogicalResourceId: 'apiMyGraphQL',
          ResourceType: 'AWS::CloudFormation::Stack',
          Action: ChangeAction.Modify,
          ChangeSetId: outerChangeSetId,
          PhysicalResourceId: 'arn:aws:cloudformation:us-east-1:123:stack/outer-stack/abc',
          nestedChanges: [
            {
              LogicalResourceId: 'apiMyGraphQLGraphQLAPI',
              ResourceType: 'AWS::CloudFormation::Stack',
              Action: ChangeAction.Modify,
              ChangeSetId: deepChangeSetId,
              PhysicalResourceId: 'arn:aws:cloudformation:us-east-1:123:stack/deep-stack/ghi',
              nestedChanges: [
                {
                  LogicalResourceId: 'Schema',
                  ResourceType: 'AWS::AppSync::GraphQLSchema',
                  Action: ChangeAction.Modify,
                },
              ],
            },
          ],
        },
      ],
      skipped: false,
    };

    const output = createUnifiedCategoryView(phase1, phase2, emptyPhase3);
    expect(output).toMatchInlineSnapshot(`
      "
      API Schema
        Template Drift: S3 and deployed templates differ
        Changeset Id: https://us-east-1.console.aws.amazon.com/cloudformation/home?region=us-east-1#/stacks/changesets/changes?stackId=arn%3Aaws%3Acloudformation%3Aus-east-1%3A123%3Astack%2Fdeep-stack%2Fghi&changeSetId=arn%3Aaws%3Acloudformation%3Aus-east-1%3A123%3AchangeSet%2Fdeep-cs%2Fghi
        ~ AWS::AppSync::GraphQLSchema

      "
    `);
  });

  it('inherits the nearest category through nested stacks without a category prefix', () => {
    const phase2: TemplateDriftResults = {
      skipped: false,
      changes: [
        {
          LogicalResourceId: 'storageauthbackup',
          ResourceType: 'AWS::CloudFormation::Stack',
          nestedChanges: [
            {
              LogicalResourceId: 'NestedAuthStack',
              ResourceType: 'AWS::CloudFormation::Stack',
              nestedChanges: [
                { LogicalResourceId: 'Bucket', ResourceType: 'AWS::S3::Bucket', Action: ChangeAction.Modify },
                { ResourceType: 'AWS::S3::BucketPolicy', Action: ChangeAction.Add },
              ],
            },
          ],
        },
      ],
    };

    expect(createUnifiedCategoryView(makePhase1(), phase2, emptyPhase3)).toMatchInlineSnapshot(`
      "
      STORAGE Bucket
        Template Drift: S3 and deployed templates differ
        ~ AWS::S3::Bucket

      STORAGE Unknown
        Template Drift: S3 and deployed templates differ
        + AWS::S3::BucketPolicy

      "
    `);
  });

  it('does not show drift ID when none provided', () => {
    const phase1 = makePhase1({
      root: makeNode({
        logicalId: 'amplify-test-dev-12345',
        category: 'Core Infrastructure',
        driftDetectionId: '',
        children: [
          makeNode({
            logicalId: 'authPool',
            category: 'Auth',
            driftDetectionId: '',
            drifts: [makeDrift({ StackResourceDriftStatus: 'MODIFIED', LogicalResourceId: 'Pool' })],
          }),
        ],
      }),
    });

    const output = createUnifiedCategoryView(phase1, emptyPhase2, emptyPhase3);
    expect(output).toMatchInlineSnapshot(`
      "
      AUTH Pool
        CloudFormation Drift: Deployed resources do not match templates

        arn:aws:lambda:us-east-1:123456789012:function:test-fn
        ~ AWS::Lambda::Function

      "
    `);
  });
});
