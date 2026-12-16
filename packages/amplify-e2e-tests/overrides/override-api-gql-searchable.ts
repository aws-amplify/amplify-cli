import { AmplifyApiGraphQlResourceStackTemplate } from '@aws-amplify/cli-extensibility-helper';

export function override(resources: AmplifyApiGraphQlResourceStackTemplate): void {
  if (resources.opensearch?.OpenSearchDomain) {
    resources.opensearch.OpenSearchDomain.domainEndpointOptions = {
      enforceHttps: true,
      tlsSecurityPolicy: 'Policy-Min-TLS-1-2-2019-07',
    };
    // Encrypt test search domains. t2.small.elasticsearch (the default) does not support encryption at rest.
    resources.opensearch.OpenSearchDomain.nodeToNodeEncryptionOptions = { enabled: true };
    resources.opensearch.OpenSearchDomain.encryptionAtRestOptions = { enabled: true };
    resources.opensearch.OpenSearchDomain.addPropertyOverride('ElasticsearchClusterConfig.InstanceType', 'm5.large.elasticsearch');
  }
}
