import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

async function connect(email) {
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['--import', './fixtures/api.js', 'build/index.js'],
      env: email ? { NCBI_EMAIL: email } : {},
    }),
  );
  return client;
}
let client;
before(async () => {
  client = await connect('  contact@example.org  ');
});
after(() => client.close());

async function call(method, args = {}, session = client) {
  const result = await session.callTool({
    name: 'ncbi_data',
    arguments: { method, ...args },
  });
  const data = JSON.parse(result.content[0].text);
  if (result.isError) throw new Error(data.error);
  return data;
}
test('advertises one flat tool with seven methods', async () => {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, 'ncbi_data');
  assert.equal(tools[0].inputSchema.properties.method.enum.length, 7);
});
test('rejects missing, malformed, unknown and irrelevant inputs', async () => {
  for (const [method, args] of [
    ['other', {}],
    ['search_gene', {}],
    ['search_gene', { query: ' ' }],
    ...[0, -1, 101, 2.5, '10'].map((limit) => [
      'search_gene',
      { query: 'x', limit },
    ]),
    ['get_gene', { gene_id: 123 }],
    ['get_gene', { gene_id: '11,22' }],
    ['get_gene', { gene_id: '0' }],
    ['get_gene', { gene_id: '11', query: 'x' }],
    ['get_gene', { gene_id: '11', typo: 1 }],
    ['get_protein', { protein_id: 'A B' }],
    ['get_protein', { protein_id: '0' }],
    ['get_protein', { protein_id: '1TUP_A,4HHB_B' }],
    ['get_gene_links', { gene_id: '11', link_db: 'bad db' }],
    ['get_gene_links', { gene_id: '11', link_db: 'biosystems' }],
  ]) {
    await assert.rejects(call(method, args), Error, JSON.stringify(args));
  }
});
for (const db of ['gene', 'protein', 'nucleotide', 'omim']) {
  test(`${db} search keeps rank and total when summaries arrive reversed`, async () => {
    const page = await call(`search_${db}`, { query: ' test ', limit: 2 });
    assert.equal(page.query, 'test');
    assert.equal(page.total, 3);
    assert.deepEqual(
      page.results.map((row) => [row.db, row.uid]),
      [
        [db, '11'],
        [db, '22'],
      ],
    );
  });
}
test('returns genuine zero matches with NCBI warnings', async () => {
  const page = await call('search_gene', { query: 'empty' });
  assert.deepEqual(page.results, []);
  assert.equal(page.total, 0);
  assert.deepEqual(page.warnings.outputmessages, ['No items found.']);
});
test('rejects errors and incomplete responses even on HTTP 200', async () => {
  for (const query of [
    'broken',
    'error',
    'invalid',
    'count',
    'short',
    'duplicate',
    'missing',
  ]) {
    await assert.rejects(call('search_gene', { query }), /Invalid|NCBI/);
  }
  await assert.rejects(
    call('search_gene', { query: 'http' }),
    /^Error: NCBI API returned HTTP 429$/,
  );
  for (const gene_id of ['97', '98', '99'])
    await assert.rejects(call('get_gene', { gene_id }), /summary|NCBI/);
});
test('resolves protein UIDs and accessions, checking requested versions', async () => {
  for (const protein_id of ['119395736', 'NP_000199', 'NP_000199.2']) {
    assert.equal((await call('get_protein', { protein_id })).uid, '119395736');
  }
  await assert.rejects(
    call('get_protein', { protein_id: 'NP_000199.1' }),
    /accession/,
  );
});
test('accepts PDB chains and legacy protein names without confusing chain case', async () => {
  for (const [protein_id, uid] of [
    ['1TUP_A', '1310960'],
    ['1tup_A', '1310960'],
    ['4HHB_B', '231023'],
    ['TVHUM', '68897'],
    ['2XYZ_a', '51'],
  ]) {
    assert.equal((await call('get_protein', { protein_id })).uid, uid);
  }
  await assert.rejects(
    call('get_protein', { protein_id: '2XYZ_A' }),
    /accession/,
  );
});
test('defaults links to OMIM and handles empty, invalid and mismatched links', async () => {
  for (const [link_db, expected] of [
    [undefined, 'omim'],
    ['pubmed', 'pubmed'],
    ['nucleotide', 'nuccore'],
  ]) {
    const data = await call('get_gene_links', { gene_id: '11', link_db });
    assert.equal(data.linksets[0].linksetdbs[0].dbto, expected);
  }
  assert.deepEqual((await call('get_gene_links', { gene_id: '98' })).linksets, [
    { dbfrom: 'gene', ids: ['98'] },
  ]);
  for (const gene_id of ['97', '99'])
    await assert.rejects(
      call('get_gene_links', { gene_id }),
      /NCBI|Mismatched/,
    );
  await assert.rejects(
    call('get_gene_links', { gene_id: '11', link_db: 'bad' }),
    /NCBI/,
  );
});
test('paces concurrent calls without a configured email', async (t) => {
  const session = await connect();
  t.after(() => session.close());
  const rows = await Promise.all(
    ['11', '22', '44'].map((gene_id) => call('get_gene', { gene_id }, session)),
  );
  const starts = rows.map((row) => row.started).sort((a, b) => a - b);
  for (let i = 1; i < starts.length; i++)
    assert.ok(starts[i] - starts[i - 1] >= 330);
});

test('retains matches for an unmatched phrase but rejects dropped fields', async () => {
  const page = await call('search_gene', { query: 'mixed' });
  assert.equal(page.results.length, 1);
  assert.deepEqual(page.unmatched_phrases, ['unknown']);
  await assert.rejects(call('search_gene', { query: 'rejected' }), /complete search term/);
});
