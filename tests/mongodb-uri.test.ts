import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeMongoUri } from '../lib/mongodb';

describe('normalizeMongoUri', () => {
  it('returns undefined for missing or blank values', () => {
    assert.equal(normalizeMongoUri(undefined), undefined);
    assert.equal(normalizeMongoUri(null), undefined);
    assert.equal(normalizeMongoUri(''), undefined);
    assert.equal(normalizeMongoUri('   '), undefined);
  });

  it('strips wrapping quotes and whitespace that cause MongoParseError', () => {
    assert.equal(
      normalizeMongoUri('  "mongodb+srv://cluster.example.net/moviedirector"  '),
      'mongodb+srv://cluster.example.net/moviedirector'
    );
    assert.equal(
      normalizeMongoUri("'mongodb://127.0.0.1:27017/moviedirector'"),
      'mongodb://127.0.0.1:27017/moviedirector'
    );
    assert.equal(
      normalizeMongoUri('\n mongodb://127.0.0.1:27017/moviedirector \n'),
      'mongodb://127.0.0.1:27017/moviedirector'
    );
  });

  it('leaves a clean URI unchanged', () => {
    const uri = 'mongodb+srv://user:pass@cluster.example.net/moviedirector?retryWrites=true';
    assert.equal(normalizeMongoUri(uri), uri);
  });
});
