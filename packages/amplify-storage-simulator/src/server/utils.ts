import * as path from 'path';

export class StorageAccessDeniedError extends Error {
  constructor() {
    super('Access Denied');
    this.name = 'StorageAccessDeniedError';
  }
}

export const isStorageAccessDeniedError = (error: unknown): error is StorageAccessDeniedError => error instanceof StorageAccessDeniedError;

/**
 * Throws when the resolved file path is not inside the storage root directory.
 */
export function assertPathWithinRoot(resolvedPath: string, rootDir: string): void {
  const normalizedRoot = path.resolve(rootDir);
  const normalizedPath = path.resolve(resolvedPath);
  if (normalizedPath !== normalizedRoot && !normalizedPath.startsWith(normalizedRoot + path.sep)) {
    throw new StorageAccessDeniedError();
  }
}

// parse the request url to get the path and storing in the request.params.path  with the prefix if present

export function parseUrl(request, route: string) {
  // Normalize only the path part: path.normalize would otherwise treat '..' in query parameter values
  // (e.g. ?prefix=../../) as path segments. The query string is appended back unchanged.
  const queryStart = request.url.indexOf('?');
  const urlPath = queryStart === -1 ? request.url : request.url.slice(0, queryStart);
  const urlQuery = queryStart === -1 ? '' : request.url.slice(queryStart);
  request.url = path.normalize(decodeURIComponent(urlPath)) + urlQuery;
  const temp = request.url.split(route);
  request.params.path = '';

  if (request.query.prefix !== undefined) {
    request.params.path = request.query.prefix + '/';
  }

  if (temp[1] !== undefined) {
    request.params.path = path.normalize(path.join(request.params.path, temp[1].split('?')[0]));
  } else {
    // change for IOS as no bucket name is present in the original url
    request.params.path = path.normalize(path.join(request.params.path, temp[0].split('?')[0]));
  }

  // After normalization a '..' segment can only remain at the start, which means the path leaves the storage root.
  if (request.params.path.split(path.sep).includes('..')) {
    throw new StorageAccessDeniedError();
  }

  if (request.params.path[0] == '/' || request.params.path[0] == '.') {
    request.params.path = request.params.path.substring(1);
  }

  if (path.isAbsolute(request.params.path)) {
    throw new StorageAccessDeniedError();
  }

  // changing file path by removing invalid file path characters for windows
  if (process.platform === 'win32') {
    request.params.path = request.params.path.replace(/[<>:"|?*]/g, (match) => '%' + Buffer.from(match, 'utf8').toString('hex'));
  }

  if (request.method === 'GET') {
    if (request.query.prefix !== undefined || (temp[1] === '' && temp[0] === '') || (temp[1] === '/' && temp[0] === '')) {
      request.method = 'LIST';
    }
  }
}

// check for the delimiter in the file for list object request
export function checkFile(file: string, prefix: string, delimiter: string) {
  if (delimiter === '') {
    return true;
  } else {
    const temp = file.split(String(prefix))[1].split(String(delimiter));
    if (temp[1] === undefined) {
      return false;
    } else {
      return true;
    }
  }
}

// removing chunk siognature from request payload if present
export function stripChunkSignature(buf: Buffer) {
  const str = buf.toString();
  const regex = /^[A-Fa-f0-9]+;chunk-signature=[0-9a-f]{64}/gm;
  let m;
  const offset = [];
  const chunk_size = [];
  const arr = [];
  while ((m = regex.exec(str)) !== null) {
    // This is necessary to avoid infinite loops with zero-width matches
    if (m.index === regex.lastIndex) {
      regex.lastIndex++;
    }
    m.forEach((match) => {
      offset.push(Buffer.from(match).byteLength);
      const temp = match.split(';')[0];
      chunk_size.push(parseInt(temp, 16));
    });
  }
  let start = 0;
  //if no chunk signature is present
  if (offset.length === 0) {
    return buf;
  }
  for (let i = 0; i < offset.length - 1; i++) {
    start = start + offset[i] + 2;
    arr.push(buf.slice(start, start + chunk_size[i]));
    start = start + chunk_size[i] + 2;
  }
  return Buffer.concat(arr);
}
