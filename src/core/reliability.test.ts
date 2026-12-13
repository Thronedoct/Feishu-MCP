import test from 'node:test';
import assert from 'node:assert/strict';
import axios, { AxiosError } from 'axios';
import '../services/feishuApiService.js';
import { AuthService } from '../services/feishuAuthService.js';
import { TokenCacheManager } from '../utils/auth/tokenCacheManager.js';
import { FeishuScopeValidator } from '../services/feishu/FeishuScopeValidator.js';
import { FeishuBitableService } from '../modules/bitable/FeishuBitableService.js';
import { FeishuFoldService } from '../modules/document/services/FeishuFoldService.js';
import { confirmRecords } from '../modules/bitable/records.js';
import { sendRequest } from './client/transport.js';
import { Logger } from '../utils/logger.js';
Logger.setEnabled(false);
test('refresh outage preserves usable grants but never sends expired credentials', async (t) => {
  let valid = true,
    removed = 0;
  t.mock.method(TokenCacheManager, 'getInstance', () => ({
    checkUserTokenStatus: () => ({
      isValid: valid,
      isExpired: !valid,
      shouldRefresh: valid,
      canRefresh: true,
    }),
    getUserToken: () => 'cached',
    removeUserToken: () => removed++,
  }));
  const auth = new AuthService();
  t.mock.method(auth, 'refreshUserToken', async () => {
    throw new Error('offline');
  });
  assert.equal(await auth.getUserAccessToken('test'), 'cached');
  valid = false;
  await assert.rejects(auth.getUserAccessToken('test'), /offline/);
  assert.equal(removed, 0);
});
test('definitively revoked refresh token requires authorization', async (t) => {
  let removed = 0;
  t.mock.method(TokenCacheManager, 'getInstance', () => ({
    checkUserTokenStatus: () => ({ isExpired: true, canRefresh: true }),
    getUserTokenInfo: () => ({
      refresh_token: 'fixture',
      client_id: 'id',
      client_secret: 'secret',
    }),
    removeUserToken: () => removed++,
  }));
  t.mock.method(axios, 'post', async () => ({ data: { code: 20064 } }));
  await assert.rejects(new AuthService().getUserAccessToken('fixture'), {
    name: 'AuthRequiredError',
  });
  assert.equal(removed, 1);
});
test('missing optional scopes never clear the user grant or block other tools', async (t) => {
  const events: string[] = [];
  t.mock.method(TokenCacheManager, 'getInstance', () => ({
    shouldValidateScope: () => true,
    saveScopeVersionInfo: () => events.push('checked'),
    removeUserToken: () => events.push('removed'),
  }));
  const scope = new FeishuScopeValidator();
  Object.assign(scope, {
    getTempTenantTokenForScope: async () => 'mock',
    getApplicationScopes: async () => [],
  });
  await scope.validateScopeWithVersion('app', 'unused', 'user', 'fixture');
  assert.deepEqual(events, ['checked']);
});
test('timeout and bounded read retry never replay writes', async () => {
  for (const [method, expected] of [
    ['GET', 2],
    ['POST', 1],
  ] as const) {
    let count = 0;
    const req = sendRequest({
      method,
      url: '/test',
      adapter: async (config) => {
        assert.ok(config.timeout && config.signal);
        if (++count === 1) throw new AxiosError('reset', 'ECONNRESET');
        return {
          status: 200,
          statusText: 'OK',
          data: { code: 0 },
          headers: {},
          config,
        };
      },
    });
    if (method === 'GET') await req;
    else await assert.rejects(req, /reset/);
    assert.equal(count, expected);
  }
});
test('Wiki listing stops on a cyclic cursor and deduplicates nodes', async () => {
  const wiki = new FeishuFoldService({} as AuthService);
  let count = 0;
  Object.assign(wiki, {
    get: async () => ({
      items: [{ node_token: 'one' }],
      has_more: count < 4,
      page_token: ['a', 'b', 'a', 'c'][count++],
    }),
  });
  await assert.rejects(wiki.getAllWikiSpaceNodes('space'), { err: /repeated/ });
  assert.equal(count, 3);
  Object.assign(wiki, {
    get: async () => ({
      items: [{ node_token: 'one' }, { node_token: 'one' }],
      has_more: false,
    }),
  });
  assert.equal((await wiki.getAllWikiSpaceNodes('space')).length, 1);
});
test('upsert fails closed on incomplete scan and missing write acknowledgement', async () => {
  const base = new FeishuBitableService({} as AuthService);
  let total = 2;
  Object.assign(base, {
    searchRecords: async () => ({
      total,
      items: [{ record_id: 'a', fields: { id: 1 } }],
      has_more: false,
    }),
    checkFields: async () => {},
    createRecords: async () => ({ records: [] }),
  });
  const run = (apply = false, token?: string) =>
    base.upsertRecords('base', 'table', 'id', [{ id: 2 }], apply, token);
  await assert.rejects(run(), /Incomplete/);
  total = 1;
  const { previewToken } = (await run()) as { previewToken: string };
  await assert.rejects(run(true, previewToken), /outcome unknown/);
  assert.throws(
    () => confirmRecords({ records: [{ record_id: 'a' }] }, ['b']),
    /unknown/,
  );
  assert.throws(
    () =>
      confirmRecords(
        { records: [{ record_id: 'a', deleted: false }] },
        ['a'],
        true,
      ),
    /unknown/,
  );
  assert.equal(
    confirmRecords(
      { records: [{ record_id: 'a', deleted: true }] },
      ['a'],
      true,
    ),
    1,
  );
});
