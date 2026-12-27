// Only these small, deterministic operations may be executed by a demo worker.
// No shell commands, filesystem access, package installation, or external calls.
export const capabilities = Object.freeze(['math', 'text']);

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new RequestError(400, 'Expected a JSON object');
  }
}

export function validateJob(kind, payload) {
  requireObject(payload);
  switch (kind) {
    case 'sum': {
      const { values } = payload;
      if (!Array.isArray(values) || values.length > 1000 ||
          !values.every(n => Number.isSafeInteger(n) && Math.abs(n) <= 1000000)) {
        throw new RequestError(400, 'sum requires up to 1000 bounded integers');
      }
      return { capability: 'math', payload: { values: [...values] } };
    }
    case 'word-count': {
      const { text } = payload;
      if (typeof text !== 'string' || text.length > 20000) {
        throw new RequestError(400, 'word-count requires text of at most 20000 characters');
      }
      return { capability: 'text', payload: { text } };
    }
    default:
      throw new RequestError(400, 'Unsupported job kind');
  }
}

export function executeJob(kind, payload) {
  const checked = validateJob(kind, payload).payload;
  switch (kind) {
    case 'sum': return { total: checked.values.reduce((sum, n) => sum + n, 0) };
    case 'word-count': return { words: (checked.text.match(/\S+/g) || []).length };
  }
}

export function validateResult(kind, result) {
  requireObject(result);
  const field = kind === 'sum' ? 'total' : 'words';
  const value = result[field];
  const max = kind === 'sum' ? 1000000000 : 20000;
  const min = kind === 'sum' ? -max : 0;
  if (Object.keys(result).length !== 1 || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new RequestError(400, 'Invalid result shape');
  }
  return { [field]: value };
}
