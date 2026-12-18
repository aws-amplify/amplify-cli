import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { StorageServer } from '../server/S3server';

describe('StorageServer path handling', () => {
  let baseDir: string;
  let rootDir: string;
  let server: StorageServer;

  const request = (method: string, urlPath: string, body?: string): Promise<Response> =>
    fetch(`${server.url}${urlPath}`, { method, body, headers: body === undefined ? undefined : { 'Content-Type': 'text/plain' } });

  beforeEach(async () => {
    baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'storage-simulator-'));
    rootDir = path.join(baseDir, 'root');
    fs.mkdirSync(rootDir);
    server = new StorageServer({ port: 0, route: '/test-bucket', localDirS3: rootDir });
    await server.start();
  });

  afterEach(() => {
    server.stop();
    fs.removeSync(baseDir);
  });

  it('stores, reads and deletes an object inside the storage root', async () => {
    expect((await request('PUT', '/test-bucket/folder/object.txt', 'hello')).status).toBe(200);
    expect(fs.readFileSync(path.join(rootDir, 'folder', 'object.txt'), 'utf8')).toBe('hello');

    const getResponse = await request('GET', '/test-bucket/folder/object.txt');
    expect(getResponse.status).toBe(200);
    expect(await getResponse.text()).toBe('hello');

    expect((await request('DELETE', '/test-bucket/folder/object.txt')).status).toBe(200);
    expect(fs.existsSync(path.join(rootDir, 'folder', 'object.txt'))).toBe(false);
  });

  it('stores a key that begins with two dots inside the storage root', async () => {
    expect((await request('PUT', '/test-bucket/..name/object.txt', 'hello')).status).toBe(200);
    expect(fs.readdirSync(rootDir)).toHaveLength(1);
    expect(fs.readFileSync(path.join(rootDir, fs.readdirSync(rootDir)[0], 'object.txt'), 'utf8')).toBe('hello');
  });

  describe('response locations', () => {
    it('includes the upload id in the location of a completed multipart upload', async () => {
      const initiate = await request('POST', '/test-bucket/big.bin?uploads');
      const uploadId = /<UploadId>([^<]+)<\/UploadId>/.exec(await initiate.text())?.[1];
      expect(uploadId).toBeDefined();

      expect((await request('PUT', `/test-bucket/big.bin?partNumber=1&uploadId=${uploadId}`, 'part')).status).toBe(200);
      const complete = await request('POST', `/test-bucket/big.bin?uploadId=${uploadId}`);

      expect(complete.status).toBe(200);
      expect(await complete.text()).toContain(`<Location>/test-bucket/big.bin?uploadId=${uploadId}</Location>`);
      expect(fs.readFileSync(path.join(rootDir, 'big.bin'), 'utf8')).toBe('part');
    });

    it('returns the object path as the location of a plain POST', async () => {
      const response = await request('POST', '/test-bucket/folder/object.txt', 'hello');

      expect(response.status).toBe(200);
      expect(await response.text()).toContain('<Location>/test-bucket/folder/object.txt</Location>');
    });
  });

  describe('requests that resolve outside the storage root', () => {
    const outsidePrefix = '?prefix=../..';

    it('rejects a PUT with a 403 and writes nothing', async () => {
      const response = await request('PUT', `/test-bucket/ESCAPE/pwned.txt/${outsidePrefix}`, 'data');

      expect(response.status).toBe(403);
      expect(fs.existsSync(path.join(baseDir, 'ESCAPE'))).toBe(false);
      expect(fs.existsSync(path.join(rootDir, 'pwned.txt'))).toBe(false);
      expect(fs.readdirSync(rootDir)).toHaveLength(0);
    });

    it('rejects a POST with a 403 and writes nothing', async () => {
      const response = await request('POST', `/test-bucket/ESCAPE/pwned.txt/${outsidePrefix}`, 'data');

      expect(response.status).toBe(403);
      expect(fs.existsSync(path.join(baseDir, 'ESCAPE'))).toBe(false);
      expect(fs.readdirSync(rootDir)).toHaveLength(0);
    });

    it('rejects a GET with a 403 and does not return the outside file', async () => {
      fs.writeFileSync(path.join(baseDir, 'secret.txt'), 'secret');

      const response = await request('GET', `/test-bucket/secret.txt/${outsidePrefix}`);

      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain('secret');
    });

    it('rejects a DELETE with a 403 and leaves the outside file in place', async () => {
      fs.writeFileSync(path.join(baseDir, 'keep.txt'), 'keep');

      const response = await request('DELETE', `/test-bucket/keep.txt/${outsidePrefix}`);

      expect(response.status).toBe(403);
      expect(fs.readFileSync(path.join(baseDir, 'keep.txt'), 'utf8')).toBe('keep');
    });

    it('rejects a list request with a 403', async () => {
      const response = await request('GET', `/test-bucket/${outsidePrefix}`);

      expect(response.status).toBe(403);
    });

    it('does not reveal the storage location in the error response', async () => {
      const response = await request('PUT', `/test-bucket/ESCAPE/pwned.txt/${outsidePrefix}`, 'data');

      expect(await response.text()).not.toContain(baseDir);
    });
  });
});
