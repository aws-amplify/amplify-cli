import * as path from 'path';
import { assertPathWithinRoot, isStorageAccessDeniedError, parseUrl, StorageAccessDeniedError } from '../server/utils';

const route = '/test-bucket';

const buildRequest = (url: string, query: Record<string, string> = {}, method = 'PUT') => ({
  url,
  method,
  query,
  params: {} as Record<string, string>,
});

describe('parseUrl', () => {
  it('stores the object key relative to the bucket route', () => {
    const request = buildRequest('/test-bucket/folder/object.txt');

    parseUrl(request, route);

    expect(request.params.path).toBe('folder/object.txt');
  });

  it('keeps a key that begins with two dots under its own directory', () => {
    const request = buildRequest('/test-bucket/..name/object.txt');

    parseUrl(request, route);

    expect(request.params.path).toBe('..name/object.txt');
  });

  it('does not treat the query string as part of the path', () => {
    const request = buildRequest('/test-bucket/folder/object.txt?versionId=../../x');

    parseUrl(request, route);

    expect(request.params.path).toBe('folder/object.txt');
  });

  it('keeps the query string on the normalized request url', () => {
    const request = buildRequest('/test-bucket//folder/object.txt?uploadId=abc&versionId=../../x');

    parseUrl(request, route);

    expect(request.url).toBe('/test-bucket/folder/object.txt?uploadId=abc&versionId=../../x');
  });

  it('decodes the path of the request url', () => {
    const request = buildRequest('/test-bucket/folder/my%20object.txt');

    parseUrl(request, route);

    expect(request.url).toBe('/test-bucket/folder/my object.txt');
    expect(request.params.path).toBe('folder/my object.txt');
  });

  it('applies a prefix that stays inside the bucket', () => {
    const request = buildRequest('/test-bucket/object.txt?prefix=folder', { prefix: 'folder' });

    parseUrl(request, route);

    expect(request.params.path).toBe(path.join('folder', 'object.txt'));
  });

  it.each([['../..'], ['..'], ['../../../etc']])('rejects the prefix %s that leaves the storage root', (prefix) => {
    const request = buildRequest(`/test-bucket/ESCAPE/object.txt/?prefix=${prefix}`, { prefix });

    expect(() => parseUrl(request, route)).toThrow(StorageAccessDeniedError);
  });

  it('rejects an encoded parent segment inside a prefix', () => {
    const request = buildRequest('/test-bucket/object.txt?prefix=..%2f..%2f', { prefix: '../../' });

    expect(() => parseUrl(request, route)).toThrow(StorageAccessDeniedError);
  });

  it('does not produce a path outside the root for encoded parent segments in the url', () => {
    const request = buildRequest('/test-bucket/..%2f..%2fetc/passwd');

    parseUrl(request, route);

    expect(request.params.path.split(path.sep)).not.toContain('..');
    expect(path.isAbsolute(request.params.path)).toBe(false);
  });
});

describe('assertPathWithinRoot', () => {
  const root = path.resolve('/tmp/storage-root');

  it('accepts the root and paths below it', () => {
    expect(() => assertPathWithinRoot(root, root)).not.toThrow();
    expect(() => assertPathWithinRoot(path.join(root, 'folder', 'object.txt'), root)).not.toThrow();
  });

  it('rejects a path that climbs out of the root', () => {
    expect(() => assertPathWithinRoot(path.join(root, '..', 'other.txt'), root)).toThrow(StorageAccessDeniedError);
  });

  it('rejects a sibling directory that shares the root name as a prefix', () => {
    expect(() => assertPathWithinRoot(`${root}-other/object.txt`, root)).toThrow(StorageAccessDeniedError);
  });

  it('does not include the resolved path in the error message', () => {
    expect.assertions(2);
    try {
      assertPathWithinRoot(path.join(root, '..', 'other.txt'), root);
    } catch (error) {
      expect(isStorageAccessDeniedError(error)).toBe(true);
      expect(error.message).not.toContain('storage-root');
    }
  });
});
